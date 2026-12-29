// @ts-check
// Application state, persisted to localStorage. All mutations go through here.
import { addDays, dayDiff, fromMin, isValidISO, isValidTime, todayISO, toMin, weekday } from './date.js';
import { expand, isRecurring, occursOn } from './recurrence.js';
import { buildSampleData, buildSampleHabits } from './sample.js';
import { FREQS, habitRecurrence } from './habitStats.js';

const KEY = 'cadence.calendar.v1';

export const DEFAULT_CATEGORIES = [
  { id: 'work', name: 'Work · Deep Work', color: '#059669', builtin: true },
  { id: 'meeting', name: 'Meetings', color: '#3b82f6', builtin: true },
  { id: 'personal', name: 'Personal', color: '#6b7280', builtin: true },
  { id: 'study', name: 'Study', color: '#8b5cf6', builtin: true },
  { id: 'health', name: 'Health', color: '#e11d48', builtin: true },
];
// Distinct in hue and readable in light and dark: used for new labels and the label editor.
export const LABEL_COLORS = ['#22a06b', '#3b82f6', '#06b6d4', '#8b5cf6', '#f97316', '#f43f5e', '#ec4899', '#eab308', '#84cc16', '#6366f1', '#14b8a6', '#d946ef', '#b45309', '#94a3b8'];
const DEFAULT_SETTINGS = { theme: 'system', palette: 'slate', accent: null, design: 2, contrast: false, weekStart: 1, speakReplies: true, pet: true, blip: null, dayStart: 5, dayEnd: 4 };
/** Habit colours, in the order new habits get them (validated for colour-blind separation). */
export const HABIT_COLORS = ['#059669', '#2563eb', '#ea580c', '#7c3aed', '#db2777', '#0891b2', '#a16207'];
export const HABIT_ICONS = ['sparkles', 'droplet', 'book', 'dumbbell', 'run', 'lotus', 'moon', 'sun', 'brain', 'edit', 'code', 'music', 'pill', 'leaf', 'heart', 'phone-off'];

const listeners = new Set();
let persistOk = true;

export const uid = (p = 'ev') => `${p}_${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-4)}`;

function fresh() {
  const sample = buildSampleData(todayISO());
  const sh = buildSampleHabits(todayISO());
  for (const [title, habitId] of Object.entries(sh.links)) {
    const ev = sample.events.find((e) => e.title === title);
    if (ev) Object.assign(ev, { habitId });
  }
  return {
    version: 1,
    events: sample.events.map((e) => normalizeEvent(e, DEFAULT_CATEGORIES)),
    tasks: sample.tasks,
    habits: sh.habits.map((h) => normalizeHabit(h, DEFAULT_CATEGORIES)),
    checkins: sh.checkins,
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    hidden: {},
    activity: [],
    settings: { ...DEFAULT_SETTINGS },
    firedReminders: {},
    quotes: [],
    goals: [],
    goalTasks: [],
    reviews: [],
    bucket: [],
    memory: [],
    todos: [],
    todoReviews: [],
  };
}

/** One-time move to the blue-glass redesign (design 2). Later theme choices are kept. Mirrored in theme-init.js. */
function migrateSettings(s) {
  if (!(s.design >= 2)) {
    s.palette = 'slate';
    s.design = 2;
  }
  return s;
}

function load() {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (raw) {
      const d = JSON.parse(raw);
      if (d && d.version === 1 && Array.isArray(d.events)) {
        return {
          ...d,
          tasks: d.tasks || [],
          habits: Array.isArray(d.habits) ? d.habits : [],
          checkins: d.checkins && typeof d.checkins === 'object' ? d.checkins : {},
          categories: d.categories?.length ? d.categories : DEFAULT_CATEGORIES.map((c) => ({ ...c })),
          hidden: d.hidden || {},
          activity: d.activity || [],
          firedReminders: d.firedReminders || {},
          settings: migrateSettings({ ...DEFAULT_SETTINGS, ...d.settings }),
          quotes: Array.isArray(d.quotes) ? d.quotes.filter((q) => q && typeof q.text === 'string') : [],
          goals: Array.isArray(d.goals) ? d.goals : [],
          goalTasks: Array.isArray(d.goalTasks) ? d.goalTasks : [],
          reviews: Array.isArray(d.reviews) ? d.reviews : [],
          bucket: Array.isArray(d.bucket) ? d.bucket : [],
          memory: Array.isArray(d.memory) ? d.memory : [],
          todos: Array.isArray(d.todos) ? d.todos : [],
          todoReviews: Array.isArray(d.todoReviews) ? d.todoReviews : [],
        };
      }
    }
  } catch {
    /* corrupted or unavailable storage: start fresh */
  }
  return fresh();
}

export const state = load();
export const storageAvailable = () => persistOk;

function save() {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(state));
    persistOk = true;
  } catch {
    persistOk = false;
  }
}
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
// Bumped on every write, so derived data (occurrence lists) can be cached safely.
let revision = 0;
export function commit(reason = 'change') {
  if (reason !== 'activity' && reason !== 'settings') revision++;
  save();
  listeners.forEach((fn) => fn(reason));
}

if (typeof window !== 'undefined') {
  // Keep several open tabs in step.
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY || !e.newValue) return;
    try {
      Object.assign(state, JSON.parse(e.newValue));
      revision++;
      listeners.forEach((fn) => fn('sync'));
    } catch {
      /* ignore */
    }
  });
}

// ---------- categories ----------
export const getCategory = (id) =>
  state.categories.find((c) => c.id === id) || state.categories.find((c) => c.id === 'personal') || DEFAULT_CATEGORIES[2];
export const hasCategory = (id) => state.categories.some((c) => c.id === id);

