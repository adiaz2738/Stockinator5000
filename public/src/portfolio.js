// Portfolio page (/portfolio): live Schwab accounts plus accounts imported from a Fidelity positions CSV (which also
// carries accounts linked into Fidelity, such as a Vanguard Roth IRA). Same ticker across accounts = one row; each row
// is compared with the latest saved valuation. Read-only. All text goes through textContent.

import { dividendEstimate, saveSnapshot, renderHistoryCard, renderOrdersCard } from './portfolio-extras.js';
import { nyToday, dayText, autoRefresh } from './quote-day.js';

let cleanup = null;
export function disposePortfolio() { if (cleanup) { cleanup(); cleanup = null; } }

function el(tag, { cls, text, attrs, on } = {}, children = []) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  if (attrs) for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (on) for (const [e, fn] of Object.entries(on)) n.addEventListener(e, fn);
  for (const c of [].concat(children)) if (c) n.append(c);
  return n;
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const NA = '—';
const usd = (v, d = 2) => (isNum(v) ? `${v < 0 ? '-' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}` : NA);
const usd0 = (v) => usd(v, 0);
const signedUsd = (v) => (isNum(v) ? `${v >= 0 ? '+' : '-'}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : NA);
const pct = (v, d = 1) => (isNum(v) ? `${v >= 0 ? '+' : ''}${(v * 100).toFixed(d)}%` : NA);
const qtyFmt = (v) => (isNum(v) ? (Number.isInteger(v) ? v.toLocaleString('en-US') : v.toLocaleString('en-US', { maximumFractionDigits: 4 })) : NA);
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');
const descKey = (d) => String(d || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 120);
const ACCOUNT_COLORS = ['#3b9eff', '#00e5a0', '#ffc940', '#b48cff', '#ff9f43', '#5ad1e6'];
const FUND_TYPES = new Set(['MUTUAL_FUND', 'ETF', 'COLLECTIVE_INVESTMENT', 'INDEX']);

// Every position as a lot { accountKey, symbol, description, quantity, price, value, cost, dayChange, kind }, plus
// accounts { key, label, cash, source } and sessionDay: the trading day the day changes are for (normally today).
// A lot whose price is from another day (a mutual fund before its evening price, a stock that hasn't traded yet) gets
// oldChange + priceDay instead of dayChange, so it never counts toward today's total.
export function buildModel(data) {
  const accounts = [];
  const lots = [];
  const q = data.quotes || {};
  for (const a of data.schwab?.accounts || []) {
    const key = `schwab:${a.last4 || accounts.length}`;
    const typeLabel = a.type === 'IRA' || a.type === 'ROTH_IRA' ? 'IRA' : a.type ? a.type.charAt(0) + a.type.slice(1).toLowerCase() : 'Account';
    let cash = isNum(a.cash) ? a.cash : 0;
    for (const p of a.positions || []) {
      const qty = (p.longQuantity || 0) - (p.shortQuantity || 0);
      if (p.assetType === 'CASH_EQUIVALENT') { cash += isNum(p.marketValue) ? p.marketValue : 0; continue; }
      if (!qty) continue;
      const price = q[p.symbol]?.last ?? (isNum(p.marketValue) && qty ? p.marketValue / qty : null);
      lots.push({
        accountKey: key, symbol: p.symbol || null, description: p.description || p.symbol || '', quantity: qty, price,
        value: isNum(price) ? price * qty : p.marketValue, cost: isNum(p.averagePrice) && p.averagePrice > 0 ? p.averagePrice * qty : null, // Schwab sends 0 when it has no cost basis
        dayChange: isNum(p.dayProfitLoss) ? p.dayProfitLoss : null, priceDay: q[p.symbol]?.day ?? null, nav: p.assetType === 'MUTUAL_FUND' || q[p.symbol]?.isFund === true, kind: FUND_TYPES.has(p.assetType) ? 'fund' : 'stock',
      });
    }
    const defaultLabel = `Schwab ${typeLabel} ···${a.last4 || '?'}`;
    const custom = data.labelMap?.[key];
    accounts.push({ key, label: custom ? `${custom} ···${a.last4 || '?'}` : defaultLabel, customLabel: custom || '', defaultLabel, cash, source: 'schwab', count: (a.positions || []).filter((p) => p.assetType !== 'CASH_EQUIVALENT').length });
  }
  for (const a of data.imported || []) {
    const key = a.key;
    for (const h of a.holdings || []) {
      const symbol = h.symbol || data.tickerMap?.[descKey(h.description)] || null;
      const quote = symbol ? q[symbol] : null;
      const price = quote?.last ?? h.lastPrice ?? null;
      const value = isNum(price) ? price * h.quantity : h.value;
      const dayChange = isNum(quote?.last) && isNum(quote?.change) ? quote.change * h.quantity : null;
      lots.push({ accountKey: key, symbol, description: h.description, quantity: h.quantity, price, value, cost: isNum(h.costBasis) ? h.costBasis : null, dayChange, priceDay: quote?.day ?? null, nav: quote?.isFund === true, kind: h.kind || 'stock', unmapped: !symbol, stalePrice: !isNum(quote?.last) });
    }
    accounts.push({ key, label: a.label, cash: a.cash || 0, source: a.source, importedAt: a.importedAt, imported: true, count: (a.holdings || []).length, defaultLabel: a.defaultLabel, last4: a.last4 });
  }
  // Hand-entered costs ("Set cost") win while the share count still matches the count they were entered for
  for (const l of lots) {
    l.costKey = `${l.accountKey}|${l.symbol || `d:${descKey(l.description)}`}`;
    const o = data.costMap?.[l.costKey];
    if (o && isNum(o.total) && Math.abs(o.quantity - l.quantity) < 0.001) { l.cost = o.total; l.costManual = true; }
  }
  const days = lots.filter((l) => !l.nav && l.priceDay).map((l) => l.priceDay).sort();
  const sessionDay = days[days.length - 1] || nyToday();
  for (const l of lots) {
    // Only positions Schwab has no quote for (options) go without a date; their day P/L is Schwab's own for this session
    if (l.priceDay === sessionDay || (!l.nav && !l.priceDay && !(l.symbol && q[l.symbol]))) continue;
    l.oldChange = l.dayChange;
    l.dayChange = null;
  }
  return { accounts, lots, sessionDay };
}

// Same symbol (or, with no symbol, same description) = one holding
export function mergeHoldings(lots) {
  const map = new Map();
  for (const l of lots) {
    const k = l.symbol ? `s:${l.symbol}` : `d:${descKey(l.description)}`;
    let h = map.get(k);
    if (!h) { h = { key: k, symbol: l.symbol, description: l.description, kind: l.kind, lots: [], quantity: 0, value: 0, cost: 0, costKnown: true, dayChange: 0, dayKnown: false, oldChange: null, priceDay: null, unmapped: l.unmapped }; map.set(k, h); }
    h.lots.push(l);
    if ((!h.description || h.description === h.symbol) && l.description && l.description !== l.symbol) h.description = l.description;
    h.quantity += l.quantity;
    h.value += isNum(l.value) ? l.value : 0;
    if (isNum(l.cost)) h.cost += l.cost; else h.costKnown = false;
    if (isNum(l.dayChange)) { h.dayChange += l.dayChange; h.dayKnown = true; }
    if (isNum(l.oldChange)) { h.oldChange = (h.oldChange || 0) + l.oldChange; h.priceDay = l.priceDay; }
    if (l.price !== null && l.price !== undefined) h.price = l.price;
  }
  return [...map.values()];
}

// Label for the day total: "Today" while the prices are from today, else the session's date ("Thu, Dec 24")
export const sessionLabel = (day, today = 'Today') => (day === nyToday() ? today : dayText(day, true));
// 'Not in Today yet: VTSAX (last price Dec 24)', or '' when every holding is counted
export function notCountedNote(holdings, title) {
  const old = holdings.filter((h) => !h.dayKnown && isNum(h.oldChange));
  if (!old.length) return '';
  return `Not in ${title} yet: ${old.map((h) => `${h.symbol || h.description} (${h.priceDay ? `last price ${dayText(h.priceDay)}` : 'no price for this day yet'})`).join(', ')}`;
}

export function renderPortfolio(container, { onOpenFilings }) {
  disposePortfolio();
  let destroyed = false;
  let data = null;
  let filter = 'all';
  let sortKey = 'value';
  let sortDir = -1;
  const open = new Set();
  let schwabStatus = null;

  const summary = el('div', { cls: 'card pf-summary' });
  const holdingsCard = el('div', { cls: 'card' });
  const allocCard = el('div', { cls: 'card' });
  const importsCard = el('div', { cls: 'card' });
  const history = renderHistoryCard();
  const orders = renderOrdersCard();
  container.replaceChildren(el('div', { cls: 'pf-page' }, [summary, holdingsCard, history.node, el('div', { cls: 'pf-grid' }, [allocCard, importsCard]), orders.node]));
  summary.append(el('div', { cls: 'empty-state', text: 'Loading portfolio…' }));

  // auto = a background refresh: a failure keeps the prices on screen (with their time), and the accounts card is left alone
  async function load(auto = false) {
    try {
      const [res, st] = await Promise.all([fetch('/api/portfolio'), fetch('/api/schwab/status').then((r) => (r.ok ? r.json() : null)).catch(() => null)]);
      if (!res.ok) throw new Error(`status ${res.status}`);
      data = await res.json();
      schwabStatus = st;
      saveSnapshot(data);
    } catch (err) {
      console.error(err);
      if (!destroyed && !(auto && data)) summary.replaceChildren(el('div', { cls: 'empty-state error-state', text: 'Could not load the portfolio.' }));
      return;
    }
    if (!destroyed) render(auto);
  }

  function render(auto = false) {
    const { accounts, lots, sessionDay } = buildModel(data);
    const inView = (key) => filter === 'all' || filter === key;
    const viewLots = lots.filter((l) => inView(l.accountKey));
    const viewAccounts = accounts.filter((a) => inView(a.key));
    const holdings = mergeHoldings(viewLots);
    const cash = viewAccounts.reduce((s, a) => s + (a.cash || 0), 0);
    const invested = holdings.reduce((s, h) => s + h.value, 0);
    const total = invested + cash;
    const day = holdings.reduce((s, h) => s + (h.dayKnown ? h.dayChange : 0), 0);
    const withCost = holdings.filter((h) => h.costKnown && h.cost > 0);
    const gain = withCost.reduce((s, h) => s + (h.value - h.cost), 0);
    const gainBase = withCost.reduce((s, h) => s + h.cost, 0);
    const noCost = holdings.length - withCost.length;

    const dayTitle = sessionDay === nyToday() ? 'Today’s P/L' : `P/L ${sessionLabel(sessionDay)}`;
    const notCounted = notCountedNote(holdings, dayTitle);

    // ----- summary -----
    const metric = (label, value, cls = '', tip = '', sub = '') => el('div', { cls: 'pf-metric', attrs: tip ? { title: tip } : {} }, [
      el('div', { cls: 'pf-metric-label', text: label }),
      el('div', { cls: `pf-metric-value mono ${cls}`, text: value }),
      sub ? el('div', { cls: `pf-metric-sub mono ${cls}`, text: sub }) : null,
    ]);
    const sources = [];
    if (data.schwab?.status === 'ok') sources.push(`Schwab, updated ${new Date(data.fetchedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`);
    else sources.push(data.schwab?.status === 'not_connected' ? 'Schwab not connected' : 'Schwab unavailable');
    for (const a of accounts.filter((x) => x.imported)) sources.push(`${a.label} CSV ${fmtDate(a.importedAt)}`);
    const chips = el('div', { cls: 'pf-chips' }, [
      el('button', { cls: `pf-chip${filter === 'all' ? ' on' : ''}`, text: 'All accounts', attrs: { type: 'button' }, on: { click: () => { filter = 'all'; render(); } } }),
      ...accounts.map((a) => el('button', { cls: `pf-chip${filter === a.key ? ' on' : ''}`, text: a.label, attrs: { type: 'button' }, on: { click: () => { filter = a.key; render(); } } })),
    ]);
    const divMetric = () => {
      const d = dividendEstimate(holdings, data.quotes);
      if (!d.parts.length && d.unknown.length === holdings.length) return metric('Est. dividends / yr', NA, '', 'Schwab has no dividend data for these holdings');
      const tip = [
        'Shares × Schwab’s yearly dividend per share (or value × dividend yield). An estimate, not a promise.',
        `About ${usd(d.total / 12)} a month.`,
        ...d.parts.map((p) => `${p.symbol}: ${usd(p.yearly)}/yr`),
        d.unknown.length ? `No dividend data: ${d.unknown.join(', ')}` : '',
      ].filter(Boolean).join('\n');
      return metric('Est. dividends / yr', usd(d.total), '', tip, invested > 0 ? `${((d.total / invested) * 100).toFixed(2)}% yield` : '');
    };
    summary.replaceChildren(
      el('div', { cls: 'pf-head' }, [el('span', { cls: 'section-label', text: 'Portfolio' }), el('span', { cls: 'pf-dim', text: sources.join(' · ') })]),
      el('div', { cls: 'pf-metrics' }, [
        metric('Total value', usd(total)),
        holdings.some((h) => h.dayKnown)
          ? metric(dayTitle, signedUsd(day), day >= 0 ? 'up' : 'down', ['Change since the previous close, only for holdings priced this session', notCounted].filter(Boolean).join('\n'), pct(total - day > 0 ? day / (total - day) : null, 2))
          : metric(dayTitle, NA, '', notCounted),
        withCost.length
          ? metric('Open P/L', signedUsd(gain), gain >= 0 ? 'up' : 'down', noCost ? `Value minus cost basis. ${noCost} holding${noCost === 1 ? '' : 's'} without a cost basis ${noCost === 1 ? 'is' : 'are'} left out.` : 'Value minus cost basis', pct(gainBase > 0 ? gain / gainBase : null))
          : metric('Open P/L', NA),
        divMetric(),
        metric('Cash', usd(cash), '', 'Cash and money market funds'),
      ]),
      notCounted ? el('div', { cls: 'pf-dim pf-notcounted', text: notCounted }) : '',
      chips,
    );

    // ----- holdings -----
    const buyBelow = data.buyBelow || {};
    const intrinsic = data.intrinsic || {};
    const vsOf = (h) => (h.kind === 'fund' || !h.symbol || !isNum(buyBelow[h.symbol]) || !isNum(h.price) ? null : h.price / buyBelow[h.symbol] - 1);
    const sorters = {
      symbol: (h) => h.symbol || h.description, value: (h) => h.value, weight: (h) => h.value, shares: (h) => h.quantity, price: (h) => h.price ?? null,
      gain: (h) => (h.costKnown && h.cost > 0 ? h.value - h.cost : null), day: (h) => (h.dayKnown ? h.dayChange : null), vs: vsOf,
    };
    holdings.sort((a, b) => {
      const va = sorters[sortKey](a); const vb = sorters[sortKey](b);
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      return typeof va === 'string' ? va.localeCompare(vb) * -sortDir : (va - vb) * sortDir;
    });
    const th = (text, key, num = true, tip = '') => {
      const c = el('th', { cls: num ? 'num' : '', text: `${text}${sortKey === key ? (sortDir < 0 ? ' ↓' : ' ↑') : ''}`, attrs: { title: `${tip ? `${tip}\n` : ''}Click to sort` } });
      c.addEventListener('click', () => { if (sortKey === key) sortDir = -sortDir; else { sortKey = key; sortDir = key === 'symbol' ? 1 : -1; } render(); });
      return c;
    };
    const accountBadge = (key) => { const a = accounts.find((x) => x.key === key); return el('span', { cls: 'pf-badge', text: a ? a.label : key }); };
    const vsCell = (h) => {
      if (h.kind === 'fund') return el('td', { cls: 'na', text: 'Fund', attrs: { title: 'Funds have no DCF valuation' } });
      if (!h.symbol) return el('td', { cls: 'na', text: NA });
      if (!isNum(buyBelow[h.symbol])) return el('td', { cls: 'na', text: 'No valuation', attrs: { title: 'Save a valuation for this ticker to compare' } });
      const v = vsOf(h);
      if (v === null) return el('td', { cls: 'na', text: NA });
      return el('td', { cls: 'pf-vs', attrs: { title: `Price ${usd(h.price)} vs buy-below ${usd(buyBelow[h.symbol])}${isNum(intrinsic[h.symbol]) ? ` · intrinsic value ${usd(intrinsic[h.symbol])}` : ''}` } }, [
        el('span', { cls: `pf-tag ${v <= 0 ? 'buy' : 'wait'}`, text: v <= 0 ? `${(Math.abs(v) * 100).toFixed(1)}% under` : `${(v * 100).toFixed(1)}% above` }),
        el('div', { cls: 'pf-sub mono', text: `buy below ${usd(buyBelow[h.symbol])}` }),
      ]);
    };
    // Today's P/L: dollars, with the % move under it. A price from another day shows its % in grey with the date.
    const dayCell = (d, value, old, oldDate) => {
      if (!isNum(d) && isNum(old)) {
        return el('td', { cls: 'num q-old', attrs: { title: `${signedUsd(old)}, from an earlier price. Not counted in ${dayTitle}.` } }, [
          el('div', { text: value - old > 0 ? pct(old / (value - old), 2) : NA }), el('div', { cls: 'q-day', text: dayText(oldDate) || 'last price' })]);
      }
      if (!isNum(d)) return el('td', { cls: 'num na', text: NA, attrs: { title: 'No live price for today' } });
      const base = value - d;
      return el('td', { cls: `num ${d >= 0 ? 'up' : 'down'}` }, [el('div', { text: signedUsd(d) }), el('div', { cls: 'pf-sub', text: base > 0 ? pct(d / base, 2) : NA })]);
    };
    const tbody = el('tbody');
    for (const h of holdings) {
      const g = h.costKnown && h.cost > 0 ? (h.value - h.cost) / h.cost : null;
      const nameCell = el('td', {}, [
        h.symbol
          ? el('a', { cls: 'mono pf-ticker', text: h.symbol, attrs: { href: `/filings?ticker=${encodeURIComponent(h.symbol)}` }, on: { click: (e) => { e.stopPropagation(); if (e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); onOpenFilings(h.symbol); } } } })
          : el('button', { cls: 'pf-set-ticker', text: 'Set ticker', attrs: { type: 'button', title: 'The file has no ticker for this holding. Set it once to get live prices and valuations.' }, on: { click: (e) => { e.stopPropagation(); setTicker(h.description); } } }),
        el('div', { cls: 'pf-name', text: h.description }),
      ]);
      const tr = el('tr', { cls: `pf-row${open.has(h.key) ? ' open' : ''}`, attrs: { title: h.lots.length > 1 ? 'Click to see each account' : '' } }, [
        nameCell,
        el('td', {}, [...new Set(h.lots.map((l) => l.accountKey))].map(accountBadge)),
        el('td', { cls: 'num', text: qtyFmt(h.quantity) }),
        el('td', { cls: `num${h.lots.every((l) => l.stalePrice === true) ? ' stale' : ''}`, attrs: h.lots.every((l) => l.stalePrice === true) ? { title: 'Price from the CSV file (no live quote)' } : {} }, [
          el('div', { text: usd(h.price) }),
          h.costKnown && h.cost > 0 && h.quantity > 0 ? el('div', { cls: 'pf-sub', text: `avg ${usd(h.cost / h.quantity)}`, attrs: { title: 'Average cost per share' } }) : null,
        ]),
        el('td', { cls: 'num' }, [el('div', { text: usd0(h.value) }), el('div', { cls: 'pf-sub', text: total > 0 ? `${((h.value / total) * 100).toFixed(1)}%` : NA, attrs: { title: 'Share of the total, cash included' } })]),
        dayCell(h.dayKnown ? h.dayChange : null, h.value, h.oldChange, h.priceDay),
        el('td', { cls: `num ${g === null ? 'na' : g >= 0 ? 'up' : 'down'}`, attrs: { title: h.costKnown ? `${signedUsd(h.value - h.cost)} on a cost of ${usd(h.cost)}${h.lots.some((l) => l.costManual) ? ' (cost entered by hand)' : ''}` : 'Cost basis not available for every lot' } }, [
          el('div', { text: g === null ? NA : signedUsd(h.value - h.cost) }),
          el('div', { cls: 'pf-sub' }, [
            g === null ? null : el('span', { text: pct(g) }),
            h.lots.length === 1 && (!isNum(h.lots[0].cost) || h.lots[0].costManual) ? costBtn(h.lots[0]) : null,
          ]),
        ]),
        vsCell(h),
      ]);
      tr.addEventListener('click', () => { if (open.has(h.key)) open.delete(h.key); else open.add(h.key); render(); });
      tbody.append(tr);
      if (open.has(h.key)) {
        for (const l of h.lots) {
          const lg = isNum(l.cost) && l.cost > 0 ? (l.value - l.cost) / l.cost : null;
          tbody.append(el('tr', { cls: 'pf-lot' }, [
            el('td', { cls: 'pf-lot-label' }, [el('span', { text: '↳' }), el('span', { cls: 'pf-lot-acct', text: accounts.find((x) => x.key === l.accountKey)?.label || '' })]),
            el('td', {}, [accountBadge(l.accountKey)]),
            el('td', { cls: 'num', text: qtyFmt(l.quantity) }),
            el('td', { cls: 'num', text: usd(l.price) }),
            el('td', { cls: 'num', text: usd0(l.value) }),
            dayCell(l.dayChange, l.value, l.oldChange, l.priceDay),
            el('td', { cls: `num ${lg === null ? 'na' : lg >= 0 ? 'up' : 'down'}`, attrs: { title: isNum(l.cost) ? `Cost ${usd(l.cost)}${l.costManual ? ' (entered by hand)' : ''}` : 'No cost basis' } }, [
              el('div', { text: lg === null ? NA : signedUsd(l.value - l.cost) }),
              el('div', { cls: 'pf-sub' }, [lg === null ? null : el('span', { text: pct(lg) }), costBtn(l)]),
            ]),
            el('td', {}),
          ]));
        }
      }
    }
    const scrolled = holdingsCard.querySelector('.table-scroll')?.scrollLeft || 0;
    holdingsCard.replaceChildren(
      el('div', { cls: 'section-label', text: 'Holdings (same ticker merged across accounts)' }),
      holdings.length
        ? el('div', { cls: 'table-scroll' }, el('table', { cls: 'val-table pf-table' }, [
          el('thead', {}, el('tr', {}, [th('Holding', 'symbol', false), el('th', { text: 'Accounts' }), th('Shares', 'shares'), th('Price', 'price'), th('Value', 'value', true, 'Market value, with its share of the total (cash included) under it'), th(dayTitle, 'day', true, 'Change since the previous close. Grey with a date = that holding has no price for this day yet'), th('Open P/L', 'gain', true, 'Value minus cost basis'), th('Vs buy-below', 'vs', false, 'Price vs the buy-below of your latest saved valuation')])),
          tbody,
        ]))
        : el('div', { cls: 'empty-state', text: accounts.length ? 'No positions in these accounts, only cash.' : 'Nothing here yet. Upload a Fidelity positions CSV below, or connect Schwab.' }),
      el('div', { cls: 'pf-dim pf-foot', text: 'Click a row for each account’s shares and cost · click a ticker to open Filings · prices are from Schwab and refresh every minute in market hours' }),
    );
    if (scrolled) holdingsCard.querySelector('.table-scroll').scrollLeft = scrolled; // phones: a refresh keeps the sideways scroll

    // ----- allocation -----
    const seg = (parts) => {
      const sum = parts.reduce((s, p) => s + Math.max(0, p.value), 0);
      return el('div', { cls: 'pf-bar' }, parts.filter((p) => p.value > 0 && sum > 0).map((p) => el('div', { cls: 'pf-seg', attrs: { style: `width:${(p.value / sum) * 100}%;background:${p.color}`, title: `${p.label}: ${usd0(p.value)} (${((p.value / sum) * 100).toFixed(1)}%)` } })));
    };
    const legend = (parts) => el('div', { cls: 'pf-legend' }, parts.filter((p) => p.value > 0).map((p) => el('span', {}, [el('i', { attrs: { style: `background:${p.color}` } }), el('span', { text: `${p.label} ${total > 0 ? `${((p.value / total) * 100).toFixed(0)}%` : ''}` })])));
    const byAccount = viewAccounts.map((a, i) => ({ label: a.label, color: ACCOUNT_COLORS[accounts.indexOf(a) % ACCOUNT_COLORS.length], value: a.cash + viewLots.filter((l) => l.accountKey === a.key).reduce((s, l) => s + (isNum(l.value) ? l.value : 0), 0) }));
    const byKind = [
      { label: 'Funds', color: '#b48cff', value: holdings.filter((h) => h.kind === 'fund').reduce((s, h) => s + h.value, 0) },
      { label: 'Stocks', color: '#00e5a0', value: holdings.filter((h) => h.kind !== 'fund').reduce((s, h) => s + h.value, 0) },
      { label: 'Cash', color: '#8a96a8', value: cash },
    ];
    allocCard.replaceChildren(
      el('div', { cls: 'section-label', text: 'Allocation' }),
      el('div', { cls: 'pf-alloc-label', text: 'By account' }), seg(byAccount), legend(byAccount),
      el('div', { cls: 'pf-alloc-label', text: 'Funds vs stocks vs cash' }), seg(byKind), legend(byKind),
    );

    if (auto) return; // an upload may be in progress

    // ----- imports -----
    const fileInput = el('input', { attrs: { type: 'file', accept: '.csv,text/csv', hidden: '' } });
    const msg = el('div', { cls: 'pf-msg' });
    fileInput.addEventListener('change', async () => {
      const f = fileInput.files?.[0];
      if (!f) return;
      if (f.size > 500000) { msg.textContent = 'That file is too large for a positions export.'; return; }
      msg.textContent = 'Importing…';
      try {
        const csv = await f.text();
        const res = await fetch('/api/portfolio', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csv }) });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) { msg.textContent = body.error || 'Could not import that file.'; return; }
        msg.textContent = `Imported ${body.accounts.map((a) => `${a.label} (${a.holdings})`).join(', ')}.`;
        await load();
      } catch (err) {
        console.error(err);
        msg.textContent = 'Could not import that file.';
      } finally {
        fileInput.value = '';
      }
    });
    const rows = accounts.filter((a) => a.imported).map((a) => el('div', { cls: 'pf-import-row' }, [
      el('span', { text: `${a.label}${a.last4 ? ` ···${a.last4}` : ''} · ${a.count} holding${a.count === 1 ? '' : 's'} · cash ${usd(a.cash)} · ${fmtDate(a.importedAt)}` }),
      el('span', { cls: 'pf-import-actions' }, [
        el('button', { cls: 'pf-link', text: 'Edit cash', attrs: { type: 'button', title: 'Correct this account’s cash until the next upload (e.g. cash that already moved to another broker)' }, on: { click: () => editCash(a) } }),
        el('button', { cls: 'pf-link', text: 'Rename', attrs: { type: 'button' }, on: { click: () => rename(a) } }),
        el('button', { cls: 'pf-link', text: 'Remove', attrs: { type: 'button' }, on: { click: () => remove(a) } }),
      ]),
    ]));
    const schwabLine = el('div', { cls: 'pf-import-row' }, [
      el('span', { text: data.schwab?.status === 'ok' ? `Schwab · live${schwabStatus?.connected ? ` · reconnect in ${schwabStatus.daysLeft} day${schwabStatus.daysLeft === 1 ? '' : 's'}` : ''}` : 'Schwab · not connected' }),
      el('a', { cls: 'pf-link', text: data.schwab?.status === 'ok' ? 'Manage' : 'Connect', attrs: { href: '/schwab' } }),
    ]);
    // Schwab accounts: live, nothing to upload; Rename because Schwab only reports "Cash" or "Margin", not "Roth IRA"
    const schwabRows = accounts.filter((a) => a.source === 'schwab').map((a) => el('div', { cls: 'pf-import-row' }, [
      el('span', { text: `${a.label} · ${a.count} holding${a.count === 1 ? '' : 's'} · cash ${usd(a.cash)} · live` }),
      el('span', { cls: 'pf-import-actions' }, [
        el('button', { cls: 'pf-link', text: 'Rename', attrs: { type: 'button' }, on: { click: () => renameSchwab(a) } }),
      ]),
    ]));
    importsCard.replaceChildren(
      el('div', { cls: 'section-label', text: 'Accounts' }),
      ...rows,
      ...schwabRows,
      schwabLine,
      el('div', { cls: 'pf-upload' }, [
        el('button', { cls: 'btn btn-ghost btn-inline', text: 'Upload CSV (Fidelity or Vanguard)', attrs: { type: 'button' }, on: { click: () => fileInput.click() } }),
        fileInput,
      ]),
      msg,
      el('div', { cls: 'pf-dim pf-howto', text: 'Fidelity: open Positions (All accounts) and use the download icon above the table; linked accounts come in the same file, but their numbers can be months old. Vanguard: download your holdings as a CSV (the OfxDownload file); it replaces the same account’s snapshot and has current share counts. Vanguard leaves out cost basis, so gain shows N/A unless the shares match the last snapshot or every buy is in the file. Only the last 4 digits of account numbers are kept.' }),
    );
  }

  // "Set cost" (no cost on file) or "Edit cost" (any cost): total dollars paid for this account's shares of the holding
  function costBtn(l) {
    return el('button', {
      cls: `pf-cost-btn${l.costManual ? ' manual' : ''}`,
      text: !isNum(l.cost) ? 'Set cost' : l.costManual ? 'Edited' : 'Edit',
      attrs: { type: 'button', title: l.costManual ? 'Cost entered by hand. Click to change or clear it.' : 'Enter the total cost of these shares by hand' },
      on: { click: (e) => { e.stopPropagation(); setCost(l); } },
    });
  }

  async function setCost(l) {
    const acct = buildModel(data).accounts.find((a) => a.key === l.accountKey)?.label || 'this account';
    const raw = window.prompt(`Total cost for ${qtyFmt(l.quantity)} shares of ${l.symbol || l.description} in ${acct}, in dollars (for example 7546.28).\nLeave blank to clear a cost you entered.`, l.costManual ? String(l.cost) : '');
    if (raw === null) return;
    const t = raw.replace(/[$,\s]/g, '');
    if (t && !(Number(t) >= 0)) { window.alert('Enter a dollar amount, like 7546.28'); return; }
    const res = await fetch('/api/portfolio?action=cost', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: l.costKey, total: t ? Number(t) : null, quantity: l.quantity }) });
    if (!res.ok) { const b = await res.json().catch(() => ({})); window.alert(b.error || 'Could not save the cost'); return; }
    await load();
  }

  async function setTicker(description) {
    const symbol = (window.prompt(`Ticker for “${description}” (for example BRK.B):`, '') || '').trim().toUpperCase();
    if (!symbol) return;
    const res = await fetch('/api/portfolio?action=ticker', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ description, symbol }) });
    if (!res.ok) { const b = await res.json().catch(() => ({})); window.alert(b.error || 'Could not save the ticker'); return; }
    await load();
  }
  async function renameSchwab(a) {
    const label = window.prompt(`Name for ${a.defaultLabel} (for example "Schwab Roth IRA"). The last 4 digits stay. Leave blank to go back to Schwab's name.`, a.customLabel);
    if (label === null) return;
    await fetch('/api/portfolio?action=label', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: a.key, label }) });
    await load();
  }

  async function editCash(a) {
    const raw = window.prompt(`Cash in ${a.label}, in dollars. Your next upload of this account replaces it.`, String(a.cash ?? 0));
    if (raw === null) return;
    const t = raw.replace(/[$,\s]/g, '');
    if (!t || !(Number(t) >= 0)) { window.alert('Enter a dollar amount, like 0 or 647.40'); return; }
    const res = await fetch('/api/portfolio?action=cash', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: a.key, cash: Number(t) }) });
    if (!res.ok) { const b = await res.json().catch(() => ({})); window.alert(b.error || 'Could not save the cash'); return; }
    await load();
  }

  async function rename(a) {
    const label = window.prompt('Account name', a.label);
    if (label === null) return;
    await fetch('/api/portfolio?action=label', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: a.key, label }) });
    await load();
  }
  async function remove(a) {
    if (!window.confirm(`Remove ${a.label} from the portfolio? You can import it again any time.`)) return;
    await fetch(`/api/portfolio?key=${encodeURIComponent(a.key)}`, { method: 'DELETE' });
    if (filter === a.key) filter = 'all';
    await load();
  }

  const stopRefresh = autoRefresh(() => load(true));
  cleanup = () => { destroyed = true; stopRefresh(); history.dispose(); orders.dispose(); };
  load();
}
