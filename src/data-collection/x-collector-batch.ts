/**
 * X Collector with batched scraping support for migration mode
 *
 * Maintains browser session across batches for efficiency.
 * Supports resuming from a specific tweet ID.
 */

import { chromium, Browser, BrowserContext, Page } from 'playwright';
import * as fs from 'fs';
import * as path from 'path';
import { config } from '../utils/config';
import { XBookmark, QuotedTweet } from '../shared/types';
import { errLog, log } from '../utils/log';

const DATA_DIR = path.join(process.cwd(), 'data');
const AUTH_STATE_FILE = path.join(DATA_DIR, 'x-auth-state.json');

// Shared browser instance for batch processing
let sharedBrowser: Browser | null = null;
let sharedContext: BrowserContext | null = null;
let sharedPage: Page | null = null;

/**
 * Initialize browser for batch processing
 */
export async function initBrowser(): Promise<void> {
  if (sharedBrowser) {
    log('[X Batch] Browser already initialized');
    return;
  }

  const hasCookieAuth = config.x.ct0 && config.x.authToken;
  const hasPasswordAuth = config.x.username && config.x.password;
  const hasSavedSession = fs.existsSync(AUTH_STATE_FILE);

  if (!hasCookieAuth && !hasPasswordAuth && !hasSavedSession) {
    throw new Error('X credentials not configured. ' + 'Set X_CT0 + X_AUTH_TOKEN (cookies) or X_USERNAME + X_PASSWORD');
  }

  log('[X Batch] Starting browser...');

  sharedBrowser = await chromium.launch({
    headless: true,
  });

  // Try to restore previous session first
  if (hasSavedSession) {
    log('[X Batch] Restoring previous session...');
    sharedContext = await sharedBrowser.newContext({
      storageState: AUTH_STATE_FILE,
    });
  } else if (hasCookieAuth) {
    log('[X Batch] Using cookie-based authentication...');
    sharedContext = await sharedBrowser.newContext();
    await sharedContext.addCookies([
      {
        name: 'ct0',
        value: config.x.ct0!,
        domain: '.x.com',
        path: '/',
        secure: true,
        sameSite: 'Lax',
      },
      {
        name: 'auth_token',
        value: config.x.authToken!,
        domain: '.x.com',
        path: '/',
        secure: true,
        httpOnly: true,
        sameSite: 'Lax',
      },
    ]);
  } else {
    sharedContext = await sharedBrowser.newContext();
  }

  sharedPage = await sharedContext.newPage();

  // Navigate to bookmarks
  log('[X Batch] Navigating to bookmarks...');
  await sharedPage.goto('https://x.com/i/bookmarks', {
    waitUntil: 'domcontentloaded',
    timeout: 30000,
  });

  await sharedPage.waitForTimeout(3000);

  // Check if login is required
  const currentUrl = sharedPage.url();
  if (currentUrl.includes('login') || currentUrl.includes('flow')) {
    if (!hasPasswordAuth) {
      throw new Error(
        'Login required but no username/password provided. ' +
          'Either provide X_USERNAME + X_PASSWORD, or update your cookies.'
      );
    }

    log('[X Batch] Login required, attempting login...');
    await performLogin(sharedPage);

    await sharedPage.goto('https://x.com/i/bookmarks', {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await sharedPage.waitForTimeout(3000);
  }

  // Wait for tweets to load
  log('[X Batch] Waiting for bookmarks to load...');
  await sharedPage.waitForSelector('article[data-testid="tweet"]', {
    timeout: 30000,
  });

  // Save session state
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  await sharedContext.storageState({ path: AUTH_STATE_FILE });
  log('[X Batch] Session saved, browser ready');
}

/**
 * Close browser after batch processing
 */
export async function closeBrowser(): Promise<void> {
  if (sharedContext) {
    await sharedContext.close();
    sharedContext = null;
  }
  if (sharedBrowser) {
    await sharedBrowser.close();
    sharedBrowser = null;
  }
  sharedPage = null;
  log('[X Batch] Browser closed');
}

/**
 * Fetch a batch of bookmarks, optionally starting after a specific tweet ID
 */
export async function fetchXBookmarksBatch(
  batchSize: number,
  afterTweetId: string | null,
  enableGrok: boolean
): Promise<XBookmark[]> {
  if (!sharedPage) {
    throw new Error('Browser not initialized. Call initBrowser() first.');
  }

  // Navigate back to bookmarks if we're not there
  if (!sharedPage.url().includes('/bookmarks')) {
    await sharedPage.goto('https://x.com/i/bookmarks', {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await sharedPage.waitForTimeout(2000);
    await sharedPage.waitForSelector('article[data-testid="tweet"]', {
      timeout: 30000,
    });
  }

  // If resuming, scroll to find the last processed tweet
  if (afterTweetId) {
    log(`[X Batch] Resuming after tweet ${afterTweetId}...`);
    await scrollToTweet(sharedPage, afterTweetId);
  }

  // Scrape the batch
  const bookmarks = await scrapeBatch(sharedPage, batchSize, afterTweetId);

  // Run Grok analysis if enabled
  if (enableGrok && bookmarks.length > 0) {
    log(`[X Batch] Running Grok analysis on ${bookmarks.length} bookmarks...`);
    for (let i = 0; i < bookmarks.length; i++) {
      const bookmark = bookmarks[i];
      log(`[Grok] Analyzing ${i + 1}/${bookmarks.length}: @${bookmark.authorUsername}`);

      try {
        const analysis = await getGrokAnalysis(sharedPage, bookmark);
        bookmark.grokAnalysis = analysis ?? undefined;
        log(`[Grok] Analysis complete for tweet ${bookmark.id}`);
      } catch (error) {
        errLog('GROK_ANALYSIS', `Failed for ${bookmark.id}: ${(error as Error).message}`);
        bookmark.grokAnalysis = undefined;
      }

      // Delay between Grok requests
      if (i < bookmarks.length - 1) {
        await sharedPage.waitForTimeout(3000);
      }
    }
  }

  return bookmarks;
}

/**
 * Scroll down to find a specific tweet (for resuming)
 */
async function scrollToTweet(page: Page, tweetId: string): Promise<void> {
  let found = false;
  let scrollAttempts = 0;
  const maxScrollAttempts = 50; // Allow more scrolling for large collections

  while (!found && scrollAttempts < maxScrollAttempts) {
    // Check if the tweet is visible
    const tweetExists = await page.evaluate((id) => {
      const articles = document.querySelectorAll('article[data-testid="tweet"]');
      for (const article of articles) {
        const link = article.querySelector(`a[href*="/status/${id}"]`);
        if (link) return true;
      }
      return false;
    }, tweetId);

    if (tweetExists) {
      log(`[X Batch] Found resume point at tweet ${tweetId}`);
      // Scroll a bit more to get past this tweet
      await page.evaluate(() => window.scrollBy(0, 500));
      await page.waitForTimeout(1000);
      found = true;
      break;
    }

    // Scroll down
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(1500);
    scrollAttempts++;

    if (scrollAttempts % 10 === 0) {
      log(`[X Batch] Still searching for resume point... (scroll ${scrollAttempts})`);
    }
  }

  if (!found) {
    log(`[X Batch] Warning: Could not find tweet ${tweetId}, starting from current position`);
  }
}

/**
 * Scrape a batch of bookmarks
 */
async function scrapeBatch(page: Page, batchSize: number, afterTweetId: string | null): Promise<XBookmark[]> {
  const bookmarks: XBookmark[] = [];
  const seenIds = new Set<string>();

  // If resuming, add the afterTweetId to seen so we skip it
  if (afterTweetId) {
    seenIds.add(afterTweetId);
  }

  let scrollAttempts = 0;
  const maxScrollAttempts = 20;

  while (bookmarks.length < batchSize && scrollAttempts < maxScrollAttempts) {
    // Extract tweets from current view
    const tweets = await page.$$eval('article[data-testid="tweet"]', (articles) => {
      return articles.map((article) => {
        const linkElement = article.querySelector('a[href*="/status/"]');
        const href = linkElement?.getAttribute('href') || '';
        const match = href.match(/\/([^/]+)\/status\/(\d+)/);

        if (!match) return null;

        const username = match[1];
        const tweetId = match[2];

        const textElement = article.querySelector('[data-testid="tweetText"]');
        const text = textElement?.textContent || '';

        const authorElement = article.querySelector('[data-testid="User-Name"]');
        const authorName = authorElement?.querySelector('span')?.textContent || username;

        const timeElement = article.querySelector('time');
        const datetime = timeElement?.getAttribute('datetime') || '';

        const mediaUrls: string[] = [];
        const images = article.querySelectorAll('[data-testid="tweetPhoto"] img');
        images.forEach((img) => {
          const src = img.getAttribute('src');
          if (src && !src.includes('profile_images')) {
            const highQualitySrc = src.replace(/&name=\w+/, '&name=large');
            mediaUrls.push(highQualitySrc);
          }
        });

        const videos = article.querySelectorAll('[data-testid="videoPlayer"] video');
        videos.forEach((video) => {
          const poster = video.getAttribute('poster');
          if (poster) mediaUrls.push(poster);
        });

        let quotedTweet = null;
        const quotedTweetElement = article.querySelector('[data-testid="quoteTweet"]');
        if (quotedTweetElement) {
          const quotedTextEl = quotedTweetElement.querySelector('[data-testid="tweetText"]');
          const quotedText = quotedTextEl?.textContent || '';

          const quotedLinkEl = quotedTweetElement.querySelector('a[href*="/status/"]');
          const quotedHref = quotedLinkEl?.getAttribute('href') || '';
          const quotedMatch = quotedHref.match(/\/([^/]+)\/status\/(\d+)/);

          if (quotedMatch) {
            quotedTweet = {
              text: quotedText,
              authorUsername: quotedMatch[1],
              url: `https://x.com${quotedHref}`,
            };
          }
        }

        return {
          id: tweetId,
          text,
          url: `https://x.com/${username}/status/${tweetId}`,
          authorName,
          authorUsername: username,
          createdAt: datetime,
          mediaUrls,
          quotedTweet,
          grokAnalysis: undefined,
        };
      });
    });

    // Add new tweets to collection
    let addedInThisPass = 0;
    for (const tweet of tweets) {
      if (tweet && !seenIds.has(tweet.id)) {
        seenIds.add(tweet.id);
        bookmarks.push(tweet as XBookmark);
        addedInThisPass++;

        if (bookmarks.length >= batchSize) {
          break;
        }
      }
    }

    if (bookmarks.length >= batchSize) {
      break;
    }

    // Scroll down
    const previousHeight = await page.evaluate(() => document.body.scrollHeight);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(2000);

    const newHeight = await page.evaluate(() => document.body.scrollHeight);

    if (newHeight === previousHeight && addedInThisPass === 0) {
      scrollAttempts++;
    } else {
      scrollAttempts = 0;
    }
  }

  log(`[X Batch] Scraped ${bookmarks.length} bookmarks in this batch`);

  // Fetch full text for tweets that might be truncated
  log(`[X Batch] Fetching full text for ${bookmarks.length} bookmarks...`);
  for (let i = 0; i < bookmarks.length; i++) {
    const bookmark = bookmarks[i];
    // Check if text might be truncated (ends with "…" or is suspiciously short for a long tweet)
    const mightBeTruncated = bookmark.text.endsWith('…') || bookmark.text.includes('Show more');

    if (mightBeTruncated || bookmark.text.length === 0) {
      log(`[X Batch] Fetching full text for tweet ${i + 1}/${bookmarks.length}...`);
      const fullText = await fetchFullTweetText(page, bookmark.url);
      if (fullText && fullText.length > bookmark.text.length) {
        bookmark.text = fullText;
      }
    }
  }

  return bookmarks;
}

/**
 * Fetch full tweet text by visiting the tweet page
 */
async function fetchFullTweetText(page: Page, tweetUrl: string): Promise<string | null> {
  try {
    await page.goto(tweetUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await page.waitForTimeout(2000);

    // Wait for tweet text to load
    await page.waitForSelector('[data-testid="tweetText"]', { timeout: 10000 });

    // Extract the full text from the main tweet (first tweetText element)
    const fullText = await page.evaluate(() => {
      // The main tweet is usually the first article or has specific structure
      const tweetTexts = document.querySelectorAll('[data-testid="tweetText"]');
      if (tweetTexts.length > 0) {
        // Get the first tweet text (main tweet, not replies)
        return tweetTexts[0].textContent || '';
      }
      return null;
    });

    // Navigate back to bookmarks
    await page.goto('https://x.com/i/bookmarks', {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await page.waitForTimeout(2000);

    return fullText;
  } catch (error) {
    errLog('FETCH_FULL_TEXT', `Failed for ${tweetUrl}: ${(error as Error).message}`);
    return null;
  }
}

/**
 * Perform login to X
 */
async function performLogin(page: Page): Promise<void> {
  if (!config.x.username || !config.x.password) {
    throw new Error('X_USERNAME and X_PASSWORD required for login');
  }

  await page.waitForSelector('input[autocomplete="username"]', { timeout: 10000 });
  await page.fill('input[autocomplete="username"]', config.x.username);
  await page.click('button:has-text("Next")');

  await page.waitForSelector('input[type="password"]', { timeout: 10000 });
  await page.fill('input[type="password"]', config.x.password);
  await page.click('button:has-text("Log in")');

  await page.waitForURL(/x\.com(?!.*login)/, { timeout: 60000 });

  log('[X Batch] Login successful');
}

/**
 * Get Grok analysis for a single bookmark
 */
async function getGrokAnalysis(page: Page, bookmark: XBookmark): Promise<string | null> {
  await page.goto(bookmark.url, {
    waitUntil: 'domcontentloaded',
    timeout: 30000,
  });
  await page.waitForTimeout(2000);

  const grokButton = page.locator('button[aria-label="Grok actions"]').first();
  try {
    await grokButton.waitFor({ timeout: 10000 });
    await grokButton.click();
  } catch {
    log('[Grok] Grok button not found, skipping...');
    return null;
  }

  log('[Grok] Waiting for Grok drawer...');
  const grokDrawer = page.locator('[data-testid="GrokDrawer"]');

  try {
    await grokDrawer.waitFor({ timeout: 10000 });
  } catch {
    log('[Grok] Drawer not found');
    await page.waitForTimeout(2000);
  }

  log(`[Grok] Waiting ${config.x.grokWaitTime / 1000}s for analysis...`);
  await page.waitForTimeout(config.x.grokWaitTime);

  const rawAnalysisText = await page.evaluate(() => {
    const drawer = document.querySelector('[data-testid="GrokDrawer"]');
    if (!drawer) return null;

    const listItems = drawer.querySelectorAll('li');
    if (listItems.length > 0) {
      return Array.from(listItems)
        .map((li) => '• ' + li.textContent?.trim())
        .join('\n');
    }

    const contentDiv = drawer.querySelector('[data-testid="GrokDrawerHeader"]')?.nextElementSibling;
    if (contentDiv) {
      return contentDiv.textContent?.trim() || null;
    }

    return null;
  });

  return cleanGrokAnalysis(rawAnalysisText);
}

/**
 * Clean up Grok analysis text
 */
function cleanGrokAnalysis(rawText: string | null): string | null {
  if (!rawText) return null;

  let text = rawText;

  const loadingPatterns = [
    /^.*?Fetching.*?on X/gi,
    /Analyzing.*?on X/gi,
    /Searching the web\d* results?/gi,
    /Browsing web page\d* results?/gi,
    /\d+ results?/gi,
  ];

  for (const pattern of loadingPatterns) {
    text = text.replace(pattern, '');
  }

  text = text.replace(/\d+\s*web pages?.*$/gi, '');

  const followUpPatterns = [
    /Explain how to.*$/gi,
    /Compare.*to.*$/gi,
    /What is.*\?.*$/gi,
    /How to.*$/gi,
    /Tell me more about.*$/gi,
  ];

  for (const pattern of followUpPatterns) {
    text = text.replace(pattern, '');
  }

  text = text.replace(/^.*?@\w+.*?·.*?\d{4}/gi, '');
  text = text.replace(/[^\S\n]+/g, ' ');
  text = text.replace(/\n+/g, '\n');
  text = text.trim();
  text = text.replace(/\s*•\s*/g, '\n• ').trim();

  if (text.length < 50) {
    return rawText;
  }

  return text;
}
