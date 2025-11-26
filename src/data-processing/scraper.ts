import axios from 'axios';
import { JSDOM } from 'jsdom';
import { Readability } from '@mozilla/readability';
import { errLog, log } from '../utils/log';

export interface ScrapedContent {
  title: string;
  content: string;
  excerpt: string;
}

/**
 * Fetch and extract readable content from a URL
 */
export async function scrapeUrl(url: string): Promise<ScrapedContent | null> {
  try {
    log(`Scraping URL: ${url}`);

    const response = await axios.get(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept:
          'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
      },
      timeout: 30000,
      maxRedirects: 5,
    });

    const html = response.data;
    const dom = new JSDOM(html, { url });
    const reader = new Readability(dom.window.document);
    const article = reader.parse();

    if (!article) {
      log(`Could not parse article from: ${url}`);
      return null;
    }

    return {
      title: article.title || '',
      content: article.textContent || '',
      excerpt: article.excerpt || '',
    };
  } catch (error) {
    errLog('SCRAPE_URL', `${url}: ${(error as Error).message}`);
    return null;
  }
}

/**
 * Truncate content to fit within token limits
 * Rough estimate: 1 token ≈ 4 characters
 */
export function truncateContent(content: string, maxTokens: number = 8000): string {
  const maxChars = maxTokens * 4;
  if (content.length <= maxChars) {
    return content;
  }
  return content.slice(0, maxChars) + '... [truncated]';
}

