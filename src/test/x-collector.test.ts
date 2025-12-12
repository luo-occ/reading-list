import '../utils/config'; // Load .env and .env.local
import * as fs from 'fs';
import * as path from 'path';
import { config } from '../utils/config';
import { fetchXBookmarks } from '../data-collection/x-collector';
import { log } from '../utils/log';

const DATA_DIR = path.join(process.cwd(), 'data');
const OUTPUT_FILE = path.join(DATA_DIR, 'x-bookmarks.json');

/**
 * Test X bookmarks scraping - pnpm run test:x
 * Only requires X credentials, no Notion/OpenAI needed
 */
async function testXCollection() {
  log('Testing X bookmarks collection...');
  log('This will open a browser and scrape your X bookmarks.');
  log('');

  // Check X credentials
  const { username, password, ct0, authToken } = config.x;
  const hasCookieAuth = ct0 && authToken;
  const hasPasswordAuth = username && password;

  if (!hasCookieAuth && !hasPasswordAuth) {
    console.error('Error: Set X credentials in .env or .env.local');
    console.error('');
    console.error('Option 1 - Cookie auth (get from browser DevTools):');
    console.error('  X_CT0=your_ct0_cookie');
    console.error('  X_AUTH_TOKEN=your_auth_token_cookie');
    console.error('');
    console.error('Option 2 - Password auth:');
    console.error('  X_USERNAME=your_twitter_username');
    console.error('  X_PASSWORD=your_twitter_password');
    process.exit(1);
  }

  log(`Using credentials: ${hasCookieAuth ? 'cookies' : `username=${username}`}`);
  log(`Max bookmarks: ${config.x.maxBookmarks > 0 ? config.x.maxBookmarks : 'unlimited'}`);
  log(`Grok analysis: ${config.x.enableGrok ? `enabled (max ${config.x.grokMaxBookmarks})` : 'disabled'}`);
  log('');

  try {
    const bookmarks = await fetchXBookmarks();

    log('');
    log('=== Results ===');
    log(`Total bookmarks found: ${bookmarks.length}`);
    log('');

    if (bookmarks.length > 0) {
      // Save to JSON file
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      fs.writeFileSync(OUTPUT_FILE, JSON.stringify(bookmarks, null, 2));
      log(`Saved to: ${OUTPUT_FILE}`);
      log('');

      // Show preview
      log('First 5 bookmarks:');
      bookmarks.slice(0, 5).forEach((b, i) => {
        log(`${i + 1}. @${b.authorUsername}: ${b.text.slice(0, 80)}...`);
        log(`   URL: ${b.url}`);
        if (b.mediaUrls.length > 0) {
          log(`   Media: ${b.mediaUrls.length} item(s)`);
          b.mediaUrls.forEach((url, j) => log(`     [${j + 1}] ${url.slice(0, 60)}...`));
        }
        if (b.quotedTweet) {
          log(`   Quoted: @${b.quotedTweet.authorUsername}: ${b.quotedTweet.text.slice(0, 50)}...`);
        }
        if (b.grokAnalysis) {
          log(`   Grok: ${b.grokAnalysis.slice(0, 100)}...`);
        }
        log('');
      });
    }

    log('Test complete!');
  } catch (error) {
    console.error('Test failed:', (error as Error).message);
    process.exit(1);
  }
}

testXCollection();
