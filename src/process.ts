import { validateConfig } from './utils/config';
import { runProcessing } from './data-processing';
import { log } from './utils/log';

/**
 * Run only data processing - pnpm run process
 */
async function main() {
  log('Running data processing only...');

  try {
    validateConfig();
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }

  await runProcessing();

  log('Processing complete');
}

main().catch((error) => {
  console.error('Error:', error);
  process.exit(1);
});

