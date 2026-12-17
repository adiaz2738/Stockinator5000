# Stockinator 5000 — Product

What the app is for and who it's for. Read this to understand *why* things are built the way they are.

---

## What this is

A personal investment research web app built for a value investing workflow inspired by Warren Buffett and Mary Buffett's *The Interpretation of Financial Statements*. The goal is to replace the friction of spreadsheets and paywalled data sites with a clean, purpose-built tool that matches an existing budget tracker's design system.

This is a research tool — no payments flow through it. It is initially single-user (the builder), with optional multi-user support later.

---

## Core philosophy

- **Buffett-style value investing**: moat analysis, consistent earnings, low debt, high margins, DCF-based intrinsic value
- **Learning as you build**: the app should make the math visible and educational, not just produce an answer
- **Replaces**: Excel/Google Sheets for DCF calculations, Morningstar/Macrotrends for historical data, Finviz for screening (full-market screener built), and everyday charting in thinkorswim/TradingView (prototype built)
- **All-in-one goal (added Nov 2026)**: minimize the number of sites, apps and tabs needed day to day. Research, charts, screening, portfolio, options and (eventually) order entry in one place, with only the everyday features actually used — no bloat
- **Compounding investment**: building the tool reinforces what's being learned about investing
- **Never fabricate a number**: if a figure can't be found in the source data, the app shows N/A. AI-written text is always labeled as AI-generated and separated into fact vs. interpretation

---

## User context

- One weekly investing block: Wednesday ~10:30am–12:30pm (1.5–2 hours)
- ADHD — needs clear session goals, not open-ended exploration
- Existing design system: Financinator 5000 (dark navy/blue/green finance dashboard)
- Stack familiarity: Claude Code, Neon (Postgres), Vercel, vanilla JS or lightweight frontend
- Note-taking: Notion (primary), Obsidian (secondary)
- Brokerages: **Schwab** (thinkorswim) will hold active stock picking, including a planned new **Roth IRA** there; **Fidelity** existing account; **Vanguard** Roth stays as-is and is not part of this app
- Fidelity has no public trading API (read-only data sharing via aggregators only), so Fidelity holdings come in by CSV export. Schwab has a Trader API for individuals (positions, quotes, price history, option chains, orders), which is the planned integration
- Does not day trade. Learning options (goal: identify underpriced options; cash-secured puts at or below the DCF buy-below price)
- Market opens 6:30am Pacific — automation should remove the need to be at a screen at the open

*Update (Dec 2026):* the Roth IRA moved from Vanguard to Schwab (in-kind transfer). Accounts now tracked: Schwab (live API, including the Roth), Fidelity (CSV), and a small Vanguard account kept open (CSV). Investing rules: [INVESTING_RULES.md](INVESTING_RULES.md).

---

## Wednesday study session

Each Wednesday block should end with either:
- A new saved valuation in the app (applied learning), or
- A screener run that surfaces a candidate stock for next week

The app and the study plan should compound: studying a company → loading it in Filings and reading its Story → checking the scorecard → valuing it in the calculator → saving the verdict creates a repeatable research loop. Once the cross-company screener exists, it becomes the candidate-finding step at the front of that loop.

---

## What this does NOT do

- Handle payment information of any kind
- Hold money or replace the broker's own confirmations: orders always go through Schwab, and Fidelity is read-only (CSV)
- Level 2 / time & sales (deferred, see All-in-One Platform)
- Make buy/sell decisions or trade fully automatically — order entry is human-confirmed (Level 1) or pre-placed broker-side orders (Level 2); a fully automated bot is not planned without guardrails. The AI Story is explicitly instructed to give no buy/sell recommendation, and every Story carries an "AI-generated from SEC filings. Verify against the filing. Not financial advice." disclaimer

---

## If this is ever productized

Not planned, but if the app is ever sold or opened to other users:

- **Auth:** replace the single-user login with a managed provider such as Clerk rather than hand-rolling multi-user auth. Derive `user_id` from the verified session, never from the client, and migrate the existing `'local'` rows to the real user id
- **Money:** add per-user cost limits and a paid plan. Today `narrative_usage` is keyed by `user_id`, so per-user caps are a small step, but nothing bills anyone
- **Shared data:** make `company_financials` and `company_narratives` **global**, not per-user. SEC filings are the same for everyone, so each story is paid for once and every user reads it free
- **Before opening signups:** add rate limiting beyond the login lockout, error monitoring, and a pen test, including IDOR checks with a second account
- **Legal:** add terms of service and a "not financial advice" page, and check licensing before redistributing any paid data source (EDGAR itself is public, but a paid provider such as FMP's paid tier may restrict redistribution)
- **Keep the groundwork in place:** keep every query filtered by `user_id`, keep the login code isolated in `api/_auth.js` so it can be swapped, and keep all secrets in env vars
