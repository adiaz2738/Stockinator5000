# Stockinator 5000 — Roadmap

What's built, what's next, and what's parked. Technical details live in [ARCHITECTURE.md](ARCHITECTURE.md); the why behind past choices in [DECISIONS.md](DECISIONS.md).

**Rule for new ideas:** they go to *Parked* unless they block day-to-day use. Real bugs get fixed right away.

---

## Next up (in order)

1. **Options chain view** (All-in-One F): cash-secured puts at or below the buy-below price, ~30–45 days, liquidity filters, annualized return, earnings-date flag.
2. **Order ticket** (All-in-One G, Level 1): app builds the order, Anthony reviews and sends; broker-side brackets after.
3. **Trade journal** (All-in-One H): fills from Schwab transactions plus notes. (Fills already show read-only in Portfolio → Orders.)

## Parked

- **Home page headlines**: market news on Home once a reliable source is picked (the Home page has no headlines yet)
- In-app AI chat (costliest feature; needs a message cap)
- Filings quality extras: ROIC, owner earnings, stock-based comp % of revenue, goodwill % of assets
- Custom growth calculations in Statements (total and yearly growth from any chosen period)
- Story tab support for S-1 / 424B4 filings (section headings differ from 10-K items)
- Per-share-class companies (Visa, Berkshire): EPS and share counts are reported per class / per Class-A equivalent with custom tags, so market cap, P/E, P/B, P/S show N/A. Fix = cover-page share counts per class (1 BRK.B = 1/1,500 BRK.A)
- Metric refinements: attributable FCF after minority interests, D/E on attributable equity
- thinkorswim bridge ideas (Dec 2026, early): generated thinkScript with buy-below lines / a "vs buy-below" watchlist column, "Send to TOS" watchlist CSV export. thinkScript can't fetch outside data, so anything baked in is a snapshot
- Managed auth provider, only if multi-user happens
- **Real-time alerts** (needs Vercel Pro): Hobby runs a cron job at most once a day, so alerts are a daily ~7am check today. On Pro, run the alert part of `runMorning` (api/_alerts.js) every 5–15 minutes in market hours and email each alert as it fires; keep the 7am brief as is. The alert state and log tables already support it

---

## Status

