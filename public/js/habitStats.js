// @ts-check
// Habit maths: which days a habit is due, completion rates, streaks, weekday and heatmap data.
// Pure functions (no DOM, no store) so they are unit-tested in Node.
import { addDays, addMonths, dayDiff, fmtDate, startOfMonth, startOfWeek, weekday } from './date.js';

/**
 * @typedef {{ id: string, name: string, freq: 'daily'|'weekdays'|'days'|'weekly', days?: number[], perWeek?: number,
 *   start: string, archived?: boolean, time?: string|null }} Habit
 * @typedef {Record<string, Record<string, number>>} Checkins  habitId -> { 'YYYY-MM-DD': 1 }
 */

export const FREQS = ['daily', 'weekdays', 'days', 'weekly'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Weekdays a "N times a week" habit is placed on when it becomes a calendar routine. */
export const SPREAD = { 1: [1], 2: [1, 4], 3: [1, 3, 5], 4: [1, 2, 4, 5], 5: [1, 2, 3, 4, 5], 6: [1, 2, 3, 4, 5, 6], 7: [0, 1, 2, 3, 4, 5, 6] };

/** Calendar recurrence equivalent of a habit's frequency. */
export function habitRecurrence(h) {
  if (h.freq === 'weekdays') return { freq: 'weekdays', interval: 1 };
  if (h.freq === 'days' && h.days?.length) return { freq: 'weekly', interval: 1, byDay: [...h.days].sort() };
  if (h.freq === 'weekly') {
    const days = SPREAD[Math.max(1, Math.min(7, h.perWeek || 1))];
    return days.length === 7 ? { freq: 'daily', interval: 1 } : { freq: 'weekly', interval: 1, byDay: days };
  }
  return { freq: 'daily', interval: 1 };
}

export function describeFreq(h) {
  if (h.freq === 'weekdays') return 'Weekdays';
  if (h.freq === 'days') {
    const d = [...(h.days || [])].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    if (d.length === 7) return 'Daily';
    return d.length ? d.map((x) => DOW[x]).join(' · ') : 'No days picked';
  }
  if (h.freq === 'weekly') return `${h.perWeek || 1}× a week`;
  return 'Daily';
}

/** Best icon for a habit name (the assistant and parser use it for new habits). */
/** @type {[RegExp, string][]} */
const HABIT_ICON_WORDS = [
  [/water|drink|hydrat/, 'droplet'], [/read|book|page/, 'book'], [/gym|workout|work out|exercis|lift|push-?up|strength/, 'dumbbell'],
  [/run|jog|walk|step|cycl|bike|swim/, 'run'], [/meditat|breath|mindful|yoga/, 'lotus'], [/sleep|bed|night/, 'moon'],
  [/sun|morning|wake/, 'sun'], [/study|learn|course|language|spanish|class/, 'brain'], [/journal|write|writing|diary/, 'edit'],
  [/code|coding|program/, 'code'], [/music|piano|guitar|practi[cs]e|sing/, 'music'], [/vitamin|pill|medic|supplement/, 'pill'],
  [/plant|garden|veg|salad|fruit|eat/, 'leaf'], [/gratitude|family|call mom|kind|love/, 'heart'], [/phone|screen|social media/, 'phone-off'],
];
export const guessHabitIcon = (name) => HABIT_ICON_WORDS.find(([re]) => re.test(name.toLowerCase()))?.[1] || 'sparkles';

/** Planned on this date (a weekly-count habit may be done on any day). */
export function scheduledOn(h, d) {
  if (d < h.start) return false;
  if (h.freq === 'weekdays') {
    const w = weekday(d);
    return w >= 1 && w <= 5;
  }
  if (h.freq === 'days') return (h.days || []).includes(weekday(d));
  return true;
}

/** Date range covered by a tracker view. */
export function periodRange(view, cursor, weekStart = 1) {
  if (view === 'day') return [cursor, cursor];
  if (view === 'week') {
    const s = startOfWeek(cursor, weekStart);
    return [s, addDays(s, 6)];
  }
  if (view === 'month') {
    const s = startOfMonth(cursor);
    return [s, addDays(addMonths(s, 1), -1)];
  }
  if (view === 'quarter') {
    const m = Math.floor((+cursor.slice(5, 7) - 1) / 3) * 3 + 1;
    const s = `${cursor.slice(0, 4)}-${String(m).padStart(2, '0')}-01`;
    return [s, addDays(addMonths(s, 3), -1)];
  }
  const y = cursor.slice(0, 4);
  return [`${y}-01-01`, `${y}-12-31`];
}

export function stepCursor(view, cursor, dir) {
  if (view === 'day') return addDays(cursor, dir);
  if (view === 'week') return addDays(cursor, 7 * dir);
  if (view === 'month') return addMonths(cursor, dir);
  if (view === 'quarter') return addMonths(cursor, 3 * dir);
  return addMonths(cursor, 12 * dir);
}

/** compact: short form for narrow phone headers ("Mon, Dec 14", "Dec 14 – 20", "Dec 2026"). */
export function periodLabel(view, cursor, weekStart = 1, compact = false) {
  const [s, e] = periodRange(view, cursor, weekStart);
  if (view === 'day') return fmtDate(s, compact ? { weekday: 'short', month: 'short', day: 'numeric' } : { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  if (compact && view === 'week') return s.slice(0, 7) === e.slice(0, 7) ? `${fmtDate(s, { month: 'short' })} ${+s.slice(8)} – ${+e.slice(8)}` : `${fmtDate(s, { month: 'short', day: 'numeric' })} – ${fmtDate(e, { month: 'short', day: 'numeric' })}`;
  if (compact && view === 'month') return fmtDate(s, { month: 'short', year: 'numeric' });
  if (view === 'week') {
    if (s.slice(0, 7) === e.slice(0, 7)) return `${fmtDate(s, { month: 'short' })} ${+s.slice(8)} – ${+e.slice(8)}, ${e.slice(0, 4)}`;
    return `${fmtDate(s, { month: 'short', day: 'numeric' })} – ${fmtDate(e, { month: 'short', day: 'numeric' })}, ${e.slice(0, 4)}`;
  }
  if (view === 'month') return fmtDate(s, { month: 'long', year: 'numeric' });
  if (view === 'quarter') return `Q${Math.floor((+s.slice(5, 7) - 1) / 3) + 1} ${s.slice(0, 4)}`;
  return s.slice(0, 4);
}

/**
 * Build a stats engine over one snapshot of the data. Results are memoised, so create a new one after every change.
 * @param {{ habits: Habit[], checkins: Checkins, today: string, weekStart?: number }} o
 */
export function createStats({ habits, checkins, today, weekStart = 1 }) {
  const active = habits.filter((h) => !h.archived);
  const isDone = (id, d) => Boolean(checkins[id]?.[d]);
  const dayMemo = new Map();
  const rateMemo = new Map();

  function weekCountBefore(h, d) {
    let n = 0;
    for (let x = startOfWeek(d, weekStart); x < d; x = addDays(x, 1)) if (isDone(h.id, x)) n++;
    return n;
  }
  /** Counts towards this day's total: planned and still needed, or done anyway. */
  function dueOn(h, d) {
    if (d < h.start) return false;
    if (isDone(h.id, d)) return true;
    if (h.freq === 'weekly') return weekCountBefore(h, d) < (h.perWeek || 1);
    return scheduledOn(h, d);
  }

  /** @returns {{ due: Habit[], done: number, total: number, pct: number|null }} */
  function day(d) {
    let r = dayMemo.get(d);
    if (!r) {
      const due = active.filter((h) => dueOn(h, d));
      const done = due.filter((h) => isDone(h.id, d)).length;
      r = { due, done, total: due.length, pct: due.length ? done / due.length : null };
      dayMemo.set(d, r);
    }
    return r;
  }

  /** Completion of one habit over a range. Days after today never count; today counts only once done. */
  function habitRate(h, from, to) {
    const key = `${h.id}|${from}|${to}`;
    if (rateMemo.has(key)) return rateMemo.get(key);
    const start = from > h.start ? from : h.start;
    const end = to < today ? to : today;
    let expected = 0;
    let done = 0;
    if (start <= end) {
      if (h.freq === 'weekly') {
        const per = h.perWeek || 1;
        for (let ws = startOfWeek(start, weekStart); ws <= end; ws = addDays(ws, 7)) {
          const a = ws < start ? start : ws;
          const we = addDays(ws, 6);
          const b = we < end ? we : end;
          let n = 0;
          for (let x = a; x <= b; x = addDays(x, 1)) if (isDone(h.id, x)) n++;
          let exp = (per * (dayDiff(a, b) + 1)) / 7;
          // Week still running: only count what can no longer be made up in the days left.
          if (we >= today) exp = Math.min(per, Math.max(n, per - dayDiff(today, we)));
          expected += exp;
          done += Math.min(n, exp);
        }
      } else {
        for (let x = start; x <= end; x = addDays(x, 1)) {
          if (!scheduledOn(h, x)) continue;
          const ok = isDone(h.id, x);
          if (x === today && !ok) continue;
          expected++;
          if (ok) done++;
        }
      }
    }
    const r = { done, expected, pct: expected > 0 ? done / expected : null };
    rateMemo.set(key, r);
    return r;
  }

  /** All active habits together over a range. */
  function overallRate(from, to) {
    let done = 0;
    let expected = 0;
    for (const h of active) {
      const r = habitRate(h, from, to);
      done += r.done;
      expected += r.expected;
    }
    return { done, expected, pct: expected > 0 ? done / expected : null };
  }

  const earliest = () => active.reduce((m, h) => (h.start < m ? h.start : m), today);

  /** Perfect days: every habit due that day was done. Days with nothing due don't break a streak; nor does an unfinished today. */
  function streaks() {
    let current = 0;
    let longest = 0;
    let run = 0;
    const first = earliest();
    for (let d = today; d >= first; d = addDays(d, -1)) {
      const r = day(d);
      if (!r.total) continue;
      if (r.done === r.total) current++;
      else if (d !== today) break;
    }
    for (let d = first; d <= today; d = addDays(d, 1)) {
      const r = day(d);
      if (!r.total) continue;
      if (r.done === r.total) longest = Math.max(longest, ++run);
      else if (d !== today) run = 0;
    }
    return { current, longest: Math.max(longest, current) };
  }

  /** Per-habit streak: scheduled days in a row (or weeks on target, for N-times-a-week habits). */
  function habitStreak(h) {
    if (h.freq === 'weekly') {
      const per = h.perWeek || 1;
      const weekDone = (ws) => {
        let n = 0;
        for (let i = 0; i < 7; i++) if (isDone(h.id, addDays(ws, i))) n++;
        return n >= per;
      };
      let current = 0;
      let best = 0;
      let run = 0;
      const thisWeek = startOfWeek(today, weekStart);
      for (let ws = thisWeek; ws >= startOfWeek(h.start, weekStart); ws = addDays(ws, -7)) {
        if (weekDone(ws)) current++;
        else if (ws !== thisWeek) break;
      }
      for (let ws = startOfWeek(h.start, weekStart); ws <= thisWeek; ws = addDays(ws, 7)) {
        if (weekDone(ws)) best = Math.max(best, ++run);
        else if (ws !== thisWeek) run = 0;
      }
      return { current, best: Math.max(best, current), unit: 'week' };
    }
    let current = 0;
    for (let d = today; d >= h.start; d = addDays(d, -1)) {
      if (!scheduledOn(h, d)) continue;
      if (isDone(h.id, d)) current++;
      else if (d !== today) break;
    }
    let best = 0;
    let run = 0;
    for (let d = h.start; d <= today; d = addDays(d, 1)) {
      if (!scheduledOn(h, d)) continue;
      if (isDone(h.id, d)) best = Math.max(best, ++run);
      else if (d !== today) run = 0;
    }
    return { current, best: Math.max(best, current), unit: 'day' };
  }

  function totalCheckins(from = '0000-01-01', to = '9999-12-31') {
    let n = 0;
    for (const h of active) for (const d of Object.keys(checkins[h.id] || {})) if (d >= from && d <= to) n++;
    return n;
  }

  /** Completion by weekday (0 = Sunday) over a range, using per-day totals. */
  function weekdays(from, to) {
    const acc = [...Array(7)].map(() => ({ done: 0, total: 0, pct: /** @type {number|null} */ (null) }));
    const end = to < today ? to : today;
    for (let d = from; d <= end; d = addDays(d, 1)) {
      const r = day(d);
      if (!r.total || (d === today && r.done < r.total)) continue;
      const w = acc[weekday(d)];
      w.done += r.done;
      w.total += r.total;
    }
    acc.forEach((w) => (w.pct = w.total ? w.done / w.total : null));
    return acc;
  }

  /** `weeks` columns of 7 days ending with the week that contains `end`. Future days are null. */
  function heatmap(end, weeks = 18) {
    const last = startOfWeek(end, weekStart);
    const cols = [];
    for (let c = weeks - 1; c >= 0; c--) {
      const ws = addDays(last, -7 * c);
      cols.push([...Array(7)].map((_, i) => {
        const d = addDays(ws, i);
        const r = d > today ? null : day(d);
        return { date: d, pct: r ? r.pct : null, done: r?.done || 0, total: r?.total || 0, future: d > today };
      }));
    }
    return cols;
  }

  /** Completion series for the trend chart. mode: daily | weekly | monthly | quarterly. */
  function trend(mode, anchor) {
    const end = anchor < today ? anchor : today;
    const pts = [];
    if (mode === 'daily') {
      for (let i = 29; i >= 0; i--) {
        const d = addDays(end, -i);
        const r = day(d);
        const pending = d === today && r.done < r.total;
        pts.push({ from: d, to: d, view: 'day', label: fmtDate(d, { month: 'short', day: 'numeric' }), short: String(+d.slice(8)), pct: pending ? null : r.pct, pending });
      }
      return pts;
    }
    const spec = { weekly: ['week', 12], monthly: ['month', 12], quarterly: ['quarter', 8] }[mode] || ['week', 12];
    const [view, n] = /** @type {[string, number]} */ (spec);
    let cur = end;
    const list = [];
    for (let i = 0; i < n; i++) {
      list.unshift(cur);
      cur = stepCursor(view, cur, -1);
    }
    for (const c of list) {
      const [from, to] = periodRange(view, c, weekStart);
      const r = overallRate(from, to);
      const label = periodLabel(view, c, weekStart);
      const short = view === 'week' ? fmtDate(from, { month: 'short', day: 'numeric' }) : view === 'month' ? fmtDate(from, { month: 'short' }) : label.slice(0, 2);
      pts.push({ from, to, view, label, short, pct: from > today ? null : r.pct, pending: false });
    }
    return pts;
  }

  return { active, isDone, dueOn, day, habitRate, overallRate, streaks, habitStreak, totalCheckins, weekdays, heatmap, trend };
}
