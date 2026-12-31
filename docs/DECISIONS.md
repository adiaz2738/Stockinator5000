# Stockinator 5000 — Decisions and gotchas

Why things are the way they are, and the traps already found. Newest topics are not necessarily last; grouped by area. Add to this when something non-obvious is learned.

---

## Working agreements

- Claude commits and pushes to `main` after each checked change (Anthony's rule since Dec 16, 2026). Vercel, Schwab, FMP and Resend settings and env vars stay his.
- Neon is connected to Claude (Dec 2026): reads and needed SQL are fine; destructive SQL only on request.
- Data honesty: N/A beats a guess. Root-cause a bad number before patching it.
- New ideas are parked unless they block daily use; the order in ROADMAP.md "Next up" is agreed with Anthony.
- Repo moved to `E:\Projects\stockinator5000` (Dec 2026). GitHub: `adiaz2738/stockinator5000`. Pushing to `main` deploys to Vercel.

## Hosting / API

- Vercel Hobby allows 12 functions per deployment; every non-underscore file in `api/` counts. Endpoints are grouped into 5 functions and routed by `vercel.json` rewrites. Helpers must be underscore-prefixed or they become public endpoints.
- `.env.local` is loaded by `api/_env.js` for `vercel dev` (never overrides a variable already set; skipped on real deployments). The Vercel project has no "Development" env vars, so localhost uses only `.env.local` — its login password can differ from the live site's.
- Login lockout: 5 failures per IP in 15 minutes (`login_attempts`). Localhost is IP `::1`.

## SEC data

- IPO companies have no XBRL until their first 10-K; Filings reads the prospectus (424B4 / S-1) tables instead and labels it.
- A company that lists without an IPO (OTC to Nasdaq, spin-off) files a Form 10 (`10-12B` / `10-12G`) and no prospectus. Filings reads it the same way until the first 10-K (WCCB, Dec 2026).
- Banks get their own rows and scorecard in Filings (`metrics.bank`, Dec 2026). A company counts as a bank when deposits are at least 50% of assets and net interest income at least 40% of revenue in the latest year, so Goldman, Schwab and Amex keep the regular view. Revenue = net interest income (before the provision) + noninterest income. Deposits are never counted as debt, and EV is hidden.
- Year-end shares can sit only in the balance sheet's "Common stock" label; weighted average shares give a wrong book value per share after a big stock issue.
- Per-share-class companies (Visa, Berkshire) report EPS/shares per class or per Class-A equivalent with custom tags, so share-based metrics are N/A (parked fix: cover-page share counts).
- Screener sanity checks exist because XBRL frames contain unit mistakes: share count from NI ÷ EPS, gross margin > 100% → N/A, net margin dropped for currency-mismatch filers.

## Schwab

- Symbols: Schwab writes share classes with a slash (`BRK/B`); the app, SEC and Vanguard files use a dot or space. Convert with `toSchwabSymbol` for quotes, price history and the streamer; map back on the way out.
- `averagePrice` of 0 means Schwab has no cost basis (e.g. shares transferred in). Treat it as missing, never as $0.
- Account `type` is only CASH or MARGIN — an IRA shows as "Cash" or "Margin". Users name accounts via `label_map`.
- The refresh token expires after 7 days; the only fix is logging in again. Connect on the live site (Schwab needs the https callback); localhost shares the same tokens through Neon.
- **"Today" only means today (Dec 2026):** Schwab's change fields describe the last priced session, not today. Mutual funds (VTSAX) get one price a day in the evening, thin stocks can skip a day, and before the open everything is from the prior session. Every quote goes through `slimQuote` (`api/_schwab.js`), which adds `day`, the New York date of the price; pages use `public/src/quote-day.js` to show an older change in grey with its date, and the portfolio's day total only counts holdings priced in the current session (`buildModel` → `sessionDay`). New code that shows a quote must use both.
- A mutual fund quote has `nAV` and `netChange`, no `lastPrice`. Schwab's own sample shows `nAV` and `tradeTime` as 0; 0 means "none", so the price is then undated and never counted as today's.
- Home, Portfolio and Watchlist refresh every minute in market hours, every 5 minutes otherwise, and when a hidden tab is shown again (`autoRefresh`).
- Schwab's price history can come back with only the newest bar for a long-listed stock (APO, Dec 28, 2026). `api/_handlers/prices.js` asks again with `period=20` and never replaces a full saved history with a short one.
- Checked against live data (Dec 28, 2026): a fund's `tradeTime` is when its price was posted (VTSAX: 6:45pm ET on the price's own date), and `closePrice` equals the prior daily close. On an ex-dividend day Schwab appears to lower `closePrice` by the dividend (USFR), so the day change leaves the dividend out.
- Daily chart bars saved during market hours aren't reused after the close (`schwabCacheFresh`), because their last bar is half finished.

