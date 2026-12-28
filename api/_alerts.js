import sql from './_db.js';
import { TRADER_BASE, SchwabNotConnected, schwabGet, slimAccount, connectionStatus, nyDay } from './_schwab.js';
import { fetchQuotes } from './_handlers/watchlist.js';
import { schwabHistory, normaliseSchwab } from './_handlers/prices.js';

// Server-side only. The morning check (cron, ~7am Pacific, after the 6:30 open) and its one email:
//  - market snapshot: Dow, S&P 500 and Nasdaq 100 from Schwab, change vs. the prior close
//  - buy-below alerts: a watchlist stock at or under the buy-below price of its latest saved valuation
//  - alert lines: price crossed a line drawn on a chart (chart_state drawings named vlAlert)
//  - digest: Schwab positions, fills since the last run, watchlist names near a trigger, News tab summaries from the last day
//  - Schwab reminder: the 7-day refresh token runs out within 2 days (or already has)
// Every alert that fires is written to alert_log (the Watchlist page lists them) and alert_state stops repeats:
// a buy-below alert re-arms once price is back above buy-below; an alert line fires once (move or redraw it to re-arm).
// Real data only: anything that can't be loaded is reported as unavailable in the email, never guessed.

const USER_ID = 'local';
const DRAW_PREFIX = 'vl.charts.v1.';
const NEAR_PCT = 10;          // same as the Watchlist page: within 10% above buy-below
const LINE_NEAR_PCT = 3;      // alert lines within 3% of price show under "near a trigger"
const LINE_LOOKBACK_DAYS = 10; // how far back an alert line's crossing is looked for (bars since the line was set)
const SCHWAB_WARN_HOURS = 48;
// Market snapshot at the top of the email (Schwab writes indexes with a $ prefix)
const INDEXES = [['$DJI', 'Dow'], ['$SPX', 'S&P 500'], ['$NDX', 'Nasdaq 100']];
const RESEND_URL = 'https://api.resend.com/emails';
const DAY = 86400000;

const num = (v) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const money = (n) => (Number.isFinite(n) ? `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : 'N/A');
const pct2 = (n) => (Number.isFinite(n) ? `${n > 0 ? '+' : ''}${n.toFixed(2)}%` : 'N/A');
const pct = (n) => (Number.isFinite(n) ? `${n > 0 ? '+' : ''}${n.toFixed(1)}%` : 'N/A');

let tablesReady = null;
export function ensureAlertTables() {
  if (!tablesReady) {
    tablesReady = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS alert_log (
          id        SERIAL PRIMARY KEY,
          user_id   TEXT NOT NULL DEFAULT 'local',
          kind      TEXT NOT NULL,          -- 'buy_below' | 'line' | 'schwab'
          ticker    TEXT,
          alert_key TEXT NOT NULL,
          level     NUMERIC,                -- buy-below price or alert line price
          price     NUMERIC,                -- the price that triggered it
          dir       TEXT,                   -- alert lines: 'above' | 'below'
          message   TEXT NOT NULL,
          fired_at  TIMESTAMPTZ DEFAULT NOW(),
          emailed_at TIMESTAMPTZ
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS alert_log_user_fired ON alert_log (user_id, fired_at DESC)`;
      await sql`
        CREATE TABLE IF NOT EXISTS alert_state (
          user_id    TEXT NOT NULL DEFAULT 'local',
          alert_key  TEXT NOT NULL,
          active     BOOLEAN NOT NULL,      -- true = fired and not re-armed yet
          updated_at TIMESTAMPTZ DEFAULT NOW(),
          PRIMARY KEY (user_id, alert_key)
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS job_runs (
          user_id TEXT NOT NULL DEFAULT 'local',
          job     TEXT NOT NULL,            -- 'morning' | 'screener'
          ran_at  TIMESTAMPTZ DEFAULT NOW(),
          ok      BOOLEAN NOT NULL,
          detail  JSONB,
          PRIMARY KEY (user_id, job)
        )
      `;
    })().catch((err) => { tablesReady = null; throw err; });
  }
  return tablesReady;
}

