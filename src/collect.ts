import { validateCollectionConfig } from './utils/config';
import { runCollection } from './data-collection';
import { log } from './utils/log';

/**
 * Run only data collection - pnpm run collect
 */
async function main() {
  log('Running data collection only...');

  try {
    validateCollectionConfig();
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }

  await runCollection();

  log('Collection complete');
}

main().catch((error) => {
  console.error('Error:', error);
  process.exit(1);
});

