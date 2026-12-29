// @ts-check
// Date helpers. Dates are local "YYYY-MM-DD" strings, times are "HH:MM".

export const pad = (n) => String(n).padStart(2, '0');
export const toISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Local midnight of an ISO date. Returns a new Date each call (callers may mutate it). */
export function fromISO(s) {
  return new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
}

// Day arithmetic runs thousands of times per render (recurrence expansion), so it works on
// integer day numbers (days since 1970-01-01, calendar-only so DST never matters) with small caches.
const dayNumCache = new Map();
const isoCache = new Map();
/** @param {string} iso @returns {number} */
function dayNum(iso) {
  let n = dayNumCache.get(iso);
  if (n === undefined) {
    n = Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000);
    if (dayNumCache.size > 20000) dayNumCache.clear();
    dayNumCache.set(iso, n);
  }
  return n;
}
/** @param {number} n @returns {string} */
function isoFromDayNum(n) {
  let iso = isoCache.get(n);
  if (iso === undefined) {
    const d = new Date(n * 86400000);
    iso = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    if (isoCache.size > 20000) isoCache.clear();
    isoCache.set(n, iso);
  }
  return iso;
}
export const todayISO = () => toISO(new Date());
export const nowMinutes = () => {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
};
export const nowHM = () => fromMin(nowMinutes());

export const addDays = (iso, n) => isoFromDayNum(dayNum(iso) + n);
export function addMonths(iso, n) {
  const d = fromISO(iso);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return toISO(d);
}
export const dayDiff = (a, b) => dayNum(b) - dayNum(a);
/** 0 = Sunday … 6 = Saturday. 1970-01-01 was a Thursday. */
export const weekday = (iso) => (((dayNum(iso) + 4) % 7) + 7) % 7;
export function startOfWeek(iso, weekStart = 1) {
  return addDays(iso, -((weekday(iso) - weekStart + 7) % 7));
}
export const startOfMonth = (iso) => iso.slice(0, 8) + '01';
export function daysInMonth(iso) {
  const d = fromISO(iso);
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
}
/** "HH:MM" (or "H:MM") to minutes after midnight. */
export function toMin(t) {
  const i = t.indexOf(':');
  return +t.slice(0, i) * 60 + +t.slice(i + 1, i + 3);
}
export function fromMin(m) {
  const v = Math.max(0, Math.min(1439, Math.round(m)));
  return `${pad(Math.floor(v / 60))}:${pad(v % 60)}`;
}
export const isValidISO = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && toISO(fromISO(s)) === s;
export const isValidTime = (t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

const fmtCache = new Map();
function fmt(opts) {
  const k = JSON.stringify(opts);
  if (!fmtCache.has(k)) fmtCache.set(k, new Intl.DateTimeFormat(undefined, opts));
  return fmtCache.get(k);
}
export const fmtDate = (iso, opts) => fmt(opts).format(fromISO(iso));
export const fmtShortDate = (iso) => fmtDate(iso, { weekday: 'short', month: 'short', day: 'numeric' });

export function fmtTime(t, { short = false } = {}) {
  const m = toMin(t);
  const h = Math.floor(m / 60);
  const mm = m % 60;
  const ap = h < 12 ? 'AM' : 'PM';
  const h12 = h % 12 || 12;
  return short && mm === 0 ? `${h12} ${ap}` : `${h12}:${pad(mm)} ${ap}`;
}
export function fmtRange(s, e) {
  const sameHalf = toMin(s) < 720 === toMin(e) < 720;
  if (sameHalf) return `${fmtTime(s).replace(/ (AM|PM)$/, '')} – ${fmtTime(e)}`;
  return `${fmtTime(s)} – ${fmtTime(e)}`;
}
export function fmtDuration(min) {
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}
export const fmtHour = (h) => (h === 0 ? '12 AM' : h === 12 ? '12 PM' : h < 12 ? `${h} AM` : `${h - 12} PM`);

export function relDay(iso, today = todayISO()) {
  const d = dayDiff(today, iso);
  if (d === 0) return 'Today';
  if (d === 1) return 'Tomorrow';
  if (d === -1) return 'Yesterday';
  if (d > 1 && d < 7) return fmtDate(iso, { weekday: 'long' });
  return fmtShortDate(iso);
}
export function relTime(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
export function fmtCountdown(minutes) {
  if (minutes < 1) return 'now';
  if (minutes < 60) return `in ${Math.round(minutes)} min`;
  if (minutes < 1440) return `in ${fmtDuration(Math.round(minutes / 15) * 15)}`;
  const d = Math.round(minutes / 1440);
  return `in ${d} day${d > 1 ? 's' : ''}`;
}
export const timezoneName = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
let tzCache = { at: 0, value: '' };
/** Short time-zone label for the grid corner; recomputed at most once a minute (DST can change it). */
export function tzAbbr() {
  if (Date.now() - tzCache.at < 60000) return tzCache.value;
  tzCache = { at: Date.now(), value: computeTzAbbr() };
  return tzCache.value;
}
function computeTzAbbr() {
  try {
    const p = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' }).formatToParts(new Date());
    return p.find((x) => x.type === 'timeZoneName')?.value || '';
  } catch {
    return '';
  }
}