export async function recordRun(job, ok, detail) {
  await ensureAlertTables();
  await sql`
    INSERT INTO job_runs (user_id, job, ran_at, ok, detail) VALUES (${USER_ID}, ${job}, NOW(), ${ok}, ${JSON.stringify(detail ?? null)}::jsonb)
    ON CONFLICT (user_id, job) DO UPDATE SET ran_at = NOW(), ok = EXCLUDED.ok, detail = EXCLUDED.detail
  `;
}

export function emailConfig() {
  const apiKey = process.env.RESEND_API_KEY;
  const to = process.env.ALERT_EMAIL_TO;
  // Resend's shared test sender needs no domain of your own, but it only delivers to the Resend account's own email
  const from = process.env.ALERT_EMAIL_FROM || 'Stockinator <onboarding@resend.dev>';
  return { ready: Boolean(apiKey && to), apiKey, to, from };
}

export async function sendEmail({ subject, html, text }) {
  const cfg = emailConfig();
  if (!cfg.ready) throw new Error('email_not_configured');
  const res = await fetch(RESEND_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: cfg.from, to: cfg.to.split(',').map((s) => s.trim()).filter(Boolean), subject, html, text }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    const body = await res.text();
    console.error(`Resend failed (${res.status}):`, body.slice(0, 300)); // Resend's error body never contains the key
    throw new Error(`resend_failed_${res.status}`);
  }
  return res.json();
}

// ---------- Data ----------

// Every alert line saved on a chart: { ticker, level, dir, setAt, label, key }
export async function loadAlertLines() {
  const rows = await sql`
    SELECT key, data, updated_at FROM chart_state
    WHERE user_id = ${USER_ID} AND key LIKE ${DRAW_PREFIX + '%'}
  `;
  const out = [];
  for (const r of rows) {
    const ticker = r.key.slice(DRAW_PREFIX.length).toUpperCase();
    const drawings = Array.isArray(r.data?.drawings) ? r.data.drawings : [];
    for (const d of drawings) {
      if (d?.name !== 'vlAlert') continue;
      const level = num(d.points?.[0]?.value);
      const dir = d.extendData?.dir === 'above' || d.extendData?.dir === 'below' ? d.extendData.dir : null;
      if (!Number.isFinite(level) || level <= 0 || !dir) continue;
      const setAt = num(d.extendData?.setAt) ?? new Date(r.updated_at).getTime();
      const label = typeof d.extendData?.label === 'string' ? d.extendData.label.slice(0, 60) : '';
      out.push({ ticker, level, dir, setAt, label, key: lineKey(ticker, dir, level) });
    }
  }
  return out;
}
const lineKey = (ticker, dir, level) => `line:${ticker}:${dir}:${level.toFixed(2)}`;

async function loadWatchlist() {
  return sql`
    SELECT w.ticker, v.company_name, v.safety_price, v.intrinsic_value, v.id AS valuation_id
    FROM watchlist w
    LEFT JOIN LATERAL (
      SELECT * FROM valuations WHERE user_id = ${USER_ID} AND UPPER(ticker) = w.ticker ORDER BY created_at DESC LIMIT 1
    ) v ON TRUE
    WHERE w.user_id = ${USER_ID}
    ORDER BY w.ticker
  `.catch((err) => {
    if (/does not exist/.test(err.message)) return []; // no watchlist yet
    throw err;
  });
}

// ' (Dec 24 price)' when a quote isn't from today (holiday, before the open, no trades yet), else ''
const dayLabel = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
const oldNote = (q, now) => (q?.day && q.day !== nyDay(now) ? ` (${dayLabel(q.day)} price)` : '');