## Portfolio imports

- Fidelity's positions CSV includes accounts linked into Fidelity from other brokers, but their numbers can be months old (the linked Vanguard data was from Feb 2025). A linked copy never overwrites a direct Vanguard import of the same account.
- Vanguard's `OfxDownload.csv` has positions + transactions and no cost-basis column; its position list can lag a transfer by days (cash that already moved may still be listed — use "Edit cash").
- Brokers don't carry per-lot cost basis on IRA transfers (no tax reporting in IRAs), so Schwab shows "Incomplete". Hand-entered costs fill the gap and only apply while the share count matches.
- Only the last 4 digits of account numbers are stored; owner names are stripped.

## Charts

- Drawings and chart settings: localStorage first (fast, offline), mirrored to Neon `chart_state`. Conflict rule: newest change wins; a device's first upload uses time 1 so a fresh device can't wipe another's drawings.
- KLineChart deletes an overlay on right-click by default; every `createOverlay` passes `onRightClick` that calls `preventDefault()`. Right-click opens the drawing's options instead.
- Alert lines (`vlAlert`) store the price (`points[0].value`) and direction (`extendData.dir`, set from the last price when placed or moved). The alerts job (ROADMAP step 1) reads them from `chart_state`.
- Measure is never saved. Undo/redo keeps up to 100 snapshots per ticker per page load.
- Filing markers come from SEC submissions: 8-K with Item 2.02 = earnings (E), 10-K/20-F/40-F (K), 10-Q (Q).

## App shell

- The service worker caches icons only: app files keep the same names when they change, so caching them would serve stale code after a deploy.
- Nav: one line down to 1101px (compact labels up to 1750px, small logo up to 1450px, so the search box keeps at least ~230px; the installed app's back/forward buttons take ~85px, so check nav widths with them showing), hamburger drawer below 1100px. Back/forward buttons only appear in the installed app.
- Live price ticks re-render the Watchlist inside a persistent scroll container, otherwise phones lose their sideways scroll.

## Email and alerts

- Resend (Dec 2026): the account is at its domain limit, so the morning email sends from Resend's shared `onboarding@resend.dev` (like Financinator's digest). That sender only delivers to the Resend account's own email, so `ALERT_EMAIL_TO` must be that address. `ALERT_EMAIL_FROM` can later point at a verified domain without a code change. Separate API key for Stockinator (`RESEND_API_KEY`).
- One email a day (Dec 2026 decision): Vercel Hobby crons run at most once a day, so alerts ride in the ~7am Pacific brief (moved from 6am on Dec 17, 2026 so the index snapshot shows the open; Anthony isn't up at 6). Real-time alerts are parked until a Pro upgrade (see ROADMAP → Parked).
- Cron times are UTC and don't follow daylight saving, and Hobby fires anywhere inside the hour: `0 15 * * *` is 7–8am in winter and 8–9am in summer. Move it to `0 14 * * *` in March to keep ~7am.
- An alert line fires once. Drawings have no stable id, so the key is ticker + direction + price to the cent; dragging the line to a new level makes a new alert.
- Crossings are checked on 5-minute bars that start after the line was set, so a touch inside the first 5 minutes can be missed; the buy-below check uses the price at check time (at ~7am, a live price shortly after the open).
- **Home page market status (Dec 2026):** open/closed and closing time come from Schwab's `/marketdata/v1/markets?markets=equity` (`isOpen`, `sessionHours.regularMarket`), so holidays and half days are right. If Schwab's answer is missing or changes shape, `/api/home` returns `market: null` and the page hides the status instead of guessing from the clock.
- **Portfolio value history (Dec 2026):** snapshots are saved by the browser (Home or Portfolio, at most every 5 minutes, the day's last one wins, keyed by New York date) from the same `buildModel` numbers the page shows, and only when Schwab and every quote loaded, so a disconnected account never records a falsely low total. The cron doesn't write them because the portfolio model lives in the front end. Days the app isn't opened have no point. The change shown includes deposits and withdrawals.
- **Dividend estimate:** shares × Schwab's `fundamental.divAmount` (yearly per share), else value × `divYield`; holdings with neither are listed as unknown, never guessed.
- **Orders card:** `/trader/v1/orders` over the last 365 days (a GTC order can be old), child orders (brackets, OCO) flattened; only the last 4 digits of an account number leave the server.
