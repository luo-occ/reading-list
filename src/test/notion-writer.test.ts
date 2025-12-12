import '../utils/config'; // Load .env and .env.local
import * as fs from 'fs';
import * as path from 'path';
import { config } from '../utils/config';
import { xBookmarkToReadingItem } from '../data-collection/x-collector';
import { writeItemsToNotion } from '../data-collection/notion-writer';
import { XBookmark } from '../shared/types';
import { log } from '../utils/log';

const DATA_DIR = path.join(process.cwd(), 'data');
const BOOKMARKS_FILE = path.join(DATA_DIR, 'x-bookmarks.json');

/**
 * Test writing X bookmarks to Notion - pnpm run test:notion
 * Reads from data/x-bookmarks.json and writes to Notion
 */
async function testNotionWriter() {
  log('Testing Notion writer...');
  log('');

  // Check Notion credentials
  if (!config.notion.token || !config.notion.databaseId) {
    console.error('Error: Set NOTION_TOKEN and NOTION_DATABASE_ID in .env or .env.local');
    process.exit(1);
  }

  // Check if bookmarks file exists
  if (!fs.existsSync(BOOKMARKS_FILE)) {
    console.error(`Error: ${BOOKMARKS_FILE} not found`);
    console.error('Run "pnpm run test:x" first to generate bookmarks');
    process.exit(1);
  }

  // Read bookmarks from file
  const bookmarksJson = fs.readFileSync(BOOKMARKS_FILE, 'utf-8');
  const bookmarks: XBookmark[] = JSON.parse(bookmarksJson);

  log(`Found ${bookmarks.length} bookmarks in ${BOOKMARKS_FILE}`);
  log('');

  if (bookmarks.length === 0) {
    log('No bookmarks to write');
    return;
  }

  // Convert to NewReadingItem format
  const items = bookmarks.map(xBookmarkToReadingItem);

  // Preview items
  log('Items to write:');
  items.forEach((item, i) => {
    log(`${i + 1}. ${item.url}`);
    if (item.summary) {
      log(`   Summary: ${item.summary.slice(0, 80)}...`);
    }
  });
  log('');

  // Write to Notion
  log('Writing to Notion...');
  const addedCount = await writeItemsToNotion(items);

  log('');
  log(`Test complete! Added ${addedCount} items to Notion`);
}

testNotionWriter().catch((error) => {
  console.error('Test failed:', error);
  process.exit(1);
});