// Did price trade through the line after it was set? 5-minute bars (regular hours) since max(setAt, lookback).
async function lineCrossed(line, now) {
  const start = Math.max(line.setAt, now - LINE_LOOKBACK_DAYS * DAY);
  const json = await schwabHistory(line.ticker, {
    periodType: 'day', frequencyType: 'minute', frequency: '5',
    startDate: String(start), endDate: String(now), needExtendedHoursData: 'false',
  });
  const bars = normaliseSchwab(json?.candles, false).filter((b) => b.t >= start);
  for (const b of bars) {
    if (line.dir === 'above' && b.h >= line.level) return { price: b.h, at: b.t };
    if (line.dir === 'below' && b.l <= line.level) return { price: b.l, at: b.t };
  }
  return null;
}

// Filled orders since `since` across all Schwab accounts. Returns null when Schwab can't answer.
async function loadFills(since, now) {
  const qs = new URLSearchParams({
    fromEnteredTime: new Date(now - 60 * DAY).toISOString(), // an older GTC order can fill today
    toEnteredTime: new Date(now).toISOString(),
    status: 'FILLED',
  });
  const orders = await schwabGet(`${TRADER_BASE}/orders?${qs}`);
  const out = [];
  for (const o of Array.isArray(orders) ? orders : []) {
    const closed = Date.parse(o.closeTime || '');
    if (!Number.isFinite(closed) || closed < since) continue;
    const legs = [];
    for (const act of Array.isArray(o.orderActivityCollection) ? o.orderActivityCollection : []) {
      for (const ex of Array.isArray(act.executionLegs) ? act.executionLegs : []) legs.push(ex);
    }
    const qty = legs.reduce((s, l) => s + (num(l.quantity) || 0), 0);
    const avg = qty ? legs.reduce((s, l) => s + (num(l.quantity) || 0) * (num(l.price) || 0), 0) / qty : num(o.price);
    const leg = Array.isArray(o.orderLegCollection) ? o.orderLegCollection[0] : null;
    out.push({
      symbol: leg?.instrument?.symbol || null,
      instruction: leg?.instruction || null,
      quantity: num(o.filledQuantity) ?? (qty || null),
      price: Number.isFinite(avg) ? avg : null,
      at: closed,
    });
  }
  return out.sort((a, b) => a.at - b.at);
}

async function loadNews(tickers, since) {
  if (!tickers.length) return [];
  const rows = await sql`
    SELECT ticker, result->>'summary' AS summary, created_at FROM company_news
    WHERE user_id = ${USER_ID} AND UPPER(ticker) = ANY(${tickers}) AND created_at >= ${new Date(since).toISOString()}
    ORDER BY created_at DESC
  `.catch(() => []);
  return rows.filter((r) => typeof r.summary === 'string' && r.summary).map((r) => ({ ticker: String(r.ticker).toUpperCase(), summary: r.summary.slice(0, 600) }));
}

// ---------- Alert state ----------

async function activeKeys() {
  const rows = await sql`SELECT alert_key FROM alert_state WHERE user_id = ${USER_ID} AND active`;
  return new Set(rows.map((r) => r.alert_key));
}
async function setActive(key, active) {
  await sql`
    INSERT INTO alert_state (user_id, alert_key, active, updated_at) VALUES (${USER_ID}, ${key}, ${active}, NOW())
    ON CONFLICT (user_id, alert_key) DO UPDATE SET active = EXCLUDED.active, updated_at = NOW()
  `;
}
async function logAlert(a, emailed) {
  await sql`
    INSERT INTO alert_log (user_id, kind, ticker, alert_key, level, price, dir, message, emailed_at)
    VALUES (${USER_ID}, ${a.kind}, ${a.ticker ?? null}, ${a.key}, ${a.level ?? null}, ${a.price ?? null}, ${a.dir ?? null}, ${a.message}, ${emailed ? new Date().toISOString() : null})
  `;
}

// ---------- The morning run ----------

