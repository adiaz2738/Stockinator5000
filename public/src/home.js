// Home page (/): market snapshot first, then what needs attention.
//   - Index cards (Dow, S&P 500, Nasdaq 100, VIX); clicking one switches the intraday chart     -> /api/home
//   - Alerts that fired (same log as the Watchlist page's Alerts card), "new" since the last visit -> /api/alerts
//   - Portfolio summary and top holdings (same model as the Portfolio page)                     -> /api/portfolio
//   - Buy zone: watchlist names closest to their buy-below price                                -> /api/watchlist
// Real data only: anything missing shows as — or an empty state. All text goes through textContent.

import { buildModel, mergeHoldings, sessionLabel, notCountedNote } from './portfolio.js';
import { saveSnapshot } from './portfolio-extras.js';
import { nyToday, dayText, oldDay, autoRefresh } from './quote-day.js';

let cleanup = null;
export function disposeHome() { if (cleanup) { cleanup(); cleanup = null; } }

const SVG = 'http://www.w3.org/2000/svg';
const SEL_KEY = 'vl.home.index';
const SEEN_KEY = 'vl.home.alertsSeen';
const TOP_HOLDINGS = 6;
const TOP_ZONE = 5;
const ALERTS_SHOWN = 5;
const NEAR_PCT = 10; // same as the Watchlist page

function el(tag, { cls, text, attrs, on } = {}, children = []) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  if (attrs) for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (on) for (const [e, fn] of Object.entries(on)) n.addEventListener(e, fn);
  for (const c of [].concat(children)) if (c) n.append(c);
  return n;
}
// replaceChildren that skips missing (null/false) children
const put = (node, ...kids) => node.replaceChildren(...kids.filter(Boolean));
function svg(tag, attrs = {}) {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const NA = '—';
const fmt = (v, d = 2) => (isNum(v) ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : NA);
const usd = (v, d = 2) => (isNum(v) ? `${v < 0 ? '-' : ''}$${fmt(Math.abs(v), d)}` : NA);
const signedUsd = (v) => (isNum(v) ? `${v >= 0 ? '+' : '-'}$${fmt(Math.abs(v))}` : NA);
const signedPct = (v, d = 2) => (isNum(v) ? `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(d)}%` : NA);
const signed = (v) => (isNum(v) ? `${v >= 0 ? '+' : '−'}${fmt(Math.abs(v))}` : NA);
const dirCls = (v) => (isNum(v) ? (v >= 0 ? 'up' : 'down') : 'na');
const clock = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const whenShort = (d) => {
  const t = new Date(d);
  const today = new Date();
  const y = new Date(today.getTime() - 86400000);
  const day = t.toDateString() === today.toDateString() ? 'Today' : t.toDateString() === y.toDateString() ? 'Yesterday' : t.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return `${day} ${clock(t)}`;
};
const KIND = { buy_below: 'Buy-below', line: 'Alert line', schwab: 'Schwab' };
const vixMood = (v) => (!isNum(v) ? '' : v < 20 ? 'calm' : v < 30 ? 'uneasy' : 'fearful');
function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}
function store(key, val) { try { if (val === undefined) return localStorage.getItem(key); localStorage.setItem(key, val); } catch (err) { /* storage off */ } return null; }

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  return res.json();
}

