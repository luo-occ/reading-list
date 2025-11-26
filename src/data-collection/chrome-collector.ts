import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';
import { ChromeBookmark, NewReadingItem } from '../shared/types';
import { errLog, log } from '../utils/log';

const DATA_DIR = path.join(process.cwd(), 'data');
const BOOKMARKS_FILE = path.join(DATA_DIR, 'bookmarks.html');

/**
 * Parse Chrome bookmarks from exported HTML file
 * Export from Chrome: Bookmarks Manager > ... > Export bookmarks
 */
export async function parseChromeBooksmarks(): Promise<ChromeBookmark[]> {
  try {
    if (!fs.existsSync(BOOKMARKS_FILE)) {
      log('[Chrome Collector] No bookmarks.html file found in data/ folder');
      return [];
    }

    log('[Chrome Collector] Parsing bookmarks.html...');

    const html = fs.readFileSync(BOOKMARKS_FILE, 'utf-8');
    const dom = new JSDOM(html);
    const document = dom.window.document;

    const bookmarks: ChromeBookmark[] = [];
    const links = document.querySelectorAll('a');

    links.forEach((link) => {
      const url = link.getAttribute('href');
      const name = link.textContent || '';
      const addDate = link.getAttribute('add_date');

      if (url && url.startsWith('http')) {
        bookmarks.push({
          name: name.trim(),
          url,
          dateAdded: addDate ? parseInt(addDate, 10) * 1000 : undefined,
        });
      }
    });

    log(`[Chrome Collector] Parsed ${bookmarks.length} bookmarks`);
    return bookmarks;
  } catch (error) {
    errLog('CHROME_COLLECTOR', (error as Error).message);
    return [];
  }
}

/**
 * Parse Chrome bookmarks from JSON format
 * Can be obtained from Chrome's Bookmarks file directly
 */
export async function parseChromeBookmarksJson(jsonPath?: string): Promise<ChromeBookmark[]> {
  const filePath = jsonPath || path.join(DATA_DIR, 'bookmarks.json');

  try {
    if (!fs.existsSync(filePath)) {
      log('[Chrome Collector] No bookmarks.json file found');
      return [];
    }

    log('[Chrome Collector] Parsing bookmarks.json...');

    const content = fs.readFileSync(filePath, 'utf-8');
    const data = JSON.parse(content);

    const bookmarks: ChromeBookmark[] = [];

    // Recursive function to extract bookmarks from Chrome's nested structure
    function extractBookmarks(node: any) {
      if (node.type === 'url') {
        bookmarks.push({
          name: node.name,
          url: node.url,
          dateAdded: node.date_added ? parseInt(node.date_added, 10) / 1000 : undefined,
        });
      }
      if (node.children) {
        node.children.forEach(extractBookmarks);
      }
    }

    // Chrome bookmarks have roots: bookmark_bar, other, synced
    if (data.roots) {
      Object.values(data.roots).forEach((root: any) => {
        if (root && typeof root === 'object') {
          extractBookmarks(root);
        }
      });
    }

    log(`[Chrome Collector] Parsed ${bookmarks.length} bookmarks`);
    return bookmarks;
  } catch (error) {
    errLog('CHROME_COLLECTOR_JSON', (error as Error).message);
    return [];
  }
}

/**
 * Convert Chrome bookmark to NewReadingItem format
 */
export function chromeBookmarkToReadingItem(bookmark: ChromeBookmark): NewReadingItem {
  return {
    name: bookmark.name || bookmark.url,
    url: bookmark.url,
    source: 'Chrome',
  };
}

/**
 * Archive processed bookmarks file
 */
export function archiveBookmarksFile(): void {
  try {
    if (fs.existsSync(BOOKMARKS_FILE)) {
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const archivePath = path.join(DATA_DIR, `bookmarks_${timestamp}.html`);
      fs.renameSync(BOOKMARKS_FILE, archivePath);
      log(`[Chrome Collector] Archived bookmarks to ${archivePath}`);
    }
  } catch (error) {
    errLog('ARCHIVE_BOOKMARKS', (error as Error).message);
  }
}

