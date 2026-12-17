// Portfolio extras shared by the Portfolio page and Home:
//   - dividendEstimate: estimated yearly dividends from Schwab's dividend data (real data only; unknowns listed)
//   - saveSnapshot: one total-value point per day (POST /api/portfolio?action=snapshot), only when every number is live
//   - renderHistoryCard: value over time from those snapshots
//   - renderOrdersCard: Schwab open orders and recent fills (read-only)
// All text goes through textContent.

import { buildModel, mergeHoldings } from './portfolio.js';

const SVG = 'http://www.w3.org/2000/svg';
const SNAP_KEY = 'vl.portfolio.snapAt';
const SNAP_EVERY_MS = 5 * 60 * 1000;

function el(tag, { cls, text, attrs, on } = {}, children = []) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  if (attrs) for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (on) for (const [e, fn] of Object.entries(on)) n.addEventListener(e, fn);
  for (const c of [].concat(children)) if (c) n.append(c);
  return n;
}
const put = (node, ...kids) => node.replaceChildren(...kids.filter(Boolean));
function svg(tag, attrs = {}) {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const NA = '—';
const usd = (v, d = 2) => (isNum(v) ? `${v < 0 ? '-' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}` : NA);
const signedUsd = (v) => (isNum(v) ? `${v >= 0 ? '+' : '-'}${usd(Math.abs(v))}` : NA);
const signedPct = (v) => (isNum(v) ? `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}%` : NA);
const dateShort = (d) => (d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '');
const dateTime = (d) => (d ? new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
const dayLabel = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

// ---------- Dividends ----------

// Yearly dividends: shares x Schwab's yearly dividend per share (divAmount), else value x dividend yield.
// Funds and stocks Schwab has no dividend data for are listed in `unknown`, never guessed.
export function dividendEstimate(holdings, quotes) {
  let total = 0;
  const parts = [];
  const unknown = [];
  for (const h of holdings) {
    const q = h.symbol ? quotes?.[h.symbol] : null;
    let yearly = null;
    if (q && isNum(q.divAmount) && q.divAmount > 0 && isNum(h.quantity)) yearly = q.divAmount * h.quantity;
    else if (q && isNum(q.divYield) && q.divYield > 0 && isNum(h.value)) yearly = (h.value * q.divYield) / 100;
    else if (q && (q.divAmount === 0 || q.divYield === 0)) yearly = 0;
    if (yearly === null) { unknown.push(h.symbol || h.description); continue; }
    total += yearly;
    if (yearly > 0) parts.push({ symbol: h.symbol, yearly });
  }
  parts.sort((a, b) => b.yearly - a.yearly);
  return { total, parts, unknown };
}

// ---------- Daily snapshot ----------

// Saves today's total from the same model the page shows. Skipped unless Schwab answered and every quote loaded,
// so a disconnected Schwab account never records a falsely low total.
export async function saveSnapshot(data) {
  try {
    if (data?.schwab?.status !== 'ok' || data?.quoteStatus !== 'ok') return;
    const last = Number(localStorage.getItem(SNAP_KEY)) || 0;
    if (Date.now() - last < SNAP_EVERY_MS) return;
    const { accounts, lots } = buildModel(data);
    if (lots.some((l) => l.stalePrice === true && l.symbol)) return; // an imported holding without a live price
    const holdings = mergeHoldings(lots);
    const cash = accounts.reduce((s, a) => s + (a.cash || 0), 0);
    const invested = holdings.reduce((s, h) => s + (isNum(h.value) ? h.value : 0), 0);
    const total = invested + cash;
    if (!(total > 0)) return;
    const res = await fetch('/api/portfolio?action=snapshot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ total, invested, cash }) });
    if (res.ok) localStorage.setItem(SNAP_KEY, String(Date.now()));
  } catch (err) {
    console.error('snapshot failed:', err);
  }
}

// ---------- Value over time ----------

export function renderHistoryCard() {
  let destroyed = false;
  let days = [];
  const card = el('div', { cls: 'card pf-hist' }, [el('div', { cls: 'section-label', text: 'Value over time' }), el('div', { cls: 'empty-state', text: 'Loading…' })]);
  const plot = el('div', { cls: 'pf-hist-plot' });
  const tip = el('div', { cls: 'mono pf-hist-tip', attrs: { hidden: '' } });
  const ro = new ResizeObserver(() => { if (days.length >= 2) draw(); });

  function draw() {
    const W = plot.clientWidth || 600;
    const H = 180;
    const pad = { t: 10, b: 22 };
    const vals = days.map((d) => d.total);
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    const span = hi - lo || hi * 0.01 || 1;
    lo -= span * 0.1; hi += span * 0.1;
    const x = (i) => (i / (days.length - 1)) * W;
    const y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);
    const s = svg('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Portfolio value over time' });
    const defs = svg('defs');
    const g = svg('linearGradient', { id: 'pfHistGrad', x1: 0, y1: 0, x2: 0, y2: 1 });
    g.append(svg('stop', { offset: 0, 'stop-color': '#3b9eff', 'stop-opacity': 0.22 }), svg('stop', { offset: 1, 'stop-color': '#3b9eff', 'stop-opacity': 0 }));
    defs.append(g);
    s.append(defs);
    for (let k = 1; k <= 3; k++) { const gy = pad.t + (k / 4) * (H - pad.t - pad.b); s.append(svg('line', { x1: 0, x2: W, y1: gy, y2: gy, stroke: 'var(--border)' })); }
    const pts = days.map((d, i) => `${x(i).toFixed(1)},${y(d.total).toFixed(1)}`).join(' ');
    s.append(svg('polygon', { points: `0,${H - pad.b} ${pts} ${W},${H - pad.b}`, fill: 'url(#pfHistGrad)' }));
    s.append(svg('polyline', { points: pts, fill: 'none', stroke: 'var(--blue)', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    for (const i of [0, days.length - 1]) {
      const t = svg('text', { x: i ? W - 2 : 2, y: H - 6, 'text-anchor': i ? 'end' : 'start', class: 'pf-axis' });
      t.textContent = dateShort(`${days[i].day}T12:00:00`);
      s.append(t);
    }
    const dot = svg('circle', { r: 3.5, fill: 'var(--blue)', visibility: 'hidden' });
    s.append(dot);
    s.addEventListener('pointermove', (e) => {
      const r = s.getBoundingClientRect();
      const i = Math.max(0, Math.min(days.length - 1, Math.round(((e.clientX - r.left) / r.width) * (days.length - 1))));
      dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(days[i].total)); dot.setAttribute('visibility', 'visible');
      tip.textContent = `${dayLabel(days[i].day)}  ${usd(days[i].total)}`;
      tip.hidden = false;
      tip.style.left = `${Math.min(Math.max(x(i) - 80, 0), W - 190)}px`;
    });
    s.addEventListener('pointerleave', () => { dot.setAttribute('visibility', 'hidden'); tip.hidden = true; });
    put(plot, s);
  }

  (async () => {
    try {
      const res = await fetch('/api/portfolio?action=history');
      if (!res.ok) throw new Error(`status ${res.status}`);
      days = (await res.json()).days || [];
    } catch (err) {
      console.error(err);
      if (!destroyed) put(card, el('div', { cls: 'section-label', text: 'Value over time' }), el('div', { cls: 'empty-state error-state', text: 'Could not load the value history.' }));
      return;
    }
    if (destroyed) return;
    const note = 'One point per day, saved from the live total whenever you open Home or Portfolio (the day’s last view counts). Days you don’t open the app have no point.';
    if (days.length < 2) {
      put(card,
        el('div', { cls: 'section-label', text: 'Value over time' }),
        el('div', { cls: 'pf-dim', text: days.length ? `Tracking started ${dayLabel(days[0].day)} at ${usd(days[0].total)}. The line appears after a second day.` : 'Tracking starts the first time the page loads with Schwab connected.' }),
        el('div', { cls: 'pf-dim pf-foot', text: note }));
      return;
    }
    const first = days[0];
    const last = days[days.length - 1];
    const chg = last.total - first.total;
    put(card,
      el('div', { cls: 'pf-head' }, [
        el('span', { cls: 'section-label', text: 'Value over time' }),
        el('span', { cls: `mono pf-hist-chg ${chg >= 0 ? 'up' : 'down'}`, text: `${signedUsd(chg)} (${signedPct(first.total > 0 ? (chg / first.total) * 100 : null)}) since ${dateShort(`${first.day}T12:00:00`)}`, attrs: { title: 'Includes deposits and withdrawals, so it is not a pure return' } }),
      ]),
      el('div', { cls: 'pf-hist-wrap' }, [plot, tip]),
      el('div', { cls: 'pf-dim pf-foot', text: note }));
    draw();
    ro.observe(plot);
  })();

  return { node: card, dispose: () => { destroyed = true; ro.disconnect(); } };
}

// ---------- Orders ----------

const title = (s) => String(s || '').toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const SIDE = { BUY: 'Buy', SELL: 'Sell', BUY_TO_COVER: 'Buy to cover', SELL_SHORT: 'Sell short', BUY_TO_OPEN: 'Buy to open', BUY_TO_CLOSE: 'Buy to close', SELL_TO_OPEN: 'Sell to open', SELL_TO_CLOSE: 'Sell to close' };
const TIF = { DAY: 'Day', GOOD_TILL_CANCEL: 'GTC', FILL_OR_KILL: 'FOK', IMMEDIATE_OR_CANCEL: 'IOC', END_OF_WEEK: 'End of week', END_OF_MONTH: 'End of month', NEXT_END_OF_MONTH: 'Next month end' };
const qty = (v) => (isNum(v) ? (Number.isInteger(v) ? String(v) : v.toLocaleString('en-US', { maximumFractionDigits: 4 })) : NA);

function orderPrice(o) {
  const t = o.type;
  if (t === 'MARKET' || t === 'MARKET_ON_CLOSE') return title(t);
  if (t === 'LIMIT' || t === 'LIMIT_ON_CLOSE') return `Limit ${usd(o.price)}`;
  if (t === 'STOP') return `Stop ${usd(o.stopPrice)}`;
  if (t === 'STOP_LIMIT') return `Stop ${usd(o.stopPrice)} · limit ${usd(o.price)}`;
  if (t === 'TRAILING_STOP') return 'Trailing stop';
  if (isNum(o.price)) return `${title(t)} ${usd(o.price)}`;
  return title(t) || NA;
}

export function renderOrdersCard() {
  let destroyed = false;
  let data = null;
  let tab = 'open';
  const card = el('div', { cls: 'card pf-orders' }, [el('div', { cls: 'section-label', text: 'Orders' }), el('div', { cls: 'empty-state', text: 'Loading orders…' })]);

  const acctName = (last4) => {
    if (!last4) return '';
    const custom = data?.labelMap?.[`schwab:${last4}`];
    return custom ? `${custom} ···${last4}` : `Schwab ···${last4}`;
  };
  const symCell = (o) => {
    const leg = o.legs[0] || {};
    return el('td', {}, [
      el('div', { cls: 'mono pf-ord-sym', text: `${leg.symbol || NA}${o.legs.length > 1 ? ` +${o.legs.length - 1} leg${o.legs.length > 2 ? 's' : ''}` : ''}` }),
      el('div', { cls: 'pf-sub', text: acctName(o.last4) }),
    ]);
  };
  const sideCell = (o) => {
    const ins = o.legs[0]?.instruction || '';
    return el('td', {}, [el('span', { cls: `pf-side ${/^BUY/.test(ins) ? 'buy' : /^SELL/.test(ins) ? 'sell' : ''}`, text: SIDE[ins] || title(ins) || NA })]);
  };

  function render() {
    const open = data.open || [];
    const filled = data.filled || [];
    const tabBtn = (key, text) => el('button', { cls: `pf-chip${tab === key ? ' on' : ''}`, text, attrs: { type: 'button', 'aria-pressed': String(tab === key) }, on: { click: () => { tab = key; render(); } } });
    const head = el('div', { cls: 'pf-head' }, [
      el('span', { cls: 'section-label', text: 'Orders' }),
      el('div', { cls: 'pf-chips' }, [tabBtn('open', `Open (${open.length})`), tabBtn('filled', `Filled · last ${data.fillDays || 30} days (${filled.length})`)]),
    ]);
    const th = (t, num) => el('th', { cls: num ? 'num' : undefined, text: t });
    let body;
    if (tab === 'open') {
      body = open.length
        ? el('div', { cls: 'table-scroll' }, [el('table', { cls: 'val-table pf-table pf-ord-table' }, [
          el('thead', {}, [el('tr', {}, [th('Symbol'), th('Side'), th('Qty', true), th('Order'), th('Time in force'), th('Entered'), th('Status')])]),
          el('tbody', {}, open.map((o) => el('tr', {}, [
            symCell(o),
            sideCell(o),
            el('td', { cls: 'num', text: isNum(o.filledQuantity) && o.filledQuantity > 0 ? `${qty(o.filledQuantity)} of ${qty(o.quantity)}` : qty(o.quantity) }),
            el('td', { cls: 'mono', text: orderPrice(o) }),
            el('td', { text: `${TIF[o.duration] || title(o.duration) || NA}${o.session && o.session !== 'NORMAL' ? ` · ${title(o.session)}` : ''}` }),
            el('td', { text: dateTime(o.entered) }),
            el('td', {}, [el('span', { cls: 'pf-ord-status', text: title(o.status) })]),
          ]))),
        ])])
        : el('div', { cls: 'pf-dim pf-ord-empty', text: 'No open orders.' });
    } else {
      body = filled.length
        ? el('div', { cls: 'table-scroll' }, [el('table', { cls: 'val-table pf-table pf-ord-table' }, [
          el('thead', {}, [el('tr', {}, [th('Filled'), th('Symbol'), th('Side'), th('Qty', true), th('Price', true), th('Total', true)])]),
          el('tbody', {}, filled.map((o) => {
            const q = isNum(o.filledQuantity) ? o.filledQuantity : o.quantity;
            const px = isNum(o.fillPrice) ? o.fillPrice : null;
            const mult = o.legs[0]?.assetType === 'OPTION' ? 100 : 1;
            return el('tr', {}, [
              el('td', { text: dateTime(o.closed) }),
              symCell(o),
              sideCell(o),
              el('td', { cls: 'num', text: qty(q) }),
              el('td', { cls: 'num', text: usd(px) }),
              el('td', { cls: 'num', text: isNum(px) && isNum(q) ? usd(px * q * mult) : NA }),
            ]);
          })),
        ])])
        : el('div', { cls: 'pf-dim pf-ord-empty', text: `No fills in the last ${data.fillDays || 30} days.` });
    }
    put(card, head, body, el('div', { cls: 'pf-dim pf-foot', text: 'From Schwab, read-only. Totals are before fees.' }));
  }

  (async () => {
    try {
      const res = await fetch('/api/portfolio?action=orders');
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `status ${res.status}`);
      data = body;
    } catch (err) {
      console.error(err);
      if (!destroyed) put(card, el('div', { cls: 'section-label', text: 'Orders' }), el('div', { cls: 'empty-state error-state', text: 'Could not load orders from Schwab.' }));
      return;
    }
    if (destroyed) return;
    if (data.schwab !== 'ok') { put(card, el('div', { cls: 'section-label', text: 'Orders' }), el('div', { cls: 'pf-dim', text: 'Connect Schwab to see open orders and fills.' })); return; }
    render();
  })();

  return { node: card, dispose: () => { destroyed = true; } };
}
