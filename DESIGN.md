# Design Document: CC Reading List Automation

## 1. Overview

This project automates the management of a personal reading list in Notion. It consists of two main pipelines:

1. **Data Collection**: Collect bookmarks/saved items from external sources (X/Twitter, Chrome) and store them in Notion.
2. **Data Processing**: Analyze unprocessed items using AI to generate summaries and tags.

The system runs as a containerized service (Docker), leveraging Notion API, Playwright for scraping, and an LLM provider (OpenAI).

## 2. Architecture

### 2.1 System Components

#### Part 1: Data Collection

- **X (Twitter) Collector**: Scrapes bookmarked tweets using Playwright browser automation.
- **Grok Analysis**: Optional AI analysis of tweets using X's built-in Grok feature.
- **Chrome Collector**: Reads exported bookmark files.
- **Notion Writer**: Creates new pages in the Reading List database.

#### Part 2: Data Processing

- **Scheduler**: Periodically polls Notion for unprocessed items.
- **Content Scraper**: Fetches and extracts readable text from URLs.
- **AI Agent**: Generates summaries and suggests tags using OpenAI.
- **Notion Updater**: Writes results back to Notion.

### 2.2 Data Flow

```
┌─────────────────────────────────────────────────────────────────┐
│                     DATA COLLECTION                              │
├─────────────────────────────────────────────────────────────────┤
│  X Bookmarks ──┬──► Grok Analysis (optional)                    │
│                │                                                │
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

## 3. Collection Modes

The data collection supports two distinct scenarios:

### 3.1 Migration Mode (One-time bulk import)

**Purpose**: Import all existing bookmarks (~300+) to Notion for the first time.

**Grok Rate Limit**: 20 requests per 2 hours

**Strategy**:

1. **Process one batch of 20 bookmarks** per run
2. For each batch:
   - Scrape 20 bookmarks from X (starting after last processed)
   - Run Grok analysis on each
   - Save batch to JSON (append to file)
   - Write batch to Notion
   - Save checkpoint and exit
3. **Wait 2 hours** before running next batch (use cron or manual)
4. **Resume from checkpoint** on next run

**Command**: `pnpm run migrate`

**Config**:

```bash
MIGRATION_BATCH_SIZE=20        # Bookmarks per batch (matches Grok limit)
ENABLE_GROK_ANALYSIS=true      # Enable Grok (better quality)
```

**Flow**:

```
┌─────────────────────────────────────────────────────────────┐
│                    MIGRATION (per run)                       │
├─────────────────────────────────────────────────────────────┤
│  ┌──────────────────────────────────────────────────────┐   │
│  │  Batch N (20 bookmarks)                              │   │
│  │  ┌─────────┐  ┌─────────┐  ┌─────────┐  ┌─────────┐  │   │
│  │  │ Scrape  │─►│  Grok   │─►│  Save   │─►│ Write   │  │   │
│  │  │   20    │  │ Analyze │  │  JSON   │  │ Notion  │  │   │
│  │  └─────────┘  └─────────┘  └─────────┘  └─────────┘  │   │
│  └──────────────────────────────────────────────────────┘   │
│                          │                                   │
│                          ▼                                   │
│                   Save Checkpoint                            │
│                          │                                   │
│                          ▼                                   │
│                   Exit (wait 2h)                             │
└─────────────────────────────────────────────────────────────┘

Timeline for 300 bookmarks:
  Run 1 (0h):   Batch 1  → 20 bookmarks
  Run 2 (2h):   Batch 2  → 40 bookmarks
  Run 3 (4h):   Batch 3  → 60 bookmarks
  ...
  Run 15 (28h): Batch 15 → 300 bookmarks ✓
```

**Progress Tracking**:

- `data/migration-progress.json` stores:
  - `processedCount`: Number of bookmarks processed
  - `lastProcessedId`: Last tweet ID processed
  - `batches`: Array of completed batch info
- Resume from last checkpoint on next run
- ~30 hours total for 300 bookmarks (15 batches × 2h intervals)

### 3.2 Sync Mode (Scheduled incremental sync)

**Purpose**: Regularly sync new bookmarks to Notion after migration is complete.

**Grok Rate Limit**: 20 requests per 2 hours → Schedule sync every 2 hours

**Strategy**:

1. **Run every 2 hours** via cron
2. **Fetch recent bookmarks** (up to 20, matching Grok limit)
3. **Check for duplicates** against Notion database
4. **Run Grok analysis** on new items only
5. **Write to Notion** with full metadata

**Command**: `pnpm run sync` (or scheduled via cron/Docker)

**Config**:

```bash
X_MAX_BOOKMARKS=20             # Fetch latest N bookmarks (max 20 for Grok)
ENABLE_GROK_ANALYSIS=true      # Enable Grok for new items
CRON_SCHEDULE="0 */2 * * *"    # Every 2 hours
```

**Flow**:

```
Every 2 hours:
  Fetch Recent ──► Filter New ──► Grok Analysis ──► Write to Notion
     (max 20)       (dedup)         (≤20/run)         (with embed)
```

### 3.3 Comparison

| Aspect         | Migration Mode         | Sync Mode          |
| -------------- | ---------------------- | ------------------ |
| Volume         | 300+ bookmarks         | ≤20 bookmarks/run  |
| Grok Analysis  | Enabled (20/batch)     | Enabled (≤20/run)  |
| Batch Size     | 20 bookmarks           | Up to 20 bookmarks |
| Execution Time | ~10 min/batch          | ~5-10 min          |
| Frequency      | Manual (every 2h)      | Cron (every 2h)    |
| Total Time     | ~30h for 300 bookmarks | Ongoing            |
| Deduplication  | Not needed             | Required           |
| Checkpoint     | Yes (resumable)        | No                 |
| Output         | JSON + Notion          | Direct to Notion   |

### 3.4 Recommended Workflow

```
Step 1: Complete Migration (one-time)
  ┌─────────────────────────────────────────────────────────┐
  │  Run `pnpm run migrate` every 2 hours until complete    │
  │  (15 runs for 300 bookmarks = ~30 hours)                │
  └─────────────────────────────────────────────────────────┘
                          │
                          ▼
