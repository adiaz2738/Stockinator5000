import sql from '../_db.js';
import { requireAuth } from '../_auth.js';
import { ensureAlertTables, loadAlertLines, emailConfig, sendEmail, runMorning } from '../_alerts.js';

// Alerts for the Watchlist page.
//   GET  /api/alerts                  { lines: armed/fired alert lines, log: last 60 days, runs, email: configured? }
//   POST /api/alerts?action=test      send a short test email (checks the Resend setup)
//   POST /api/alerts?action=preview   build this morning's email without sending it or changing alert state
// The morning job itself is /api/cron?job=morning (see api/cron.js).

const USER_ID = 'local';
const num = (v) => (v === null || v === undefined ? null : Number.isFinite(Number(v)) ? Number(v) : null);

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  res.setHeader('Cache-Control', 'no-store');
  const action = String(req.query?.action || '');
  try {
    await ensureAlertTables();

    if (req.method === 'GET') {
      const [lines, log, runs, active] = await Promise.all([
        loadAlertLines(),
        sql`SELECT id, kind, ticker, level, price, dir, message, fired_at, emailed_at FROM alert_log
            WHERE user_id = ${USER_ID} AND fired_at > NOW() - INTERVAL '60 days' ORDER BY fired_at DESC LIMIT 100`,
        sql`SELECT job, ran_at, ok, detail FROM job_runs WHERE user_id = ${USER_ID}`,
        sql`SELECT alert_key FROM alert_state WHERE user_id = ${USER_ID} AND active`,
      ]);
      const fired = new Set(active.map((r) => r.alert_key));
      return res.status(200).json({
        email: emailConfig().ready,
        lines: lines.map((l) => ({ ticker: l.ticker, level: l.level, dir: l.dir, label: l.label, setAt: l.setAt, fired: fired.has(l.key) }))
          .sort((a, b) => a.ticker.localeCompare(b.ticker) || a.level - b.level),
        log: log.map((r) => ({ id: r.id, kind: r.kind, ticker: r.ticker, level: num(r.level), price: num(r.price), dir: r.dir, message: r.message, firedAt: r.fired_at, emailed: Boolean(r.emailed_at) })),
        runs: Object.fromEntries(runs.map((r) => [r.job, { at: r.ran_at, ok: r.ok, detail: r.detail }])),
      });
    }

    if (req.method === 'POST' && action === 'test') {
      if (!emailConfig().ready) return res.status(400).json({ error: 'Email is not set up yet: add RESEND_API_KEY and ALERT_EMAIL_TO' });
      await sendEmail({
        subject: 'Stockinator test email',
        text: 'Email alerts are set up. The morning brief arrives around 6am Pacific.',
        html: '<p style="font-family:Inter,Arial,sans-serif">Email alerts are set up. The morning brief arrives around 6am Pacific.</p>',
      });
      return res.status(200).json({ ok: true });
    }

    if (req.method === 'POST' && action === 'preview') {
      const result = await runMorning({ send: false });
      return res.status(200).json({ subject: result.subject, text: result.email.text, problems: result.problems });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error('alerts handler failed:', err);
    const reason = String(err.message || '');
    return res.status(500).json({ error: reason.startsWith('resend_failed') ? `Resend refused the email (${reason.slice(-3)})` : 'Alerts request failed' });
  }
}
