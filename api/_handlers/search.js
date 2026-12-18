import { requireAuth } from '../_auth.js';
import { loadTickerMap } from '../_sec.js';
import { loadFundMap, INDEXES, ALIASES } from '../_fund.js';

// Nav search suggestions.
//   GET /api/search?q=appl   { results: [{ ticker, name, kind: 'company' | 'fund' | 'index' }] } (at most 8)
// Companies from SEC's company list (ticker and name), funds from SEC's fund list (ticker only: that list has no
// names), indexes by their usual names ($SPX, SPX, ^GSPC, "S&P 500").

const MAX = 8;

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const raw = typeof req.query?.q === 'string' ? req.query.q.trim() : '';
  if (!raw || raw.length > 40) return res.status(200).json({ results: [] });
  const q = raw.toUpperCase();
  const bare = q.replace(/^[$^]/, '');

  try {
    const scored = [];
    const seen = new Set();
    const add = (score, item) => {
      if (seen.has(item.ticker)) return;
      seen.add(item.ticker);
      scored.push({ score, ...item });
    };

    // Indexes: alias or name match
    for (const [sym, info] of Object.entries(INDEXES)) {
      const aliases = Object.entries(ALIASES).filter(([, s]) => s === sym).map(([a]) => a);
      const nameHit = info.name.toUpperCase().includes(q);
      const aliasExact = aliases.includes(bare) || sym === q;
      const aliasPrefix = bare.length >= 2 && aliases.some((a) => a.startsWith(bare));
      if (aliasExact) add(0.5, { ticker: sym, name: info.name, kind: 'index' });
      else if (aliasPrefix || (q.length >= 3 && nameHit)) add(3.5, { ticker: sym, name: info.name, kind: 'index' });
    }

    if (/^[A-Z0-9 .,&'\-]+$/.test(q)) {
      const { byTicker } = await loadTickerMap();
      const wordRes = q.split(/\s+/).filter(Boolean).map((w) => new RegExp(`(^|[^A-Z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
      for (const [ticker, { title }] of byTicker) {
        const T = String(title || '').toUpperCase();
        let score = null;
        if (ticker === q) score = 0;
        else if (ticker.startsWith(q)) score = 1 + ticker.length / 100;
        else if (q.length >= 2 && T.startsWith(q)) score = 2 + T.length / 1000;
        else if (q.length >= 3 && wordRes.every((re) => re.test(T))) score = 3 + T.length / 1000;
        if (score !== null) add(score, { ticker, name: title || null, kind: 'company' });
      }
      if (/^[A-Z][A-Z0-9.\-]{0,9}$/.test(q)) {
        const funds = await loadFundMap().catch((err) => { console.error('fund list failed:', err.message); return new Map(); });
        for (const ticker of funds.keys()) {
          if (ticker === q) add(0, { ticker, name: null, kind: 'fund' });
          else if (ticker.startsWith(q)) add(1.5 + ticker.length / 100, { ticker, name: null, kind: 'fund' });
        }
      }
    }

    scored.sort((a, b) => a.score - b.score || a.ticker.localeCompare(b.ticker));
    const results = scored.slice(0, MAX).map(({ ticker, name, kind }) => ({ ticker, name, kind }));
    res.setHeader('Cache-Control', 'private, max-age=300');
    return res.status(200).json({ results });
  } catch (err) {
    console.error('search failed:', err.message);
    return res.status(502).json({ error: 'Search is unavailable' });
  }
}
