import * as dotenv from 'dotenv';
import * as path from 'path';

// Load .env files in order (later files override earlier)
dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '.env.local'), override: true });

export const config = {
  notion: {
    token: process.env.NOTION_TOKEN,
    databaseId: process.env.NOTION_DATABASE_ID,
  },
  llm: {
    provider: process.env.LLM_PROVIDER || 'qwen', // 'qwen' or 'openai'
    apiKey: process.env.LLM_API_KEY || process.env.DASHSCOPE_API_KEY || process.env.OPENAI_API_KEY,
    baseUrl: process.env.LLM_BASE_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: process.env.LLM_MODEL || 'qwen-plus', // qwen-turbo, qwen-plus, qwen-max, gpt-4o-mini, etc.
  },
  // Legacy OpenAI config (for backward compatibility)
  openai: {
    apiKey: process.env.OPENAI_API_KEY,
  },
  x: {
    username: process.env.X_USERNAME,
    password: process.env.X_PASSWORD,
    // Cookie-based auth (both required for cookie auth)
    ct0: process.env.X_CT0, // ct0 cookie
    authToken: process.env.X_AUTH_TOKEN, // auth_token cookie
    // Fetch settings
    maxBookmarks: parseInt(process.env.X_MAX_BOOKMARKS || '20', 10), // 0 = fetch all, max 20 for Grok
    // Grok analysis (rate limit: 20 requests per 2 hours)
    enableGrok: process.env.ENABLE_GROK_ANALYSIS === 'true',
    grokMaxBookmarks: parseInt(process.env.GROK_MAX_BOOKMARKS || '20', 10),
    grokWaitTime: parseInt(process.env.GROK_WAIT_TIME || '20000', 10), // ms
  },
  migration: {
    batchSize: parseInt(process.env.MIGRATION_BATCH_SIZE || '20', 10),
    batchDelay: parseInt(process.env.MIGRATION_BATCH_DELAY || '5000', 10), // ms between batches
  },
  schedule: process.env.CRON_SCHEDULE || '0 * * * *',
  webhookPort: parseInt(process.env.WEBHOOK_PORT || '3000', 10),
};

// Validate required config
export function validateConfig() {
  const missing: string[] = [];
  if (!config.notion.token) missing.push('NOTION_TOKEN');
  if (!config.notion.databaseId) missing.push('NOTION_DATABASE_ID');
  if (!config.llm.apiKey) missing.push('LLM_API_KEY (or DASHSCOPE_API_KEY or OPENAI_API_KEY)');

  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }
}

// Validate collection config (less strict - X is optional)
export function validateCollectionConfig() {
  const missing: string[] = [];
  if (!config.notion.token) missing.push('NOTION_TOKEN');
  if (!config.notion.databaseId) missing.push('NOTION_DATABASE_ID');

  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }
}