export function renderHome(container, { navigate }) {
  disposeHome();
  let destroyed = false;
  let stopRefresh = null;
  let ro = null;
  let market = null;
  let sel = store(SEL_KEY) || '$SPX';
  let chartData = null;
  const seenBefore = Number(store(SEEN_KEY)) || 0;

  const status = el('div', { cls: 'hm-status' });
  const tiles = el('div', { cls: 'hm-tiles' }, [el('div', { cls: 'empty-state', text: 'Loading market…' })]);
  const chartCard = el('section', { cls: 'card hm-chart' });
  const alertsCard = el('section', { cls: 'card hm-alerts' }, [el('div', { cls: 'empty-state', text: 'Loading alerts…' })]);
  const pfCard = el('section', { cls: 'card hm-pf' }, [el('div', { cls: 'empty-state', text: 'Loading portfolio…' })]);
  const zoneCard = el('section', { cls: 'card hm-zone' }, [el('div', { cls: 'empty-state', text: 'Loading watchlist…' })]);

  put(container, el('div', { cls: 'hm-page' }, [
    el('div', { cls: 'hm-head' }, [el('h1', { text: `${greeting()}, Anthony` }), status]),
    tiles,
    el('div', { cls: 'hm-row' }, [chartCard, alertsCard]),
    el('div', { cls: 'hm-row' }, [pfCard, zoneCard]),
  ]));

  const head = (title, linkText, route) => el('div', { cls: 'hm-card-head' }, [
    el('span', { cls: 'section-label', text: title }),
    linkText ? el('button', { cls: 'hm-link', text: linkText, attrs: { type: 'button' }, on: { click: () => navigate(route) } }) : null,
  ]);

  // ---------- Market: index cards + status ----------
  let indexes = [];
  async function loadMarket() {
    let data;
    try { data = await getJson('/api/home'); } catch (err) {
      console.error(err);
      if (!destroyed && !indexes.length) put(tiles, el('div', { cls: 'empty-state error-state', text: 'Could not load the market snapshot.' }));
      return;
    }
    if (destroyed) return;
    if (data.schwab !== 'ok') {
      put(tiles, el('div', { cls: 'card hm-notice' }, [
        el('span', { text: data.reason === 'expired' ? 'Schwab is disconnected (the 7-day login ran out). Reconnect to see live index prices.' : 'Connect Schwab to see live index prices.' }),
        el('button', { cls: 'hm-link', text: 'Schwab connection', attrs: { type: 'button' }, on: { click: () => navigate('/schwab') } }),
      ]));
      put(chartCard, el('div', { cls: 'empty-state', text: 'The chart needs Schwab.' }));
      status.textContent = '';
      return;
    }
    indexes = data.indexes || [];
    market = data.market;
    if (!indexes.some((i) => i.sym === sel)) sel = '$SPX';
    renderStatus();
    renderTiles();
    renderChartHead();
  }

  function renderStatus() {
    if (!market) { put(status); return; }
    const now = Date.now();
    let text;
    // Schwab's isOpen can describe the whole trading day, so the session's own hours decide when it gives them
    const open = market.isOpen && !(isNum(market.start) && now < market.start) && !(isNum(market.end) && now >= market.end);
    if (open && isNum(market.end)) {
      const mins = Math.round((market.end - now) / 60000);
      text = `Market open · closes in ${Math.floor(mins / 60)}h ${mins % 60}m`;
    } else if (isNum(market.start) && market.start > now) {
      text = `Market opens at ${clock(market.start)}`;
    } else {
      text = open ? 'Market open' : 'Market closed';
    }
    put(status, el('span', { cls: `hm-dot ${open ? 'on' : ''}` }), el('span', { text }));
  }

  function renderTiles() {
    put(tiles, ...indexes.map((i) => el('button', {
      cls: `hm-tile${i.sym === sel ? ' active' : ''}`,
      attrs: { type: 'button', 'aria-pressed': String(i.sym === sel), title: `Show ${i.name} on the chart` },
      on: { click: () => { if (sel === i.sym) return; sel = i.sym; store(SEL_KEY, sel); renderTiles(); renderChartHead(); loadChart(); } },
    }, [
      el('span', { cls: 'hm-tile-top' }, [el('span', { cls: 'hm-tile-name', text: i.name }), el('span', { cls: 'mono hm-sym', text: i.sym })]),
      el('span', { cls: 'mono hm-tile-val', text: fmt(i.last) }),
      el('span', { cls: `mono hm-tile-chg ${dirCls(i.change)}`, text: `${signed(i.change)} · ${signedPct(i.changePct)}${i.sym === '$VIX' && vixMood(i.last) ? ` · ${vixMood(i.last)}` : ''}${oldDay(i.day) ? ` · ${oldDay(i.day)}` : ''}` }),
    ])));
  }

  // ---------- Intraday chart ----------
  const chartTitle = el('div', { cls: 'hm-chart-title' });
  const chartStats = el('div', { cls: 'mono hm-chart-stats' });
  const plot = el('div', { cls: 'hm-plot' });
  const tip = el('div', { cls: 'mono hm-tip', attrs: { hidden: '' } });
  put(chartCard, el('div', { cls: 'hm-chart-head' }, [chartTitle, chartStats]), el('div', { cls: 'hm-plot-wrap' }, [plot, tip]));

  function renderChartHead() {
    const i = indexes.find((x) => x.sym === sel);
    if (!i) return;
    const label = `${i.name} · ${i.day === nyToday() ? 'today' : i.day ? dayText(i.day, true) : 'last price'}`;
    put(chartTitle, 
      el('div', { cls: 'hm-muted', text: label }),
      el('div', { cls: 'mono hm-big', text: fmt(i.last) }),
      el('div', { cls: `mono ${dirCls(i.change)}`, text: `${signed(i.change)} · ${signedPct(i.changePct)}` }),
    );
    put(chartStats, 
      el('div', { text: `Open ${fmt(i.open)}` }),
      el('div', { text: `High ${fmt(i.high)} · Low ${fmt(i.low)}` }),
      el('div', { text: `Prev close ${fmt(i.prevClose)}` }),
    );
  }

  async function loadChart() {
    const want = sel;
    try {
      const data = await getJson(`/api/home?chart=${encodeURIComponent(want)}`);
      if (destroyed || want !== sel) return;
      chartData = data;
    } catch (err) {
      if (destroyed || want !== sel) return;
      chartData = null;
      put(plot, el('div', { cls: 'empty-state', text: 'No intraday data from Schwab for this index right now.' }));
      return;
    }
    renderChartHead();
    drawChart();
  }

  function drawChart() {
    const bars = chartData?.bars || [];
    const i = indexes.find((x) => x.sym === sel);
    if (bars.length < 2) { put(plot, el('div', { cls: 'empty-state', text: 'No intraday data yet for this session.' })); return; }
    const W = plot.clientWidth || 600;
    const H = 220;
    const pad = { t: 8, b: 22, l: 0, r: 0 };
    const t0 = bars[0].t;
    const t1 = Math.max(bars[bars.length - 1].t, t0 + 6.5 * 3600000 - 5 * 60000);
    const prev = i?.day === chartData.sessionDate ? i?.prevClose : null; // only when the quote and the bars are the same day
    let lo = Math.min(...bars.map((b) => b.l));
    let hi = Math.max(...bars.map((b) => b.h));
    if (isNum(prev)) { lo = Math.min(lo, prev); hi = Math.max(hi, prev); }
    const span = hi - lo || 1;
    lo -= span * 0.06; hi += span * 0.06;
    const x = (t) => pad.l + ((t - t0) / (t1 - t0)) * (W - pad.l - pad.r);
    const y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);
    const last = bars[bars.length - 1].c;
    const ref = isNum(prev) ? prev : bars[0].o;
    const color = last >= ref ? 'var(--green)' : 'var(--red)';
    const gid = 'hmGrad';

    const s = svg('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${i?.name || sel} intraday chart` });
    const defs = svg('defs');
    const grad = svg('linearGradient', { id: gid, x1: 0, y1: 0, x2: 0, y2: 1 });
    grad.append(svg('stop', { offset: 0, 'stop-color': last >= ref ? '#00e5a0' : '#ff4d6a', 'stop-opacity': 0.24 }), svg('stop', { offset: 1, 'stop-color': last >= ref ? '#00e5a0' : '#ff4d6a', 'stop-opacity': 0 }));
    defs.append(grad);
    s.append(defs);
    for (let k = 1; k <= 3; k++) {
      const gy = pad.t + (k / 4) * (H - pad.t - pad.b);
      s.append(svg('line', { x1: 0, x2: W, y1: gy, y2: gy, stroke: 'var(--border)' }));
    }
    if (isNum(prev)) s.append(svg('line', { x1: 0, x2: W, y1: y(prev), y2: y(prev), stroke: 'var(--text-3)', 'stroke-dasharray': '4 4' }));
    const pts = bars.map((b) => `${x(b.t).toFixed(1)},${y(b.c).toFixed(1)}`).join(' ');
    const base = H - pad.b;
    s.append(svg('polygon', { points: `${x(bars[0].t).toFixed(1)},${base} ${pts} ${x(bars[bars.length - 1].t).toFixed(1)},${base}`, fill: `url(#${gid})` }));
    s.append(svg('polyline', { points: pts, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    // Hourly time labels (local time)
    const firstHour = Math.ceil(t0 / 3600000) * 3600000;
    for (let t = firstHour; t <= t1; t += 3600000) {
      const lx = x(t);
      if (lx < 20 || lx > W - 30) continue;
      const txt = svg('text', { x: lx, y: H - 6, 'text-anchor': 'middle', class: 'hm-axis' });
      txt.textContent = new Date(t).toLocaleTimeString('en-US', { hour: 'numeric' });
      s.append(txt);
    }
    const cross = svg('line', { y1: pad.t, y2: base, stroke: 'var(--text-2)', 'stroke-width': 1, visibility: 'hidden' });
    const dot = svg('circle', { r: 3.5, fill: color, visibility: 'hidden' });
    s.append(cross, dot);
    s.addEventListener('pointermove', (e) => {
      const r = s.getBoundingClientRect();
      const t = t0 + ((e.clientX - r.left) / r.width) * (t1 - t0);
      let b = bars[0];
      for (const c of bars) { if (Math.abs(c.t - t) < Math.abs(b.t - t)) b = c; }
      const bx = x(b.t);
      cross.setAttribute('x1', bx); cross.setAttribute('x2', bx); cross.setAttribute('visibility', 'visible');
      dot.setAttribute('cx', bx); dot.setAttribute('cy', y(b.c)); dot.setAttribute('visibility', 'visible');
      tip.textContent = `${clock(b.t)}  ${fmt(b.c)}`;
      tip.hidden = false;
      tip.style.left = `${Math.min(Math.max(bx - 50, 0), W - 110)}px`;
    });
    s.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); tip.hidden = true; });
    put(plot, s);
  }

  // ---------- Alerts ----------
  async function loadAlerts() {
    let data;
    try { data = await getJson('/api/alerts'); } catch (err) {
      console.error(err);
      if (!destroyed) put(alertsCard, head('Alerts', 'All alerts', '/watchlist'), el('div', { cls: 'empty-state error-state', text: 'Could not load alerts.' }));
      return;
    }
    if (destroyed) return;
    const log = data.log || [];
    const fresh = log.filter((a) => new Date(a.firedAt).getTime() > seenBefore).length;
    const title = el('div', { cls: 'hm-card-head' }, [
      el('span', { cls: 'hm-title-row' }, [el('span', { cls: 'section-label', text: 'Alerts' }), fresh ? el('span', { cls: 'mono hm-badge', text: `${fresh} new` }) : null]),
      el('button', { cls: 'hm-link', text: 'All alerts', attrs: { type: 'button' }, on: { click: () => navigate('/watchlist') } }),
    ]);
    const watching = (data.lines || []).filter((l) => !l.fired).length;
    if (!log.length) {
      put(alertsCard, title, el('div', { cls: 'hm-empty', text: 'No alerts have fired in the last 60 days.' }), el('div', { cls: 'hm-foot', text: `Watching ${watching} alert line${watching === 1 ? '' : 's'} and your buy-below prices.` }));
      return;
    }
    const list = el('ul', { cls: 'hm-alert-list' }, log.slice(0, ALERTS_SHOWN).map((a) => {
      const isNew = new Date(a.firedAt).getTime() > seenBefore;
      return el('li', {
        cls: isNew ? 'new' : '',
        attrs: a.ticker ? { title: `Open ${a.ticker} chart`, tabindex: '0' } : {},
        on: a.ticker ? { click: () => navigate(`/chart/${encodeURIComponent(a.ticker)}`), keydown: (e) => { if (e.key === 'Enter') navigate(`/chart/${encodeURIComponent(a.ticker)}`); } } : {},
      }, [
        el('span', { cls: 'hm-alert-dot' }),
        el('div', {}, [
          el('div', { cls: 'hm-alert-msg', text: a.message }),
          el('div', { cls: 'hm-alert-meta', text: `${KIND[a.kind] || a.kind} · ${whenShort(a.firedAt)}${a.emailed ? ' · emailed' : ''}` }),
        ]),
      ]);
    }));
    store(SEEN_KEY, String(Date.now())); // shown once as new; next visit they're read
    put(alertsCard, title, list, log.length > ALERTS_SHOWN ? el('div', { cls: 'hm-foot', text: `${log.length - ALERTS_SHOWN} more on the Watchlist page` }) : null);
  }

  // ---------- Portfolio ----------
  let pfLoaded = false;
  async function loadPortfolio(auto = false) {
    let data;
    try { data = await getJson('/api/portfolio'); } catch (err) {
      console.error(err);
      if (!destroyed && !(auto && pfLoaded)) put(pfCard, head('Portfolio', 'Open Portfolio', '/portfolio'), el('div', { cls: 'empty-state error-state', text: 'Could not load the portfolio.' }));
      return;
    }
    if (destroyed) return;
    pfLoaded = true;
    saveSnapshot(data);
    const { accounts, lots, sessionDay } = buildModel(data);
    const holdings = mergeHoldings(lots).sort((a, b) => b.value - a.value);
    if (!holdings.length && !accounts.length) {
      put(pfCard, head('Portfolio', 'Open Portfolio', '/portfolio'), el('div', { cls: 'hm-empty', text: 'No accounts yet. Connect Schwab or import a positions file on the Portfolio page.' }));
      return;
    }
    const cash = accounts.reduce((s, a) => s + (a.cash || 0), 0);
    const invested = holdings.reduce((s, h) => s + h.value, 0);
    const total = invested + cash;
    const dayKnown = holdings.some((h) => h.dayKnown);
    const day = holdings.reduce((s, h) => s + (h.dayKnown ? h.dayChange : 0), 0);
    const withCost = holdings.filter((h) => h.costKnown && h.cost > 0);
    const gain = withCost.reduce((s, h) => s + (h.value - h.cost), 0);
    const metric = (label, value, cls) => el('div', { cls: 'hm-metric' }, [el('div', { cls: 'hm-muted', text: label }), el('div', { cls: `mono ${cls || ''}`, text: value })]);

    const rows = holdings.slice(0, TOP_HOLDINGS).map((h) => {
      const dayPct = h.dayKnown && h.value - h.dayChange > 0 ? (h.dayChange / (h.value - h.dayChange)) * 100 : null;
      const pl = h.costKnown && h.cost > 0 ? h.value - h.cost : null;
      return el('tr', {}, [
        el('td', { cls: 'hm-tk', text: h.symbol || h.description }),
        el('td', { cls: 'num mono', text: usd(h.price) }),
        !h.dayKnown && isNum(h.oldChange) && h.value - h.oldChange > 0
          ? el('td', { cls: 'num mono q-old', attrs: { title: 'From an earlier price, so it is not counted in the day total' } }, [el('div', { text: signedPct((h.oldChange / (h.value - h.oldChange)) * 100) }), el('div', { cls: 'q-day', text: dayText(h.priceDay) || 'last price' })])
          : el('td', { cls: `num mono ${dirCls(dayPct)}`, text: signedPct(dayPct) }),
        el('td', { cls: 'num mono', text: usd(h.value) }),
        el('td', { cls: `num mono ${dirCls(pl)}`, text: isNum(pl) ? signedUsd(pl) : NA }),
      ]);
    });
    const dayTitle = sessionLabel(sessionDay);
    const notCounted = notCountedNote(holdings, dayTitle);
    const th = (t, num) => el('th', { cls: num ? 'num' : undefined, text: t });
    put(pfCard, 
      head('Portfolio', 'Open Portfolio', '/portfolio'),
      el('div', { cls: 'hm-metrics' }, [
        el('div', { cls: 'hm-metric' }, [el('div', { cls: 'hm-muted', text: 'Total value' }), el('div', { cls: 'mono hm-total', text: usd(total) })]),
        metric(dayTitle, dayKnown ? `${signedUsd(day)} · ${signedPct(total - day > 0 ? (day / (total - day)) * 100 : null)}` : NA, dayKnown ? dirCls(day) : ''),
        metric('Open P/L', withCost.length ? signedUsd(gain) : NA, withCost.length ? dirCls(gain) : ''),
        metric('Cash', usd(cash)),
      ]),
      el('div', { cls: 'table-scroll' }, [el('table', { cls: 'hm-table' }, [
        el('thead', {}, [el('tr', {}, [th('Holding'), th('Price', true), th(dayTitle, true), th('Value', true), th('Open P/L', true)])]),
        el('tbody', {}, rows),
      ])]),
      notCounted ? el('div', { cls: 'hm-foot', text: notCounted }) : null,
      el('div', { cls: 'hm-foot', text: `${holdings.length > TOP_HOLDINGS ? `Top ${TOP_HOLDINGS} of ${holdings.length} holdings by value · ` : ''}Updated ${clock(new Date(data.fetchedAt).getTime())}` }),
      ordersLine,
    );
    loadOrderCount();
  }

  // Open Schwab orders: one line under the portfolio table, shown only when there are any
  const ordersLine = el('div', { cls: 'hm-orders' });
  async function loadOrderCount() {
    try {
      const data = await getJson('/api/portfolio?action=orders');
      const n = (data.open || []).length;
      if (destroyed) return;
      if (!n) { put(ordersLine); return; }
      put(ordersLine, el('span', { cls: 'hm-dot on' }), el('span', { text: `${n} open order${n === 1 ? '' : 's'} at Schwab` }),
        el('button', { cls: 'hm-link', text: 'View', attrs: { type: 'button' }, on: { click: () => navigate('/portfolio') } }));
    } catch (err) { /* the Portfolio page shows order errors */ }
  }

  // ---------- Buy zone ----------
  let zoneLoaded = false;
  async function loadZone(auto = false) {
    let data;
    try { data = await getJson('/api/watchlist'); } catch (err) {
      console.error(err);
      if (!destroyed && !(auto && zoneLoaded)) put(zoneCard, head('Buy zone', 'Watchlist', '/watchlist'), el('div', { cls: 'empty-state error-state', text: 'Could not load the watchlist.' }));
      return;
    }
    if (destroyed) return;
    zoneLoaded = true;
    const items = (data.items || [])
      .map((it) => {
        const bb = it.valuation?.buyBelow;
        const px = it.quote?.last;
        return isNum(bb) && bb > 0 && isNum(px) ? { ticker: it.ticker, bb, px, old: oldDay(it.quote.day), d: ((px - bb) / bb) * 100 } : null;
      })
      .filter(Boolean)
      .sort((a, b) => a.d - b.d)
      .slice(0, TOP_ZONE);
    if (!items.length) {
      const msg = data.schwab !== 'ok' ? 'Prices need Schwab.' : 'Add watchlist names with a saved valuation to see how close they are to buy-below.';
      put(zoneCard, head('Buy zone', 'Watchlist', '/watchlist'), el('div', { cls: 'hm-empty', text: msg }));
      return;
    }
    put(zoneCard, 
      head('Buy zone', 'Watchlist', '/watchlist'),
      el('ul', { cls: 'hm-zone-list' }, items.map((z) => {
        const tone = z.d <= 0 ? 'in' : z.d <= NEAR_PCT ? 'near' : 'far';
        const width = z.d <= 0 ? 100 : Math.max(4, 100 - z.d * 5); // full at buy-below, empty at 20% above
        return el('li', { attrs: { title: `Open ${z.ticker} chart`, tabindex: '0' }, on: { click: () => navigate(`/chart/${encodeURIComponent(z.ticker)}`), keydown: (e) => { if (e.key === 'Enter') navigate(`/chart/${encodeURIComponent(z.ticker)}`); } } }, [
          el('div', { cls: 'hm-zone-top' }, [el('span', { cls: 'hm-tk', text: z.ticker }), el('span', { cls: `mono hm-zone-pct ${tone}`, text: z.d <= 0 ? `${Math.abs(z.d).toFixed(1)}% under` : `${z.d.toFixed(1)}% away` })]),
          el('div', { cls: 'hm-bar' }, [el('div', { cls: `hm-bar-fill ${tone}`, attrs: { style: `width:${width}%` } })]),
          el('div', { cls: 'mono hm-muted', text: `${usd(z.px)}${z.old ? ` (${z.old})` : ''} · buy below ${usd(z.bb)}` }),
        ]);
      })),
    );
  }

  // ---------- Go ----------
  (async () => {
    await loadMarket();
    if (!destroyed && indexes.length) loadChart();
  })();
  loadAlerts();
  loadPortfolio();
  loadZone();

  // Everything with a price refreshes together, so no card falls behind the others
  stopRefresh = autoRefresh(async () => {
    await Promise.all([loadMarket(), loadPortfolio(true), loadZone(true)]);
    if (!destroyed && indexes.length) await loadChart();
  });
  ro = new ResizeObserver(() => { if (chartData) drawChart(); });
  ro.observe(plot);

  cleanup = () => {
    destroyed = true;
    stopRefresh();
    ro.disconnect();
  };
}
