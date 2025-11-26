import { validateConfig } from '../utils/config';
import { runCollection } from '../data-collection';
import { runProcessing } from '../data-processing';
import { log } from '../utils/log';

/**
 * Full pipeline test - pnpm run test:full
 * Requires all credentials (Notion, OpenAI, X)
 */
async function fullTest() {
  log('Full pipeline test starting...');

  try {
    validateConfig();
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }

  await runCollection();
  await runProcessing();

  log('Full pipeline test complete');
}

fullTest().catch((error) => {
  console.error('Test error:', error);
  process.exit(1);
});

