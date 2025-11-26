import { fetchXBookmarks, xBookmarkToReadingItem } from './x-collector';
import { parseChromeBooksmarks, chromeBookmarkToReadingItem, archiveBookmarksFile } from './chrome-collector';
import { writeItemsToNotion } from './notion-writer';
import { NewReadingItem } from '../shared/types';
import { log } from '../utils/log';

/**
 * Collect from X (Twitter) bookmarks
 */
export async function collectFromX(): Promise<number> {
  log('[Data Collection] Collecting from X...');

  const bookmarks = await fetchXBookmarks();
  if (bookmarks.length === 0) {
    return 0;
  }

  const items: NewReadingItem[] = bookmarks.map(xBookmarkToReadingItem);
  return await writeItemsToNotion(items);
}

/**
 * Collect from Chrome bookmarks export
 */
export async function collectFromChrome(): Promise<number> {
  log('[Data Collection] Collecting from Chrome...');

  const bookmarks = await parseChromeBooksmarks();
  if (bookmarks.length === 0) {
    return 0;
  }

  const items: NewReadingItem[] = bookmarks.map(chromeBookmarkToReadingItem);
  const added = await writeItemsToNotion(items);

  // Archive the bookmarks file after processing
  if (added > 0) {
    archiveBookmarksFile();
  }

  return added;
}

/**
 * Run all data collection pipelines
 */
export async function runCollection(): Promise<void> {
  log('[Data Collection] Starting...');

  const xCount = await collectFromX();
  const chromeCount = await collectFromChrome();

  log(`[Data Collection] Complete. X: ${xCount}, Chrome: ${chromeCount}`);
}

