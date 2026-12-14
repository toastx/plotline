# plotline

Type a sentence, get a live annotated price chart, share it as a link, image, Markdown or embed.

> "BONK vs WIF since Oct 3, mark the Coinbase listing"

Built for the CoinGecko × Superteam **Long Tail** hackathon (Analytics track). All market data comes from the CoinGecko API (Analyst plan): Solana tokens via GeckoTerminal onchain OHLCV, CEX coins, xStocks, gold/silver and forex.

## Features

| Where | What |
|---|---|
| `/` landing | Live price cards (crypto, xStocks, ETF, gold/silver, forex), refreshed every 30 s. A sentence box takes you into the builder. |
| `/` builder | Sentence → chart via an LLM (Groq or Gemini, any OpenAI-compatible endpoint), with a keyword parser as fallback. Unknown names get "Did you mean" candidates, with typo repair. Up to 3 series. Chips edit the spec without retyping: tokens (search, swap, add), range (7D / 1M / 3M / 1Y / custom), style (`heat` / `hairline` / `report` / `layers` / `curve` / `bench`, 16:9 / 4:3 / 1:1), theme (dark / light / ink / orange, candles, per-series colour and line), annotations (auto-suggested highs/lows/big moves, or click the chart), anchor ("shared"/"published" price line), Solana wallet trades overlay with PnL, a note beside the chart, and a stats strip (volume, market cap, holders, txns). The title is editable in place. |
| Chart | Canvas chart with wheel zoom, drag pan, crosshair tooltip, range tabs and a PNG download. |
| Share | **Create link** (needs sign-in; free plan 5/day). "Remember today's price" freezes the price server-side at creation, so a call can't be backdated. Then: Post on X, Link, Image (PNG), Markdown, Embed (iframe). |
| `/c/[id]` | Share page with Open Graph / X card (`summary_large_image`) and the live chart. |
| `/e/[id]` | Bare iframe embed (`frame-ancestors *`, transparent background). |
| `/api/render/[id]` | `?size=card\|icon\|embed&format=png\|svg`: the same chart as an SVG rendered to PNG with resvg, CDN-cacheable. |
| `/charts` | My charts (signed in). |
| Login | X, Google or Sign in with Solana (Phantom / Backpack) via Supabase Auth. Viewing, embedding and previewing never need an account. |

Not in this build: x402 agent endpoint, Solana Blink, Solana Pay plans.

## Run it

Needs: Rust (stable, edition 2024), Node 24, a CoinGecko API key (Analyst or above: the onchain and `ohlc/range` endpoints are paid).

```bash
# 1. Rust API, http://localhost:8080
cp .env.example .env            # set COINGECKO_API_KEY and INTERNAL_API_KEY (any shared secret)
cargo run

# 2. Web app, http://localhost:3000 (second terminal)
cd app
cp .env.example .env.local      # set INTERNAL_API_KEY to the same value as in ../.env
npm install
npm run dev
```

That alone gives you the landing page with live prices, previews, the builder and the built-in charts below. The rest is optional and turns features on:

| Set in | Variables | Turns on |
|---|---|---|
| `.env` | `DATABASE_URL` (Supabase Postgres, session pooler or direct, port 5432), then `cargo run -- migrate` once | saving charts (`/c/…` links), My charts, the daily quota, the 30 s background price refresh and the logo cache |
| `.env` + `app/.env.local` | `SUPABASE_URL` · `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | real login (see [Supabase setup](#supabase-setup)) |
| `.env` | `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | LLM parsing and annotations (otherwise the keyword parser runs) |
| `.env` + `app/.env.local` | `AUTH_DEV_USER_ID` (a uuid in `auth.users`) · `NEXT_PUBLIC_DEV_AUTH=1` | local "signed in" without OAuth (debug builds only; the browser sends `Bearer dev`) |

Every variable is documented in `.env.example` and `app/.env.example`.

### Try it without a database

These chart ids are built into the API:

- http://localhost:3000/c/demo, the share page
- http://localhost:3000/e/demo, the embed
- http://localhost:3000/api/render/demo?size=card, the PNG card
- `demo-wallet`, the same views with a wallet trades overlay

Or type `BONK vs WIF since October` on http://localhost:3000.

## Tests

```bash
cargo test                      # API unit + route tests (no network)
scripts/test-db.sh              # DB integration tests in a throwaway postgres:16 container (needs Docker)
cd app && npm test              # vitest: chart model, layout, spec editing, client
cd app && npx tsc --noEmit && npx eslint . && npm run build
```

CI (`.github/workflows/ci.yml`) runs the same checks, plus `cargo fmt --check` and `cargo clippy -D warnings`.

## How it fits together

```
browser ──► Next.js (app/) ── pages, canvas chart, SVG→PNG cards
   │              │ X-Internal-Key (server only)
   │              ▼
   └────────► Rust API (src/, axum) ──► CoinGecko · LLM · Supabase Postgres
     preview, search, create (Supabase JWT or anonymous + per-IP limit)
```

- **Rust owns all state and every external call.** The web app never talks to CoinGecko or the database. Share pages, embeds and images fetch from the API's internal routes on the server.
- **Next owns everything visual.** The canvas chart is used on the builder, share page and embed, and the static SVG renderer for the PNG cards; both use one geometry module (`app/lib/charts/`).
- **One source of truth for types.** Rust structs in `src/types/mod.rs` generate `app/lib/types.ts` (`cargo test export_types -- --ignored`).

| Path | |
|---|---|
| `src/api/` | routes, preview (prompt → spec), LLM + keyword parser, stats, live prices, CoinGecko client / resolver / wallet |
| `src/charts/` | spec validation, data building, chart handlers, logos |
| `src/auth/` | Supabase JWT (JWKS) gates, client IP + rate-limit buckets |
| `supabase/migrations/` | schema, applied with `cargo run -- migrate` |
| `app/app/` | Next routes (`/`, `/c/[id]`, `/e/[id]`, `/charts`, `/api/render/[id]`, `/auth/callback`) |
| `app/lib/charts/` | chart model, shared geometry, SVG renderer, layout |
| `app/components/dashboard/` | the canvas chart (`MultiLayerCanvas`) and its pan/zoom hook |
| `app/components/builder/` | builder page: spec chips, annotations drawer, stats, share sheet |

Request and response types for every route are in `app/lib/types.ts`; errors share one envelope, `{ "error": { "code", "message", "req_id" } }`.

## Supabase setup

Done once, in the Supabase dashboard:

1. **Project Settings > API**: copy the Project URL and the anon key into `app/.env.local` (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`), and the URL into `.env` as `SUPABASE_URL`.
2. **Authentication > URL Configuration**: Site URL `http://localhost:3000`, redirect URL `http://localhost:3000/auth/callback` (plus your production origin).
3. **Providers > Google**: enable; the Google OAuth client's redirect URI is `https://<project-ref>.supabase.co/auth/v1/callback`.
4. **Providers > X / Twitter (OAuth 2.0)**: enable the OAuth 2.0 provider (`x`), not the legacy one; same callback URL.
5. **Providers > Web3 Wallet**: turn on Solana.
6. **Authentication > JWT Keys**: use asymmetric keys (ES256 or RS256). The API verifies tokens against the JWKS and rejects HS256.
7. Remove `NEXT_PUBLIC_DEV_AUTH` from `app/.env.local` and restart `npm run dev`.
