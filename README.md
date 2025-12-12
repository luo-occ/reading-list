# CC Reading List

Automated workflow to collect, tag, and analyze reading list items in Notion using AI.

## Features

### Part 1: Data Collection

- **X (Twitter) Bookmarks**: Scrape bookmarks using Playwright (no API Pro needed)
- **Grok Analysis**: Optional AI analysis using X's built-in Grok feature
- **Migration Mode**: One-time bulk import of all bookmarks (batched with Grok)
- **Sync Mode**: Daily incremental sync of new bookmarks
- **Chrome Bookmarks**: Import bookmarks via export file
- **Notion Storage**: All items stored in a centralized Notion database

### Part 2: Data Processing

- **Auto-Detection**: Scans for unprocessed items (`AI handled` is unchecked)
- **Content Analysis**: Fetches article content from URLs
- **AI Summarization**: Generates concise summaries
- **Auto-Tagging**: Suggests and applies relevant tags

## Setup

### Prerequisites

- Docker & Docker Compose (or Node.js 20+)
- Notion Integration Token
- OpenAI API Key
- X (Twitter) account credentials

### Configuration

Create a `.env.local` file:

```bash
# Notion
NOTION_TOKEN=secret_...
NOTION_DATABASE_ID=...

# OpenAI
OPENAI_API_KEY=sk-...

# X (Twitter) - Cookie auth (recommended)
# Get from browser DevTools → Application → Cookies → x.com
X_CT0=your_ct0_cookie
X_AUTH_TOKEN=your_auth_token_cookie

# X (Twitter) - Password auth (alternative)
X_USERNAME=your_username
X_PASSWORD=your_password

# X Collection Settings (for sync mode)
X_MAX_BOOKMARKS=10             # Max bookmarks to fetch (0 = all)

# Grok Analysis
ENABLE_GROK_ANALYSIS=true      # Enable Grok AI analysis
GROK_MAX_BOOKMARKS=10          # Max bookmarks to analyze
GROK_WAIT_TIME=20000           # Wait time for Grok (ms)

# Migration Settings (for migrate mode)
MIGRATION_BATCH_SIZE=20        # Bookmarks per batch
MIGRATION_BATCH_DELAY=5000     # Delay between batches (ms)

# Schedule
CRON_SCHEDULE="0 * * * *"
```

### Development

1. Install dependencies:

```bash
pnpm install
```

2. Run locally:

```bash
pnpm run dev
```

3. Test X collection:

```bash
pnpm run test:x
```

4. Test full pipeline:

```bash
pnpm run test:full
```

### X Bookmarks Setup

**Option 1: Cookie Auth (Recommended)**

1. Go to [x.com](https://x.com) and log in
2. Open DevTools (`F12`) → **Application** → **Cookies** → `https://x.com`
3. Copy `ct0` value → set as `X_CT0`
4. Copy `auth_token` value → set as `X_AUTH_TOKEN`

**Option 2: Password Auth**

1. Set `X_USERNAME` and `X_PASSWORD` in `.env.local`
2. Run `pnpm run test:x`
3. First run may require 2FA - check terminal

Session is saved to `data/x-auth-state.json` for future runs.

### Grok Analysis

Enable X's built-in Grok AI to analyze your bookmarks:

```bash
ENABLE_GROK_ANALYSIS=true
GROK_MAX_BOOKMARKS=5
```

Results saved to `data/x-bookmarks.json` with `grokAnalysis` field.

### Deployment

```bash
docker-compose up -d
```

## NPM Scripts

| Script               | Description                                 |
| -------------------- | ------------------------------------------- |
| `pnpm run migrate`   | One-time bulk import (all bookmarks + Grok) |
| `pnpm run sync`      | Incremental sync (recent bookmarks)         |
| `pnpm run dev`       | Run scheduled sync service                  |
| `pnpm run collect`   | Run collection only                         |
| `pnpm run process`   | Run processing only                         |
| `pnpm run test:x`    | Test X bookmark scraping                    |
| `pnpm run test:full` | Test full pipeline                          |
| `pnpm run build`     | Build TypeScript                            |

### Migration vs Sync

**Grok Rate Limit**: 20 requests per 2 hours

**Migration Mode** (`pnpm run migrate`):

- Use to import all existing bookmarks (~300+)
- Processes ONE batch of 20 bookmarks per run
- Run every 2 hours until complete (~30 hours for 300 bookmarks)
- Progress saved to `data/migration-progress.json` (resumable)

**Sync Mode** (`pnpm run sync`):

- Use after migration is complete
- Fetches latest 20 bookmarks with Grok analysis
- Checks for duplicates before adding
- Schedule to run every 2 hours via cron

### Recommended Workflow

```bash
# Step 1: Complete migration (run every 2 hours)
pnpm run migrate
# Repeat until "Migration completed" message

# Step 2: Set up scheduled sync
# Add to crontab: 0 */2 * * * cd /path/to/project && pnpm run sync
```

## Project Structure

```
src/
├── data-collection/    # Collect from X, Chrome → Notion
├── data-processing/    # Analyze Notion items with AI
├── shared/             # Notion client & shared types
├── test/               # Test scripts
└── utils/              # Config, logging
```

See [DESIGN.md](./DESIGN.md) for detailed architecture.