// send=false builds the email without sending it or changing any alert state (a dry run).
export async function runMorning({ send = true, now = Date.now(), force = false } = {}) {
  await ensureAlertTables();
  const last = await sql`SELECT ran_at FROM job_runs WHERE user_id = ${USER_ID} AND job = 'morning' AND ok`;
  const since = last[0] ? new Date(last[0].ran_at).getTime() : now - DAY;
  const active = await activeKeys();
  const fired = [];
  const problems = [];

  // Schwab connection first: prices, fills and positions all need it
  const schwab = await connectionStatus().catch(() => ({ configured: false, connected: false }));
  let schwabNote = null;
  if (!schwab.connected) {
    schwabNote = schwab.reason === 'expired'
      ? 'Schwab is disconnected (the 7-day login ran out). Prices, alerts and fills could not be checked. Reconnect from the Schwab button in the app.'
      : 'Schwab is not connected, so prices, alerts and fills could not be checked.';
  } else if (schwab.hoursLeft < SCHWAB_WARN_HOURS) {
    schwabNote = `Schwab needs a reconnect within ${schwab.hoursLeft} hours (it expires ${new Date(schwab.expiresAt).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', weekday: 'short', hour: 'numeric', minute: '2-digit' })} Pacific). After that, alerts stop until you reconnect.`;
    const key = `schwab:${schwab.expiresAt}`;
    if (!active.has(key)) fired.push({ kind: 'schwab', key, message: schwabNote });
  }

  const watch = await loadWatchlist();
  const lines = await loadAlertLines();
  const tickers = [...new Set([...watch.map((w) => w.ticker), ...lines.map((l) => l.ticker)])];
  const { quotes, schwab: quoteState } = schwab.connected ? await fetchQuotes([...tickers, ...INDEXES.map(([s]) => s)]) : { quotes: {}, schwab: 'not_connected' };
  // Index level and change vs. the prior close; N/A when Schwab has no quote (never estimated)
  const market = schwab.connected ? INDEXES.map(([sym, name]) => {
    const q = quotes[sym] || {};
    const change = Number.isFinite(q.last) && Number.isFinite(q.prevClose) && q.prevClose > 0 ? ((q.last - q.prevClose) / q.prevClose) * 100 : q.changePct ?? null;
    return { name, last: q.last ?? null, change, day: q.day ?? null };
  }) : null;
  if (schwab.connected && quoteState !== 'ok' && tickers.length) problems.push('Schwab quotes could not be loaded.');

  // Buy-below
  const near = [];
  for (const w of watch) {
    const buyBelow = num(w.safety_price);
    const price = quotes[w.ticker]?.last ?? null;
    if (!Number.isFinite(buyBelow) || buyBelow <= 0 || !Number.isFinite(price)) continue;
    const key = `buy:${w.ticker}:${w.valuation_id}`;
    const d = ((price - buyBelow) / buyBelow) * 100;
    if (price <= buyBelow) {
      if (!active.has(key)) fired.push({ kind: 'buy_below', key, ticker: w.ticker, level: buyBelow, price, message: `${w.ticker} is at ${money(price)}${oldNote(quotes[w.ticker], now)}, at or below its buy-below price of ${money(buyBelow)} (${Math.abs(d).toFixed(1)}% under).` });
    } else {
      if (active.has(key) && send) await setActive(key, false); // back above: re-arm
      if (d <= NEAR_PCT) near.push({ ticker: w.ticker, text: `${money(price)}${oldNote(quotes[w.ticker], now)}, ${d.toFixed(1)}% above buy-below ${money(buyBelow)}` });
    }
  }

  // Alert lines
  const armedLines = lines.filter((l) => !active.has(l.key));
  if (schwab.connected) {
    for (const l of armedLines) {
      try {
        const hit = await lineCrossed(l, now);
        const price = quotes[l.ticker]?.last ?? null;
        if (hit) {
          const when = new Date(hit.at).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
          fired.push({
            kind: 'line', key: l.key, ticker: l.ticker, level: l.level, price: hit.price, dir: l.dir,
            message: `${l.ticker} ${l.dir === 'above' ? 'rose to' : 'fell to'} your alert line at ${money(l.level)}${l.label ? ` (${l.label})` : ''}: traded at ${money(hit.price)} on ${when} ET.${Number.isFinite(price) ? ` Last ${money(price)}${oldNote(quotes[l.ticker], now)}.` : ''}`,
          });
        } else if (Number.isFinite(price) && Math.abs(price - l.level) / l.level * 100 <= LINE_NEAR_PCT) {
          near.push({ ticker: l.ticker, text: `${money(price)}${oldNote(quotes[l.ticker], now)}, alert line ${l.dir === 'above' ? '▲' : '▼'} ${money(l.level)}${l.label ? ` (${l.label})` : ''}` });
        }
      } catch (err) {
        if (err instanceof SchwabNotConnected) break;
        console.error('alert line check failed:', l.ticker, err.message);
        problems.push(`The ${l.ticker} alert line could not be checked.`);
      }
    }
  }

  // Digest: positions, fills, news
  let accounts = null;
  let fills = null;
  if (schwab.connected) {
    try {
      const data = await schwabGet(`${TRADER_BASE}/accounts?fields=positions`);
      accounts = (Array.isArray(data) ? data : []).map(slimAccount);
    } catch (err) {
      console.error('morning accounts failed:', err.message);
      problems.push('Schwab positions could not be loaded.');
    }
    try {
      fills = await loadFills(since, now);
    } catch (err) {
      console.error('morning fills failed:', err.message);
      problems.push('Schwab fills could not be loaded.');
    }
  }
  const posTickers = (accounts || []).flatMap((a) => a.positions.map((p) => String(p.symbol || '').replace('/', '.').toUpperCase())).filter(Boolean);
  const news = await loadNews([...new Set([...tickers, ...posTickers])], now - DAY);

  const digest = { market, fired, near, accounts, fills, news, schwabNote, problems, armedLines: armedLines.length, now };
  const email = renderEmail(digest);

  // Weekends: only send when something needs attention
  const weekday = new Date(now).toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles', weekday: 'short' });
  const weekend = weekday === 'Sat' || weekday === 'Sun';
  const shouldSend = force || !weekend || fired.length > 0 || Boolean(schwabNote);

  let sent = false;
  if (send) {
    // Email first: if it fails, nothing is marked as fired, so tomorrow's run tries again
    if (shouldSend) {
      await sendEmail(email);
      sent = true;
    }
    for (const a of fired) {
      await logAlert(a, sent);
      await setActive(a.key, true);
    }
  }
  return { sent, subject: email.subject, fired: fired.length, near: near.length, problems, email: send ? undefined : email };
}

