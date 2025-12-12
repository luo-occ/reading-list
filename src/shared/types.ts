// Reading item from Notion database
export interface ReadingItem {
  pageId: string;
  name: string;
  url: string;
  source: string;
  tags: string[];
  read: boolean;
  summary: string;
  aiHandled: boolean;
  created: string;
}

// Result from AI analysis
export interface ProcessedResult {
  summary: string;
  tags: string[];
}

// New item to be added to Notion
export interface NewReadingItem {
  url: string;
  source: 'X' | 'Chrome' | 'Manual';
  name?: string;
  content?: string;
  summary?: string;
  extra?: object;
}

// X (Twitter) bookmark structure
export interface XBookmark {
  id: string;
  text: string;
  url: string;
  authorName: string;
  authorUsername: string;
  createdAt: string;
  mediaUrls: string[]; // Images/videos attached to tweet
  quotedTweet: QuotedTweet | null; // Quoted tweet if exists
  grokAnalysis: string | undefined; // Grok AI analysis result
}

// Quoted tweet structure
export interface QuotedTweet {
  text: string;
  authorUsername: string;
  url: string;
}

// Chrome bookmark structure
export interface ChromeBookmark {
  name: string;
  url: string;
  dateAdded?: number;
}

// Migration progress tracking
export interface MigrationProgress {
  startedAt: string;
  lastUpdatedAt: string;
  totalProcessed: number;
  totalWrittenToNotion: number;
  lastProcessedId: string | null;
  batches: BatchInfo[];
  status: 'in_progress' | 'completed' | 'failed';
  error?: string;
}

export interface BatchInfo {
  batchNumber: number;
  processedCount: number;
  writtenCount: number;
  startTime: string;
  endTime: string;
  lastTweetId: string;
}
