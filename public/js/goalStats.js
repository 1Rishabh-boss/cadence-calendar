// @ts-check
// Goal maths (pure, no DOM): periods (year → quarter → month → week), progress roll-up, pace,
// planning windows and the year heatmap. Progress is always computed from the day tasks
// (and milestones), never stored, so the levels can't drift apart.
import { addDays, dayDiff, startOfWeek } from './date.js';

export const LEVELS = ['year', 'quarter', 'month', 'week'];
export const CHILD = { year: 'quarter', quarter: 'month', month: 'week', week: null };
export const MAX_ACTIVE = 5;
export const WARN_ACTIVE = 3;
/** Within ±5 percentage points of the expected progress counts as on track. */
export const ON_TRACK_BAND = 5;
/** A future period can be planned this many days before it starts. */
export const PLAN_AHEAD_DAYS = 7;

const pad = (n) => String(n).padStart(2, '0');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// ---------- periods ----------
// Period keys: year "2026", quarter "2026-Q1", month "2026-03", week "2026-03-02" (its first day).
export const quarterOf = (iso) => `${iso.slice(0, 4)}-Q${Math.floor((Number(iso.slice(5, 7)) - 1) / 3) + 1}`;
export const monthOf = (iso) => iso.slice(0, 7);
export const weekOf = (iso, weekStart = 1) => startOfWeek(iso, weekStart);
export function periodOf(level, iso, weekStart = 1) {
  if (level === 'year') return iso.slice(0, 4);
  if (level === 'quarter') return quarterOf(iso);
  if (level === 'month') return monthOf(iso);
  return weekOf(iso, weekStart);
}

/** First and last date of a period. */
export function periodRange(level, key) {
  if (level === 'year') return [`${key}-01-01`, `${key}-12-31`];
  if (level === 'quarter') {
    const [y, q] = [key.slice(0, 4), Number(key.slice(6))];
    const m0 = (q - 1) * 3 + 1;
    return [`${y}-${pad(m0)}-01`, addDays(`${m0 === 10 ? Number(y) + 1 : y}-${pad(m0 === 10 ? 1 : m0 + 3)}-01`, -1)];
  }
  if (level === 'month') {
    const [y, m] = [Number(key.slice(0, 4)), Number(key.slice(5, 7))];
    return [`${key}-01`, addDays(`${m === 12 ? y + 1 : y}-${pad(m === 12 ? 1 : m + 1)}-01`, -1)];
  }
  return [key, addDays(key, 6)];
}

