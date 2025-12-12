import { chromium, Browser, BrowserContext, Page } from 'playwright';
import * as fs from 'fs';
import * as path from 'path';
import { config } from '../utils/config';
import { XBookmark, NewReadingItem } from '../shared/types';
import { errLog, log } from '../utils/log';

const DATA_DIR = path.join(process.cwd(), 'data');
const AUTH_STATE_FILE = path.join(DATA_DIR, 'x-auth-state.json');

/**
 * Fetch bookmarks from X using Playwright browser automation
 */
export async function fetchXBookmarks(): Promise<XBookmark[]> {
  const hasCookieAuth = config.x.ct0 && config.x.authToken;
  const hasPasswordAuth = config.x.username && config.x.password;
  const hasSavedSession = fs.existsSync(AUTH_STATE_FILE);

  if (!hasCookieAuth && !hasPasswordAuth && !hasSavedSession) {
    log('[X Collector] X credentials not configured, skipping...');
    log('[X Collector] Set X_CT0 + X_AUTH_TOKEN (cookies) or X_USERNAME + X_PASSWORD');
    return [];
  }

  let browser: Browser | null = null;
  let context: BrowserContext | null = null;

  try {
    log('[X Collector] Starting browser...');

    browser = await chromium.launch({
      headless: true,
    });

    // Try to restore previous session first
    if (hasSavedSession) {
      log('[X Collector] Restoring previous session...');
      context = await browser.newContext({
        storageState: AUTH_STATE_FILE,
      });
    } else if (hasCookieAuth) {
      // Use cookie-based auth
      log('[X Collector] Using cookie-based authentication...');
      context = await browser.newContext();
      await context.addCookies([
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
      context = await browser.newContext();
    }

    const page = await context.newPage();

    // Navigate to bookmarks
    log('[X Collector] Navigating to bookmarks...');
    await page.goto('https://x.com/i/bookmarks', {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });

    // Wait a bit for page to stabilize
    await page.waitForTimeout(3000);

    // Check if login is required
    const currentUrl = page.url();
    if (currentUrl.includes('login') || currentUrl.includes('flow')) {
      if (!hasPasswordAuth) {
        throw new Error(
          'Login required but no username/password provided. ' +
            'Either provide X_USERNAME + X_PASSWORD, or update your cookies (X_CT0 + X_AUTH_TOKEN).'
        );
      }

      log('[X Collector] Login required, attempting login...');
      await performLogin(page);

      // Navigate to bookmarks again after login
      await page.goto('https://x.com/i/bookmarks', {
        waitUntil: 'domcontentloaded',
        timeout: 30000,
      });
      await page.waitForTimeout(3000);
    }

    // Wait for tweets to load
    log('[X Collector] Waiting for bookmarks to load...');
    await page.waitForSelector('article[data-testid="tweet"]', {
      timeout: 30000,
    });

    // Scroll to load more bookmarks
    const maxBookmarks = config.x.maxBookmarks;
    if (maxBookmarks > 0) {
      log(`[X Collector] Fetching up to ${maxBookmarks} bookmarks...`);
    }
    let bookmarks = await scrapeBookmarks(page, maxBookmarks);

    // Run Grok analysis if enabled
    if (config.x.enableGrok && bookmarks.length > 0) {
      const maxToAnalyze = Math.min(bookmarks.length, config.x.grokMaxBookmarks);
      log(`[X Collector] Grok analysis enabled, analyzing ${maxToAnalyze} bookmarks...`);
      bookmarks = await analyzeWithGrok(page, bookmarks, maxToAnalyze);
    }

    // Save session state for next run
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    await context.storageState({ path: AUTH_STATE_FILE });
    log('[X Collector] Session saved');

    log(`[X Collector] Fetched ${bookmarks.length} bookmarks`);
    return bookmarks;
  } catch (error) {
    errLog('X_COLLECTOR', (error as Error).message);
    return [];
  } finally {
    if (context) await context.close();
    if (browser) await browser.close();
  }
}

/**
 * Perform login to X
 */
async function performLogin(page: Page): Promise<void> {
  if (!config.x.username || !config.x.password) {
    throw new Error('X_USERNAME and X_PASSWORD required for login');
  }

  // Wait for and fill username
  await page.waitForSelector('input[autocomplete="username"]', { timeout: 10000 });
  await page.fill('input[autocomplete="username"]', config.x.username);
  await page.click('button:has-text("Next")');

  // Wait for password field
  await page.waitForSelector('input[type="password"]', { timeout: 10000 });
  await page.fill('input[type="password"]', config.x.password);
  await page.click('button:has-text("Log in")');

  // Wait for navigation to complete
  await page.waitForURL(/x\.com(?!.*login)/, { timeout: 60000 });

  log('[X Collector] Login successful');
}

/**
 * Scrape bookmarks from the page
 * @param maxBookmarks - Maximum number of bookmarks to fetch (0 = unlimited)
 */
async function scrapeBookmarks(page: Page, maxBookmarks: number = 0): Promise<XBookmark[]> {
  const bookmarks: XBookmark[] = [];
  const seenIds = new Set<string>();

  // Scroll and collect bookmarks
  let scrollAttempts = 0;
  const maxScrollAttempts = maxBookmarks > 0 ? 5 : 10; // Less scrolling if we have a limit

  while (scrollAttempts < maxScrollAttempts) {
    // Check if we've reached the limit
    if (maxBookmarks > 0 && bookmarks.length >= maxBookmarks) {
      log(`[X Collector] Reached limit of ${maxBookmarks} bookmarks`);
      break;
    }

    // Extract tweets from current view
    const tweets = await page.$$eval('article[data-testid="tweet"]', (articles) => {
      return articles.map((article) => {
        // Get tweet link to extract ID
        const linkElement = article.querySelector('a[href*="/status/"]');
        const href = linkElement?.getAttribute('href') || '';
        const match = href.match(/\/([^/]+)\/status\/(\d+)/);

        if (!match) return null;

        const username = match[1];
        const tweetId = match[2];

        // Get tweet text (first tweetText element is the main tweet)
        const textElement = article.querySelector('[data-testid="tweetText"]');
        const text = textElement?.textContent || '';

        // Get author name
        const authorElement = article.querySelector('[data-testid="User-Name"]');
        const authorName = authorElement?.querySelector('span')?.textContent || username;

        // Get timestamp
        const timeElement = article.querySelector('time');
        const datetime = timeElement?.getAttribute('datetime') || '';

        // Get media URLs (images and videos)
        const mediaUrls: string[] = [];

        // Images
        const images = article.querySelectorAll('[data-testid="tweetPhoto"] img');
        images.forEach((img) => {
          const src = img.getAttribute('src');
          if (src && !src.includes('profile_images')) {
            // Get the highest quality version
            const highQualitySrc = src.replace(/&name=\w+/, '&name=large');
            mediaUrls.push(highQualitySrc);
          }
        });

        // Videos (thumbnail)
        const videos = article.querySelectorAll('[data-testid="videoPlayer"] video');
        videos.forEach((video) => {
          const poster = video.getAttribute('poster');
          if (poster) {
            mediaUrls.push(poster);
          }
        });

        // Get quoted tweet if exists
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
          grokAnalysis: undefined, // Will be filled later if Grok is enabled
        };
      });
    });

    // Add new tweets to collection
    for (const tweet of tweets) {
      if (tweet && !seenIds.has(tweet.id)) {
        seenIds.add(tweet.id);
        bookmarks.push(tweet as XBookmark);

        // Check limit after each addition
        if (maxBookmarks > 0 && bookmarks.length >= maxBookmarks) {
          break;
        }
      }
    }

    // Check if we've reached the limit
    if (maxBookmarks > 0 && bookmarks.length >= maxBookmarks) {
      break;
    }

    // Scroll down
    const previousHeight = await page.evaluate(() => document.body.scrollHeight);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(2000);

    const newHeight = await page.evaluate(() => document.body.scrollHeight);

    // Check if we've reached the bottom
    if (newHeight === previousHeight) {
      scrollAttempts++;
    } else {
      scrollAttempts = 0;
    }
  }

  // Fetch full text for tweets that might be truncated
  log(`[X Collector] Fetching full text for truncated tweets...`);
  for (let i = 0; i < bookmarks.length; i++) {
    const bookmark = bookmarks[i];
    // Check if text might be truncated (ends with "…" or contains "Show more")
    const mightBeTruncated = bookmark.text.endsWith('…') || bookmark.text.includes('Show more');

    if (mightBeTruncated || bookmark.text.length === 0) {
      log(`[X Collector] Fetching full text for tweet ${i + 1}/${bookmarks.length}...`);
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

    // Extract the full text from the main tweet
    const fullText = await page.evaluate(() => {
      const tweetTexts = document.querySelectorAll('[data-testid="tweetText"]');
      if (tweetTexts.length > 0) {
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
 * Analyze bookmarks with Grok AI
 */
async function analyzeWithGrok(page: Page, bookmarks: XBookmark[], maxToAnalyze: number): Promise<XBookmark[]> {
  // Only analyze the latest N bookmarks
  const toAnalyze = bookmarks.slice(0, maxToAnalyze);
  const rest = bookmarks.slice(maxToAnalyze);

  for (let i = 0; i < toAnalyze.length; i++) {
    const bookmark = toAnalyze[i];
    log(`[Grok] Analyzing ${i + 1}/${toAnalyze.length}: @${bookmark.authorUsername}`);

    try {
      const analysis = await getGrokAnalysis(page, bookmark);
      bookmark.grokAnalysis = analysis ?? undefined;
      log(`[Grok] Analysis complete for tweet ${bookmark.id}`);
    } catch (error) {
      errLog('GROK_ANALYSIS', `Failed for ${bookmark.id}: ${(error as Error).message}`);
      bookmark.grokAnalysis = undefined;
    }

    // Add delay between requests to avoid rate limiting
    if (i < toAnalyze.length - 1) {
      log('[Grok] Waiting before next analysis...');
      await page.waitForTimeout(3000);
    }
  }

  // Set grokAnalysis to null for non-analyzed bookmarks
  rest.forEach((b) => (b.grokAnalysis = undefined));

  return [...toAnalyze, ...rest];
}

/**
 * Get Grok analysis for a single bookmark
 */
async function getGrokAnalysis(page: Page, bookmark: XBookmark): Promise<string | null> {
  // Navigate to the specific tweet
  await page.goto(bookmark.url, {
    waitUntil: 'domcontentloaded',
    timeout: 30000,
  });
  await page.waitForTimeout(2000);

  // Find and click the Grok button
  const grokButton = page.locator('button[aria-label="Grok actions"]').first();
  await grokButton.waitFor({ timeout: 10000 });
  await grokButton.click();

  // Wait for Grok drawer to appear
  log('[Grok] Waiting for Grok drawer...');
  const grokDrawer = page.locator('[data-testid="GrokDrawer"]');

  try {
    await grokDrawer.waitFor({ timeout: 10000 });
  } catch {
    // If drawer doesn't appear, might have opened in new page
    log('[Grok] Drawer not found, checking for new page...');
    await page.waitForTimeout(2000);
  }

  // Wait for Grok to generate response
  log(`[Grok] Waiting ${config.x.grokWaitTime / 1000}s for analysis...`);
  await page.waitForTimeout(config.x.grokWaitTime);

  // Try to extract the analysis text
  // The analysis is in the GrokDrawer container
  const rawAnalysisText = await page.evaluate(() => {
    const drawer = document.querySelector('[data-testid="GrokDrawer"]');
    if (!drawer) return null;

    // Get all list items (bullet points) - this is the main analysis
    const listItems = drawer.querySelectorAll('li');
    if (listItems.length > 0) {
      return Array.from(listItems)
        .map((li) => '• ' + li.textContent?.trim())
        .join('\n');
    }

    // Fallback: get all text content from the drawer, excluding header
    const contentDiv = drawer.querySelector('[data-testid="GrokDrawerHeader"]')?.nextElementSibling;
    if (contentDiv) {
      return contentDiv.textContent?.trim() || null;
    }

    return null;
  });

  // Close the drawer by navigating back to bookmarks
  await page.goto('https://x.com/i/bookmarks', {
    waitUntil: 'domcontentloaded',
    timeout: 30000,
  });
  await page.waitForTimeout(2000);

  // Clean up the analysis text - extract meaningful content
  const analysisText = cleanGrokAnalysis(rawAnalysisText);

  return analysisText;
}

/**
 * Clean up Grok analysis text by removing noise
 * Extracts the meaningful analysis between loading states and follow-up questions
 */
function cleanGrokAnalysis(rawText: string | null): string | null {
  if (!rawText) return null;

  let text = rawText;

  // Remove common loading/status patterns at the beginning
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

  // Remove reference section at the end (e.g., "6 web pages")
  text = text.replace(/\d+\s*web pages?.*$/gi, '');

  // Remove follow-up question suggestions (usually start with action verbs)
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

  // Remove the original tweet content that might be included
  // This usually appears before the analysis with @ mentions and dates
  // Pattern: @username·date followed by tweet text
  text = text.replace(/^.*?@\w+.*?·.*?\d{4}/gi, '');

  // Clean up extra whitespace but preserve newlines for bullet points
  // Replace multiple spaces with single space (but not newlines)
  text = text.replace(/[^\S\n]+/g, ' ');
  // Replace multiple newlines with single newline
  text = text.replace(/\n+/g, '\n');
  text = text.trim();

  // Ensure each bullet point starts on a new line
  text = text.replace(/\s*•\s*/g, '\n• ').trim();

  // If the text is too short after cleaning, it might have failed
  if (text.length < 50) {
    return rawText; // Return original if cleaning removed too much
  }

  return text;
}

/**
 * Convert X bookmark to NewReadingItem format
 */
export function xBookmarkToReadingItem(bookmark: XBookmark): NewReadingItem {
  return {
    url: bookmark.url,
    source: 'X',
    content: bookmark.text, // Tweet text for Notion Content column
    summary: bookmark.grokAnalysis,
    extra: {
      id: bookmark.id,
      authorName: bookmark.authorName,
      authorUsername: bookmark.authorUsername,
      createdAt: bookmark.createdAt,
      mediaUrls: bookmark.mediaUrls,
      quotedTweet: bookmark.quotedTweet,
    },
  };
}
