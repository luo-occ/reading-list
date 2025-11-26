import OpenAI from 'openai';
import { config } from '../utils/config';
import { ProcessedResult } from '../shared/types';
import { errLog, log } from '../utils/log';
import { ScrapedContent, truncateContent } from './scraper';

const openai = new OpenAI({
  apiKey: config.openai.apiKey,
});

const SYSTEM_PROMPT = `You are an AI assistant that analyzes articles and generates summaries with tags.

Your task:
1. Read the provided article content
2. Generate a concise summary (2-3 sentences, max 500 characters)
3. Select 1-3 relevant tags from the predefined list OR suggest new tags if none fit

Predefined tags (prefer these when applicable):
- Tech
- AI/ML
- Programming
- Business
- Productivity
- Design
- Science
- News
- Tutorial
- Opinion
- Research

Response format (JSON only, no markdown):
{
  "summary": "Your concise summary here",
  "tags": ["Tag1", "Tag2"]
}`;

/**
 * Analyze content using AI and generate summary + tags
 */
export async function analyzeContent(
  content: ScrapedContent
): Promise<ProcessedResult | null> {
  try {
    const truncatedContent = truncateContent(content.content);

    const userPrompt = `Article Title: ${content.title}

Article Content:
${truncatedContent}

Please analyze this article and provide a summary and relevant tags.`;

    log('Calling OpenAI API...');

    const response = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.3,
      max_tokens: 500,
      response_format: { type: 'json_object' },
    });

    const resultText = response.choices[0]?.message?.content;
    if (!resultText) {
      errLog('ANALYZE_CONTENT', 'Empty response from OpenAI');
      return null;
    }

    const result = JSON.parse(resultText) as ProcessedResult;

    // Validate result
    if (!result.summary || !Array.isArray(result.tags)) {
      errLog('ANALYZE_CONTENT', `Invalid response format: ${resultText}`);
      return null;
    }

    log('Analysis complete', { summary: result.summary, tags: result.tags });
    return result;
  } catch (error) {
    errLog('ANALYZE_CONTENT', (error as Error).message);
    return null;
  }
}

