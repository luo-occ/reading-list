import { getUnhandledItems, updateReadingItem } from '../shared/notion-repo';
import { ReadingItem } from '../shared/types';
import { log, errLog } from '../utils/log';
import { scrapeUrl } from './scraper';
import { analyzeContent } from './agent';

/**
 * Process a single reading item
 */
async function processItem(item: ReadingItem): Promise<boolean> {
  log(`Processing: ${item.name} (${item.url})`);

  // Step 1: Scrape content
  const content = await scrapeUrl(item.url);
  if (!content) {
    errLog('PROCESS_ITEM', `Failed to scrape: ${item.url}`);
    return false;
  }

  // Step 2: Analyze with AI
  const result = await analyzeContent(content);
  if (!result) {
    errLog('PROCESS_ITEM', `Failed to analyze: ${item.url}`);
    return false;
  }

  // Step 3: Update Notion
  const updated = await updateReadingItem(item.pageId, result);
  if (!updated) {
    errLog('PROCESS_ITEM', `Failed to update: ${item.pageId}`);
    return false;
  }

  log(`Successfully processed: ${item.name}`);
  return true;
}

/**
 * Process all unhandled reading items
 */
export async function processUnhandledItems(): Promise<void> {
  log('Starting to process unhandled items...');

  const items = await getUnhandledItems();
  log(`Found ${items.length} unhandled items`);

  if (items.length === 0) {
    log('No items to process');
    return;
  }

  let successCount = 0;
  let failCount = 0;

  for (const item of items) {
    const success = await processItem(item);
    if (success) {
      successCount++;
    } else {
      failCount++;
    }

    // Add delay between items to avoid rate limiting
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }

  log(`Processing complete. Success: ${successCount}, Failed: ${failCount}`);
}