Step 2: Enable Scheduled Sync (ongoing)
  ┌─────────────────────────────────────────────────────────┐
  │  Deploy with cron: `0 */2 * * *` (every 2 hours)        │
  │  Or run `pnpm run sync` manually                        │
  └─────────────────────────────────────────────────────────┘
```

## 4. Technical Stack

- **Language**: TypeScript / Node.js
- **Notion API**: `@notionhq/client`
- **X Scraping**: `playwright` (browser automation for bookmarks)
- **AI/LLM**: `openai` (GPT-4o-mini) + X Grok (optional)
- **Content Scraping**: `@mozilla/readability` + `jsdom`
- **Scheduling**: `node-cron`
- **Deployment**: Docker (Playwright image)

## 5. Database Schema (Notion)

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

## 6. Configuration

Environment variables:

```bash
# Notion
NOTION_TOKEN=secret_...
NOTION_DATABASE_ID=...

# OpenAI
OPENAI_API_KEY=sk-...

# X (Twitter) - Cookie auth (get from browser DevTools)
X_CT0=your_ct0_cookie
X_AUTH_TOKEN=your_auth_token_cookie

# X (Twitter) - Password auth (alternative)
X_USERNAME=your_username
X_PASSWORD=your_password

# X Collection Settings
X_MAX_BOOKMARKS=10             # Max bookmarks to fetch (0 = all)

# Grok Analysis (optional)
ENABLE_GROK_ANALYSIS=true      # Enable X's Grok AI analysis
GROK_MAX_BOOKMARKS=10          # Max bookmarks to analyze with Grok
GROK_WAIT_TIME=20000           # Wait time for Grok response (ms)

# Migration Settings
MIGRATION_BATCH_SIZE=50        # Bookmarks per batch in migration
MIGRATION_BATCH_DELAY=5000     # Delay between batches (ms)

# Scheduling
CRON_SCHEDULE=0 * * * *
```

## 7. Directory Structure

```
cc-reading-list/
├── src/
│   ├── data-collection/          # Part 1: Collect & Store
│   │   ├── x-collector.ts        # X/Twitter bookmarks scraper + Grok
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
│   ├── test/                     # Test scripts
│   │   ├── x-collector.test.ts   # Test X scraping
│   │   ├── notion-writer.test.ts # Test Notion writing
│   │   └── full.test.ts          # Test full pipeline
│   │
│   ├── utils/
│   │   ├── config.ts             # Environment config
│   │   └── log.ts                # Logging utilities
│   │
│   ├── index.ts                  # Main entry (scheduled sync)
│   ├── migrate.ts                # Migration mode entry
│   ├── sync.ts                   # Sync mode entry
│   ├── collect.ts                # Collection only
│   └── process.ts                # Processing only
│
├── data/                         # Runtime data
│   ├── x-auth-state.json         # Saved X session
│   ├── x-bookmarks.json          # Scraped bookmarks (migration)
│   └── migration-progress.json   # Migration checkpoint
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

## 8. Commands

| Command                      | Description                          |
| ---------------------------- | ------------------------------------ |
| `pnpm run migrate`           | One-time bulk import (all bookmarks) |
| `pnpm run sync`              | Incremental sync (recent bookmarks)  |
| `pnpm run dev`               | Run scheduled sync service           |
| `pnpm run test:x`            | Test X scraping only                 |
| `pnpm run test:write-notion` | Test Notion writing                  |
| `pnpm run test:full`         | Test full pipeline                   |

## 9. Collection Details

### 9.1 X (Twitter) Bookmarks - Playwright Scraping

Since X API Pro is required for bookmark access, we use Playwright browser automation:

- **Method**: Headless browser scrapes `x.com/i/bookmarks`
- **Auth**: Cookie-based (`ct0` + `auth_token`) or username/password
- **Data Extracted**:
  - Tweet text, author, URL, timestamp
  - Media URLs (images/videos)
  - Quoted tweets
  - Grok AI analysis (optional, sync mode only)
- **Storage**: Browser context saved for session persistence
- **Rate Limiting**: Built-in delays to avoid detection

**Setup (Cookie Auth - Recommended)**:

1. Go to x.com and log in
2. Open DevTools → Application → Cookies → x.com
3. Copy `ct0` → set as `X_CT0`
4. Copy `auth_token` → set as `X_AUTH_TOKEN`

**Setup (Password Auth)**:

1. Set `X_USERNAME` and `X_PASSWORD` in `.env.local`
2. First run may require 2FA

### 9.2 Grok Analysis

Optional feature to get X's built-in Grok AI analysis for each bookmark:

- **Method**: Clicks Grok button on each tweet, waits for analysis
- **Config**: `ENABLE_GROK_ANALYSIS=true`
- **Limit**: `GROK_MAX_BOOKMARKS` controls how many to analyze
- **Wait Time**: `GROK_WAIT_TIME` (default 20s) for Grok to generate response
- **Recommendation**: Only enable for sync mode, disable for migration

### 9.3 Chrome Collection

**Manual Export**:

- Export bookmarks as HTML from Chrome
- Place file as `data/bookmarks.html`
- Run `pnpm run collect`

## 10. Deployment

Refer to `cc-notion` patterns:

- Multi-stage Dockerfile with Playwright image
- `docker-compose.yml` for service definition
- Optional Cloudflare tunnel for webhook exposure
