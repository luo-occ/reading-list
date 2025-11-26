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
  if (!config.x.username && !config.x.authToken) {
    log('[X Collector] X credentials not configured, skipping...');
    return [];
  }

  let browser: Browser | null = null;
  let context: BrowserContext | null = null;

  try {
    log('[X Collector] Starting browser...');

    browser = await chromium.launch({
      headless: true,
    });

    // Try to restore previous session
    if (fs.existsSync(AUTH_STATE_FILE)) {
      log('[X Collector] Restoring previous session...');
      context = await browser.newContext({
        storageState: AUTH_STATE_FILE,
      });
    } else {
      context = await browser.newContext();
    }

    const page = await context.newPage();

    // Set auth cookie if provided
    if (config.x.authToken) {
      await context.addCookies([
        {
          name: 'ct0',
          value: config.x.authToken,
          domain: '.x.com',
          path: '/',
        },
      ]);
    }

    // Navigate to bookmarks
    log('[X Collector] Navigating to bookmarks...');
    await page.goto('https://x.com/i/bookmarks', {
      waitUntil: 'networkidle',
      timeout: 60000,
    });

    // Check if login is required
    const currentUrl = page.url();
    if (currentUrl.includes('login') || currentUrl.includes('flow')) {
      log('[X Collector] Login required, attempting login...');
      await performLogin(page);

      // Navigate to bookmarks again after login
      await page.goto('https://x.com/i/bookmarks', {
        waitUntil: 'networkidle',
        timeout: 60000,
      });
    }

    // Wait for tweets to load
    await page.waitForSelector('article[data-testid="tweet"]', {
      timeout: 30000,
    });

    // Scroll to load more bookmarks
    const bookmarks = await scrapeBookmarks(page);

    // Save session state for next run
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
 */
async function scrapeBookmarks(page: Page): Promise<XBookmark[]> {
  const bookmarks: XBookmark[] = [];
  const seenIds = new Set<string>();

  // Scroll and collect bookmarks
  let scrollAttempts = 0;
  const maxScrollAttempts = 10;

  while (scrollAttempts < maxScrollAttempts) {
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

        // Get tweet text
        const textElement = article.querySelector('[data-testid="tweetText"]');
        const text = textElement?.textContent || '';

        // Get author name
        const authorElement = article.querySelector('[data-testid="User-Name"]');
        const authorName = authorElement?.querySelector('span')?.textContent || username;

        // Get timestamp
        const timeElement = article.querySelector('time');
        const datetime = timeElement?.getAttribute('datetime') || '';

        return {
          id: tweetId,
          text,
          url: `https://x.com/${username}/status/${tweetId}`,
          authorName,
          authorUsername: username,
          createdAt: datetime,
        };
      });
    });

    // Add new tweets to collection
    for (const tweet of tweets) {
      if (tweet && !seenIds.has(tweet.id)) {
        seenIds.add(tweet.id);
        bookmarks.push(tweet as XBookmark);
      }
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

  return bookmarks;
}

/**
 * Convert X bookmark to NewReadingItem format
 */
export function xBookmarkToReadingItem(bookmark: XBookmark): NewReadingItem {
  // Create a title from the tweet text (first 100 chars)
  const title =
    bookmark.text.length > 100 ? bookmark.text.slice(0, 100) + '...' : bookmark.text;

  return {
    name: `@${bookmark.authorUsername}: ${title}`,
    url: bookmark.url,
    source: 'X',
  };
}
