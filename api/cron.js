import crypto from 'node:crypto';
import { isAuthenticated } from './_auth.js';
import { runMorning, recordRun } from './_alerts.js';
import { scheduledRefresh } from './_handlers/screener.js';

// Scheduled jobs (vercel.json "crons"). Vercel calls GET /api/cron?job=<name> with "Authorization: Bearer <CRON_SECRET>".
//   job=morning   ~7am Pacific: market snapshot, buy-below and alert-line alerts, morning digest, Schwab reconnect reminder, one email
//   job=screener  nightly: refreshes Screener data that is more than ~a week old (so in practice weekly), resumable
// A logged-in session can also open it (e.g. /api/cron?job=morning&force=1 sends today's email now), to try a job without waiting.
// Vercel Hobby runs each cron job at most once a day, at some point within the scheduled hour.

function cronAuthorized(req) {
  const secret = process.env.CRON_SECRET;
  const header = String(req.headers?.authorization || '');
  if (!secret || !header.startsWith('Bearer ')) return false;
  const given = Buffer.from(header.slice(7));
  const expected = Buffer.from(secret);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!cronAuthorized(req) && !isAuthenticated(req)) return res.status(401).json({ error: 'Unauthorized' });
  const job = String(req.query?.job || '');
  try {
    if (job === 'morning') {
      const result = await runMorning({ force: req.query?.force === '1' });
      await recordRun('morning', true, { sent: result.sent, fired: result.fired, problems: result.problems });
      return res.status(200).json(result);
    }
    if (job === 'screener') {
      const result = await scheduledRefresh();
      await recordRun('screener', true, result);
      return res.status(200).json(result);
    }
    return res.status(404).json({ error: 'Unknown job' });
  } catch (err) {
    console.error(`cron ${job} failed:`, err);
    await recordRun(job, false, { error: String(err.message || err).slice(0, 200) }).catch(() => {});
    return res.status(500).json({ error: `${job} failed`, reason: String(err.message || '').slice(0, 100) });
  }
}
