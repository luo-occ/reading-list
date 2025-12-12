import OpenAI from 'openai';
import { config } from '../utils/config';
import { ProcessedResult } from '../shared/types';
import { errLog, log } from '../utils/log';
import { ScrapedContent, truncateContent } from './scraper';

// Initialize LLM client (supports Qwen via DashScope or OpenAI)
const llm = new OpenAI({
  apiKey: config.llm.apiKey,
  baseURL: config.llm.baseUrl,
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
export async function analyzeContent(content: ScrapedContent): Promise<ProcessedResult | null> {
  try {
    const truncatedContent = truncateContent(content.content);

    const userPrompt = `Article Title: ${content.title}

Article Content:
${truncatedContent}

Please analyze this article and provide a summary and relevant tags.`;

    log(`Calling ${config.llm.provider} API (${config.llm.model})...`);

    const response = await llm.chat.completions.create({
      model: config.llm.model,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.3,
      max_tokens: 500,
    });

    const resultText = response.choices[0]?.message?.content;
    if (!resultText) {
      errLog('ANALYZE_CONTENT', 'Empty response from LLM');
      return null;
    }

    // Extract JSON from response (Qwen might wrap in markdown code blocks)
    const jsonMatch = resultText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      errLog('ANALYZE_CONTENT', `No JSON found in response: ${resultText}`);
      return null;
    }

    const result = JSON.parse(jsonMatch[0]) as ProcessedResult;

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
