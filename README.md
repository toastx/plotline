# plotline web

Next.js 16 front end for plotline: chart renderers (SVG + canvas), share page, iframe embed and the PNG card route.
It never talks to Supabase or CoinGecko; every chart read goes through the Rust API's internal gate.

## Run it

```bash
# 1. Rust API (from ../plotline, reads plotline/.env, PORT=8080)
cargo run

# 2. This app
cp .env.example .env.local   # then set INTERNAL_API_KEY to the same value as plotline/.env
npm install
npm run dev                  # http://localhost:3000
```

The `demo` chart id works without a database or login:

| URL | What |
|---|---|
| `/` | builder: prompt -> live preview, editable spec, Create link / Call it, share menu |
| `/c/demo` | share page (og:image, twitter card, live chart, CTA) |
| `/e/demo` | bare iframe page (`frame-ancestors *`) |
| `/api/render/demo?size=card&format=png` | `size=card\|icon\|embed` (1200x630, 600x600, 800x400), `format=png\|svg` |
| `/directions` | all three variants, dark + light, against the live demo data |

`API_URL`, `INTERNAL_API_KEY` and `SITE_URL` are server-only. The builder calls the Rust session routes from the browser at `NEXT_PUBLIC_API_URL`; `NEXT_PUBLIC_DEV_AUTH=1` sends `Bearer dev` until Supabase login lands (the token comes from one function, `getAccessToken` in `lib/client-api.ts`). `npm test` runs the model checks, `npm run build` the production build.

## Layout

- `lib/charts/model.ts`: `(ChartSpec, ChartData)` -> time-placed model, number/time formatting.
- `lib/charts/directions.tsx`: the `hairline`, `heat` and `report` renderers, `(spec, data, size, hover?) -> SVG`.
- `components/dashboard/MultiLayerCanvas.tsx`: interactive canvas chart `(spec, data)`.
- `components/builder/`: the `/` page (`Builder`, `SpecEditor`, `SharePanel`). `lib/client-api.ts`: browser client for the session routes.
- `lib/api.ts`: server-only Rust client. `lib/render.ts`: SVG -> PNG via resvg with the Geist TTFs in `assets/fonts`.
- Shared contract types come from `../plotline/types.ts` through the `@plotline/*` tsconfig alias (type-only imports).