| Area | State |
|---|---|
| **Portfolio extras** (Dec 2026) | **Done.** Today's P/L and Open P/L in dollars (with %), avg cost under price, est. yearly dividends (Schwab `divAmount`/`divYield`), value over time (one snapshot per day in `portfolio_snapshots`), read-only Orders card (Schwab open orders + fills, last 30 days); Home shows an open-orders line |
| **Home page** (`/`, Dec 2026) | **Done.** The app opens here (Calculator moved to `/calculator`). Dow / S&P 500 / Nasdaq 100 / VIX cards from Schwab (`/api/home`) that switch one intraday 5-minute chart, an Alerts panel (fired alerts from `alert_log`, "new" since the last visit), portfolio summary + top holdings (same model as Portfolio), buy zone (watchlist names closest to buy-below). Refreshes every minute while the market is open |
| **Phase 1 — DCF Calculator** | **Done.** Calculator, step-by-step breakdown, saved valuations (Neon), FMP ticker auto-fill for company name, logo/branding |
| **Reverse DCF page** | **Done.** "What is the price assuming?" Separate from the forward calculator: implied growth (Panel A) and required operating margin (Panel B). Saved to the `reverse_dcf` table |
| **Filings tab** (was Phase 2/3) | **Done.** SEC EDGAR XBRL data, 10-year metrics table, screener scorecard, trend charts, Send to Calculator, Neon cache |
| **Story sub-tab** | **Done.** AI narrative from the latest annual filing |
| **News sub-tab** | **Done.** "Why is the stock moving": web-search news context plus recent 8-K/6-K filings, labeled amber "NEWS CONTEXT, NOT FROM FILINGS" |
| Auth | **Single-user login done** (username/password, signed session cookie, DB-backed lockout). Multi-user auth (Clerk) not built; `user_id` is still the hardcoded `'local'` |
| **Screener** (Round A) | **Done.** `/screener` page + `api/_handlers/screener.js` (served by `company.js`, URL `/api/screener`). Data from SEC XBRL frames (one line item for every filer per calendar year; 14 metrics × tag fallbacks × 5 years), refreshed on demand one metric per call with a progress bar, stored in `screener_metrics`, compacted into `screener_dataset` (ratios per company per year). Rules engine in `public/src/screener-rules.js`: 7 core + 3 optional rules with editable thresholds, "pass at least N", missing data skip/fail, "rule must hold N of 5 years"; must be measurable on 60% of active rules. Results sortable, value history popup, row opens Filings, + watchlist. |
| **Filings valuation and growth** | **Done.** "Valuation today" tiles (market cap, EV, P/E, P/B, P/S, P/FCF, EV/EBIT, FCF yield, dividend yield, earnings yield vs. the 10-year Treasury from `/api/treasury`, cached daily) from the Schwab price and the latest fiscal year; growth summary (3/5/10-year CAGR of revenue, EPS, book value per share, FCF, dividends per share). New metrics: dividends per share, shares outstanding, book value per share. |
| **IPO companies** (S-1 / 424B4) | **Done.** No annual XBRL yet (IPO registration statements carry none): Filings reads the IPO prospectus's own statement tables (`findLatestProspectus`, `factsFromStatements` in `_statements.js`) into the same metrics pipeline. Yearly columns go to the 10-year table; six-month columns and the interim balance sheet show in a "Latest interim results" card. Companies that group expenses by type (no cost of revenue) get an "Operating expenses as filed" card with % of revenue; gross margin and SG&A rules stay N/A with a note. Convertible notes are kept out of long-term debt (they convert at the IPO); per-share figures carry a pre-IPO share-count note. The first 10-K takes over automatically. Form 10 listings (10-12B / 10-12G, no IPO) and bank statements read the same way since Dec 2026. Banks have their own rows and scorecard. Story tab still needs 10-K headings (S-1 support later). |
| **ETFs, funds and indexes on Filings** | **Done (Dec 2026).** Tickers not on SEC's company list are checked against SEC's fund list (`company_tickers_mf.json`) and a set of index names ($SPX/^GSPC/SPX, $DJI, $NDX, $COMPX, $RUT, $VIX). Funds get a card with the Schwab quote, 52-week range, yield and EDGAR links filtered to the fund's own series (N-CSR, 497K, N-PORT) plus the Price chart; indexes get the quote and a button to load the ETF that tracks it. Metrics/Statements/Story/News say "not available". Helper: `api/_fund.js`. Later: top holdings from N-PORT. |
| **Nav search** | **Done (Dec 2026).** Search box next to the logo on every page (`public/src/nav-search.js`, `/api/search` in the company group): suggests tickers and names from SEC's company and fund lists plus indexes; Enter opens Filings, each row has a Chart link; `/` focuses it. Icon-only at 1101–1280px and on phones. |
| **Screener** (Round B) | **Done.** Industry from each company's SEC SIC code, looked up only for companies that pass the rules and cached in `screener_industry`; toggles to exclude biotech/pharma (2833–2836, 8731) and banks/insurers/asset managers (6000–6499, 6700–6799 except REITs), both off by default, plus "only this industry". Price from Schwab for the result set; market cap = price × latest diluted shares (new `shares` metric); P/E = price ÷ latest full-year diluted EPS; filters for market cap, P/E, price and buy zone only. Buy zone tag vs. the latest saved valuation's buy-below price. Saved screens in `screener_screens`. Refresh data skips metrics pulled in the last 20 hours. Weekly auto-refresh: nightly cron re-pulls data older than ~a week |
| **Filings Buffett checks** | **Done.** 10-year rows and a scorecard section (not counted in the core score): depreciation % of gross profit (≤10%), R&D % of gross profit (informational), capex % of net income (≤50%), diluted share count change (not rising in 75% of years); return on retained earnings (3/5/10 yr) in the growth summary |
| **Statements tab** | **Done.** As-filed balance sheet, income statement and cash flow as separate tabs, matching the 10-K layout (document tables replace segment-split R pages); newest periods first; YoY % toggle (same period a year earlier) |
| **Screener** (Round C) | **Done.** Ranges (min–max) for market cap, P/E, P/B, P/S and price; multi-select add to watchlist; ticker links open in a new tab; plain-screener mode (rules All/None); industry picker (multi-select, only/exclude, biotech and financials presets) with full-market industry lookup during Refresh; browser-cached dataset; column header help; search by ticker or name (within results or all companies); share-count and gross-margin sanity checks; faster parallel refresh with visible errors and build logging |
| **Charts** (All-in-One B) | **Done (1.0, Nov 2026).** KLineChart 10.1.0 on Schwab data (daily and intraday, live candles), drawing tools, EMA/SMA, compare, valuation lines (buy-below, intrinsic value) plus **your average cost** from Portfolio, **earnings (E), 10-K (K) and 10-Q (Q) markers** from SEC (click opens the filing), drawings and settings **saved to Neon** (`chart_state`, synced between devices via `chart-sync.js`), Fibonacci labels thinned when crowded, touch/phone layout, + Watchlist button |
| **Schwab connection** (All-in-One A) | **Done (read-only).** OAuth via `api/schwab.js` (`/api/schwab/connect`, `/callback`, `/status`, `/accounts`, `/disconnect`, routed by a `vercel.json` rewrite), encrypted tokens in `schwab_tokens`, 30-min auto-refresh, 7-day reconnect, nav status button and `/schwab` accounts/positions page. Connect on the live site (Schwab requires the https callback); localhost uses the same Neon tokens |
| **Charts on Schwab data** | **Done.** `api/prices.js` uses Schwab price history when connected (FMP, then sample files, as fallbacks); intraday 1m/5m/15m/30m from Schwab, 1h/4h built from 30m (session-anchored at 9:30 ET); intraday times in Pacific; extended-hours toggle (gear → Session); live candles via the Schwab streamer (`public/src/schwab-stream.js`, LEVELONE_EQUITIES) with a LIVE dot and a data-source label |
| **Watchlist** (All-in-One D, part 1) | **Done.** `/watchlist` page + `api/watchlist.js` (`watchlist` table). Schwab's API has no watchlists, so tickers are added here (paste a list to import). Live Schwab prices, today's change, intrinsic value and buy-below from the latest saved valuation, distance to buy-below, BUY ZONE / NEAR flags, sorted closest first; "+ Watchlist" on Filings; rows open Filings. Alerts card lists alert lines and sent alerts |
| **Alerts and morning email** (All-in-One D/E) | **Live (Dec 2026).** One email a day around 7am Pacific, just after the open (Vercel cron, Hobby = once a day): market snapshot (Dow, S&P 500, Nasdaq 100), buy-below alerts (watchlist at or under its latest buy-below; re-arms once back above), alert-line crossings (5-minute Schwab bars since the line was set; fires once), Schwab reconnect reminder 2 days before the 7-day login runs out, and a digest (Schwab positions, fills since the last brief, watchlist names within 10% of buy-below or 3% of an alert line, News tab summaries from the last day). Weekends send only if something needs attention. Tables `alert_log`, `alert_state`, `job_runs`. Alerts card on the Watchlist page with Preview email and Send test email. Nightly Screener refresh (`/api/cron?job=screener`). Real-time alerts parked until Pro |
| **Portfolio** (All-in-One D) | **Done (Nov 2026).** `/portfolio`: live Schwab accounts plus CSV imports (Fidelity positions incl. accounts linked into Fidelity; Vanguard OfxDownload.csv), holdings merged by ticker with per-account lots, totals (value, today, gain, cash), account chips, buy-below tags, allocation bars. Hand-entered cost ("Set cost", valid only while the share count matches), editable cash on imported accounts, rename for Schwab accounts (`label_map`). Tables `portfolio_accounts`, `portfolio_settings` (ticker_map, cost_map, label_map) |
| **Drawing tools round** | **Done (Dec 2026).** Range zone, alert line (saves price + direction; emailed by the morning check), pinned note, buy plan (entry/stop/target, R/R, shares from a position size), measure (M, not saved); snap to candles, hide all, lock all; right-click opens options (never deletes); Ctrl+Z / Ctrl+Shift+Z undo-redo; Shift+wheel pans |
| **Installable app + mobile** | **Done (Nov 2026).** PWA (`manifest.webmanifest`, `sw.js` caches icons only, opens to Portfolio), ← → buttons in the app window, hamburger drawer under 1100px, compact one-line nav 1101–1750px, Watchlist keeps its sideways scroll during live ticks |

