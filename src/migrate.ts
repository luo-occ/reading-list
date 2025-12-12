/**
 * Grok Analysis Migration: Add Grok analysis to existing X bookmarks in Notion
 *
 * Fetches X bookmarks from Notion that don't have Summary (Grok analysis),
 * runs Grok analysis on them, and updates Notion.
 *
 * Runs continuously with 2-hour intervals between batches.
 * Grok rate limit: 20 requests per 2 hours
 * Default: Process 15 bookmarks per batch
 *
 * Usage: pnpm run migrate (runs until all bookmarks are analyzed)
 */

import * as fs from 'fs';
import * as path from 'path';
import { config, validateCollectionConfig } from './utils/config';
import { log, errLog } from './utils/log';
import { notion } from './shared/notion-client';
import { PageObjectResponse } from '@notionhq/client/build/src/api-endpoints';
import { initBrowser, closeBrowser } from './data-collection/x-collector-batch';

const DATA_DIR = path.join(process.cwd(), 'data');
const PROGRESS_FILE = path.join(DATA_DIR, 'grok-migration-progress.json');

// Number of bookmarks to analyze per batch (should be < 20 due to Grok rate limit)
const BATCH_SIZE = 15;

// Interval between batches (2 hours in milliseconds)
const BATCH_INTERVAL = 2 * 60 * 60 * 1000; // 2 hours

interface GrokMigrationProgress {
  startedAt: string;
  lastUpdatedAt: string;
  totalAnalyzed: number;
  totalRemaining: number;
  status: 'in_progress' | 'completed';
}

/**
 * Run a single batch of Grok analysis
 * Returns true if there are more items to process, false if complete
 */
