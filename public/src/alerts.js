// Alerts card on the Watchlist page: the alert lines drawn on charts (watching or fired), the alerts the morning
// check has sent, and when it last ran. Emails come from the ~7am Pacific job (api/cron.js); this card only reads,
// plus "Preview email" (builds this morning's email without sending) and "Send test email" (checks the Resend setup).

function el(tag, { cls, text, attrs, on } = {}, children = []) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  if (attrs) for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (on) for (const [ev, fn] of Object.entries(on)) node.addEventListener(ev, fn);
  for (const c of children) if (c) node.append(c);
  return node;
}

const money = (n) => (Number.isFinite(n) ? `$${n.toFixed(2)}` : '—');
const when = (d) => new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const KIND = { buy_below: 'Buy-below', line: 'Alert line', schwab: 'Schwab' };

export function renderAlertsCard({ onOpenChart }) {
  let destroyed = false;
  const status = el('div', { cls: 'al-status' });
  const msg = el('div', { cls: 'al-msg' });
  const preview = el('pre', { cls: 'al-preview', attrs: { hidden: '' } });
  const previewBtn = el('button', { cls: 'btn btn-ghost btn-inline', text: 'Preview email', attrs: { type: 'button', title: "Build this morning's email from live data without sending it" } });
  const testBtn = el('button', { cls: 'btn btn-ghost btn-inline', text: 'Send test email', attrs: { type: 'button' } });
  const linesBox = el('div', {}, [el('div', { cls: 'empty-state', text: 'Loading…' })]);
  const logBox = el('div');

  const card = el('div', { cls: 'card al-card' }, [
    el('div', { cls: 'al-head' }, [el('span', { cls: 'section-label', text: 'Alerts' }), el('span', { cls: 'al-spacer' }), previewBtn, testBtn]),
    status,
    msg,
    preview,
    el('div', { cls: 'section-label sub', text: 'Alert lines' }),
    linesBox,
    el('div', { cls: 'section-label sub', text: 'Sent (last 60 days)' }),
    logBox,
  ]);

  async function post(action, btn) {
    btn.disabled = true;
    msg.textContent = '';
    try {
      const res = await fetch(`/api/alerts?action=${action}`, { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `status ${res.status}`);
      return body;
    } catch (err) {
      msg.textContent = err.message || 'Request failed';
      return null;
    } finally {
      btn.disabled = false;
    }
  }
  testBtn.addEventListener('click', async () => {
    const body = await post('test', testBtn);
    if (body && !destroyed) msg.textContent = 'Test email sent. Check your inbox.';
  });
  previewBtn.addEventListener('click', async () => {
    if (!preview.hidden) { preview.hidden = true; previewBtn.textContent = 'Preview email'; return; }
    previewBtn.textContent = 'Building…';
    const body = await post('preview', previewBtn);
    previewBtn.textContent = body ? 'Hide preview' : 'Preview email';
    if (!body || destroyed) return;
    preview.textContent = `Subject: ${body.subject}\n\n${body.text}`;
    preview.hidden = false;
  });

  async function load() {
    let data;
    try {
      const res = await fetch('/api/alerts');
      if (!res.ok) throw new Error(`status ${res.status}`);
      data = await res.json();
    } catch (err) {
      console.error(err);
      if (!destroyed) linesBox.replaceChildren(el('div', { cls: 'empty-state error-state', text: 'Could not load alerts.' }));
      return;
    }
    if (destroyed) return;

    const run = data.runs?.morning;
    const parts = [data.email ? 'Email is on: one brief a day around 7am Pacific.' : 'Email is not set up yet (RESEND_API_KEY and ALERT_EMAIL_TO in Vercel).'];
    if (run) parts.push(run.ok ? `Last check ${when(run.at)}${run.detail?.sent ? ', email sent' : ''}.` : `Last check ${when(run.at)} failed: ${run.detail?.error || 'see Vercel logs'}.`);
    else parts.push('The morning check has not run yet.');
    status.textContent = parts.join(' ');

    if (!data.lines.length) {
      linesBox.replaceChildren(el('div', { cls: 'al-empty', text: 'No alert lines yet. Draw one on a chart with the Alert tool.' }));
    } else {
      const table = el('table', { cls: 'val-table al-table' });
      const head = el('tr');
      for (const [t, isNum] of [['Ticker'], ['Fires when', true], ['Label'], ['Status']]) head.append(el('th', { text: t, cls: isNum ? 'num' : undefined }));
      table.append(el('thead', {}, [head]));
      const body = el('tbody');
      for (const l of data.lines) {
        const tr = el('tr', { attrs: { title: `Open ${l.ticker} chart` }, on: { click: () => onOpenChart(l.ticker) } });
        tr.append(
          el('td', { cls: 'mono wl-ticker', text: l.ticker }),
          el('td', { cls: 'num mono', text: `${l.dir === 'above' ? '▲ rises to' : '▼ falls to'} ${money(l.level)}` }),
          el('td', { cls: 'al-label', text: l.label || '' }),
          el('td', {}, [l.fired ? el('span', { cls: 'pill pill-warn', text: 'FIRED' }) : el('span', { cls: 'al-watching', text: 'Watching' })]),
        );
        body.append(tr);
      }
      table.append(body);
      linesBox.replaceChildren(el('div', { cls: 'table-scroll' }, [table]), el('div', { cls: 'al-note', text: 'A fired line stays quiet; drag it to a new level (or redraw it) to watch again. Buy-below alerts re-arm once price is back above buy-below.' }));
    }

    if (!data.log.length) {
      logBox.replaceChildren(el('div', { cls: 'al-empty', text: 'No alerts have fired yet.' }));
    } else {
      const list = el('ul', { cls: 'al-log' });
      for (const a of data.log) {
        list.append(el('li', {}, [
          el('span', { cls: 'al-when', text: when(a.firedAt) }),
          el('span', { cls: 'al-kind', text: KIND[a.kind] || a.kind }),
          el('span', { cls: 'al-text', text: a.message }),
          a.emailed ? null : el('span', { cls: 'al-unsent', text: ' (not emailed)' }),
        ]));
      }
      logBox.replaceChildren(list);
    }
  }
  load();

  return { node: card, dispose: () => { destroyed = true; } };
}
