import { Client } from '@notionhq/client';
import { config } from '../utils/config';

export const notion = new Client({
  auth: config.notion.token,
});

