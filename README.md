# CC Reading List

Automated workflow to collect, tag, and analyze reading list items in Notion using AI.

## Features

### Part 1: Data Collection

- **X (Twitter) Bookmarks**: Scrape bookmarks using Playwright (no API Pro needed)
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

Create a `.env` file:

```bash
# Notion
NOTION_TOKEN=secret_...
NOTION_DATABASE_ID=...

# OpenAI
OPENAI_API_KEY=sk-...

# X (Twitter) - Playwright scraping
X_USERNAME=your_username
X_PASSWORD=your_password
# Or use auth cookie (optional, alternative to username/password)
X_AUTH_TOKEN=ct0_cookie_value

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

3. Test collection only:

```bash
pnpm run collect
```

4. Test processing only:

```bash
pnpm run process
```

### X Bookmarks Setup

The collector uses Playwright to scrape your X bookmarks:

1. Set `X_USERNAME` and `X_PASSWORD` in `.env`
2. Run `pnpm run collect`
3. First run may require 2FA - check terminal for prompts
4. Session is saved to `data/x-auth-state.json` for future runs

**Alternative**: Export `ct0` cookie from browser DevTools and set `X_AUTH_TOKEN`

### Deployment

```bash
docker-compose up -d
```

## Project Structure

```
src/
├── data-collection/    # Collect from X, Chrome → Notion
├── data-processing/    # Analyze Notion items with AI
├── shared/             # Notion client & shared types
└── utils/              # Config, logging
```

See [DESIGN.md](./DESIGN.md) for detailed architecture.
