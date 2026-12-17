# Stockinator 5000 — Setup and running it

## Where things are

- Local repo: `E:\Projects\stockinator5000` (external drive)
- GitHub: `adiaz2738/stockinator5000`, branch `main`. Pushing to `main` deploys to Vercel.
- Live: https://stockinator5000.vercel.app (planned custom domain: stocks.financinator.online)
- Database: Neon project **Stockinator5000**
- Vercel project: **stockinator5000** (linked in `.vercel/`)

## Run it locally

1. Open a terminal in `E:\Projects\stockinator5000`.
2. `vercel dev` → http://localhost:3000. There is no `npm run dev` (adding one that calls `vercel dev` causes a recursion error).
3. Static files update on browser refresh; `api/` changes take effect on the next request.
4. Sign in with the username and password in `.env.local` (they can differ from the live site's, which live in Vercel).

## Environment variables

Set in `.env.local` for localhost and in Vercel → Settings → Environment Variables for the live site (Production, and Preview if used). Names only here; never commit values.

| Name | What it's for |
|---|---|
| `NEON_DATABASE_URL` | Neon Postgres connection string |
| `APP_USERNAME`, `APP_PASSWORD` | the single-user login |
| `SESSION_SECRET` | signs the session cookie |
| `SEC_USER_AGENT` | required by SEC EDGAR (descriptive, with an email) |
| `ANTHROPIC_API_KEY` | Story and News tabs (`ANTHROPIC_MODEL` optional) |
| `FMP_API_KEY` | ticker name lookup and price fallback |
| `SCHWAB_APP_KEY`, `SCHWAB_APP_SECRET`, `SCHWAB_CALLBACK_URL` | Schwab Trader API (callback is the live https URL) |
| optional | `DAILY_STORY_LIMIT` (5), `DAILY_NEWS_LIMIT` (10), `COOKIE_DOMAIN` (unset = host-only cookie) |
| `RESEND_API_KEY` | Resend API key for the morning email (Resend → API keys → Create, name it "Stockinator", Sending access). Separate from Financinator's key so either can be revoked alone |
| `ALERT_EMAIL_TO` | where the morning email goes. With the default sender this must be the email the Resend account signed up with |
| `ALERT_EMAIL_FROM` | optional. The "From" line, as `Name <address>`. Unset = `Stockinator <onboarding@resend.dev>`, Resend's shared test sender (no domain needed, but it only delivers to the Resend account's own email). To send anywhere else, use an address on a domain verified in Resend, e.g. `Stockinator <alerts@your-verified-domain.com>` |
| `CRON_SECRET` | random string, 32+ characters; Vercel sends it to `/api/cron` so only the scheduler (or you, logged in) can run jobs |

After adding a variable in Vercel, redeploy for it to take effect.

## Database

Tables create themselves on first use, so a fresh Neon database needs no manual schema. The original schema is in [ARCHITECTURE.md](ARCHITECTURE.md#database-neon--postgres).

## Schwab

- Connect from the live site (Schwab's callback must be https). The nav button shows days left on the 7-day link; reconnect from `/schwab` when it runs out.
- localhost uses the same tokens (stored in Neon), so connecting on the live site also connects localhost.

## Install as an app

- PC (Chrome): install icon in the address bar. Android: Chrome menu → Install app. iPhone: Share → Add to Home Screen.
- It opens to Portfolio. Sign in once inside the app.

## Troubleshooting

- **Login rejected on localhost:** check `APP_USERNAME`/`APP_PASSWORD` in `.env.local` (case-sensitive). Five failures in 15 minutes locks that IP out for 15 minutes (`login_attempts` table).
- **Charts blank in a new tab on localhost:** the browser's 6-connections-per-host limit; the chart retries after 45 seconds, or click the message.
- **Screener "Could not load" right after a deploy:** run Refresh data once; tables are created on first use.
