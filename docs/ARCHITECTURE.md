# Stockinator 5000 — Architecture

How the app is built: stack, hosting, data sources, how each feature works, and the database. For what's next see [ROADMAP.md](ROADMAP.md); for gotchas see [DECISIONS.md](DECISIONS.md).

---

## Tech stack

| Layer | Choice | Notes |
|---|---|---|
| Frontend | Vanilla JS (ES modules) | Matches Financinator 5000 patterns; all user and model text rendered via `textContent` |
| Hosting | Vercel, at stocks.financinator.online | Serverless `api/` routes; `api/narrative.js` has `maxDuration` 300; helpers in `api/` are underscore-prefixed |
| Database | Neon (Postgres) | Free tier, more projects than Supabase |
| Auth | Single-user login: `APP_USERNAME`/`APP_PASSWORD`, HMAC-signed 30-day session cookie (`HttpOnly`, `SameSite=Strict`), Neon-backed lockout (5 failures / 15 min / IP); every `api/` route calls `requireAuth`; cookie is host-only unless `COOKIE_DOMAIN` is set | A managed provider (e.g. Clerk) only if multi-user happens |
| Fundamentals data | SEC EDGAR (XBRL `companyfacts`, submissions, filing documents) | Free, no key; needs `SEC_USER_AGENT`; throttled to ~5 req/s |
| AI | Anthropic API (Messages) | Default model `claude-sonnet-5-5`, overridable via `ANTHROPIC_MODEL`; prompt caching on the shared filing text |
| Ticker lookup | FMP free tier | Company-name auto-fill only. Paid tier is an optional later upgrade |
| Design system | Financinator 5000 tokens | Exact hex values, same fonts |
| Brokerage/market data (planned) | Schwab Trader API – Individual | OAuth, 7-day refresh token; streaming from the browser only |
| Charts (planned) | KLineChart (prototype) or TradingView Lightweight Charts | Both Apache 2.0 |

Environment variables (server-side only, never in frontend JS): `NEON_DATABASE_URL`, `FMP_API_KEY`, `SEC_USER_AGENT`, `ANTHROPIC_API_KEY`, `APP_USERNAME`, `APP_PASSWORD`, `SESSION_SECRET`, optional `ANTHROPIC_MODEL`, `DAILY_STORY_LIMIT` (default 5), `DAILY_NEWS_LIMIT` (default 10), and `COOKIE_DOMAIN` (unset = host-only cookie). Schwab: `SCHWAB_APP_KEY` (Client ID), `SCHWAB_APP_SECRET` (Client Secret), `SCHWAB_CALLBACK_URL` (`https://stockinator5000.vercel.app/api/schwab/callback`). Locally, `api/_env.js` loads `.env.local` for `vercel dev` (no rename to `.env` needed; values are read literally).

---

## Hosting and API routing

The app will live at **stocks.financinator.online**, a subdomain of the existing Financinator domain.

- The login cookie is **host-only** for now: the browser sends it only to `stocks.financinator.online`, so it is never shared with Financinator
- An optional **`COOKIE_DOMAIN`** env var (unset by default) adds a `Domain=` attribute to the session cookie. Setting it to `.financinator.online` would share one login across subdomains later, as a config change rather than a code change
- Sharing a login is not free: Financinator is in production, so it would have to be changed to accept the same cookie, both apps would then share **one `SESSION_SECRET`**, and a leak or misconfiguration in either app would expose both (one shared failure point). Keep the cookie host-only unless that trade is clearly worth it
- **Route grouping (Vercel Hobby allows 12 functions per deployment; every non-underscore file in `api/` is one):** endpoints live in `api/_handlers/` and are served by 6 grouped functions: `auth.js`, `company.js` (filings, statements, narrative, news), `saved.js` (valuations, reverse), `market.js` (prices, ticker, watchlist, alerts, home), `schwab.js`, `cron.js` (scheduled jobs). `vercel.json` rewrites the public URLs (e.g. `/api/filings` → `/api/company?resource=filings`), so browser code uses the same URLs as before. New endpoints go into an existing group
- Helper modules in `api/` must be **prefixed with an underscore** (`_db.js`, `_auth.js`, `_sec.js`, `_fmp.js`). Vercel deploys every other file in `api/` as a public endpoint, so an un-prefixed helper would become one