---

## All-in-One Platform plan (Nov 2026)

Goal: make Stockinator the one place for research → decide → execute → monitor, replacing day-to-day use of thinkorswim, TradingView and Finviz. Only the features actually used; no bloat. Build order: see "Next Up" above.

### Prerequisites (do first — approval takes time)

1. Open the Schwab Roth IRA
2. Register at developer.schwab.com, request **Trader API – Individual**, wait for approval, then create an app (callback URL on stocks.financinator.online)
3. Check the Roth's options approval level (cash-secured puts and covered calls are usually allowed in an IRA; no margin)

### A. Schwab connection (read-only first)

- OAuth connect flow, tokens stored server-side in Neon, weekly re-authorize prompt (7-day refresh token), visible connection status
- Positions, balances and cost basis across all Schwab accounts
- Quotes and price history for charts; option chains for later
- No order placement in this step

### B. Charts

**Library:** prototype **KLineChart** (Apache 2.0, drawing tools built in) first; fall back to TradingView **Lightweight Charts** (Apache 2.0, attribution required, but no built-in indicators or drawing tools) if KLineChart's editing doesn't feel right. TradingView's Advanced Charts library is not licensed for personal projects. Optional quick win: embed the free TradingView widget meanwhile (TradingView's data only; can't show our own overlays).

