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
  openai: {
    apiKey: process.env.OPENAI_API_KEY,
  },
  x: {
    username: process.env.X_USERNAME,
    password: process.env.X_PASSWORD,
    authToken: process.env.X_AUTH_TOKEN, // ct0 cookie value
  },
  schedule: process.env.CRON_SCHEDULE || '0 * * * *',
  webhookPort: parseInt(process.env.WEBHOOK_PORT || '3000', 10),
};

// Validate required config
export function validateConfig() {
  const missing: string[] = [];
  if (!config.notion.token) missing.push('NOTION_TOKEN');
  if (!config.notion.databaseId) missing.push('NOTION_DATABASE_ID');
  if (!config.openai.apiKey) missing.push('OPENAI_API_KEY');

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