export function periodName(level, key, { short = false } = {}) {
  if (level === 'year') return key;
  if (level === 'quarter') return short ? key.slice(5) : `${key.slice(5)} ${key.slice(0, 4)}`;
  if (level === 'month') {
    const name = MONTHS[Number(key.slice(5, 7)) - 1];
    return short ? name.slice(0, 3) : `${name} ${key.slice(0, 4)}`;
  }
  const end = addDays(key, 6);
  const d = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1].slice(0, 3)} ${Number(iso.slice(8))}`;
  return `${d(key)} – ${d(end)}`;
}

/** The child periods of a period: quarters of a year, months of a quarter, weeks that start in a month. */
export function childPeriods(level, key, weekStart = 1) {
  if (level === 'year') return [1, 2, 3, 4].map((q) => `${key}-Q${q}`);
  if (level === 'quarter') {
    const m0 = (Number(key.slice(6)) - 1) * 3 + 1;
    return [0, 1, 2].map((i) => `${key.slice(0, 4)}-${pad(m0 + i)}`);
  }
  if (level === 'month') {
    const [from, to] = periodRange('month', key);
    const out = [];
    // Weeks are listed under the month their first day falls in; a month that starts mid-week also gets that week.
    for (let w = startOfWeek(from, weekStart); w <= to; w = addDays(w, 7)) out.push(w);
    return out;
  }
  return [];
}

/** Fraction (0..1) of a period that has passed by the end of `today`. */
export function elapsed(level, key, today) {
  const [from, to] = periodRange(level, key);
  if (today < from) return 0;
  if (today >= to) return 1;
  return (dayDiff(from, today) + 1) / (dayDiff(from, to) + 1);
}

/**
 * Just-in-time planning: a period can be broken down once it has started, or within
 * PLAN_AHEAD_DAYS of its start. Past periods stay plannable (to fill in history).
 */
export function canPlan(level, key, today) {
  const [from] = periodRange(level, key);
  return dayDiff(today, from) <= PLAN_AHEAD_DAYS;
}

// ---------- progress ----------
/**
 * @param {{ goals: any[], tasks: any[], today: string, weekStart?: number, taskDate?: (t: any) => string,
 *           habitLogs?: (goalId: string) => {date: string, value: number}[] }} o
 */
export function createGoalStats({ goals, tasks, today, weekStart = 1, taskDate = (t) => t.date, habitLogs = () => [] }) {
  const byId = new Map(goals.map((g) => [g.id, g]));
  const rootOf = (g) => (g.level === 'year' ? g : byId.get(g.rootId) || g);
  const tasksOf = (rootId) => tasks.filter((t) => t.goalId === rootId && !t.dropped);

  /** Units achieved for a root goal between two dates (inclusive). */
  function achieved(root, from, to) {
    if (root.type === 'milestone') return (root.milestones || []).filter((m) => m.done && m.doneOn >= from && m.doneOn <= to).length;
    let sum = 0;
    for (const t of tasksOf(root.id)) {
      const d = taskDate(t);
      if (t.done && d >= from && d <= to) sum += Number(t.value) || 0;
    }
    for (const l of habitLogs(root.id)) if (l.date >= from && l.date <= to) sum += Number(l.value) || 0;
    return sum;
  }
  /** Day tasks planned and done in a range. */
  function taskCounts(rootId, from, to) {
    let planned = 0;
    let done = 0;
    for (const t of tasksOf(rootId)) {
      const d = taskDate(t);
      if (d < from || d > to) continue;
      planned++;
      if (t.done) done++;
    }
    return { planned, done };
  }
  const yearTarget = (root) => (root.type === 'milestone' ? (root.milestones || []).length : Number(root.target) || 0);
  const childrenOf = (id) => goals.filter((g) => g.parentId === id);
  const planFor = (root, level, key) => goals.find((g) => g.rootId === root.id && g.level === level && g.period === key) || null;

  /** Progress of a goal item (a year goal or one of its period plans). */
  function progress(g) {
    const root = rootOf(g);
    const key = g.level === 'year' ? String(g.year) : g.period;
    const [from, to] = periodRange(g.level, key);
    const actual = achieved(root, from, to);
    const target = g.level === 'year' ? yearTarget(root) : Number(g.target) || 0;
    const pct = target > 0 ? Math.min(1, actual / target) : null;
    return { actual, target, pct, from, to, ...taskCounts(root.id, from, to) };
  }

  /**
   * Expected share (0..1) of the yearly target by today: from the quarterly targets when they
   * are set, otherwise from how much of the year has passed.
   */
  function expected(root) {
    const target = yearTarget(root);
    const year = String(root.year);
    const quarters = childPeriods('year', year).map((q) => ({ q, plan: planFor(root, 'quarter', q) }));
    const sumQ = quarters.reduce((s, x) => s + (Number(x.plan?.target) || 0), 0);
    if (target > 0 && quarters.every((x) => x.plan && Number(x.plan.target) >= 0) && sumQ > 0) {
      const due = quarters.reduce((s, x) => s + (Number(x.plan.target) || 0) * elapsed('quarter', x.q, today), 0);
      return Math.min(1, due / Math.max(target, sumQ));
    }
    // No quarterly plan: an even pace from the day the goal was set (or Jan 1) to the end of the year.
    const [y0, y1] = periodRange('year', year);
    const from = root.start && root.start > y0 && root.start <= y1 ? root.start : y0;
    if (today <= from) return 0;
    if (today > y1) return 1;
    // Whole days gone since the goal was set (today isn't over yet), so day one expects nothing.
    return dayDiff(from, today) / (dayDiff(from, y1) + 1);
  }

  /** Ahead / On track / Behind, by comparing actual and expected progress (percentage points). */
  function pace(root) {
    const p = progress(root);
    const actual = p.pct ?? 0;
    const exp = expected(root);
    if (root.status === 'completed' || actual >= 1) return { status: 'done', label: 'Done', actual, expected: exp, diff: actual - exp };
    const diff = (actual - exp) * 100;
    const status = diff > ON_TRACK_BAND ? 'ahead' : diff < -ON_TRACK_BAND ? 'behind' : 'on-track';
    return { status, label: status === 'ahead' ? 'Ahead' : status === 'behind' ? 'Behind' : 'On track', actual, expected: exp, diff: diff / 100 };
  }

  /** Planning state of every child period of a goal item. */
  function children(g) {
    const root = rootOf(g);
    const level = CHILD[g.level];
    if (!level) return [];
    const key = g.level === 'year' ? String(g.year) : g.period;
    return childPeriods(g.level, key, weekStart).map((k) => {
      const plan = planFor(root, level, k);
      const [from, to] = periodRange(level, k);
      return {
        level,
        key,
        period: k,
        from,
        to,
        plan,
        current: today >= from && today <= to,
        past: today > to,
        unlocked: canPlan(level, k, today),
        progress: plan ? progress(plan) : { actual: achieved(root, from, to), target: 0, pct: null, from, to, ...taskCounts(root.id, from, to) },
      };
    });
  }

  /** Current periods that have started but aren't planned yet (for the gentle prompt). */
  function unplanned(root) {
    const out = [];
    if (root.status !== 'active' || String(root.year) !== today.slice(0, 4)) return out;
    let parent = root;
    for (const level of ['quarter', 'month', 'week']) {
      const key = periodOf(level, today, weekStart);
      const plan = planFor(root, level, key);
      if (!plan) {
        out.push({ level, period: key, parent });
        break; // plan top-down: one prompt at a time
      }
      parent = plan;
    }
    return out;
  }

  /** Done goal tasks (and linked habit logs) per day of a year, for the heatmap. */
  function heat(year) {
    const m = new Map();
    for (const t of tasks) {
      if (!t.done || t.dropped) continue;
      const d = taskDate(t);
      if (d.startsWith(String(year))) m.set(d, (m.get(d) || 0) + 1);
    }
    for (const g of goals) {
      if (g.level !== 'year') continue;
      for (const l of habitLogs(g.id)) if (l.date.startsWith(String(year))) m.set(l.date, (m.get(l.date) || 0) + 1);
      for (const ms of g.milestones || []) if (ms.done && ms.doneOn?.startsWith(String(year))) m.set(ms.doneOn, (m.get(ms.doneOn) || 0) + 1);
    }
    return m;
  }

  /** Undone, undropped tasks on days before today. */
  const missed = () => tasks.filter((t) => !t.done && !t.dropped && taskDate(t) < today && byId.get(t.goalId)?.status === 'active');

  return { rootOf, progress, expected, pace, children, unplanned, heat, missed, planFor, childrenOf, yearTarget, achieved, taskCounts };
}

/** Split what's left of a target evenly across the remaining periods (a starting suggestion for planning). */
export function suggestTargets(total, n, already = 0) {
  const left = Math.max(0, total - already);
  if (!n) return [];
  const each = Math.floor(left / n);
  return [...Array(n)].map((_, i) => each + (i < left - each * n ? 1 : 0));
}