async function runBatch(): Promise<boolean> {
  log('');
  log('='.repeat(60));
  log(`GROK ANALYSIS BATCH - ${new Date().toLocaleString()}`);
  log('='.repeat(60));

  // Load progress
  let progress = loadProgress();

  try {
    // Fetch X bookmarks without Summary from Notion
    log('Fetching X bookmarks without Grok analysis from Notion...');
    const itemsToAnalyze = await getItemsWithoutSummary(BATCH_SIZE);

    if (itemsToAnalyze.length === 0) {
      progress.status = 'completed';
      progress.totalRemaining = 0;
      progress.lastUpdatedAt = new Date().toISOString();
      saveProgress(progress);

      log('');
      log('='.repeat(60));
      log('✅ GROK MIGRATION COMPLETED - All bookmarks analyzed!');
      log('='.repeat(60));
      log(`Total analyzed: ${progress.totalAnalyzed}`);
      return false; // No more items
    }

    log(`Found ${itemsToAnalyze.length} bookmarks to analyze`);

    // Get total remaining count
    const totalRemaining = await countItemsWithoutSummary();
    progress.totalRemaining = totalRemaining;
    log(`Total remaining (including this batch): ${totalRemaining}`);

    let analyzedCount = 0;

    for (let i = 0; i < itemsToAnalyze.length; i++) {
      const item = itemsToAnalyze[i];
      log('');
      log(`${'─'.repeat(40)}`);
      log(`[${i + 1}/${itemsToAnalyze.length}] Analyzing: ${item.url}`);

      try {
        // Run Grok analysis
        const analysis = await runGrokAnalysis(item.url);

        if (analysis) {
          // Update Notion with the analysis
          await updateNotionWithSummary(item.pageId, analysis);
          analyzedCount++;
          log(`✅ Analysis saved to Notion`);
        } else {
          log(`⚠️ No analysis returned, skipping`);
        }
      } catch (error) {
        errLog('GROK_ITEM', `${item.url}: ${(error as Error).message}`);
      }

      // Delay between Grok requests
      if (i < itemsToAnalyze.length - 1) {
        log('Waiting 3s before next analysis...');
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
    }

    // Update progress
    progress.totalAnalyzed += analyzedCount;
    progress.totalRemaining = totalRemaining - analyzedCount;
    progress.lastUpdatedAt = new Date().toISOString();
    saveProgress(progress);

    log('');
    log('='.repeat(60));
    log(`✅ BATCH COMPLETED`);
    log('='.repeat(60));
    log(`Analyzed this batch: ${analyzedCount}`);
    log(`Total analyzed so far: ${progress.totalAnalyzed}`);
    log(`Remaining: ~${progress.totalRemaining}`);

    return progress.totalRemaining > 0; // More items to process
  } catch (error) {
    errLog('BATCH', (error as Error).message);
    return true; // Retry on error
  }
}

/**
 * Main migration function - runs continuously until all bookmarks are analyzed
 */
async function migrate() {
  log('='.repeat(60));
  log('GROK ANALYSIS MIGRATION - CONTINUOUS MODE');
  log('='.repeat(60));
  log('');
  log('📝 Adding Grok analysis to existing X bookmarks in Notion');
  log(`📝 Batch size: ${BATCH_SIZE} (Grok limit: 20/2h)`);
  log(`📝 Interval: ${BATCH_INTERVAL / 1000 / 60} minutes between batches`);
  log('📝 Will run until all bookmarks are analyzed');
  log('📝 Press Ctrl+C to stop');
  log('');

  // Validate config
  validateCollectionConfig();

  // Ensure data directory exists
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  // Check if already completed
  const progress = loadProgress();
  if (progress.status === 'completed') {
    log('✅ Grok migration already completed!');
    log(`   Total analyzed: ${progress.totalAnalyzed}`);
    log('');
    log('To restart, delete data/grok-migration-progress.json');
    return;
  }

  // Run first batch immediately
  let hasMore = await runBatch();

  if (!hasMore) {
    log('');
    log('Migration complete! Exiting...');
    return;
  }

  // Schedule subsequent batches
  log('');
  log(`⏰ Next batch in ${BATCH_INTERVAL / 1000 / 60} minutes...`);
  log('   (Keep this process running or use screen/tmux)');

  const intervalId = setInterval(async () => {
    hasMore = await runBatch();

    if (!hasMore) {
      log('');
      log('Migration complete! Stopping...');
      clearInterval(intervalId);
      process.exit(0);
    }

    log('');
    log(`⏰ Next batch in ${BATCH_INTERVAL / 1000 / 60} minutes...`);
  }, BATCH_INTERVAL);

  // Handle graceful shutdown
  process.on('SIGINT', () => {
    log('');
    log('Received SIGINT. Stopping migration...');
    clearInterval(intervalId);
    process.exit(0);
  });

  process.on('SIGTERM', () => {
    log('');
    log('Received SIGTERM. Stopping migration...');
    clearInterval(intervalId);
    process.exit(0);
  });
}

/**
 * Get X bookmarks from Notion that don't have Summary
 */
async function getItemsWithoutSummary(limit: number): Promise<{ pageId: string; url: string }[]> {
  const items: { pageId: string; url: string }[] = [];

  try {
    const response = await notion.databases.query({
      database_id: config.notion.databaseId!,
      filter: {
        and: [
          {
            property: 'Source',
            select: {
              equals: 'X',
            },
          },
          {
            property: 'Summary',
            rich_text: {
              is_empty: true,
            },
          },
          {
            property: 'URL',
            url: {
              is_not_empty: true,
            },
          },
        ],
      },
      page_size: limit,
    });

    for (const page of response.results) {
      if ('properties' in page) {
        const props = (page as PageObjectResponse).properties;
        let url = '';
        if (props.URL && props.URL.type === 'url') {
          url = props.URL.url || '';
        }
        if (url) {
          items.push({ pageId: page.id, url });
        }
      }
    }
  } catch (error) {
    errLog('GET_ITEMS_WITHOUT_SUMMARY', (error as Error).message);
  }

  return items;
}

/**
 * Count total X bookmarks without Summary
 */
async function countItemsWithoutSummary(): Promise<number> {
  let count = 0;
  let cursor: string | undefined = undefined;

  try {
    do {
      const response = await notion.databases.query({
        database_id: config.notion.databaseId!,
        filter: {
          and: [
            {
              property: 'Source',
              select: {
                equals: 'X',
              },
            },
            {
              property: 'Summary',
              rich_text: {
                is_empty: true,
              },
            },
          ],
        },
        start_cursor: cursor,
        page_size: 100,
      });

      count += response.results.length;
      cursor = response.has_more ? response.next_cursor ?? undefined : undefined;
    } while (cursor);
  } catch (error) {
    errLog('COUNT_ITEMS', (error as Error).message);
  }

  return count;
}

/**
 * Run Grok analysis on a tweet URL
 */
async function runGrokAnalysis(tweetUrl: string): Promise<string | null> {
  // Import dynamically to avoid circular dependency
  const { chromium } = await import('playwright');

  // Get the shared browser context
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();

  // Add cookies if available
  if (config.x.ct0 && config.x.authToken) {
    await context.addCookies([
      {
        name: 'ct0',
        value: config.x.ct0,
        domain: '.x.com',
        path: '/',
        secure: true,
        sameSite: 'Lax',
      },
      {
        name: 'auth_token',
        value: config.x.authToken,
        domain: '.x.com',
        path: '/',
        secure: true,
        httpOnly: true,
        sameSite: 'Lax',
      },
    ]);
  }

  const page = await context.newPage();

  try {
    // Navigate to the tweet
    await page.goto(tweetUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await page.waitForTimeout(3000);

    // Find and click the Grok button
    const grokButton = page.locator('button[aria-label="Grok actions"]').first();
    try {
      await grokButton.waitFor({ timeout: 10000 });
      await grokButton.click();
    } catch {
      log('[Grok] Grok button not found');
      return null;
    }

    // Wait for Grok drawer
    log('[Grok] Waiting for Grok drawer...');
    const grokDrawer = page.locator('[data-testid="GrokDrawer"]');
    try {
      await grokDrawer.waitFor({ timeout: 10000 });
    } catch {
      log('[Grok] Drawer not found');
    }

    // Wait for analysis to complete
    log(`[Grok] Waiting ${config.x.grokWaitTime / 1000}s for analysis...`);
    await page.waitForTimeout(config.x.grokWaitTime);

    // Extract analysis text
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
  } finally {
    await context.close();
    await browser.close();
  }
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

/**
 * Update Notion page with Summary
 */
async function updateNotionWithSummary(pageId: string, summary: string): Promise<void> {
  await notion.pages.update({
    page_id: pageId,
    properties: {
      Summary: {
        rich_text: [
          {
            type: 'text',
            text: {
              content: summary.slice(0, 2000),
            },
          },
        ],
      },
    },
  });
}

function loadProgress(): GrokMigrationProgress {
  if (fs.existsSync(PROGRESS_FILE)) {
    const data = fs.readFileSync(PROGRESS_FILE, 'utf-8');
    return JSON.parse(data);
  }

  return {
    startedAt: new Date().toISOString(),
    lastUpdatedAt: new Date().toISOString(),
    totalAnalyzed: 0,
    totalRemaining: 0,
    status: 'in_progress',
  };
}

function saveProgress(progress: GrokMigrationProgress): void {
  fs.writeFileSync(PROGRESS_FILE, JSON.stringify(progress, null, 2));
  log(`Progress saved to ${PROGRESS_FILE}`);
}

// Run migration
migrate().catch((error) => {
  errLog('MIGRATION', error.message);
  process.exit(1);
});
