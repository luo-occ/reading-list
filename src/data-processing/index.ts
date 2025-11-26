import { processUnhandledItems } from './processor';
import { log } from '../utils/log';

/**
 * Run data processing pipeline
 */
export async function runProcessing(): Promise<void> {
  log('[Data Processing] Starting...');
  await processUnhandledItems();
  log('[Data Processing] Complete');
}

