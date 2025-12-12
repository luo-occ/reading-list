/**
 * Sync Mode: Incremental sync of new X bookmarks to Notion
 *
 * Fetches recent bookmarks (up to 20 due to Grok rate limit),
 * checks for duplicates, runs Grok analysis, and writes new items to Notion.
 *
 * Schedule: Run every 2 hours (Grok limit: 20 requests per 2 hours)
 */

import { config, validateCollectionConfig } from './utils/config';
import { log, errLog } from './utils/log';
import { fetchXBookmarks, xBookmarkToReadingItem } from './data-collection/x-collector';
import { writeItemsToNotion } from './data-collection/notion-writer';
import { NewReadingItem } from './shared/types';

async function sync() {
  log('='.repeat(60));
  log('SYNC MODE: Incremental sync of new X bookmarks');
  log('='.repeat(60));
  log('');
  log('⚠️  Grok rate limit: 20 requests per 2 hours');
  log('⚠️  Schedule this to run every 2 hours for best results');
  log('');

  // Validate config
  validateCollectionConfig();

  // Warn if fetching more than Grok limit
  const maxBookmarks = config.x.maxBookmarks;
  if (config.x.enableGrok && maxBookmarks > 20) {
    log(`⚠️  Warning: X_MAX_BOOKMARKS (${maxBookmarks}) exceeds Grok limit (20)`);
    log(`   Only first 20 will be analyzed with Grok`);
  }

  log(`Max bookmarks to fetch: ${maxBookmarks}`);
  log(`Grok analysis enabled: ${config.x.enableGrok}`);
  if (config.x.enableGrok) {
    log(`Grok max bookmarks: ${Math.min(config.x.grokMaxBookmarks, 20)}`);
  }

  try {
    // Fetch recent bookmarks
    log('');
    log('Fetching recent bookmarks from X...');
    const bookmarks = await fetchXBookmarks();

    if (bookmarks.length === 0) {
      log('No bookmarks fetched.');
      return;
    }

    log(`Fetched ${bookmarks.length} bookmarks`);

    // Convert to reading items
    const readingItems: NewReadingItem[] = bookmarks.map(xBookmarkToReadingItem);

    // Write to Notion (deduplication handled by writeItemsToNotion)
    log('');
    log('Writing to Notion (duplicates will be skipped)...');
    const addedCount = await writeItemsToNotion(readingItems);

    log('');
    log('='.repeat(60));
    log('✅ SYNC COMPLETED');
    log('='.repeat(60));
    log(`Bookmarks fetched: ${bookmarks.length}`);
    log(`New items added to Notion: ${addedCount}`);
    log(`Duplicates skipped: ${bookmarks.length - addedCount}`);
  } catch (error) {
    errLog('SYNC', (error as Error).message);
    throw error;
  }
}

// Run sync
sync().catch((error) => {
  errLog('SYNC', error.message);
  process.exit(1);
});

