# plotline

Type a sentence, get a live annotated price chart, and share it as a link, image, Markdown, or embed.

> "BONK vs WIF since Oct 3, mark the Coinbase listing"

![Plotline landing](docs/screenshots/landing.png)

Built for the CoinGecko × Superteam **Long Tail** hackathon (Analytics track). Market data comes from CoinGecko across Solana onchain tokens, CEX coins, xStocks, gold/silver, and forex.

## What you can do

- **Prompt → chart**: Describe assets, timeframes, and events in plain English (LLM-parsed with a keyword fallback). Up to 3 series on one chart.
- **Edit visually**: Swap or add tokens, switch ranges (`7D`, `1M`, `3M`, `1Y`, custom), pick a chart style (`heat`, `hairline`, `report`, `layers`, `curve`, `bench`) and theme (`dark`, `light`, `ink`, `orange`), edit titles and notes inline, or click any stat tile to add volume, holders, transactions, or market cap panes inside the chart.

![Plotline builder](docs/screenshots/builder.png)

- **Annotate**: Click on the chart to drop a note or pick from suggested highs, lows, and big moves.

![Plotline annotations](docs/screenshots/annotations.png)

- **Share with receipts**: Creating a link can lock the price on the server at the moment you share so calls can't be backdated. Share directly to X, Substack, Ghost, beehiiv, Notion, Discord, Telegram, Medium, GitHub, Obsidian, Reddit, or Farcaster, or copy the link, PNG image, or Markdown.

![Plotline share](docs/screenshots/share.png)

## Routes

| Route | Purpose |
|---|---|
| `/` | Landing page and chart builder |
| `/c/[id]` | Live share page with Open Graph / X card preview |
| `/e/[id]` | Bare iframe embed (`transparent` background) |
| `/api/render/[id]` | Static SVG / PNG card renderer (`?size=card\|icon\|embed&format=png\|svg`) |
| `/charts` | Saved charts for signed-in users |

## Run locally

Needs Rust (stable) and Node 24, plus a CoinGecko API key.

```bash
# 1. Rust API (http://localhost:8080)
cp .env.example .env            # set COINGECKO_API_KEY and INTERNAL_API_KEY
cargo run

# 2. Web app (http://localhost:3000)
cd app
cp .env.example .env.local      # set INTERNAL_API_KEY to match ../.env
npm install && npm run dev
```

Optional integrations in `.env` / `app/.env.local`:
- `DATABASE_URL` (Supabase Postgres, run `cargo run -- migrate` once) for saving `/c/...` links and `/charts`.
- `SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` for X, Google, and Solana wallet login.
- `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` for LLM prompt parsing (falls back to keyword parsing when unset).

## Architecture & tests

- `src/` — Rust (`axum`) API owning CoinGecko requests, prompt parsing, chart data building, and Postgres storage.
- `app/` — Next.js frontend owning the interactive canvas chart, builder UI, and SVG→PNG card rendering.

```bash
cargo test                      # API unit + route tests
cd app && npm test              # Frontend unit tests (vitest)
cd app && npx tsc --noEmit && npx eslint . && npm run build
```
