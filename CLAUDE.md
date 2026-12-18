# Stockinator 5000 — guide for Claude

Anthony's personal, single-user investing app: Buffett / Mary Buffett-style research (SEC filings, DCF, screener), live Schwab data, portfolio tracking and charts, in one place. Vanilla JS front end, Vercel serverless API, Neon Postgres. Live at stockinator5000.vercel.app.

Read this first, then [docs/README.md](docs/README.md) for the full docs.

## How we work (Anthony's rules)

- **Talk first, one thing at a time.** For anything big, give a short plan and wait for OK. Small fixes: just do them.
- **Design changes:** show the options (a quick mock or a clear description) and wait for a pick before changing the site.
- **Keep it short and plain.** At most one question at a time.
- **After every change:** run `node --check` on each changed `.js` file, then give a short numbered **test list** and a **one-line commit message**. When Claude pushed from the cloud (not his local folder), the test list is for the live site (stockinator5000.vercel.app), not localhost.
- **Claude commits and pushes** (Anthony's rule since Dec 16, 2026): after a change passes its checks, commit with a short message and push to `main` (Vercel deploys from it). Still no merging of others' work or force-pushes.
- **Settings stay his:** don't change Vercel, Schwab, FMP or Resend settings or env vars. Name any new env var; he adds it to `.env.local` and Vercel.
- **Database:** Neon is connected, so reading data and running needed SQL is fine. Destructive SQL (DELETE, DROP, TRUNCATE, UPDATE of real data) only when he asks for it.
- **No workarounds for blocked actions.** Say what's blocked; he does it.
- **Never fabricate data.** Real prices and filings only; show N/A instead of a guess. Find the root cause before fixing.
- **Secrets** live only in `.env.local` and Vercel. Never print, log or commit them.
- When the roadmap changes (something done, reordered or parked), update [docs/ROADMAP.md](docs/ROADMAP.md) in the same change. Add lasting gotchas to [docs/DECISIONS.md](docs/DECISIONS.md).

## Commands

- **Run locally:** `vercel dev` → http://localhost:3000 (Anthony usually runs it). There is no `npm run dev`; adding `"dev": "vercel dev"` to package.json causes a recursion error.
- **Check:** `node --check path/to/file.js`. No build step, no TypeScript, no test suite.
- **Tables** are created by the routes themselves (`CREATE TABLE IF NOT EXISTS` / `ALTER TABLE … ADD COLUMN IF NOT EXISTS`), so schema changes usually need no manual SQL.

## Map

```
api/                 6 serverless functions (Vercel Hobby allows 12): auth, company, market, saved, schwab, cron
api/_handlers/       one file per endpoint, grouped into those functions; vercel.json rewrites /api/x -> /api/<group>?resource=x
api/_*.js            helpers (underscore = not deployed as a function): _db, _auth, _env, _sec, _statements, _schwab, _portfolio, _fmp, _alerts
public/index.html    single page shell + nav
public/src/app.js    router (/ = Home, /calculator, /reverse, /filings, /valuations, /watchlist, /portfolio, /charts, /chart/TICKER, /screener, /schwab)
public/src/*.js      one module per page; chart-*.js = charts; screener-rules.js = rules engine
public/src/styles.css  all styles (Financinator dark-navy tokens)
docs/                product, roadmap, architecture, decisions, setup, design system, investing rules
```

New endpoint = handler in `api/_handlers/` + register it in a group's `HANDLERS` + a `vercel.json` rewrite above the `/api/(.*)` catch-all.

## Conventions and gotchas (details in docs/DECISIONS.md)

- User and model text is always set with `textContent` (the `el(tag, {...}, children)` helper), never innerHTML.
- `user_id` is the server-side constant `'local'`; every query filters by it.
- SEC requests carry `SEC_USER_AGENT` and stay around 5 per second.
- Schwab: share classes are `BRK/B` at Schwab but `BRK.B` everywhere else (`toSchwabSymbol` in `api/_schwab.js`); `averagePrice` 0 means "no cost basis"; accounts only say CASH or MARGIN (names come from `label_map`); the refresh token lasts 7 days; the streamer runs in the browser.
- Charts: drawings live in localStorage and sync to Neon (`chart_state`) through `chart-sync.js`. KLineChart deletes an overlay on right-click unless `onRightClick` calls `preventDefault()`.
- `public/sw.js` caches icons only (app files aren't content-hashed).

## Where things stand

See [docs/ROADMAP.md](docs/ROADMAP.md) → *Next up*. Alerts and the 7am morning email are live (Dec 2026). The next build is the **options chain view**.
