// Server-side only. ETFs, mutual funds and market indexes on the Filings page.
// Funds don't file 10-Ks (no XBRL company facts, so no Buffett metrics), and indexes file nothing with the SEC.
// For them the Filings API answers a fund card or an index card instead of "Company not found".

import { secFetch } from './_sec.js';
import { MARKET_BASE, SchwabNotConnected, schwabGet, toSchwabSymbol } from './_schwab.js';

const FUND_TICKERS_URL = 'https://www.sec.gov/files/company_tickers_mf.json';
const SERIES_RE = /^S\d{9}$/;
const CLASS_RE = /^C\d{9}$/;
const CIK_RE = /^\d{1,10}$/;

// ---------- Fund tickers (SEC's mutual fund / ETF list: cik, seriesId, classId, symbol) ----------

let fundMap = null;
let fundMapAt = 0;

export async function loadFundMap() {
  if (fundMap && Date.now() - fundMapAt < 24 * 3600 * 1000) return fundMap;
  const res = await secFetch(FUND_TICKERS_URL);
  if (!res.ok) throw new Error(`SEC fund tickers request failed with status ${res.status}`);
  const raw = await res.json();
  const fields = Array.isArray(raw?.fields) ? raw.fields : [];
  const at = (name) => fields.indexOf(name);
  const [iCik, iSeries, iClass, iSym] = [at('cik'), at('seriesId'), at('classId'), at('symbol')];
  if ([iCik, iSeries, iClass, iSym].some((i) => i < 0) || !Array.isArray(raw.data)) throw new Error('SEC fund tickers file has an unexpected shape');
  const map = new Map();
  for (const row of raw.data) {
    const symbol = String(row[iSym] || '').toUpperCase();
    const cik = String(row[iCik] ?? '');
    if (!symbol || !CIK_RE.test(cik) || map.has(symbol)) continue;
    const seriesId = SERIES_RE.test(row[iSeries]) ? row[iSeries] : null;
    const classId = CLASS_RE.test(row[iClass]) ? row[iClass] : null;
    map.set(symbol, { cik: cik.padStart(10, '0'), seriesId, classId });
  }
  fundMap = map;
  fundMapAt = Date.now();
  return fundMap;
}

// { cik, seriesId, classId } for a fund ticker, or null
export async function findFund(ticker) {
  const t = String(ticker || '').toUpperCase();
  if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(t)) return null;
  const map = await loadFundMap();
  return map.get(t) || map.get(t.replace('.', '-')) || null;
}

// ---------- Indexes ----------

// Schwab symbol, name, and the ETF that tracks it (null when there isn't a plain one)
export const INDEXES = {
  $SPX: { name: 'S&P 500', etf: 'SPY' },
  $DJI: { name: 'Dow Jones Industrial Average', etf: 'DIA' },
  $NDX: { name: 'Nasdaq 100', etf: 'QQQ' },
  $COMPX: { name: 'Nasdaq Composite', etf: 'ONEQ' },
  $RUT: { name: 'Russell 2000', etf: 'IWM' },
  $VIX: { name: 'CBOE Volatility Index (VIX)', etf: null },
};
export const ALIASES = {
  SPX: '$SPX', GSPC: '$SPX', INX: '$SPX',
  DJI: '$DJI', DJIA: '$DJI', DJX: '$DJI',
  NDX: '$NDX',
  COMPX: '$COMPX', IXIC: '$COMPX', COMP: '$COMPX',
  RUT: '$RUT',
  VIX: '$VIX',
};

// '$SPX' / '^GSPC' / 'SPX' -> { sym: '$SPX', name, etf }. With prefixOnly, bare names (SPX) don't count,
// so a real company ticker always wins over an index alias.
export function findIndex(input, { prefixOnly = false } = {}) {
  const raw = String(input || '').trim().toUpperCase();
  const m = raw.match(/^([$^.]?)([A-Z]{2,6})$/);
  if (!m) return null;
  if (prefixOnly && !m[1]) return null;
  const sym = ALIASES[m[2]];
  return sym ? { sym, ...INDEXES[sym] } : null;
}

// ---------- Live quote (Schwab; null fields when Schwab doesn't say, never estimated) ----------

const num = (v) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

// { schwab: 'ok' | 'not_connected' | 'error', quote }
export async function liveQuote(symbol) {
  const sym = symbol.startsWith('$') ? symbol : toSchwabSymbol(symbol);
  try {
    const qs = new URLSearchParams({ symbols: sym, fields: 'quote,fundamental,reference' });
    const data = await schwabGet(`${MARKET_BASE}/quotes?${qs}`);
    const d = data?.[sym];
    if (!d || d.invalidSymbols) return { schwab: 'ok', quote: null };
    const q = d.quote || {};
    const f = d.fundamental || {};
    const last = num(q.lastPrice) ?? num(q.mark);
    const prevClose = num(q.closePrice);
    const change = last !== null && prevClose !== null ? last - prevClose : num(q.netChange);
    const changePct = change !== null && prevClose > 0 ? (change / prevClose) * 100 : num(q.netPercentChange);
    return {
      schwab: 'ok',
      quote: {
        description: typeof d.reference?.description === 'string' ? d.reference.description : null,
        assetType: [d.assetMainType, d.assetSubType].filter((s) => typeof s === 'string').join(' / ') || null,
        last, prevClose, change, changePct,
        high52: num(q['52WeekHigh']), low52: num(q['52WeekLow']),
        // Schwab gives the yield in percent (0.85 = 0.85%)
        divYield: num(f.divYield), divAmount: num(f.divAmount),
      },
    };
  } catch (err) {
    if (err instanceof SchwabNotConnected) return { schwab: 'not_connected', quote: null };
    console.error('fund quote failed:', err.message);
    return { schwab: 'error', quote: null };
  }
}

// Trust / registrant name from SEC submissions, or null
export async function registrantName(cik) {
  try {
    const res = await secFetch(`https://data.sec.gov/submissions/CIK${cik}.json`);
    if (!res.ok) return null;
    const sub = await res.json();
    return typeof sub?.name === 'string' ? sub.name : null;
  } catch (err) {
    console.error('registrant name lookup failed:', err.message);
    return null;
  }
}

// EDGAR filing lists for the fund's own series (a trust files for many funds, so the series ID keeps them to this one)
export function fundLinks({ cik, seriesId }) {
  const id = seriesId || String(parseInt(cik, 10));
  const list = (type) => `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${encodeURIComponent(id)}&type=${encodeURIComponent(type)}&dateb=&owner=include&count=40`;
  return [
    { label: 'Annual reports (N-CSR)', url: list('N-CSR') },
    { label: 'Prospectus (497K)', url: list('497K') },
    { label: 'Holdings (N-PORT)', url: list('NPORT-P') },
    { label: 'All filings', url: list('') },
  ];
}