**Current API groups** (6 of the 12 functions Vercel Hobby allows; every non-underscore file in `api/` is one):

| Function | Handlers (`api/_handlers/`) | Public URLs |
|---|---|---|
| `auth.js` | (inline) | `/api/auth` |
| `company.js` | filings, statements, narrative, news, sections, screener, events | `/api/filings`, `/api/statements`, … `/api/events` |
| `market.js` | prices, ticker, watchlist, treasury, alerts, home | `/api/prices`, `/api/ticker`, `/api/watchlist`, `/api/treasury`, `/api/alerts`, `/api/home` |
| `saved.js` | valuations, reverse, portfolio, chartstate | `/api/valuations`, `/api/reverse`, `/api/portfolio`, `/api/chartstate` |
| `schwab.js` | (inline) | `/api/schwab/:action` |
| `cron.js` | (inline; jobs in `api/_alerts.js` and the screener handler) | `/api/cron?job=morning` \| `screener` (Vercel cron, `CRON_SECRET`) |

A new endpoint = a handler file in `api/_handlers/`, registered in one group's `HANDLERS`, plus a rewrite in `vercel.json` (above the `/api/(.*)` catch-all).

---

## Data sources

**SEC EDGAR is the free primary source for fundamentals.** It provides 10+ years of annual history and covers foreign filers (40-F / 20-F, IFRS) that free price-data APIs usually skip. It needs no key, only a descriptive User-Agent.

**FMP free tier is now used only for ticker lookups** (company-name auto-fill in the calculator). Fundamentals no longer depend on it.

**FMP paid (~$20/mo) is an optional later upgrade**, not a prerequisite, and is now **likely unnecessary**: the full-market screener can be built on EDGAR's `frames` API plus Schwab quotes (see "All-in-One Platform" below). Alpha Vantage remains the wrong fit.

