// @ts-check
// Recurrence expansion. Pure functions, no DOM: also used by tests.
import { addDays, dayDiff, fmtDate, fromISO, startOfWeek, weekday } from './date.js';

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const isRecurring = (ev) => Boolean(ev?.recurrence && ev.recurrence.freq && ev.recurrence.freq !== 'none');

export function occursOn(ev, iso) {
  if (!isRecurring(ev)) return ev.date === iso;
  if (iso < ev.date) return false;
  const r = ev.recurrence;
  if (r.until && iso > r.until) return false;
  if (ev.exdates?.includes(iso)) return false;
  const interval = Math.max(1, r.interval || 1);
  switch (r.freq) {
    case 'daily':
      return dayDiff(ev.date, iso) % interval === 0;
    case 'weekdays': {
      const wd = weekday(iso);
      return wd >= 1 && wd <= 5;
    }
    case 'weekly': {
      const days = r.byDay?.length ? r.byDay : [weekday(ev.date)];
      if (!days.includes(weekday(iso))) return false;
      const weeks = Math.round(dayDiff(startOfWeek(ev.date, 1), startOfWeek(iso, 1)) / 7);
      return weeks % interval === 0;
    }
    case 'monthly': {
      const a = fromISO(ev.date);
      const b = fromISO(iso);
      if (a.getDate() !== b.getDate()) return false;
      const months = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth();
      return months % interval === 0;
    }
    default:
      return false;
  }
}

const occurrence = (ev, date) => ({ ...ev, date, seriesDate: ev.date, key: `${ev.id}@${date}`, recurring: isRecurring(ev) });

export function expand(events, from, to) {
  const out = [];
  for (const ev of events) {
    if (!isRecurring(ev)) {
      if (ev.date >= from && ev.date <= to) out.push(occurrence(ev, ev.date));
      continue;
    }
    if (ev.date > to || (ev.recurrence.until && ev.recurrence.until < from)) continue;
    for (let d = ev.date > from ? ev.date : from; d <= to; d = addDays(d, 1)) {
      if (occursOn(ev, d)) out.push(occurrence(ev, d));
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
}

export function nextOccurrence(ev, from, horizon = 400) {
  if (!isRecurring(ev)) return ev.date >= from ? ev.date : null;
  let d = ev.date > from ? ev.date : from;
  for (let i = 0; i < horizon; i++, d = addDays(d, 1)) {
    if (ev.recurrence.until && d > ev.recurrence.until) return null;
    if (occursOn(ev, d)) return d;
  }
  return null;
}

export function describeRecurrence(rec, date) {
  if (!rec || !rec.freq || rec.freq === 'none') return 'Does not repeat';
  const n = Math.max(1, rec.interval || 1);
  let s;
  switch (rec.freq) {
    case 'daily':
      s = n > 1 ? `Every ${n} days` : 'Daily';
      break;
    case 'weekdays':
      s = 'Every weekday';
      break;
    case 'weekly': {
      const days = (rec.byDay?.length ? rec.byDay : [weekday(date)]).slice().sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
      s = `${n > 1 ? `Every ${n} weeks` : 'Weekly'} on ${days.map((d) => DOW[d]).join(', ')}`;
      break;
    }
    case 'monthly':
      s = `${n > 1 ? `Every ${n} months` : 'Monthly'} on day ${fromISO(date).getDate()}`;
      break;
    default:
      s = 'Repeats';
  }
  if (rec.until) s += `, until ${fmtDate(rec.until, { month: 'short', day: 'numeric' })}`;
  return s;
}