**History (prototype stage, Nov 2026; Charts is now 1.0, see Status):** a KLineChart prototype went live: a full-viewport Charts tab (`/charts`, `/chart/TICKER`) and an interactive Price card at the top of the Filings company view. Both use one component (`public/src/chart-view.js`; page shell `charts.js`, data and settings `chart-data.js`, drawing tools and indicators `chart-overlays.js`). **Price data for any ticker** comes from `api/prices.js` (FMP free tier, up to the 5,000-row cap, about 20 years of daily bars; cached in the `price_history` table and refreshed once a day); a symbol the free plan refuses shows "Price data for this ticker isn't available on the free data source yet. It will be once Schwab is connected." The committed files in `public/sample/` (AAPL, MSFT, V) are the fallback. Daily opens on the last ~2 years with a Fit all button. The Price card can **Expand in place** (a full-viewport overlay, no navigation; Minimize or Esc returns to the same scroll position and chart state) and has an "Open in Charts" link. Drawings and indicator settings are shared per ticker across every chart; timeframe, zoom, volume options and compare tickers are independent per location. Drawings and settings are in localStorage for now; Neon persistence is a TODO in `chart-data.js`.

**Must have (everyday features):**
- **Candlesticks only** (no line/bar/other chart types needed)
- Zoom in/out and scroll; timeframes (intraday through weekly/monthly)
- Indicators: **50 and 200 day EMA and SMA** (computed in-app). No MACD etc. needed
- **Volume bars** at the bottom, customizable (color, opacity, height) so they look clean and stay out of the way
- Drawing tools: trend lines, horizontal lines, vertical lines (important dates), parallel channels, Fibonacci retracement
- Line editing: solid/dashed/dotted, color, width; **endpoints infinite or fixed on either or both ends**; text labels on lines; price labels; choose which data shows on a line (e.g. price, % change, number of days/bars spanned)
- Drawings saved per ticker in Neon and restored on reload
- **Multiple charts**, open a chart in a new tab (each chart has its own URL, e.g. `/chart/MSFT`), and full-screen view
- **Compare tickers**: overlay other symbols as % change lines