// ---------- Email ----------

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function renderEmail({ market, fired, near, accounts, fills, news, schwabNote, problems, armedLines, now }) {
  const date = new Date(now).toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles', weekday: 'long', month: 'short', day: 'numeric' });
  const alerts = fired.filter((a) => a.kind !== 'schwab');
  const subject = alerts.length
    ? `🔔 ${alerts.length} alert${alerts.length === 1 ? '' : 's'}: ${[...new Set(alerts.map((a) => a.ticker))].join(', ')} · Stockinator`
    : schwabNote ? 'Stockinator morning brief · Schwab needs a reconnect' : `Stockinator morning brief · ${date}`;

  const html = [];
  const text = [];
  const section = (title, items) => {
    html.push(`<h3 style="margin:20px 0 8px;font-size:15px;color:#0b1b33">${esc(title)}</h3><ul style="margin:0;padding-left:18px">${items.map((i) => `<li style="margin:4px 0">${esc(i)}</li>`).join('')}</ul>`);
    text.push(`\n${title}\n${items.map((i) => `- ${i}`).join('\n')}`);
  };

  html.push(`<div style="font-family:Inter,Arial,sans-serif;font-size:14px;line-height:1.5;color:#1d2433;max-width:620px">`);
  html.push(`<h2 style="margin:0 0 4px;font-size:18px;color:#0b1b33">Morning brief</h2><div style="color:#667085">${esc(date)}</div>`);
  text.push(`Stockinator morning brief, ${date}`);

  if (market) {
    const asOf = new Date(now).toLocaleTimeString('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: '2-digit' });
    // On a holiday (or before the first trade) the numbers are the last session's: say which day
    const days = [...new Set(market.map((m) => m.day).filter((d) => d && d !== nyDay(now)))];
    const basis = days.length ? `prices and changes from ${days.map(dayLabel).join(' and ')}, not today` : 'change vs. the prior close';
    const level = (n) => (Number.isFinite(n) ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : 'N/A');
    const color = (c) => (!Number.isFinite(c) ? '#667085' : c > 0 ? '#12b76a' : c < 0 ? '#f04438' : '#667085');
    html.push(`<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin:16px 0 4px;border-collapse:separate;border-spacing:6px 0"><tr>${market.map((m) => `<td style="width:33%;padding:10px 12px;border:1px solid #e4e7ec;border-radius:8px;vertical-align:top"><div style="font-size:12px;color:#667085">${esc(m.name)}</div><div style="font-size:16px;font-weight:600;color:#0b1b33">${esc(level(m.last))}</div><div style="font-size:13px;font-weight:600;color:${color(m.change)}">${esc(pct2(m.change))}</div></td>`).join('')}</tr></table><div style="font-size:11px;color:#98a2b3;margin-left:6px">Schwab, ${esc(asOf)} Pacific; ${esc(basis)}</div>`);
    text.push(`\nMarket (${asOf} Pacific${days.length ? `; ${basis}` : ''})\n${market.map((m) => `- ${m.name}: ${level(m.last)} (${pct2(m.change)})`).join('\n')}`);
  }

  if (schwabNote) section('Schwab', [schwabNote]);
  section('Alerts', alerts.length ? alerts.map((a) => a.message) : [`No alerts fired. Watching ${armedLines} alert line${armedLines === 1 ? '' : 's'} plus buy-below prices on the watchlist.`]);
  if (near.length) section('Near a trigger', near.map((n) => `${n.ticker}: ${n.text}`));
  if (accounts) {
    const items = [];
    for (const a of accounts) {
      items.push(`Schwab ${a.type ? `${a.type.toLowerCase()} ` : ''}…${a.last4 || '????'}: ${money(a.liquidationValue)}${Number.isFinite(a.cash) ? ` (cash ${money(a.cash)})` : ''}`);
      for (const p of a.positions.filter((x) => x.assetType !== 'CASH_EQUIVALENT').slice(0, 15)) {
        items.push(`${p.symbol} ${money(p.marketValue)}${Number.isFinite(p.openProfitLoss) ? ` (open P/L ${money(p.openProfitLoss)})` : ''}`);
      }
    }
    if (items.length) section('Positions', items);
  }
  if (fills) section('Fills since the last brief', fills.length ? fills.map((f) => `${f.instruction || ''} ${f.quantity ?? ''} ${f.symbol || ''} at ${money(f.price)}`.replace(/\s+/g, ' ').trim()) : ['None.']);
  if (news.length) section('News (from the News tab, last day)', news.map((n) => `${n.ticker}: ${n.summary}`));
  if (problems.length) section('Could not check', problems);

  html.push(`<p style="margin-top:24px;color:#98a2b3;font-size:12px">Sent by Stockinator 5000 once a day around 7am Pacific. Prices from Schwab; buy-below from your latest saved valuation.</p></div>`);
  text.push('\nSent by Stockinator 5000 once a day around 7am Pacific.');
  return { subject, html: html.join(''), text: text.join('\n') };
}
