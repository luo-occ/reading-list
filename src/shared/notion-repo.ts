import { notion } from './notion-client';
import { config } from '../utils/config';
import { ReadingItem, ProcessedResult, NewReadingItem } from './types';
import { errLog, log } from '../utils/log';
import { PageObjectResponse, QueryDatabaseResponse } from '@notionhq/client/build/src/api-endpoints';

/**
 * Fetch all unhandled reading items from the database
 */
export async function getUnhandledItems(): Promise<ReadingItem[]> {
  try {
    const response: QueryDatabaseResponse = await notion.databases.query({
      database_id: config.notion.databaseId!,
      filter: {
        and: [
          {
            property: 'AI handled',
            checkbox: {
              equals: false,
            },
          },
          {
            property: 'URL',
            url: {
              is_not_empty: true,
            },
          },
        ],
      },
    });

    return response.results
      .filter((page): page is PageObjectResponse => 'properties' in page)
      .map(parsePageToReadingItem);
  } catch (error) {
    errLog('GET_UNHANDLED_ITEMS', (error as Error).message);
    return [];
  }
}

/**
 * Check if a URL already exists in the database
 */
export async function urlExists(url: string): Promise<boolean> {
  try {
    const response = await notion.databases.query({
      database_id: config.notion.databaseId!,
      filter: {
        property: 'URL',
        url: {
          equals: url,
        },
      },
    });
    return response.results.length > 0;
  } catch (error) {
    errLog('URL_EXISTS_CHECK', (error as Error).message);
    return false;
  }
}

/**
 * Create a new reading item in Notion with page content blocks
 */
export async function createReadingItem(item: NewReadingItem): Promise<string | null> {
  try {
    // Build page properties
    const properties: Record<string, any> = {
      URL: {
        url: item.url,
      },
      Source: {
        select: {
          name: item.source,
        },
      },
    };

    // Add Content if provided (e.g., tweet text for X bookmarks)
    if (item.content) {
      properties.Content = {
        rich_text: [
          {
            type: 'text',
            text: {
              content: item.content.slice(0, 2000), // Notion rich_text limit
            },
          },
        ],
      };
    }

    // Add summary if provided
    if (item.summary) {
      properties.Summary = {
        rich_text: [
          {
            type: 'text',
            text: {
              content: item.summary.slice(0, 2000),
            },
          },
        ],
      };
    }

    // Build page content blocks
    const children: any[] = [];

    // Add URL embed block
    children.push({
      object: 'block',
      type: 'embed',
      embed: {
        url: item.url,
      },
    });

    // Add extra data as JSON code block if provided
    if (item.extra) {
      children.push({
        object: 'block',
        type: 'code',
        code: {
          rich_text: [
            {
              type: 'text',
              text: {
                content: JSON.stringify(item.extra, null, 2),
              },
            },
          ],
          language: 'json',
        },
      });
    }

    // Create the page with blocks
    const response = await notion.pages.create({
      parent: { database_id: config.notion.databaseId! },
      properties,
      children,
    });

    log(`Created new item: ${item.url}`);
    return response.id;
  } catch (error) {
    errLog('CREATE_READING_ITEM', (error as Error).message);
    return null;
  }
}

/**
 * Parse Notion page response to ReadingItem
 */
function parsePageToReadingItem(page: PageObjectResponse): ReadingItem {
  const props = page.properties;

  // Extract title
  let name = '';
  if (props.Name && props.Name.type === 'title') {
    name = props.Name.title.map((t) => t.plain_text).join('');
  }

  // Extract URL
  let url = '';
  if (props.URL && props.URL.type === 'url') {
    url = props.URL.url || '';
  }

  // Extract Source
  let source = 'Manual';
  if (props.Source && props.Source.type === 'select' && props.Source.select) {
    source = props.Source.select.name;
  }

  // Extract tags (Multi-select)
  let tags: string[] = [];
  if (props['Multi-select'] && props['Multi-select'].type === 'multi_select') {
    tags = props['Multi-select'].multi_select.map((t) => t.name);
  }

  // Extract Read checkbox
  let read = false;
  if (props.Read && props.Read.type === 'checkbox') {
    read = props.Read.checkbox;
  }

  // Extract Summary
  let summary = '';
  if (props.Summary && props.Summary.type === 'rich_text') {
    summary = props.Summary.rich_text.map((t) => t.plain_text).join('');
  }

  // Extract AI handled
  let aiHandled = false;
  if (props['AI handled'] && props['AI handled'].type === 'checkbox') {
    aiHandled = props['AI handled'].checkbox;
  }

  // Extract created time
  const created = page.created_time;

  return {
    pageId: page.id,
    name,
    url,
    source,
    tags,
    read,
    summary,
    aiHandled,
    created,
  };
}

/**
 * Update a reading item with AI-generated summary and tags
 */
export async function updateReadingItem(pageId: string, result: ProcessedResult): Promise<boolean> {
  try {
    await notion.pages.update({
      page_id: pageId,
      properties: {
        Summary: {
          rich_text: [
            {
              type: 'text',
              text: {
                content: result.summary.slice(0, 2000),
              },
            },
          ],
        },
        'Multi-select': {
          multi_select: result.tags.map((tag) => ({ name: tag })),
        },
        'AI handled': {
          checkbox: true,
        },
      },
    });
    log(`Updated page: ${pageId}`);
    return true;
  } catch (error) {
    errLog('UPDATE_READING_ITEM', `${pageId}: ${(error as Error).message}`);
    return false;
  }
}