**Schwab Trader API (planned)** — Individual tier, for the account holder's own accounts. Covers all accounts under the Schwab login (the planned Roth IRA appears automatically). Provides:
- Market data: quotes (batched), price history (daily and intraday candles), option chains and expirations, movers
- Trader: accounts, positions, cost basis, orders (stocks, options, ETFs only), transactions
- Streaming (WebSocket): level-one quotes, chart bars, Level 2 books (`NYSE_BOOK`, `NASDAQ_BOOK`, `OPTIONS_BOOK`), account activity. **No time & sales feed found** in the current Schwab streamer (the old TD Ameritrade `TIMESALE_*` services don't appear) — verify in the developer docs once approved
- **Auth caveat:** OAuth refresh token expires after **7 days**, so the app needs a weekly re-authorize flow and must clearly show "Schwab disconnected" rather than failing silently
- Streaming must connect from the **browser**, not Vercel (serverless functions can't hold a WebSocket open); the server only hands the browser a short-lived token

**SEC EDGAR `frames` API (planned, for the screener)** — `data.sec.gov/api/xbrl/frames/{taxonomy}/{tag}/{unit}/{period}.json` returns one line item for **every filer** for a period in one request. A handful of calls (revenue, cost of revenue, SG&A, operating income, interest, net income, debt, equity, EPS…) give a whole-market dataset for the Buffett rules, including the three Finviz can't filter. Free. SIC codes (for industry filters) come from the submissions API.

### Known EDGAR limitations

- **Per-share-class companies** (e.g. Visa) report EPS and diluted shares per class; the `companyfacts` API omits those dimensional facts, so EPS, EPS growth, and FCF/share come back N/A. Send to Calculator then has no FCF/share to pass
- **IFRS filers** (e.g. Barrick) usually lack SG&A and R&D lines, and often operating income, which makes the SG&A and interest-coverage rules N/A
- **Companies that don't tag a line** show N/A for it (e.g. Coca-Cola has no total liabilities, so D/E is N/A; Visa has no cost of revenue, so gross margin is N/A). Gross profit is computed as revenue minus cost of revenue only when the reported figure is absent and both inputs exist
- **Tag fallbacks are heuristic.** The ordered tag lists cover common cases but can miss a company's idiosyncratic tag or, rarely, pick a near-synonym
- **Fiscal-year labels** use the year of the period end (shifted 20 days so 52/53-week years land correctly), so retailers with January year-ends are labeled by that January's year
- **Filing text extraction is heuristic.** 10-K sections are located by "Item N" headings; 40-F/20-F exhibits have no clean section boundaries, so those sections run from the best heading to the length cap and may include neighboring topics (the Story prompt tells the model to stay within each section's subject)

**Schwab (live since Nov 2026):** quotes (`fields=quote,reference,fundamental`: 52-week range, dividend yield), price history (daily + intraday), accounts with positions, browser streamer (LEVELONE_EQUITIES). See DECISIONS.md for its quirks (share-class symbols, $0 cost basis, account types, 7-day token).

**US Treasury:** 10-year yield from home.treasury.gov's daily yield-curve CSV ("10 Yr" column), cached 12 hours in `treasury_rate`.

---

## Feature internals

### Phase 1 — DCF Calculator (done)

- Input form: Ticker, Company Name, FCF/Share, Growth Rate Y1–5, Growth Rate Y6–10, Discount Rate, Terminal Growth Rate, Margin of Safety %, optional market price
- Live output: Intrinsic Value Per Share, Margin of Safety Price, Verdict (Undervalued / Overvalued / Fairly Valued)
- Step-by-step breakdown: year-by-year projected cash flows, discount factors, present values, terminal value
- Save every valuation to Neon with inputs, outputs, notes, and timestamp
- Saved Valuations page: sortable table, reload into calculator, delete with 5s undo
- Ticker blur auto-fills the company name via FMP (free tier, `/api/ticker`)
- **Optional Net Cash / Share input:** when filled, it is added to intrinsic value undiscounted and shown as its own row in the breakdown table. The margin-of-safety price is applied to the total including net cash. Blank by default, so results and old saved valuations are unchanged. Saved in `valuations.net_cash_per_share`

### Reverse DCF page (done)

A nav tab right after Calculator. Where the calculator asks "what is it worth?", this asks "what is the current price assuming?". Wording is descriptive only, with no buy/sell language.

- **Shared inputs (all editable):** ticker, company name, current price with a required price date, diluted shares, cash, total debt, other debt-like obligations (e.g. deferred purchase consideration), discount rate (10%), terminal growth (3%), margin of safety (20%), tax rate (21%). A units selector (dollars / thousands / millions) labels the dollar amounts and share counts; per-share values are always dollars. Net cash per share = (cash − debt − other) ÷ shares; enterprise value = price × shares + debt + other − cash
- **Panel A, implied growth:** solves by bisection (range −20% to +60%) for the constant annual growth over years 1 to 10 that makes the DCF value equal the price. It calls the same `calculateDCF` engine as the forward calculator (net cash included, undiscounted). Shows the implied growth at the current price and at price ÷ (1 − margin of safety), a table of value per share at 0/3/5/8/10% growth, and implied growth at 8/10/12% discount rates. An optional second "normalized" FCF/share is shown side by side. When Filings data was sent over, the company's 10-year FCF CAGR is shown next to the implied figure. Zero/negative FCF or no solution in range is stated plainly, never a made-up number
- **Panel B, required operating margin:** written step by step with the formula and substituted numbers: market cap, EV, multiple = (1 + g) ÷ (r − g) (own growth input, defaults to terminal growth), required FCF = EV ÷ multiple, required operating income = required FCF ÷ (1 − tax), required margin = that ÷ revenue, and the same with margin of safety (÷ (1 − MoS)). Compares with the actual margin (and the last 5 fiscal years from Filings) in words. Shows a warning when capex ÷ depreciation is outside 0.5 to 2.0 (the method assumes capex ≈ depreciation), and "Enterprise value is not positive; this method isn't meaningful here." when EV ≤ 0. Missing revenue or operating income shows N/A
- **Send to Reverse DCF →** (Filings header): hands over ticker, company name, revenue, operating income, depreciation, capex, FCF/share, latest diluted shares, cash, long-term debt, the last 5 years of operating margins and the FCF CAGR through `sessionStorage`. N/A fields stay blank, price is never prefilled, each prefilled field is labeled with its source (e.g. "FY2025 10-K"), and a note says annual figures can be out of date and cash, debt, shares and trailing figures should be overwritten from the latest 10-Q. Debt is long-term debt only
- **Saving:** `reverse_dcf` table (below), created on first use, via `api/reverse.js` (GET, POST, DELETE). Saved Valuations has a **Forward | Reverse** toggle; each reverse row has Load and Delete (5-second undo)

### Filings tab (done)

Free, server-side data from SEC EDGAR's XBRL `companyfacts` API. Entirely separate from the calculator, except for one hand-off.

- **Input:** a ticker or a pasted EDGAR URL, validated server-side. Tickers map to a CIK through SEC's `company_tickers.json`
- **Extraction (`api/_sec.js`):** `us-gaap` and `ifrs-full` taxonomies, annual forms only (10-K, 40-F, 20-F), deduped by fiscal year keeping the latest filing. Each metric uses an ordered fallback list of tag names, merged per year so companies that changed tags mid-decade still get a full series. Anything not found is `null` and shown as N/A
- **Metrics:** revenue, cost of revenue, gross profit, SG&A, R&D, depreciation, operating income, interest expense, net income, diluted EPS and shares, current assets/liabilities, total liabilities, equity, long-term debt, retained earnings, net receivables, operating cash flow, capex
- **Derived per year:** gross margin, net margin, SG&A % of gross profit, interest % of operating income, debt-to-equity (total liabilities / equity), long-term debt vs. years of earnings, current ratio, ROE, FCF, FCF/share, EPS growth. Also a 10-year FCF CAGR used as a suggested growth input
- **Screener scorecard:** each core rule shows the latest value, a PASS / FAIL / N/A pill, and how many of the last 10 years passed. Optional rules (ROE, current ratio, retained earnings) sit in a secondary section
- **10-year table** with sticky first column, and gradient-area SVG **trend charts** for gross margin, net margin, EPS, FCF/share, and D/E
- **Send to Calculator:** passes ticker, company name, latest FCF/share, and the suggested growth rate through `sessionStorage`; the calculator pre-fills them (still editable) and does not auto-calculate
- **Derived from the as-filed income statement (data version 6):** when no tag supplies cost of revenue or SG&A, fixed label rules read the filing's own income statement (`incomeFromStatement` in `api/_statements.js`). Cost of revenue = commissions, voyage expenses, vessel operating expenses and dry-docking only (commissions listed above a "net revenue" subtotal are not deducted twice); SG&A = general and administrative plus management fees. Depreciation, gains and impairments are never included. Only the three years in the latest filing can be derived, and a value with a real tag is never replaced. Each derived cell says so and lists the exact rows used on hover
- **One-time gains:** gains/losses on asset sales come from XBRL tags (`GainLossOnSaleOfPropertyPlantEquipment`, `GainLossOnDispositionOfAssets`, related) or an as-filed "gain on sale" row. Table rows show operating income, net income, net margin, ROE and total debt/earnings **ex-gains** (simple subtraction, no tax adjustment). The scorecard judges the ex-gains value whenever a gain or loss was found and shows the as-reported value underneath. XBRL gain tags are not signed consistently across filers, so a tag-based gain is used only when an as-filed row confirms it for that fiscal year: an income statement row labeled as a gain/loss on sale, or a cash flow reconciliation row (a gain is a negative adjustment, a loss a positive one), with the same sign and an amount within 1%. An unconfirmed tag makes no adjustment: ex-gains cells show N/A ("Gain/loss tag found but not confirmed by the as-filed statement") and the scorecard uses the reported value and says so. Only the years in the latest filing can be confirmed
- **Total debt:** long-term debt plus the current portion (when reported). The debt-vs-earnings rule uses it
- **EPS consistency:** any loss year (EPS of zero or less) in the window fails the rule; EPS growth from a zero or negative base shows "n/m". A reported diluted share count of 0 is treated as not reported, and `BasicAndDiluted` EPS and share tags are accepted
- **Cache:** `company_financials` in Neon, reused for 7 days. A Refresh button forces a refetch (limited to once per minute per company to protect SEC's rate limit)
- **Etiquette:** every SEC request carries the `SEC_USER_AGENT` header and is throttled to roughly 5 requests/second

### Story sub-tab (done)

An AI-written narrative of the business, generated from the latest annual filing text plus the stored metrics.

- **Filing text extraction:** finds the most recent 10-K / 40-F / 20-F via SEC's submissions API. For 10-Ks it pulls Item 1, Item 1A, Item 7, and the segment/concentration note. For 40-F/20-F filers, where the main document is a wrapper, it reads the EX-99/EX-13 exhibits and matches heading keywords. Each section is length-capped and flagged truncated; sections it can't find are reported as missing, never guessed
- **Nine sections**, each item tagged with its source (e.g. "Item 1A", "MD&A", "Metrics") and labeled fact or interpretation: business summary, revenue sources, where the money goes, capital management, moat assessment, screener context, top risks, red flags, questions to research
- **Per-section generation** driven from the client with a progress indicator, so no single serverless call approaches the timeout. The shared filing text is sent as an **Anthropic prompt-cached** block, so after the first call each section only pays full price for its own instruction
- **Guardrails:** filing text is treated as untrusted data in the system prompt; the model may use only the supplied metrics and text, writes "Not disclosed in the provided sections" when something is missing, and gives no buy/sell recommendation. All output is rendered with `textContent`
- **Cache:** `company_narratives` in Neon. A story is reused until a newer filing appears or Regenerate is clicked
- **Protection:** requests need a valid login session like every other route, and generations are capped per day (default 5, set with `DAILY_STORY_LIMIT`; tracked in `narrative_usage`)

### News sub-tab (done)

News context for why a stock has been moving. It is kept visually and textually separate from filing-derived data: every card carries an amber "News context" tag.

- **Inputs (`api/news.js`):** company name and ticker, a few key metrics from `company_financials`, the company's 8-K filings (6-K for foreign filers) from the last 120 days with item codes, and a server-computed price summary (start, end, high, low, largest daily moves) when available. For 6-K filers, the top of each of the 6 most recent press-release exhibits is read as a headline, since 6-Ks have no item codes
- **Price data:** FMP's current free `historical-price-eod/light` endpoint, which covers some symbols (V, KO, AAPL, XOM, JPM, TSM) but not others (B, NEM, BRK-B, SHEL return 402). When it isn't available the model is told so explicitly, price context must come from a cited source or read "Not available", and the UI says so
- **Model run:** the Anthropic Messages API with the web search server tool, capped at 5 searches, default model `claude-sonnet-5-5`. The basic `web_search_20250305` tool is used, not the newer dynamic-filtering variant: on Barrick the newer one ran 5 searches and surfaced one readable article, while the basic one used 2 searches and returned drivers, analyst actions and catalysts at the same cost
- **Output:** structured JSON (summary, price context, 1 to 3 external drivers, company events, analyst actions, upcoming catalysts, unknowns), each item tagged fact or interpretation, with a confidence on every interpretation. The model first identifies the stock's main external drivers (gold for a miner, crude for an oil company, rates for a bank) and searches those as well as the company
- **Source checking:** a cited URL is kept only if it appeared in the search results the model actually received (or is a supplied SEC filing URL). Fabricated URLs are dropped, and any item left with no verifiable source is dropped rather than shown
- **Cache and limits:** `company_news` in Neon, reused for 12 hours until Refresh is clicked. Runs are capped per day (default 10, `DAILY_NEWS_LIMIT`; tracked in `news_usage`)
- **Cost:** measured at about $0.10 per run on Barrick (two runs: $0.103 and $0.105 estimated, 21 to 36 seconds). The cost is estimated from logged token counts and a per-search fee, and is stored with each run

### Screener

`/screener` + `api/_handlers/screener.js`. Whole-market data from SEC XBRL **frames** (one line item for every filer per year), built on demand by "Refresh data" (parallel downloads, step logging), stored in `screener_metrics` → compacted into `screener_dataset`. Rules engine in `public/src/screener-rules.js` (core + optional rules, ranges, industries from SEC SIC codes in `screener_industry`, saved screens in `screener_screens`). Prices/52-week/dividend yield from Schwab for the result set. Browser caches the dataset (Cache API, keyed by build time). Sanity checks: share count from NI ÷ EPS; gross margin > 100% → N/A; net margin dropped for currency-mismatch filers.

### Portfolio

`/portfolio` (`public/src/portfolio.js`) + `api/_handlers/portfolio.js` + parsers in `api/_portfolio.js`.
- Schwab accounts are read live; imported accounts are snapshots from CSV: Fidelity "Portfolio Positions" (includes accounts linked into Fidelity, often stale) and Vanguard `OfxDownload.csv` (positions + transactions; no cost basis column).
- Accounts are keyed by last 4 digits (`csv:1234`, `schwab:1234`); owner names and full account numbers are never stored.
- Cost: broker cost, unless a hand-entered cost (`cost_map`, key `account|symbol`) matches the current share count. Vanguard imports carry the previous snapshot's cost when the share count is unchanged, or build it from Buy/Reinvestment rows when every share is traceable.
- A Fidelity linked-account copy never overwrites a Vanguard import of the same account (Vanguard's own file is fresher).
- `GET /api/portfolio?action=costs` gives average cost per ticker across accounts (chart "Your cost" line; only when every account has a cost).

### Charts

`public/src/chart-view.js` (component used by the Charts page and the Filings Price card), `charts.js` (page), `chart-data.js` (data + settings), `chart-overlays.js` (indicators + drawing tools), `chart-sync.js` (Neon sync), KLineChart 10.1.0 vendored in `public/vendor/klinecharts/`.
- Settings/drawings are written to localStorage synchronously and mirrored to Neon (`chart_state`, key = the localStorage key, last-write-wins by change time; a device's first upload uses t=1 so it never overwrites another device).
- Overlays: level lines (buy-below, intrinsic value, your cost), filing markers (E/K/Q from `/api/events`), drawing tools (trend/ray/extended, horizontal line/ray, vertical, channel, Fib, range zone, alert, note, buy plan, text; measure is not saved).
- **Adding a drawing tool:** `TOOLS` + `TOOL_GROUPS` + `defaultStyle` + `kc.registerOverlay` in chart-overlays.js; an icon in `ICONS` and any special options in `buildFloat` in chart-view.js.
- Right-click on any overlay must call `preventDefault()` in `onRightClick` (KLineChart deletes the overlay otherwise).

### Alerts and morning email

`api/cron.js` runs two Vercel cron jobs (schedules in `vercel.json`, UTC; Hobby runs each at most once a day, at some point in the hour):
- `morning` (`0 15 * * *` = 7–8am PST; 8–9am in daylight time) → `runMorning` in `api/_alerts.js`: Schwab status, index quotes (`$DJI`, `$SPX`, `$NDX`), watchlist quotes, buy-below check, alert-line check (5-minute Schwab bars since the line's `extendData.setAt`, at most 10 days back), positions, fills (`/trader/v1/orders?status=FILLED`, closed since the last good run), News tab summaries from the last day, then one Resend email. Email is sent first; fired alerts are recorded only after it succeeds, so a failed send retries tomorrow.
- `screener` (`0 10 * * *`) → `scheduledRefresh` in the screener handler: re-pulls metrics older than 6.5 days within a 240s budget, builds when all are newer than the dataset, then fills industries. Resumes the next night if it runs out of time.
- Repeat guard: `alert_state` keys. `buy:TICKER:valuationId` (cleared when price is back above buy-below), `line:TICKER:dir:level` (never cleared; moving the line changes the key), `schwab:<expiry>`.
- `GET /api/alerts` feeds the Alerts card on the Watchlist page (`public/src/alerts.js`); `POST ?action=preview` builds the email without sending or changing state; `POST ?action=test` sends a test email.

### Installable app (PWA)

`public/manifest.webmanifest` (opens `/portfolio`), `public/sw.js` (caches **icons only**: app files keep the same names when they change, so caching them would serve stale code), icons in `public/icons/` made from `logo-512.png`.

---

## Database (Neon / Postgres)

Every table is created by its route on first use (`CREATE TABLE IF NOT EXISTS`, `ALTER TABLE … ADD COLUMN IF NOT EXISTS`), so the code is the source of truth. `user_id` is always the server-side constant `'local'`.

Tables added after the original schema below: `watchlist`, `schwab_tokens`, `price_history`, `screener_metrics`, `screener_dataset`, `screener_industry`, `screener_screens`, `treasury_rate`, `portfolio_accounts`, `portfolio_settings`, `chart_state`, `alert_log`, `alert_state`, `job_runs`.

All tables carry a `user_id`. Today it is the constant `'local'`, set server-side and never read from the client; it would become the managed provider's session-derived id if the app ever goes multi-user.

```sql
-- Saved DCF valuations
CREATE TABLE valuations (
  id            SERIAL PRIMARY KEY,
  user_id       TEXT NOT NULL DEFAULT 'local',  -- server-derived, never client-supplied
  ticker        TEXT NOT NULL,
  company_name  TEXT,
  fcf_per_share NUMERIC NOT NULL,
  growth_rate_1_5   NUMERIC NOT NULL,
  growth_rate_6_10  NUMERIC NOT NULL,
  discount_rate     NUMERIC NOT NULL,
  terminal_growth   NUMERIC NOT NULL,
  margin_of_safety  NUMERIC NOT NULL,
  intrinsic_value   NUMERIC NOT NULL,
  safety_price      NUMERIC NOT NULL,
  market_price      NUMERIC,
  verdict           TEXT,                       -- 'UNDERVALUED' | 'OVERVALUED' | 'FAIRLY VALUED'
  notes             TEXT,
  created_at        TIMESTAMPTZ DEFAULT NOW()
);

-- Net cash is added later by ALTER TABLE valuations ADD COLUMN IF NOT EXISTS net_cash_per_share NUMERIC;
-- (nullable: blank means none, and old rows are unchanged)

-- Saved Reverse DCFs (Reverse DCF page). Created on first use.
CREATE TABLE reverse_dcf (
  id           SERIAL PRIMARY KEY,
  user_id      TEXT NOT NULL DEFAULT 'local',  -- server-derived, never client-supplied
  ticker       TEXT NOT NULL,
  company_name TEXT,
  price        NUMERIC,
  price_date   DATE,
  inputs       JSONB NOT NULL,                  -- units, every input box, sources, margin history
  results      JSONB NOT NULL,                  -- implied growth, required margins, EV, net cash/share
  notes        TEXT,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);

-- Cached SEC EDGAR metrics (Filings tab). Reused for 7 days.
CREATE TABLE company_financials (
  id           SERIAL PRIMARY KEY,
  user_id      TEXT NOT NULL DEFAULT 'local',
  cik          TEXT NOT NULL,                   -- zero-padded to 10 digits
  ticker       TEXT,
  company_name TEXT,
  taxonomy     TEXT,                            -- 'us-gaap' | 'ifrs-full'
  metrics      JSONB NOT NULL,                  -- years, raw series, derived ratios, FCF CAGR, coverage
  fetched_at   TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (user_id, cik)
);

-- Daily OHLCV from FMP's free tier for the Charts (api/prices.js). Refreshed once a day; real data only.
CREATE TABLE price_history (
  user_id    TEXT NOT NULL DEFAULT 'local',
  ticker     TEXT NOT NULL,
  bars       JSONB NOT NULL,                      -- [{ t (UTC midnight ms), o, h, l, c, v }], oldest first, up to 5,000 rows
  fetched_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (user_id, ticker)
);

-- AI narratives (Story sub-tab). One row per company per annual filing.
CREATE TABLE company_narratives (
  id         SERIAL PRIMARY KEY,
  user_id    TEXT NOT NULL DEFAULT 'local',
  cik        TEXT NOT NULL,
  accession  TEXT NOT NULL,                     -- the filing the story was written from
  model      TEXT,
  narrative  JSONB NOT NULL,                    -- status, meta, extracted source text, per-section output
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (user_id, cik, accession)
);

-- News context (News sub-tab). One row per company, refreshed after 12 hours.
CREATE TABLE company_news (
  id             SERIAL PRIMARY KEY,
  user_id        TEXT NOT NULL DEFAULT 'local',
  cik            TEXT NOT NULL,
  ticker         TEXT,
  result         JSONB NOT NULL,
  model          TEXT,
  searches_used  INT,
  cost_estimate  NUMERIC,                       -- estimated USD for the run
  created_at     TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (user_id, cik)
);

-- Daily cap on news runs (default 10/day, DAILY_NEWS_LIMIT)
CREATE TABLE news_usage (
  user_id TEXT NOT NULL,
  day     DATE NOT NULL,
  count   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);

-- Daily cap on story generations (default 5/day, DAILY_STORY_LIMIT)
CREATE TABLE narrative_usage (
  user_id TEXT NOT NULL,
  day     DATE NOT NULL,
  count   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);

-- Failed login attempts, for the per-IP lockout (5 failures / 15 minutes). Cleared on success.
CREATE TABLE login_attempts (
  id           SERIAL PRIMARY KEY,
  ip           TEXT NOT NULL,
  attempted_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX idx_login_attempts_ip ON login_attempts(ip, attempted_at);

-- Row-level: always filter WHERE user_id = $1 using the server-derived value.
-- The new tables are created on first request, matching how `valuations` is created.
```

---

## Costs

- One Story generation costs about **$0.33**: roughly $0.13 is the one-time cache write of the filing text, and each of the 9 sections adds about $0.03
- Stories are cached per filing in `company_narratives`, so **reloads are free**. Only a new story (first generation, or a newer filing) and Regenerate cost money
- A **section picker was considered and rejected**: it would save only about $0.13, and adding a section later pays the cache write again
- Use **Sonnet, not Haiku**, for narrative quality; the savings are small next to a worse story
- The **daily limit** is set with `DAILY_STORY_LIMIT` (default 5), which caps worst-case daily spend
- SEC EDGAR is free, so the Story's model calls are the only variable cost
