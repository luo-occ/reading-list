import cron from 'node-cron';
import { config, validateConfig } from './utils/config';
import { runCollection } from './data-collection';
import { runProcessing } from './data-processing';
import { log } from './utils/log';

async function main() {
  log('CC Reading List - Starting...');

  // Validate configuration
  try {
    validateConfig();
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }

  log(`Schedule: ${config.schedule}`);

  // Run immediately on startup
  log('Running initial collection and processing...');
  await runCollection();
  await runProcessing();

  // Schedule periodic runs
  cron.schedule(config.schedule, async () => {
    log('Scheduled run triggered');
    await runCollection();
    await runProcessing();
  });

  log('Scheduler started. Waiting for next scheduled run...');
}

main().catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});