export function addCategory(name, color) {
  const clean = name.trim().slice(0, 40);
  if (!clean) return null;
  const existing = state.categories.find((c) => c.name.toLowerCase() === clean.toLowerCase());
  if (existing) return existing;
  const cat = { id: uid('cat'), name: clean, color: color || LABEL_COLORS[state.categories.length % LABEL_COLORS.length], builtin: false };
  state.categories.push(cat);
  commit();
  return cat;
}
/** Change a label's colour (every event with the label follows it). */
export function setCategoryColor(id, color) {
  const cat = state.categories.find((c) => c.id === id);
  if (!cat || !/^#[0-9a-f]{6}$/i.test(color) || cat.color.toLowerCase() === color.toLowerCase()) return;
  cat.color = color.toLowerCase();
  commit();
}
export const CAT_STYLES = ['tint', 'solid', 'outline', 'striped'];
/** Rename a label, or change its colour, icon or event style. Unknown or invalid values are ignored. */
export function updateCategory(id, patch) {
  const cat = state.categories.find((c) => c.id === id);
  if (!cat) return;
  if (typeof patch.name === 'string') {
    const name = patch.name.trim().slice(0, 40);
    if (name && !state.categories.some((c) => c.id !== id && c.name.toLowerCase() === name.toLowerCase())) cat.name = name;
  }
  if (typeof patch.color === 'string' && /^#[0-9a-f]{6}$/i.test(patch.color)) cat.color = patch.color.toLowerCase();
  if (typeof patch.icon === 'string' && /^[a-z-]{1,24}$/.test(patch.icon)) cat.icon = patch.icon;
  if (patch.icon === null) delete cat.icon;
  if (CAT_STYLES.includes(patch.style)) cat.style = patch.style;
  commit();
}
/** Replace every label's look at once (the "fresh colours" action and its Undo). */
export function setCategoryLooks(looks) {
  for (const l of looks) {
    const cat = state.categories.find((c) => c.id === l.id);
    if (!cat) continue;
    if (/^#[0-9a-f]{6}$/i.test(l.color || '')) cat.color = l.color.toLowerCase();
    if (CAT_STYLES.includes(l.style)) cat.style = l.style;
    else delete cat.style;
    if (l.icon) cat.icon = l.icon;
    else delete cat.icon;
  }
  commit();
}
export function removeCategory(id) {
  const cat = state.categories.find((c) => c.id === id);
  if (!cat || cat.builtin) return;
  state.categories = state.categories.filter((c) => c.id !== id);
  state.events.forEach((e) => e.category === id && (e.category = 'personal'));
  state.tasks.forEach((t) => t.category === id && (t.category = 'personal'));
  delete state.hidden[id];
  commit();
}
export function toggleCategory(id, visible) {
  if (visible) delete state.hidden[id];
  else state.hidden[id] = true;
  commit();
}

// ---------- events ----------
function normalizeRecurrence(r) {
  if (!r || !r.freq || r.freq === 'none') return null;
  const out = { freq: r.freq, interval: Math.max(1, Math.min(30, Number(r.interval) || 1)) };
  if (r.until) out.until = r.until;
  const byDay = r.byDay || r.byWeekday;
  if (r.freq === 'weekly' && Array.isArray(byDay) && byDay.length) out.byDay = [...new Set(byDay)].sort();
  return out;
}

export function normalizeEvent(d, cats = state?.categories || DEFAULT_CATEGORIES) {
  const now = Date.now();
  return {
    id: d.id || uid('ev'),
    title: String(d.title || 'Untitled').trim().slice(0, 140) || 'Untitled',
    description: String(d.description || '').slice(0, 4000),
    date: d.date,
    start: d.start,
    end: d.end,
    category: cats.some((c) => c.id === d.category) ? d.category : 'personal',
    location: String(d.location || '').slice(0, 160),
    invitees: Array.isArray(d.invitees) ? [...new Set(d.invitees.map((s) => String(s).trim()).filter(Boolean))].slice(0, 30) : [],
    priority: ['low', 'medium', 'high'].includes(d.priority) ? d.priority : 'medium',
    reminder: Number.isFinite(d.reminder) ? d.reminder : null,
    recurrence: normalizeRecurrence(d.recurrence),
    exdates: Array.isArray(d.exdates) ? d.exdates : [],
    seriesId: d.seriesId || null,
    // Set when the event is a habit's calendar routine; habitOwned means the habit created it (and removes it).
    habitId: d.habitId || null,
    habitOwned: Boolean(d.habitId && d.habitOwned),
    // Set when the event is the calendar slot of a goal's day task (see goals below).
    goalTaskId: d.goalTaskId || null,
    createdAt: d.createdAt || now,
    updatedAt: now,
  };
}

export const getEvent = (id) => state.events.find((e) => e.id === id);

// One render asks for the same ranges many times (grid, sidebar, reminders, assistant),
// so expansions are cached until the next write. Callers get a fresh array; treat items as read-only.
const occCache = new Map();
let occCacheRev = -1;
export function occurrences(from, to, { all = false } = {}) {
  if (occCacheRev !== revision) {
    occCache.clear();
    occCacheRev = revision;
  }
  const key = `${from}|${to}|${all ? 1 : 0}`;
  let hit = occCache.get(key);
  if (!hit) {
    const list = all ? state.events : state.events.filter((e) => !state.hidden[e.category]);
    hit = expand(list, from, to);
    if (occCache.size > 60) occCache.clear();
    occCache.set(key, hit);
  }
  return hit.slice();
}
/** Current data revision; changes whenever events, tasks, labels or filters change. */
export const getRevision = () => revision;

/** Add many events in one write (one save, one sync push, one re-render). */
export function createEvents(list) {
  const evs = list.map((data) => normalizeEvent({ ...data, id: undefined, createdAt: undefined }));
  state.events.push(...evs);
  commit();
  return evs;
}
export function createEvent(data) {
  const ev = normalizeEvent({ ...data, id: undefined, createdAt: undefined });
  state.events.push(ev);
  commit();
  return ev;
}
export function updateEvent(id, patch) {
  const ev = getEvent(id);
  if (!ev) return null;
  Object.assign(ev, normalizeEvent({ ...ev, ...patch, id: ev.id, createdAt: ev.createdAt }));
  // A goal task follows its calendar slot when the slot is moved.
  const gt = ev.goalTaskId ? state.goalTasks?.find((t) => t.id === ev.goalTaskId) : null;
  if (gt && !isRecurring(ev)) gt.date = ev.date;
  commit();
  return ev;
}
export function deleteEvent(id) {
  state.events = state.events.filter((e) => e.id !== id);
  unhookGoalEvents();
  commit();
}
/** Remove one occurrence of a recurring event. */
export function deleteOccurrence(id, date) {
  const ev = getEvent(id);
  if (!ev) return;
  if (!isRecurring(ev)) return deleteEvent(id);
  ev.exdates = [...new Set([...(ev.exdates || []), date])];
  ev.updatedAt = Date.now();
  commit();
}
/**
 * Delete many things with a single save and re-render.
 * items: [{ id, date?, whole? }]. whole (or a non-recurring event) removes the event; otherwise only that occurrence.
 */
export function bulkDelete(items) {
  const remove = new Set();
  for (const { id, date, whole } of items) {
    const ev = getEvent(id);
    if (!ev) continue;
    if (whole || !isRecurring(ev) || !date) remove.add(id);
    else {
      ev.exdates = [...new Set([...(ev.exdates || []), date])];
      ev.updatedAt = Date.now();
    }
  }
  state.events = state.events.filter((e) => !remove.has(e.id));
  unhookGoalEvents();
  commit();
}
/** Start over with an empty calendar: no events and no tasks. Categories and settings are kept. */
export function clearAll() {
  state.events = [];
  state.tasks = [];
  commit('reset');
}
export function restoreAll({ events, tasks }) {
  state.events = events;
  state.tasks = tasks;
  commit('reset');
}
/** Split one occurrence out of a series and apply a patch to it. Returns the new single event. */
export function detachOccurrence(id, date, patch = {}) {
  const ev = getEvent(id);
  if (!ev) return null;
  if (!isRecurring(ev)) return updateEvent(id, patch);
  ev.exdates = [...new Set([...(ev.exdates || []), date])];
  const copy = normalizeEvent({ ...ev, ...patch, id: undefined, createdAt: undefined, date: patch.date || date, recurrence: null, exdates: [], seriesId: ev.id });
  state.events.push(copy);
  commit();
  return copy;
}
/** Update every occurrence. A date change on one occurrence shifts the whole series by the same number of days. */
export function updateSeries(id, patch, occDate) {
  const ev = getEvent(id);
  if (!ev) return null;
  const p = { ...patch };
  if (p.date && occDate && p.date !== occDate) {
    const shift = dayDiff(occDate, p.date);
    p.date = addDays(ev.date, shift);
    const rec = p.recurrence === undefined ? ev.recurrence : p.recurrence;
    if (rec?.byDay?.length) p.recurrence = { ...rec, byDay: rec.byDay.map((d) => (((d + shift) % 7) + 7) % 7) };
    p.exdates = [];
  } else if (p.date === occDate) {
    delete p.date;
  }
  return updateEvent(id, p);
}
export function duplicateEvent(id, occDate) {
  const ev = getEvent(id);
  if (!ev) return null;
  return createEvent({ ...ev, date: occDate || ev.date, recurrence: null, exdates: [], seriesId: null, habitId: null, goalTaskId: null });
}

/** Run mutations and return a per-event diff, used for undo and the activity log. */
// Event entries carry no `kind` (the original format, still found in saved activity logs);
// habit, check-in and task entries are marked kind 'habit' / 'checkin' / 'task'.
const snap = () => ({
  event: new Map(state.events.map((e) => [e.id, JSON.stringify(e)])),
  habit: new Map(state.habits.map((h) => [h.id, JSON.stringify(h)])),
  checkin: new Map(Object.entries(state.checkins).map(([id, v]) => [id, JSON.stringify(v)])),
  task: new Map(state.tasks.map((t) => [t.id, JSON.stringify(t)])),
  goal: new Map((state.goals || []).map((g) => [g.id, JSON.stringify(g)])),
  goalTask: new Map((state.goalTasks || []).map((t) => [t.id, JSON.stringify(t)])),
});
export function transact(fn) {
  const before = snap();
  const result = fn();
  const after = snap();
  const changes = [];
  for (const kind of /** @type {const} */ (['event', 'habit', 'checkin', 'task', 'goal', 'goalTask'])) {
    const tag = kind === 'event' ? {} : { kind };
    for (const [id, b] of before[kind]) {
      const a = after[kind].get(id);
      if (a !== b) changes.push({ ...tag, id, before: JSON.parse(b), after: a ? JSON.parse(a) : null });
    }
    for (const [id, a] of after[kind]) if (!before[kind].has(id)) changes.push({ ...tag, id, before: null, after: JSON.parse(a) });
  }
  return { result, changes };
}
export function revertChanges(changes) {
  for (const c of changes) {
    if (c.kind === 'checkin') {
      if (c.before === null) delete state.checkins[c.id];
      else state.checkins[c.id] = structuredClone(c.before);
      continue;
    }
    const list = c.kind === 'habit' ? state.habits : c.kind === 'task' ? state.tasks : c.kind === 'goal' ? state.goals : c.kind === 'goalTask' ? state.goalTasks : state.events;
    const i = list.findIndex((e) => e.id === c.id);
    if (c.before === null) {
      if (i >= 0) list.splice(i, 1);
    } else if (i >= 0) list[i] = structuredClone(c.before);
    else list.push(structuredClone(c.before));
  }
  commit();
}

// ---------- tasks ----------
export function addTask({ title, duration = 30, category = 'work', priority = 'medium' }) {
  const t = { id: uid('task'), title: title.trim().slice(0, 120), duration, category, priority, done: false };
  if (!t.title) return null;
  state.tasks.unshift(t);
  commit();
  return t;
}
export function updateTask(id, patch) {
  const t = state.tasks.find((x) => x.id === id);
  if (t) Object.assign(t, patch);
  commit();
}
export function deleteTask(id) {
  const i = state.tasks.findIndex((x) => x.id === id);
  if (i < 0) return null;
  const [t] = state.tasks.splice(i, 1);
  commit();
  return { task: t, index: i };
}
export function restoreTask(task, index = 0) {
  state.tasks.splice(Math.min(index, state.tasks.length), 0, task);
  commit();
}

export function clearTasks({ doneOnly = false } = {}) {
  state.tasks = doneOnly ? state.tasks.filter((t) => !t.done) : [];
  commit();
}

// ---------- habits ----------
export function normalizeHabit(d, cats = state?.categories || DEFAULT_CATEGORIES) {
  const freq = FREQS.includes(d.freq) ? d.freq : 'daily';
  const days = Array.isArray(d.days) ? [...new Set(d.days.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort() : [];
  const dur = Number(d.duration);
  const rem = Number(d.reminder);
  return {
    id: d.id || uid('hb'),
    name: String(d.name || '').trim().slice(0, 60) || 'New habit',
    color: /^#[0-9a-f]{6}$/i.test(d.color) ? d.color : HABIT_COLORS[0],
    icon: HABIT_ICONS.includes(d.icon) ? d.icon : 'sparkles',
    category: cats.some((c) => c.id === d.category) ? d.category : 'personal',
    freq,
    days: freq === 'days' ? (days.length ? days : [weekday(todayISO())]) : [],
    perWeek: Math.max(1, Math.min(7, Math.round(Number(d.perWeek)) || 3)),
    time: isValidTime(d.time) ? d.time : null,
    duration: Number.isFinite(dur) && dur > 0 ? Math.max(5, Math.min(240, Math.round(dur))) : 30,
    reminder: d.reminder !== null && d.reminder !== undefined && d.reminder !== '' && Number.isFinite(rem) ? Math.max(0, Math.min(1440, rem)) : null,
    archived: Boolean(d.archived),
    // Linked to a yearly goal: each check-off counts toward it (goalValue units for a number goal).
    // Standalone habits (goalId null) never affect goals.
    goalId: typeof d.goalId === 'string' && d.goalId ? d.goalId : null,
    goalValue: d.goalId && Number.isFinite(Number(d.goalValue)) && Number(d.goalValue) > 0 ? Math.round(Number(d.goalValue) * 100) / 100 : d.goalId ? 1 : null,
    goalSince: d.goalId ? (isValidISO(d.goalSince) ? d.goalSince : todayISO()) : null, // only check-ins from this day count
    start: isValidISO(d.start) ? d.start : todayISO(),
    createdAt: d.createdAt || Date.now(),
  };
}
export const getHabit = (id) => state.habits.find((h) => h.id === id);
/** The calendar event a habit is linked to (its routine), if any. */
export const habitEvent = (habitId) => state.events.find((e) => e.habitId === habitId) || null;
/** A linked routine's own time wins, so dragging the event on the calendar moves the habit too. */
export const habitTime = (h) => habitEvent(h.id)?.start || h.time || null;
export const isDoneOn = (habitId, date) => Boolean(state.checkins[habitId]?.[date]);

function firstRoutineDate(h, rec) {
  let d = todayISO();
  const probe = { date: '1970-01-01', recurrence: rec, exdates: [] };
  for (let i = 0; i < 8 && !occursOn(probe, d); i++) d = addDays(d, 1);
  return d;
}
function routineTimes(h) {
  const s = toMin(h.time);
  return { start: h.time, end: fromMin(Math.min(s + h.duration, 1439)) };
}
/**
 * Keep a habit's calendar routine in step with it.
 * routine: 'calendar' (create or update an event of its own), an event id (link that existing event),
 * 'none' (unlink; events the habit created are removed), or undefined (keep the current link, refresh it).
 */
function syncRoutine(h, routine) {
  const linked = state.events.filter((e) => e.habitId === h.id);
  const unlink = (keep = null) => {
    state.events = state.events.filter((e) => e.habitId !== h.id || e === keep || !e.habitOwned);
    state.events.forEach((e) => e.habitId === h.id && e !== keep && Object.assign(e, { habitId: null, habitOwned: false }));
  };
  if (routine === 'none' || (routine === 'calendar' && !h.time)) return unlink();
  if (routine && routine !== 'calendar') {
    const ev = getEvent(routine);
    if (!ev) return;
    unlink(ev);
    Object.assign(ev, { habitId: h.id, habitOwned: false, updatedAt: Date.now() });
    h.time = ev.start;
    h.duration = Math.max(5, toMin(ev.end) - toMin(ev.start));
    return;
  }
  const ev = linked[0];
  if (!ev) {
    if (routine !== 'calendar') return;
    const rec = habitRecurrence(h);
    state.events.push(normalizeEvent({
      title: h.name, date: firstRoutineDate(h, rec), ...routineTimes(h), category: h.category,
      reminder: h.reminder, recurrence: rec, habitId: h.id, habitOwned: true, priority: 'medium',
    }));
    return;
  }
  if (!h.time) return;
  // An event the habit created follows it completely; a linked event of the user's only takes the habit's time.
  const patch = ev.habitOwned
    ? { title: h.name, ...routineTimes(h), category: h.category, reminder: h.reminder, recurrence: habitRecurrence(h) }
    : routineTimes(h);
  Object.assign(ev, normalizeEvent({ ...ev, ...patch, id: ev.id, createdAt: ev.createdAt }));
}

/** Create or update a habit (and its routine) in one save. Returns the stored habit. */
export function saveHabit(data, routine) {
  const existing = data.id ? getHabit(data.id) : null;
  // Linking to a (different) goal starts counting from today; earlier check-ins stay where they were.
  if ('goalId' in data && (data.goalId || null) !== (existing?.goalId || null)) data = { ...data, goalSince: todayISO() };
  const h = normalizeHabit({
    ...existing, ...data,
    id: existing?.id, createdAt: existing?.createdAt, start: existing?.start ?? data.start,
    color: data.color || existing?.color || HABIT_COLORS[state.habits.length % HABIT_COLORS.length],
  });
  const target = existing ? Object.assign(existing, h) : (state.habits.push(h), h);
  syncRoutine(target, routine);
  commit();
  return target;
}
export function deleteHabit(id) {
  const h = getHabit(id);
  if (!h) return;
  syncRoutine(h, 'none');
  state.habits = state.habits.filter((x) => x.id !== id);
  delete state.checkins[id];
  commit();
}
export function setArchived(id, archived) {
  const h = getHabit(id);
  if (!h) return;
  h.archived = archived;
  if (!archived) state.habits = [...state.habits.filter((x) => x !== h), h]; // restored habits go to the end
  commit();
}
/** New order for the habits listed; any others keep their place after them. */
export function reorderHabits(ids) {
  const pos = new Map(ids.map((id, i) => [id, i]));
  const listed = state.habits.filter((h) => pos.has(h.id)).sort((a, b) => pos.get(a.id) - pos.get(b.id));
  state.habits = [...listed, ...state.habits.filter((h) => !pos.has(h.id))];
  commit();
}
export function setCheckin(habitId, date, done) {
  if (!getHabit(habitId)) return;
  const m = (state.checkins[habitId] ||= {});
  if (done) m[date] = 1;
  else delete m[date];
  commit();
}
/** Check off (or un-check) several habits for one day with a single save. */
export function setCheckins(habitIds, date, done) {
  for (const id of habitIds) {
    if (!getHabit(id)) continue;
    const m = (state.checkins[id] ||= {});
    if (done) m[date] = 1;
    else delete m[date];
  }
  commit();
}
export function addSampleHabits() {
  const sh = buildSampleHabits(todayISO());
  const taken = new Set(state.habits.map((h) => h.id));
  for (const h of sh.habits) {
    if (taken.has(h.id)) continue;
    state.habits.push(normalizeHabit(h));
    state.checkins[h.id] = sh.checkins[h.id] || {};
  }
  for (const [title, habitId] of Object.entries(sh.links)) {
    const ev = state.events.find((e) => e.title === title && !e.habitId);
    if (ev && !taken.has(habitId)) Object.assign(ev, { habitId, habitOwned: false });
  }
  commit();
}

/** Whole-data snapshot for short-lived undo of big changes. */
export const snapshotData = () => structuredClone({ events: state.events, tasks: state.tasks, habits: state.habits, checkins: state.checkins });
export function restoreData(s) {
  Object.assign(state, structuredClone(s));
  commit('reset');
}

// ---------- activity log ----------
export function addActivity(entry) {
  const e = { id: uid('act'), ts: Date.now(), ...entry };
  state.activity.unshift(e);
  state.activity = state.activity.slice(0, 200);
  commit('activity');
  return e;
}
export function updateActivity(id, patch) {
  const e = state.activity.find((a) => a.id === id);
  if (e) Object.assign(e, patch);
  commit('activity');
}
export function clearActivity() {
  state.activity = [];
  commit('activity');
}

// ---------- misc ----------
/** First hour shown in the day and week grids, in minutes after midnight (Settings → Day starts at). */
export const dayStartMin = () => Math.max(0, Math.min(12, Math.floor(Number(state.settings.dayStart) || 0))) * 60;
/**
 * The time grid's day: from `start` (minutes after midnight) to `end`, which runs past midnight by `tail` minutes
 * (Settings → Day ends at; 0 = midnight). With a tail, a column also shows the early hours of the next date.
 */
export function dayWindow() {
  const start = dayStartMin();
  const tail = Math.min(Math.max(0, Math.floor(Number(state.settings.dayEnd) || 0)) * 60, start);
  return { start, tail, end: 1440 + tail };
}
/** Which grid column a real date and time falls in, and its minutes from that column's midnight (may exceed 24 h). */
export function gridSpot(date, min, w = dayWindow()) {
  return w.tail && min < w.tail ? { col: addDays(date, -1), m: min + 1440 } : { col: date, m: min };
}
/** Back from minutes in a grid column to a real date and time. */
export function realSpot(col, m) {
  return m >= 1440 ? { date: addDays(col, 1), min: m - 1440 } : { date: col, min: m };
}
export function setSetting(key, value) {
  state.settings[key] = value;
  commit('settings');
}
/** Saved without re-rendering: reminders fire in the background. */
export function markReminderFired(key) {
  state.firedReminders[key] = Date.now();
  const keys = Object.keys(state.firedReminders);
  if (keys.length > 300) keys.slice(0, keys.length - 300).forEach((k) => delete state.firedReminders[k]);
  save();
}
export function resetDemo() {
  const f = fresh();
  f.quotes = state.quotes || []; // the user's own quotes are not demo data
  Object.keys(state).forEach((k) => delete state[k]);
  Object.assign(state, f);
  commit('reset');
}
export function exportData() {
  const { firedReminders, ...rest } = state;
  return JSON.stringify(rest, null, 2);
}

// ---------- quotes (Progress → Daily quote) ----------
const cleanQuote = ({ text, author }) => ({ text: String(text || '').trim().slice(0, 280), author: String(author || '').trim().slice(0, 80) });
export function addQuote(data) {
  const q = cleanQuote(data);
  if (!q.text) return null;
  const quote = { id: uid('q'), ...q, createdAt: Date.now() };
  state.quotes.push(quote);
  commit('quotes');
  return quote;
}
export function updateQuote(id, data) {
  const q = state.quotes.find((x) => x.id === id);
  const next = cleanQuote(data);
  if (!q || !next.text) return null;
  Object.assign(q, next);
  commit('quotes');
  return q;
}
export function deleteQuote(id) {
  const i = state.quotes.findIndex((x) => x.id === id);
  if (i < 0) return null;
  const [q] = state.quotes.splice(i, 1);
  commit('quotes');
  return { quote: q, index: i };
}
export function restoreQuote({ quote, index }) {
  state.quotes.splice(Math.min(index, state.quotes.length), 0, quote);
  commit('quotes');
}

// ---------- goals ----------
// A yearly goal and its period plans (quarter → month → week) live in `goals`; every plan has
// rootId (its yearly goal) and parentId (the level above). Day tasks live in `goalTasks`
// with goalId (the yearly goal) and parentId (the plan they belong to). A day task with a time
// owns a calendar event (event.goalTaskId); without a time it is a checklist item for that day.
// Progress is computed in goalStats.js, never stored.
export const GOAL_TYPES = ['numeric', 'milestone'];
export const GOAL_STATUSES = ['active', 'completed', 'archived'];
export const getGoal = (id) => state.goals.find((g) => g.id === id);
export const getGoalTask = (id) => state.goalTasks.find((t) => t.id === id);
export const yearGoals = (year) => state.goals.filter((g) => g.level === 'year' && (year == null || String(g.year) === String(year)));
export const activeGoals = () => state.goals.filter((g) => g.level === 'year' && g.status === 'active');
/** A task's day: its calendar slot's date when it has one (the slot may have been dragged), else its own date. */
/** Check-ins of habits linked to a goal, as logged amounts (one entry per check-off). */
export function habitLogs(goalId) {
  const out = [];
  for (const h of state.habits) {
    if (h.goalId !== goalId) continue;
    for (const date of Object.keys(state.checkins[h.id] || {})) if (!h.goalSince || date >= h.goalSince) out.push({ date, value: h.goalValue ?? 1, habitId: h.id });
  }
  return out;
}
export const goalTaskDate = (t) => (t.eventId && getEvent(t.eventId)?.date) || t.date;
const num = (v) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Math.max(0, Math.round(Number(v) * 100) / 100) : null);

function normalizeGoal(d) {
  const now = Date.now();
  const year = Math.max(2000, Math.min(2100, Number(d.year) || Number(todayISO().slice(0, 4))));
  const type = GOAL_TYPES.includes(d.type) ? d.type : 'numeric';
  return {
    id: d.id || uid('goal'),
    level: 'year',
    parentId: null,
    rootId: null, // set below to its own id
    year,
    period: String(year),
    title: String(d.title || '').trim().slice(0, 80) || 'New goal',
    description: String(d.description || '').trim().slice(0, 600),
    color: /^#[0-9a-f]{6}$/i.test(d.color) ? d.color : HABIT_COLORS[0],
    icon: HABIT_ICONS.includes(d.icon) ? d.icon : 'sparkles',
    type,
    target: type === 'numeric' ? num(d.target) || 1 : null,
    unit: type === 'numeric' ? String(d.unit || '').trim().slice(0, 20) : '',
    milestones:
      type === 'milestone'
        ? (Array.isArray(d.milestones) ? d.milestones : [])
            .map((m) => ({ id: m.id || uid('ms'), title: String(m.title || '').trim().slice(0, 100), done: Boolean(m.done), doneOn: m.done && isValidISO(m.doneOn) ? m.doneOn : m.done ? todayISO() : null }))
            .filter((m) => m.title)
            .slice(0, 50)
        : [],
    status: GOAL_STATUSES.includes(d.status) ? d.status : 'active',
    // The day the goal was set: pace for a goal started mid-year is measured from here, not from Jan 1.
    start: isValidISO(d.start) ? d.start : todayISO(),
    createdAt: d.createdAt || now,
    updatedAt: now,
  };
}
/** Create or update a yearly goal. Returns the goal. */
export function saveGoal(data) {
  const existing = data.id ? getGoal(data.id) : null;
  const g = normalizeGoal({ ...existing, ...data, id: existing?.id, createdAt: existing?.createdAt });
  g.rootId = g.id;
  if (existing) Object.assign(existing, g);
  else state.goals.push(g);
  commit();
  return existing || g;
}
export function setGoalStatus(id, status) {
  const g = getGoal(id);
  if (!g || g.level !== 'year' || !GOAL_STATUSES.includes(status)) return;
  Object.assign(g, { status, updatedAt: Date.now() });
  commit();
}
/** Create or update the plan (target and note) for one period of a goal. */
export function savePlan({ rootId, parentId, level, period, target, note = '' }) {
  const root = getGoal(rootId);
  if (!root || !['quarter', 'month', 'week'].includes(level)) return null;
  let p = state.goals.find((g) => g.rootId === rootId && g.level === level && g.period === period);
  const patch = { target: num(target) ?? 0, note: String(note || '').trim().slice(0, 300), updatedAt: Date.now() };
  if (p) Object.assign(p, patch, parentId ? { parentId } : {});
  else {
    p = { id: uid('plan'), level, rootId, parentId: parentId || rootId, year: root.year, period, createdAt: Date.now(), ...patch };
    state.goals.push(p);
  }
  commit();
  return p;
}
/** Every plan below a goal item (children, grandchildren…). */
function descendants(id) {
  const out = [];
  const walk = (pid) => state.goals.filter((g) => g.parentId === pid && g.id !== pid).forEach((g) => (out.push(g), walk(g.id)));
  walk(id);
  return out;
}
/** Children (plans and tasks) that hang directly or indirectly under a goal item. */
export function goalChildCount(id) {
  const g = getGoal(id);
  if (!g) return { plans: 0, tasks: 0 };
  const plans = descendants(id);
  const ids = new Set([id, ...plans.map((p) => p.id)]);
  const tasks = g.level === 'year' ? state.goalTasks.filter((t) => t.goalId === id) : state.goalTasks.filter((t) => ids.has(t.parentId));
  return { plans: plans.length, tasks: tasks.length };
}
/**
 * Delete a goal item. mode 'delete' removes everything under it (plans, tasks and their calendar slots);
 * 'unlink' keeps the children: under a yearly goal they become ordinary events and to-dos, under a
 * period plan they move up to the plan's own parent.
 */
export function deleteGoalItem(id, mode = 'delete') {
  const g = getGoal(id);
  if (!g) return;
  const plans = descendants(id);
  if (g.level === 'year') {
    state.habits.forEach((h) => h.goalId === id && Object.assign(h, { goalId: null, goalValue: null, goalSince: null }));
    const tasks = state.goalTasks.filter((t) => t.goalId === id);
    const evIds = new Set(tasks.map((t) => t.eventId).filter(Boolean));
    if (mode === 'delete') state.events = state.events.filter((e) => !evIds.has(e.id));
    else {
      state.events.forEach((e) => evIds.has(e.id) && Object.assign(e, { goalTaskId: null, updatedAt: Date.now() }));
      for (const t of tasks.filter((x) => !x.eventId && !x.done && !x.dropped)) state.tasks.unshift({ id: uid('task'), title: t.title, duration: 30, category: 'personal', priority: 'medium', done: false });
    }
    state.goalTasks = state.goalTasks.filter((t) => t.goalId !== id);
    const gone = new Set([id, ...plans.map((p) => p.id)]);
    state.goals = state.goals.filter((x) => !gone.has(x.id));
  } else if (mode === 'delete') {
    const gone = new Set([id, ...plans.map((p) => p.id)]);
    const tasks = state.goalTasks.filter((t) => gone.has(t.parentId));
    const evIds = new Set(tasks.map((t) => t.eventId).filter(Boolean));
    state.events = state.events.filter((e) => !evIds.has(e.id));
    state.goalTasks = state.goalTasks.filter((t) => !gone.has(t.parentId));
    state.goals = state.goals.filter((x) => !gone.has(x.id));
  } else {
    state.goals.forEach((x) => x.parentId === id && (x.parentId = g.parentId));
    state.goalTasks.forEach((t) => t.parentId === id && (t.parentId = g.parentId));
    state.goals = state.goals.filter((x) => x.id !== id);
  }
  commit();
}
/** Toggle a milestone of a milestone goal (credited on the day it was ticked). */
export function setMilestone(goalId, msId, done) {
  const m = getGoal(goalId)?.milestones?.find((x) => x.id === msId);
  if (!m) return;
  Object.assign(m, { done, doneOn: done ? todayISO() : null });
  commit();
}

/** Add a day task; with start and end it also gets a calendar slot. */
export function addGoalTask({ goalId, parentId, date, title, value = null, start = null, end = null }) {
  const root = getGoal(goalId);
  const clean = String(title || '').trim().slice(0, 120);
  if (!root || !clean || !isValidISO(date)) return null;
  const t = { id: uid('gt'), goalId, parentId: parentId || goalId, date, title: clean, value: root.type === 'numeric' ? num(value) : null, done: false, dropped: false, eventId: null, createdAt: Date.now(), updatedAt: Date.now() };
  if (isValidTime(start) && isValidTime(end) && toMin(end) > toMin(start)) {
    const ev = normalizeEvent({ title: clean, date, start, end, category: 'personal', reminder: null, goalTaskId: t.id, description: `Goal: ${root.title}` });
    state.events.push(ev);
    t.eventId = ev.id;
  }
  state.goalTasks.push(t);
  commit();
  return t;
}
export function updateGoalTask(id, patch) {
  const t = getGoalTask(id);
  if (!t) return;
  const root = getGoal(t.goalId);
  if (patch.title != null) t.title = String(patch.title).trim().slice(0, 120) || t.title;
  if ('value' in patch) t.value = root?.type === 'numeric' ? num(patch.value) : null;
  if (patch.date && isValidISO(patch.date)) t.date = patch.date;
  t.updatedAt = Date.now();
  const ev = t.eventId ? getEvent(t.eventId) : null;
  if (ev) Object.assign(ev, { title: t.title, date: patch.date && isValidISO(patch.date) ? patch.date : ev.date, updatedAt: Date.now() });
  commit();
}
export function setGoalTaskDone(id, done) {
  const t = getGoalTask(id);
  if (!t) return;
  Object.assign(t, { done, dropped: false, date: goalTaskDate(t), updatedAt: Date.now() });
  commit();
}
/** Missed task: move it (and its calendar slot) to another day. */
export function moveGoalTask(id, date) {
  const t = getGoalTask(id);
  if (!t || !isValidISO(date)) return;
  Object.assign(t, { date, dropped: false, updatedAt: Date.now() });
  const ev = t.eventId ? getEvent(t.eventId) : null;
  if (ev) Object.assign(ev, { date, updatedAt: Date.now() });
  commit();
}
/** Missed task: keep it for history but stop counting it as planned. */
export function dropGoalTask(id) {
  const t = getGoalTask(id);
  if (!t) return;
  Object.assign(t, { dropped: true, updatedAt: Date.now() });
  commit();
}
export function deleteGoalTask(id) {
  const t = getGoalTask(id);
  if (!t) return;
  if (t.eventId) state.events = state.events.filter((e) => e.id !== t.eventId);
  state.goalTasks = state.goalTasks.filter((x) => x.id !== id);
  commit();
}
// ---------- weekly reviews ----------
// One entry per reviewed week (keyed by the week's first day): a reflection, or skipped.
export const getReview = (week) => (state.reviews || []).find((r) => r.week === week) || null;
export function saveReview(week, { reflection = '', skipped = false } = {}) {
  if (!isValidISO(week)) return null;
  state.reviews ||= [];
  let r = getReview(week);
  const patch = { reflection: String(reflection || '').trim().slice(0, 2000), skipped: Boolean(skipped), updatedAt: Date.now() };
  if (r) Object.assign(r, patch);
  else {
    r = { id: uid('rev'), week, createdAt: Date.now(), ...patch };
    state.reviews.push(r);
  }
  commit();
  return r;
}

/** A goal task whose calendar slot was deleted keeps its day and becomes a checklist item. */
function unhookGoalEvents() {
  if (!state.goalTasks?.length) return;
  for (const t of state.goalTasks) {
    if (!t.eventId) continue;
    const ev = getEvent(t.eventId);
    if (!ev) t.eventId = null;
  }
}

// ---------- sync (one calendar on every device; see sync.js) ----------
/** The parts of the state shared between devices. Settings, filters and the activity log stay per device. */
export const SHARED_KEYS = ['events', 'tasks', 'habits', 'categories', 'quotes', 'checkins', 'goals', 'goalTasks', 'reviews', 'bucket', 'memory', 'todos', 'todoReviews'];
export const sharedData = () => JSON.parse(JSON.stringify(Object.fromEntries(SHARED_KEYS.map((k) => [k, state[k]]))));
/** Replace the shared parts with data from the server. Saved locally; listeners hear 'sync' (not pushed back). */
export function applyShared(data) {
  if (!data || typeof data !== 'object') return;
  for (const k of SHARED_KEYS) {
    if (k === 'checkins') state.checkins = data.checkins && typeof data.checkins === 'object' ? data.checkins : {};
    else if (k === 'categories') state.categories = Array.isArray(data.categories) && data.categories.length ? data.categories : state.categories;
    else if (Array.isArray(data[k])) state[k] = data[k];
    else if (data[k] === undefined && Array.isArray(state[k])) continue; // an older server or device without this section: keep ours
    else state[k] = [];
  }
  revision++;
  save();
  listeners.forEach((fn) => fn('sync'));
}

// ---------- bucket list ----------
// { id, title, photo (URL or data: URL, may be ''), how (the user's own plan, free text), done, doneAt, createdAt, updatedAt }
export const getBucket = (id) => state.bucket.find((b) => b.id === id);
export function saveBucket(d) {
  const now = Date.now();
  const clean = {
    title: String(d.title || '').trim().slice(0, 120),
    photo: typeof d.photo === 'string' ? d.photo : '',
    how: String(d.how || '').slice(0, 5000),
  };
  const old = d.id ? getBucket(d.id) : null;
  if (old) {
    Object.assign(old, clean, { updatedAt: now });
    commit();
    return old;
  }
  const item = { id: uid('bk'), ...clean, done: false, doneAt: null, createdAt: now, updatedAt: now };
  state.bucket.push(item);
  commit();
  return item;
}
export function setBucketDone(id, done) {
  const b = getBucket(id);
  if (!b) return;
  b.done = Boolean(done);
  b.doneAt = done ? todayISO() : null;
  b.updatedAt = Date.now();
  commit();
}
export function deleteBucket(id) {
  const b = getBucket(id);
  if (!b) return null;
  state.bucket = state.bucket.filter((x) => x.id !== id);
  commit();
  return b;
}
export function restoreBucket(b) {
  if (!b || getBucket(b.id)) return;
  state.bucket.push(b);
  commit();
}

// ---------- assistant memory ----------
// Short facts about the user that the assistant follows ("Studies best in the mornings").
// { id, text, source: 'user' | 'assistant', createdAt }. Shared across devices like everything else.
export const MEMORY_MAX = 60;
export function addMemory(text, source = 'user') {
  const t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!t) return null;
  const dup = state.memory.find((m) => m.text.toLowerCase() === t.toLowerCase());
  if (dup) return dup;
  const m = { id: uid('mem'), text: t, source, createdAt: Date.now() };
  state.memory.push(m);
  if (state.memory.length > MEMORY_MAX) state.memory.splice(0, state.memory.length - MEMORY_MAX);
  commit();
  return m;
}
export function updateMemory(id, text) {
  const m = state.memory.find((x) => x.id === id);
  const t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!m || !t) return;
  m.text = t;
  commit();
}
export function removeMemory(ids) {
  const set = new Set([].concat(ids));
  const gone = state.memory.filter((m) => set.has(m.id));
  if (!gone.length) return [];
  state.memory = state.memory.filter((m) => !set.has(m.id));
  commit();
  return gone;
}
export function restoreMemory(list) {
  const have = new Set(state.memory.map((m) => m.id));
  const back = (list || []).filter((m) => !have.has(m.id));
  if (!back.length) return;
  state.memory.push(...back);
  commit();
}

// ---------- todos ----------
// The one list behind the Todos tab: every todo is stored once, and the Day, Week, Year, Calendar
// and Goals views are filters of it. Todos are never deleted: "drop" ticks one off as dropped.
// { id, title, due (YYYY-MM-DD or null), goalId (null = unaligned), zone: study|zones|wants,
//   done, doneAt, dropped, rolledFrom, createdAt, updatedAt }
const TODO_ZONES = ['study', 'zones', 'wants'];
export const getTodo = (id) => state.todos.find((t) => t.id === id);
function cleanTodo(d, old = {}) {
  const title = String(d.title ?? old.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 140);
  return {
    title,
    due: d.due === null ? null : isValidISO(d.due) ? d.due : old.due ?? null,
    goalId: d.goalId === null ? null : typeof d.goalId === 'string' && getGoal(d.goalId) ? d.goalId : old.goalId ?? null,
    zone: TODO_ZONES.includes(d.zone) ? d.zone : old.zone || 'zones',
  };
}
export function addTodo(d) {
  const c = cleanTodo(d);
  if (!c.title) return null;
  const now = Date.now();
  const t = { id: uid('td'), ...c, done: false, doneAt: null, dropped: false, rolledFrom: null, createdAt: now, updatedAt: now };
  state.todos.push(t);
  commit();
  return t;
}
export function updateTodo(id, patch) {
  const t = getTodo(id);
  if (!t) return;
  const c = cleanTodo(patch, t);
  if (!c.title) c.title = t.title;
  // A date changed by hand is no longer a roll-forward.
  const rolledFrom = 'due' in patch && patch.due !== t.due ? null : t.rolledFrom;
  Object.assign(t, c, { rolledFrom, updatedAt: Date.now() });
  commit();
}
export function setTodoDone(id, done, { dropped = false } = {}) {
  const t = getTodo(id);
  if (!t) return;
  Object.assign(t, { done: Boolean(done), dropped: done ? Boolean(dropped) : false, doneAt: done ? todayISO() : null, updatedAt: Date.now() });
  commit();
}
/** Apply a Sunday review: roll overdue todos forward and keep the record (one per Sunday). */
export function saveTodoReview(review) {
  if (!review?.id || state.todoReviews.some((r) => r.id === review.id)) return false;
  for (const r of review.rolled) {
    const t = getTodo(r.id);
    if (!t || t.done) continue;
    Object.assign(t, { due: r.to, rolledFrom: t.rolledFrom || r.from, updatedAt: Date.now() });
  }
  state.todoReviews.push({ ...review, at: Date.now(), unaligned: 'pending' });
  commit();
  return true;
}
export function setReviewUnaligned(id, value) {
  const r = state.todoReviews.find((x) => x.id === id);
  if (!r) return;
  r.unaligned = value;
  commit();
}
