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
  name: string;
  url: string;
  source: 'X' | 'Chrome' | 'Manual';
}

// X (Twitter) bookmark structure
export interface XBookmark {
  id: string;
  text: string;
  url: string;
  authorName: string;
  authorUsername: string;
  createdAt: string;
}

// Chrome bookmark structure
export interface ChromeBookmark {
  name: string;
  url: string;
  dateAdded?: number;
}

