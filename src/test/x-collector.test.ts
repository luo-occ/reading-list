import '../utils/config'; // Load .env and .env.local
import { config } from '../utils/config';
import { fetchXBookmarks } from '../data-collection/x-collector';
import { log } from '../utils/log';

/**
 * Test X bookmarks scraping - pnpm run test:x
 * Only requires X credentials, no Notion/OpenAI needed
 */
async function testXCollection() {
  log('Testing X bookmarks collection...');
  log('This will open a browser and scrape your X bookmarks.');
  log('');

  // Check X credentials
  const { username, authToken } = config.x;

  if (!username && !authToken) {
    console.error('Error: Set X_USERNAME/X_PASSWORD or X_AUTH_TOKEN in .env or .env.local');
    console.error('');
    console.error('Example .env.local:');
    console.error('  X_USERNAME=your_twitter_username');
    console.error('  X_PASSWORD=your_twitter_password');
    console.error('');
    console.error('Or use auth cookie:');
    console.error('  X_AUTH_TOKEN=ct0_cookie_value');
    process.exit(1);
  }

  log(`Using credentials: ${username ? `username=${username}` : 'auth token'}`);
  log('');

  try {
    const bookmarks = await fetchXBookmarks();

    log('');
    log('=== Results ===');
    log(`Total bookmarks found: ${bookmarks.length}`);
    log('');

    if (bookmarks.length > 0) {
      log('First 5 bookmarks:');
      bookmarks.slice(0, 5).forEach((b, i) => {
        log(`${i + 1}. @${b.authorUsername}: ${b.text.slice(0, 80)}...`);
        log(`   URL: ${b.url}`);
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

