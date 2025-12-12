import { createReadingItem, urlExists } from '../shared/notion-repo';
import { NewReadingItem } from '../shared/types';
import { log } from '../utils/log';

/**
 * Write new items to Notion, skipping duplicates (checked by URL)
 */
export async function writeItemsToNotion(items: NewReadingItem[]): Promise<number> {
  log(`[Notion Writer] Processing ${items.length} items...`);

  let addedCount = 0;
  let skippedCount = 0;

  for (const item of items) {
    // Check if URL already exists
    const exists = await urlExists(item.url);
    if (exists) {
      skippedCount++;
      continue;
    }

    // Create new item
    const pageId = await createReadingItem(item);
    if (pageId) {
      addedCount++;
    }

    // Rate limiting delay
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  log(`[Notion Writer] Added: ${addedCount}, Skipped (duplicates): ${skippedCount}`);
  return addedCount;
}