**Value overlays (things thinkorswim/TradingView can't show):**
- DCF buy-below price line (from saved valuations)
- Cost basis and positions (from Schwab)
- Option strikes and expirations for held or candidate options
- Earnings and 10-K filing date markers, linked to Filings/News
- Later: implied volatility history pane

### C. Screener

Built (see Status: Screener Rounds A–C). Weekly auto-refresh runs from the nightly cron (see Alerts and morning email).

### D. Portfolio, watchlist and alerts

- Portfolio view: Schwab positions (live) + Fidelity positions (CSV import), each compared to its saved DCF value and buy-below price
- Watchlist with buy-below prices
- Daily Vercel cron checks prices and emails an alert when something is near or below its buy-below price

### E. Morning digest / Wednesday brief

- ~7am Pacific email (built): index snapshot, positions, overnight fills, anything near a trigger, News tab highlights
- Wednesday pre-study brief: watchlist vs. buy-below, a screener run, 1–2 things worth looking at

### F. Options chain view (after options study Sections 3–5)

- Filtered to the strategy: cash-secured puts with strikes at or below the DCF buy-below price, ~30–45 days out, minimum open interest, maximum bid-ask spread
- Shows annualized return on cash secured, and flags any option that expires after an earnings date

### G. Order entry (levels of automation)

| Level | What | Status |
|---|---|---|
| 0 | Alerts only | Part of D |
| 1 | **Pre-filled order ticket** — app builds the order, user reviews and clicks Send | Planned |
| 2 | **Broker-side orders**: GTC limit entries plus OCO brackets (e.g. close a short put at 50% of max profit) held at Schwab, so they execute without a device or the app being up | Planned |
| 3 | Fully automated bot | Later, only with guardrails: dry-run mode first, max position size, daily loss limit, kill switch |

Practice in thinkorswim paperMoney or with small positions before relying on Levels 1–2.

### H. Trade journal

- Fills pulled automatically from Schwab transactions; add thesis/notes per trade; review later

### Deferred

- **Level 2 and time & sales** — dropped for now. Schwab streams Level 2 books but appears to have no time & sales feed, and Level 2 alone isn't worth the WebSocket work yet

---

## Later / optional

- **Charts: fix Fib label overlap at dense zoom** (level labels collide with each other and with the lines when the retracement is small on screen)
- **User-written moat notes** per company, saved to the DB (the Story tab's moat assessment is AI-generated; personal notes are not built)
- **Public access (formerly Phase 4):** a public calculator with no login and no save, plus saved valuations and notes for logged-in users, which would need the managed auth provider from "If This Is Ever Productized". Ties into the personal finance website concept (separate project)
- **FMP paid upgrade** if EDGAR's coverage or speed becomes the bottleneck for screening

---

## Build history

Done:

1. DCF Calculator (frontend only) — Phase 1a
2. Neon DB + save/load valuations — Phase 1b
3. FMP ticker auto-fill and branding
4. Filings tab: SEC EDGAR metrics, scorecard, charts, Send to Calculator
5. Story sub-tab: filing text extraction, then per-section AI generation
6. News sub-tab: recent SEC 8-K/6-K filings, price history where available, and web-search news context

Also done since: operating margin on the Filings tab (ratio row, chart, informational scorecard line) and the Reverse DCF page with net cash in the forward calculator.

Also done (Nov 2026): Schwab connection (read-only), charts prototype on Schwab data, watchlist, full-market Screener (Rounds A–C), Statements tab, IPO prospectus support, Filings valuation tiles, growth summary and Buffett checks.

Next (see Next Up above): Options chain view → Order ticket → Trade journal. Level 2 / time & sales deferred.

Also done (Nov–Dec 2026): Screener finish round, Portfolio, installable app, Charts 1.0, drawing tools round.
