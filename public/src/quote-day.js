// Which trading day a price belongs to, and page refreshing. A change is only called "Today" when its price is from today:
// mutual funds get one price a day (posted in the evening), thinly traded stocks can go a day without a trade, and before
// the open or on weekends every price is from an earlier session. Days are New York dates ('2026-12-24').

const nyDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
const nyClock = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export const nyDay = (ms) => (Number.isFinite(ms) && ms > 0 ? nyDate.format(new Date(ms)) : null);
export const nyToday = () => nyDate.format(new Date());

// 'Dec 24', or 'Thu, Dec 24' with the weekday
export function dayText(day, weekday = false) {
  if (!day) return '';
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', ...(weekday ? { weekday: 'short' } : {}) });
}
// '' for a price from today, else its date ('Dec 24'); 'last price' when Schwab gives no date
export const oldDay = (day) => (day === nyToday() ? '' : dayText(day) || 'last price');

// Regular hours by the clock (holidays count as open: that only means refreshing more often than needed)
export function regularHoursNow() {
  const p = Object.fromEntries(nyClock.formatToParts(new Date()).map((x) => [x.type, x.value]));
  const mins = Number(p.hour) * 60 + Number(p.minute);
  return p.weekday !== 'Sat' && p.weekday !== 'Sun' && mins >= 570 && mins < 965; // to 16:05, so the close is picked up
}

// Runs `refresh` every minute in market hours and every 5 minutes otherwise, only while the tab is visible, and right
// away when a tab that was hidden for longer than that is shown again. Returns stop().
export function autoRefresh(refresh) {
  let last = Date.now();
  let busy = false;
  const tick = async () => {
    if (busy || document.hidden || Date.now() - last < (regularHoursNow() ? 60000 : 5 * 60000)) return;
    busy = true;
    last = Date.now();
    try { await refresh(); } catch (err) { console.error(err); } finally { busy = false; }
  };
  const timer = setInterval(tick, 10000);
  document.addEventListener('visibilitychange', tick);
  return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
}
