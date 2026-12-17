import { requireAuth } from '../_auth.js';
import { MARKET_BASE, SchwabNotConnected, schwabGet } from '../_schwab.js';
import { schwabHistory, normaliseSchwab } from './prices.js';

// Home page market snapshot (Schwab only; real data or null, never estimated).
//   GET /api/home               { schwab, indexes: [{ sym, name, last, prevClose, open, high, low, change, changePct }], market }
//   GET /api/home?chart=$SPX    { sym, bars: 5-minute bars of the latest regular session, sessionDate }
// market is { isOpen, start, end } from Schwab's equity market hours for today, or null when Schwab doesn't say.
// Portfolio, buy zone and alerts on the Home page come from /api/portfolio, /api/watchlist and /api/alerts.

const INDEXES = [['$DJI', 'Dow Jones'], ['$SPX', 'S&P 500'], ['$NDX', 'Nasdaq 100'], ['$VIX', 'VIX']];
const SYMS = new Set(INDEXES.map(([s]) => s));
const DAY = 86400000;
const num = (v) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const nyDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });

async function indexQuotes() {
  const qs = new URLSearchParams({ symbols: INDEXES.map(([s]) => s).join(','), fields: 'quote' });
  const data = await schwabGet(`${MARKET_BASE}/quotes?${qs}`);
  return INDEXES.map(([sym, name]) => {
    const q = data?.[sym]?.quote || {};
    const last = num(q.lastPrice) ?? num(q.mark);
    const prevClose = num(q.closePrice);
    const change = Number.isFinite(last) && Number.isFinite(prevClose) ? last - prevClose : num(q.netChange);
    const changePct = Number.isFinite(change) && prevClose > 0 ? (change / prevClose) * 100 : num(q.netPercentChange);
    return { sym, name, last, prevClose, open: num(q.openPrice), high: num(q.highPrice), low: num(q.lowPrice), change, changePct };
  });
}

// Schwab's equity hours for today. Answers { isOpen, start, end } or null if the shape isn't what we expect.
async function marketHours() {
  try {
    const data = await schwabGet(`${MARKET_BASE}/markets?markets=equity`);
    const eq = data?.equity?.EQ || data?.equity?.equity || Object.values(data?.equity || {})[0];
    if (!eq || typeof eq.isOpen !== 'boolean') return null;
    const reg = eq.sessionHours?.regularMarket?.[0];
    const start = Date.parse(reg?.start || '');
    const end = Date.parse(reg?.end || '');
    return { isOpen: eq.isOpen, start: Number.isFinite(start) ? start : null, end: Number.isFinite(end) ? end : null };
  } catch (err) {
    if (err instanceof SchwabNotConnected) throw err;
    console.error('market hours failed:', err.message);
    return null;
  }
}

// 5-minute regular-hours bars of the most recent session Schwab has (today once it opens, else the last trading day)
async function sessionBars(sym) {
  const now = Date.now();
  const json = await schwabHistory(sym, {
    periodType: 'day', frequencyType: 'minute', frequency: '5',
    startDate: String(now - 5 * DAY), endDate: String(now), needExtendedHoursData: 'false',
  });
  const bars = normaliseSchwab(json?.candles, false);
  if (!bars.length) return null;
  const sessionDate = nyDay.format(new Date(bars[bars.length - 1].t));
  return { sessionDate, bars: bars.filter((b) => nyDay.format(new Date(b.t)) === sessionDate) };
}

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    if (req.query?.chart !== undefined) {
      const sym = String(req.query.chart).toUpperCase();
      if (!SYMS.has(sym)) return res.status(400).json({ error: 'Unknown index' });
      const out = await sessionBars(sym);
      if (!out) return res.status(404).json({ error: 'unavailable' });
      return res.status(200).json({ sym, ...out });
    }
    const [indexes, market] = await Promise.all([indexQuotes(), marketHours()]);
    return res.status(200).json({ schwab: 'ok', indexes, market, fetchedAt: new Date().toISOString() });
  } catch (err) {
    if (err instanceof SchwabNotConnected) return res.status(200).json({ schwab: 'not_connected', reason: err.reason || null, indexes: [], market: null });
    console.error('home handler failed:', err.message);
    return res.status(502).json({ error: 'Market data could not be loaded' });
  }
}
