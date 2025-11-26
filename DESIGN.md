# Design Document: CC Reading List Automation

## 1. Overview

This project automates the management of a personal reading list in Notion. It consists of two main pipelines:

1. **Data Collection**: Collect bookmarks/saved items from external sources (X/Twitter, Chrome) and store them in Notion.
2. **Data Processing**: Analyze unprocessed items using AI to generate summaries and tags.

The system runs as a containerized service (Docker), leveraging Notion API, external platform APIs, and an LLM provider (OpenAI).

## 2. Architecture

### 2.1 System Components

#### Part 1: Data Collection

- **X (Twitter) Collector**: Fetches bookmarked tweets via X API.
- **Chrome Collector**: Receives bookmarks via webhook/extension or reads exported data.
- **Notion Writer**: Creates new pages in the Reading List database.

#### Part 2: Data Processing

- **Scheduler**: Periodically polls Notion for unprocessed items.
- **Content Scraper**: Fetches and extracts readable text from URLs.
- **AI Agent**: Generates summaries and suggests tags.
- **Notion Updater**: Writes results back to Notion.

### 2.2 Data Flow

```
┌─────────────────────────────────────────────────────────────────┐
│                     DATA COLLECTION                              │
├─────────────────────────────────────────────────────────────────┤
│  X Bookmarks ──┐                                                │
│                ├──► Notion Writer ──► Reading List Database     │
│  Chrome ───────┘                                                │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                     DATA PROCESSING                              │
├─────────────────────────────────────────────────────────────────┤
│  Notion Reader ──► Scraper ──► AI Agent ──► Notion Updater      │
│  (unhandled)       (URL→Text)  (Summary)    (write results)     │
└─────────────────────────────────────────────────────────────────┘
```

## 3. Technical Stack

- **Language**: TypeScript / Node.js
- **Notion API**: `@notionhq/client`
- **X Scraping**: `playwright` (browser automation for bookmarks)
- **AI/LLM**: `openai` (GPT-4o-mini)
- **Content Scraping**: `@mozilla/readability` + `jsdom`
- **Scheduling**: `node-cron`
- **Web Server**: `express` (for webhook endpoints)
- **Deployment**: Docker (Playwright image)

## 4. Database Schema (Notion)

| Property     | Type         | Description                |
| ------------ | ------------ | -------------------------- |
| Name         | Title        | Article/tweet title        |
| URL          | URL          | Source link                |
| Source       | Select       | Origin (X, Chrome, Manual) |
| Multi-select | Multi-select | Tags                       |
| Read         | Checkbox     | Manual read status         |
| Summary      | Rich Text    | AI-generated summary       |
| AI handled   | Checkbox     | Processing status flag     |
| Created      | Date         | When item was collected    |

## 5. Configuration

Environment variables:

```bash
# Notion
NOTION_TOKEN=secret_...
NOTION_DATABASE_ID=...

# OpenAI
OPENAI_API_KEY=sk-...

# X (Twitter) - Playwright scraping
X_USERNAME=your_username
X_PASSWORD=your_password
X_AUTH_TOKEN=ct0_cookie_value  # Optional: use existing auth cookie

# Scheduling
CRON_SCHEDULE=0 * * * *

# Webhook (optional)
WEBHOOK_PORT=3000
```

## 6. Directory Structure

```
cc-reading-list/
├── src/
│   ├── data-collection/          # Part 1: Collect & Store
│   │   ├── x-collector.ts        # X/Twitter bookmarks fetcher
│   │   ├── chrome-collector.ts   # Chrome bookmarks handler
│   │   ├── notion-writer.ts      # Write new items to Notion
│   │   └── index.ts              # Collection entry point
│   │
│   ├── data-processing/          # Part 2: Analyze & Tag
│   │   ├── scraper.ts            # URL content extraction
│   │   ├── agent.ts              # AI analysis (summary + tags)
│   │   ├── processor.ts          # Main processing logic
│   │   └── index.ts              # Processing entry point
│   │
│   ├── shared/                   # Shared modules
│   │   ├── notion-client.ts      # Notion API client
│   │   ├── notion-repo.ts        # Database operations
│   │   └── types.ts              # TypeScript interfaces
│   │
│   ├── utils/
│   │   ├── config.ts             # Environment config
│   │   └── log.ts                # Logging utilities
│   │
│   ├── index.ts                  # Main entry (runs both pipelines)
│   └── local-test.ts             # Local testing script
│
├── dist/                         # Compiled JavaScript
├── Dockerfile
├── docker-compose.yml
├── docker-compose.dev.yml
├── package.json
├── tsconfig.json
├── README.md
└── DESIGN.md
```

## 7. Collection Details

### 7.1 X (Twitter) Bookmarks - Playwright Scraping

Since X API Pro is required for bookmark access, we use Playwright browser automation:

- **Method**: Headless browser scrapes `x.com/i/bookmarks`
- **Auth**: Login with credentials or use existing auth cookie (`ct0`)
- **Data Extracted**: Tweet text, author, URL, timestamp
- **Storage**: Browser context saved for session persistence
- **Rate Limiting**: Built-in delays to avoid detection

**Setup**:

1. Set `X_USERNAME` and `X_PASSWORD` in `.env`
2. Or export `ct0` cookie from browser and set `X_AUTH_TOKEN`
3. Run `pnpm run collect` - first run will prompt for 2FA if needed

### 7.2 Chrome Collection Options

**Option A: Manual Export**

- Export bookmarks as HTML/JSON, place in `data/` folder
- Collector parses and imports on schedule

**Option B: Browser Extension + Webhook**

- Simple extension sends bookmark events to webhook endpoint
- Server receives and writes to Notion in real-time

## 8. Deployment

Refer to `cc-notion` patterns:

- Multi-stage Dockerfile
- `docker-compose.yml` for service definition
- Optional Cloudflare tunnel for webhook exposure
