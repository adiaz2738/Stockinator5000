// Search box in the nav (every page): type a ticker or company name, Enter opens Filings.
// Suggestions come from /api/search (SEC company and fund lists, plus indexes). "/" focuses the box from anywhere.

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  if (props.class) node.className = props.class;
  if (props.text !== undefined) node.textContent = props.text;
  for (const [k, v] of Object.entries(props.attrs || {})) node.setAttribute(k, v);
  for (const c of [].concat(children)) if (c) node.append(c);
  return node;
}

// Magnifier icon (static SVG, no user text)
function glass(cls) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ class: cls, viewBox: '0 0 24 24', width: '15', height: '15', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2', 'stroke-linecap': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  const c = document.createElementNS(NS, 'circle');
  c.setAttribute('cx', '11'); c.setAttribute('cy', '11'); c.setAttribute('r', '7');
  const l = document.createElementNS(NS, 'path');
  l.setAttribute('d', 'M20 20l-4-4');
  svg.append(c, l);
  return svg;
}

const KIND_LABEL = { fund: 'ETF / fund', index: 'Index' };

export function mountNavSearch(root, { navigate }) {
  const input = el('input', {
    class: 'nav-search-input',
    attrs: { type: 'search', placeholder: 'Search ticker or company', autocomplete: 'off', spellcheck: 'false', maxlength: '40', 'aria-label': 'Search ticker or company', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'nav-search-list' },
  });
  const hint = el('kbd', { class: 'nav-search-kbd', text: '/' });
  const iconBtn = el('button', { class: 'nav-search-icon', attrs: { type: 'button', 'aria-label': 'Search', title: 'Search (/)' } }, glass('nav-search-icon-svg'));
  const list = el('ul', { class: 'nav-search-list', attrs: { id: 'nav-search-list', role: 'listbox' } });
  list.hidden = true;
  const box = el('div', { class: 'nav-search-box' }, [glass('nav-search-glass'), input, hint, list]);
  root.replaceChildren(iconBtn, box);

  let items = [];
  let itemsFor = '';
  let active = -1;
  let seq = 0;
  let timer = null;

  const close = () => {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    active = -1;
  };
  const collapse = () => { close(); root.classList.remove('open'); };

  function go(ticker, where = 'filings') {
    const t = String(ticker || '').trim().toUpperCase();
    if (!t) return;
    input.value = '';
    input.blur();
    collapse();
    navigate(where === 'chart' ? `/chart/${encodeURIComponent(t)}` : `/filings?ticker=${encodeURIComponent(t)}`);
  }

  function highlight(i) {
    active = i;
    [...list.children].forEach((li, j) => li.classList.toggle('active', j === i));
  }

  function render() {
    list.replaceChildren(...items.map((it, i) => {
      const chart = it.kind !== 'index'
        ? el('button', { class: 'nav-search-chart', text: 'Chart', attrs: { type: 'button', tabindex: '-1', title: `Open ${it.ticker} in Charts` } })
        : null;
      const li = el('li', { class: 'nav-search-item', attrs: { role: 'option' } }, [
        el('span', { class: 'nav-search-tkr mono', text: it.ticker }),
        el('span', { class: 'nav-search-name', text: it.name || KIND_LABEL[it.kind] || '' }),
        it.name && KIND_LABEL[it.kind] ? el('span', { class: 'nav-search-kind', text: KIND_LABEL[it.kind] }) : null,
        chart,
      ]);
      // mousedown, so the click lands before the input's blur closes the list
      li.addEventListener('mousedown', (e) => { e.preventDefault(); go(it.ticker); });
      li.addEventListener('mouseenter', () => highlight(i));
      chart?.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); go(it.ticker, 'chart'); });
      return li;
    }));
    const show = items.length > 0 && document.activeElement === input;
    list.hidden = !show;
    input.setAttribute('aria-expanded', String(show));
    active = -1;
  }

  async function suggest(q) {
    const mine = ++seq;
    if (!q) { items = []; itemsFor = ''; render(); return; }
    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
      const body = res.ok ? await res.json() : { results: [] };
      if (mine !== seq) return;
      items = Array.isArray(body.results) ? body.results : [];
      itemsFor = q;
    } catch (err) {
      console.error(err);
      if (mine !== seq) return;
      items = [];
    }
    render();
  }

  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    timer = setTimeout(() => suggest(q), 150);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && items.length) { e.preventDefault(); if (list.hidden) render(); highlight((active + 1) % items.length); }
    else if (e.key === 'ArrowUp' && items.length) { e.preventDefault(); highlight(active <= 0 ? items.length - 1 : active - 1); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      // A suggestion picked with the arrows wins. Otherwise a typed ticker opens as typed, and a typed name
      // ("apple") opens the top suggestion, when the suggestions are for what's in the box now.
      const typed = input.value.trim();
      const T = typed.toUpperCase();
      const fresh = itemsFor === typed && items.length > 0;
      if (active >= 0) go(items[active].ticker);
      else if (fresh && !items.some((it) => it.ticker === T || it.ticker === `$${T.replace(/^[$^]/, '')}`)) go(items[0].ticker);
      else go(typed);
    } else if (e.key === 'Escape') { input.value = ''; items = []; input.blur(); collapse(); }
  });
  input.addEventListener('focus', () => { if (items.length) render(); });
  input.addEventListener('blur', () => setTimeout(() => { close(); if (!input.value) root.classList.remove('open'); }, 100));

  // Narrow windows show only the icon; it opens the box over the nav
  iconBtn.addEventListener('click', () => { root.classList.add('open'); input.focus(); });

  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (document.body.classList.contains('locked')) return;
    e.preventDefault();
    root.classList.add('open');
    input.focus();
  });
}
