// @ts-check
// Turns an assistant action (from Gemini or the on-device parser) into a concrete plan:
// human-readable preview lines plus an apply() that mutates the store. Nothing changes until apply().
import * as store from './store.js';
import { fmtDuration, fmtRange, fmtShortDate, fmtTime, fromMin, isValidISO, isValidTime, nowMinutes, toMin, todayISO } from './date.js';
import { describeRecurrence, isRecurring, nextOccurrence, occursOn } from './recurrence.js';
import { describeFreq, guessHabitIcon } from './habitStats.js';
import { periodOf } from './goalStats.js';

const when = (date, start, end) => `${fmtShortDate(date)} · ${fmtRange(start, end)}`;
const reminderText = (m) => (m == null ? 'None' : m === 0 ? 'At start' : m >= 1440 ? `${m / 1440} day before` : m >= 60 ? `${m / 60} h before` : `${m} min before`);

function normalizeRec(r) {
  if (!r || !r.freq || r.freq === 'none') return null;
  return { freq: r.freq, interval: r.interval || 1, until: isValidISO(r.until) ? r.until : undefined, byDay: r.byDay || r.byWeekday };
}

export function resolveAction(action) {
  try {
    if (action.intent === 'create') return planCreate(action.event || {});
    if (action.intent === 'move' || action.intent === 'update') return planUpdate(action);
    if (action.intent === 'delete') return action.bulkDelete ? planBulkDelete(action.bulkDelete) : planDelete(action);
    if (action.intent === 'habit_check') return planHabitCheck(action);
    if (action.intent === 'habit_create') return planHabitCreate(action.habit || {});
    if (action.intent === 'habit_update') return planHabitUpdate(action);
    if (action.intent === 'habit_delete') return planHabitDelete(action);
    if (action.intent === 'task_create') return planTaskCreate(action.task || {});
    if (action.intent === 'plan') return planBatch(action);
    if (action.intent === 'goal_task_create') return planGoalTask(action.goalTask || {});
    return { error: 'Nothing to change.' };
  } catch (err) {
    console.error(err);
    return { error: 'I could not work out that change. Try rephrasing it.' };
  }
}

function planCreate(e) {
  const today = todayISO();
  const date = isValidISO(e.date) ? e.date : today;
  let start = isValidTime(e.start) ? e.start : null;
  if (!start) {
    const m = date === today ? Math.min(Math.ceil((nowMinutes() + 1) / 60) * 60, 22 * 60) : 9 * 60;
    start = fromMin(m);
  }
  const end = isValidTime(e.end) && toMin(e.end) > toMin(start) ? e.end : fromMin(Math.min(toMin(start) + 60, 1439));
  if (toMin(end) <= toMin(start)) return { error: 'That event would end before it starts.' };

  const data = {
    title: (e.title || 'New event').trim(),
    date,
    start,
    end,
    category: store.hasCategory(e.category) ? e.category : 'personal',
    location: e.location || '',
    invitees: e.invitees || [],
    description: e.description || '',
    priority: e.priority || 'medium',
    reminder: Number.isFinite(e.reminderMinutes) ? e.reminderMinutes : 10,
    recurrence: normalizeRec(e.recurrence),
  };
  const cat = store.getCategory(data.category);
  const lines = [
    { label: 'When', value: `${when(date, start, end)} (${fmtDuration(toMin(end) - toMin(start))})` },
  ];
  if (data.recurrence) lines.push({ label: 'Repeats', value: describeRecurrence(data.recurrence, date) });
  lines.push({ label: 'Calendar', value: cat.name, color: cat.color });
  if (data.invitees.length) lines.push({ label: 'With', value: data.invitees.join(', ') });
  if (data.location) lines.push({ label: 'Where', value: data.location });
  lines.push({ label: 'Reminder', value: reminderText(data.reminder) });

  const conflicts = store
    .occurrences(date, date, { all: true })
    .filter((o) => toMin(o.start) < toMin(end) && toMin(o.end) > toMin(start));
  const warnings = conflicts.length ? [`Overlaps with ${conflicts.slice(0, 2).map((o) => `“${o.title}” (${fmtRange(o.start, o.end)})`).join(' and ')}`] : [];

  return {
    kind: 'create',
    title: `Create “${data.title}”`,
    lines,
    warnings,
    data,
    summary: `Created “${data.title}” on ${fmtShortDate(date)}, ${fmtRange(start, end)}${data.recurrence ? ` (${describeRecurrence(data.recurrence, date).toLowerCase()})` : ''}`,
    apply: () => store.createEvent(data),
  };
}

function resolveTargets(action) {
  const today = todayISO();
  return (action.targets || [])
    .map((t) => {
      const ev = store.getEvent(t.id);
      if (!ev) return null;
      let occDate = t.occurrenceDate && occursOn(ev, t.occurrenceDate) ? t.occurrenceDate : null;
      if (!occDate) occDate = isRecurring(ev) ? nextOccurrence(ev, today) || ev.date : ev.date;
      const scope = isRecurring(ev) ? (t.scope === 'series' ? 'series' : 'occurrence') : 'single';
      return { ev, occDate, scope };
    })
    .filter(Boolean);
}

function planUpdate(action) {
  const targets = resolveTargets(action);
  if (!targets.length) return { error: "I couldn't find that event on your calendar anymore." };
  const ch = action.changes || {};
  const ops = [];
  const lines = [];

  for (const { ev, occDate, scope } of targets) {
    const dur = toMin(ev.end) - toMin(ev.start);
    const date = isValidISO(ch.date) ? ch.date : occDate;
    const start = isValidTime(ch.start) ? ch.start : ev.start;
    let end = isValidTime(ch.end) ? ch.end : isValidTime(ch.start) ? fromMin(Math.min(toMin(ch.start) + dur, 1439)) : ev.end;
    if (toMin(end) <= toMin(start)) end = fromMin(Math.min(toMin(start) + dur, 1439));
    if (toMin(end) <= toMin(start)) return { error: 'That change would make the event end before it starts.' };

    const patch = { date, start, end };
    const detail = [];
    if (date !== occDate || start !== ev.start || end !== ev.end) {
      detail.push({ label: 'When', before: when(occDate, ev.start, ev.end), value: when(date, start, end) });
    }
    if (ch.title && ch.title !== ev.title) {
      patch.title = ch.title;
      detail.push({ label: 'Title', before: ev.title, value: ch.title });
    }
    if (ch.location !== undefined && ch.location !== ev.location) {
      patch.location = ch.location;
      detail.push({ label: 'Where', before: ev.location || '—', value: ch.location || '—' });
    }
    if (ch.category && store.hasCategory(ch.category) && ch.category !== ev.category) {
      patch.category = ch.category;
      detail.push({ label: 'Calendar', before: store.getCategory(ev.category).name, value: store.getCategory(ch.category).name });
    }
    if (ch.invitees?.length) {
      patch.invitees = [...new Set([...ev.invitees, ...ch.invitees])];
      detail.push({ label: 'With', before: ev.invitees.join(', ') || '—', value: patch.invitees.join(', ') });
    }
    if (ch.priority && ch.priority !== ev.priority) {
      patch.priority = ch.priority;
      detail.push({ label: 'Priority', before: ev.priority, value: ch.priority });
    }
    if (Number.isFinite(ch.reminderMinutes) && ch.reminderMinutes !== ev.reminder) {
      patch.reminder = ch.reminderMinutes;
      detail.push({ label: 'Reminder', before: reminderText(ev.reminder), value: reminderText(ch.reminderMinutes) });
    }
    if (ch.description) {
      patch.description = ch.description;
      detail.push({ label: 'Notes', value: ch.description });
    }
    if (!detail.length) continue;

    lines.push({ heading: `“${ev.title}”${scope === 'occurrence' ? ' · this occurrence' : scope === 'series' ? ' · every occurrence' : ''}` }, ...detail);
    ops.push(() => {
      if (scope === 'series') store.updateSeries(ev.id, patch, occDate);
      else if (scope === 'occurrence') store.detachOccurrence(ev.id, occDate, patch);
      else store.updateEvent(ev.id, patch);
    });
  }
  if (!ops.length) return { error: 'That event already matches — nothing to change.' };
  const first = targets[0];
  const moved = action.intent === 'move';
  const newDate = isValidISO(ch.date) ? ch.date : first.occDate;
  return {
    kind: action.intent,
    title: `${moved ? 'Move' : 'Update'} ${targets.length > 1 ? `${targets.length} events` : `“${first.ev.title}”`}`,
    lines,
    warnings: [],
    summary: moved
      ? `Moved “${first.ev.title}” to ${fmtShortDate(newDate)}${isValidTime(ch.start) ? `, ${fmtRange(ch.start, ch.end || fromMin(toMin(ch.start) + toMin(first.ev.end) - toMin(first.ev.start)))}` : ''}`
      : `Updated “${first.ev.title}”`,
    apply: () => ops.forEach((op) => op()),
  };
}

function planBulkDelete(b) {
  const cat = b.category && store.hasCategory(b.category) ? store.getCategory(b.category) : null;
  const catText = cat ? ` in ${cat.name}` : '';
  if (b.scope === 'all') {
    const evs = store.state.events.filter((e) => !cat || e.category === cat.id);
    if (!evs.length) return { error: `There are no events${catText} to delete.` };
    const series = evs.filter(isRecurring).length;
    return {
      kind: 'delete',
      danger: true,
      title: `Delete all ${evs.length} event${evs.length === 1 ? '' : 's'}${catText}`,
      lines: [
        { label: 'Scope', value: cat ? `Every ${cat.name} event` : 'Your entire calendar', danger: true },
        { label: 'Events', value: `${evs.length}${series ? ` (${series} repeating series, all dates)` : ''}`, danger: true },
      ],
      warnings: ['This removes every date of repeating events too. You can undo it from the Activity tab.'],
      summary: `Deleted all ${evs.length} event${evs.length === 1 ? '' : 's'}${catText}`,
      apply: () => store.bulkDelete(evs.map((e) => ({ id: e.id, whole: true }))),
    };
  }
  // Range: only what is shown (hidden categories are left alone).
  const occs = store.occurrences(b.from, b.to).filter((o) => !cat || o.category === cat.id);
  const range = b.from === b.to ? fmtShortDate(b.from) : `${fmtShortDate(b.from)} – ${fmtShortDate(b.to)}`;
  if (!occs.length) return { error: `Nothing${catText} to delete on ${range}.` };
  const repeating = occs.filter((o) => o.recurring).length;
  const lines = [
    { label: 'Dates', value: range },
    { label: 'Events', value: `${occs.length}${catText}`, danger: true },
    ...occs.slice(0, 6).map((o) => ({ label: fmtShortDate(o.date).replace(/,.*$/, ''), value: `${o.title} · ${fmtRange(o.start, o.end)}`, danger: true })),
  ];
  if (occs.length > 6) lines.push({ label: '', value: `+${occs.length - 6} more` });
  const warnings = repeating ? [`${repeating} of these repeat. Only the dates in this range are removed; other dates stay.`] : [];
  if (Object.values(store.state.hidden).some(Boolean)) warnings.push('Events in hidden calendars are not included.');
  return {
    kind: 'delete',
    danger: true,
    title: `Delete ${occs.length} event${occs.length === 1 ? '' : 's'}`,
    lines,
    warnings,
    summary: `Deleted ${occs.length} event${occs.length === 1 ? '' : 's'}${catText} (${range})`,
    apply: () => store.bulkDelete(occs.map((o) => ({ id: o.id, date: o.date }))),
  };
}

function planDelete(action) {
  const targets = resolveTargets(action);
  if (!targets.length) return { error: "I couldn't find that event on your calendar anymore." };
  const lines = targets.map(({ ev, occDate, scope }) => ({
    label: scope === 'series' ? 'Series' : 'Event',
    value: `“${ev.title}” · ${scope === 'series' ? describeRecurrence(ev.recurrence, ev.date) : when(occDate, ev.start, ev.end)}${scope === 'occurrence' ? ' (only this one)' : ''}`,
    danger: true,
  }));
  const first = targets[0];
  return {
    kind: 'delete',
    danger: true,
    title: `Delete ${targets.length > 1 ? `${targets.length} events` : `“${first.ev.title}”`}`,
    lines,
    warnings: [],
    summary: `Deleted “${first.ev.title}”${first.scope === 'series' ? ' (all occurrences)' : ` on ${fmtShortDate(first.occDate)}`}${targets.length > 1 ? ` and ${targets.length - 1} more` : ''}`,
    apply: () =>
      targets.forEach(({ ev, occDate, scope }) => {
        if (scope === 'occurrence') store.deleteOccurrence(ev.id, occDate);
        else store.deleteEvent(ev.id);
      }),
  };
}

// ---------- habits ----------
const reminderOf = (h) => (h.reminder == null ? 'None' : h.reminder === 0 ? 'At the start time' : `${h.reminder} min before`);
const habitNames = (hs) => hs.map((h) => `“${h.name}”`).join(hs.length > 2 ? ', ' : ' and ');

/** Turn the assistant's habit fields into the store's shape. Only fields that were given are set. */
function habitFields(hb) {
  const out = {};
  if (hb.name) out.name = hb.name.charAt(0).toUpperCase() + hb.name.slice(1);
  if (hb.icon) out.icon = hb.icon;
  if (hb.category && store.hasCategory(hb.category)) out.category = hb.category;
  if (hb.frequency) out.freq = hb.frequency;
  if (hb.days?.length) out.days = hb.days;
  if (hb.perWeek) out.perWeek = hb.perWeek;
  if (isValidTime(hb.time)) out.time = hb.time;
  if (Number.isFinite(hb.duration)) out.duration = hb.duration;
  if (Number.isFinite(hb.reminderMinutes)) out.reminder = hb.reminderMinutes;
  if (typeof hb.archived === 'boolean') out.archived = hb.archived;
  return out;
}

function planHabitCheck(a) {
  const today = todayISO();
  const date = isValidISO(a.checkDate) && a.checkDate <= today ? a.checkDate : today;
  const done = a.checkDone !== false;
  const hs = (a.habitTargets || []).map(store.getHabit).filter(Boolean);
  if (!hs.length) return { error: "I couldn't find that habit." };
  const change = hs.filter((h) => store.isDoneOn(h.id, date) !== done);
  const day = date === today ? 'today' : `on ${fmtShortDate(date)}`;
  if (!change.length) return { error: `${habitNames(hs)} ${hs.length > 1 ? 'are' : 'is'} already ${done ? 'done' : 'not checked off'} ${day}.` };
  return {
    kind: 'habit-check',
    immediate: true, // a check-off is applied at once, with Undo, rather than waiting for a confirmation
    title: `${done ? 'Check off' : 'Uncheck'} ${habitNames(change)}`,
    lines: change.map((h) => ({ label: 'Habit', value: `${h.name}: ${done ? 'done' : 'not done'} ${day}` })),
    warnings: [],
    summary: `${done ? 'Checked off' : 'Unchecked'} ${habitNames(change)} ${day}`,
    blip: { done, date },
    apply: () => store.setCheckins(change.map((h) => h.id), date, done),
  };
}

function planHabitCreate(hb) {
  const f = habitFields(hb);
  if (!f.name) return { error: 'What should the habit be called?' };
  const data = {
    icon: guessHabitIcon(f.name), category: 'personal', freq: 'daily', duration: 30, reminder: null, time: null, ...f,
  };
  if (data.freq === 'days' && !data.days?.length) data.freq = 'daily';
  const routine = data.time && hb.calendar !== false ? 'calendar' : 'none';
  const cat = store.getCategory(data.category);
  const lines = [
    { label: 'Habit', value: data.name },
    { label: 'How often', value: describeFreq({ ...data, perWeek: data.perWeek || 3 }) },
    { label: 'Time', value: data.time ? fmtRange(data.time, fromMin(Math.min(toMin(data.time) + data.duration, 1439))) : 'Any time' },
    { label: 'Calendar', value: routine === 'calendar' ? 'Repeating routine with a check-off button' : 'Not on the calendar' },
    { label: 'Category', value: cat.name, color: cat.color },
  ];
  if (data.reminder != null) lines.push({ label: 'Reminder', value: reminderOf(data) });
  const dup = store.state.habits.find((h) => h.name.toLowerCase() === data.name.toLowerCase());
  return {
    kind: 'habit-create',
    title: `Add habit “${data.name}”`,
    lines,
    warnings: dup ? [`You already track “${dup.name}”${dup.archived ? ' (archived)' : ''}.`] : [],
    habitDraft: { ...data, calendar: routine === 'calendar' },
    summary: `Added habit “${data.name}”${routine === 'calendar' ? ' to your calendar' : ''}`,
    apply: () => store.saveHabit(data, routine),
  };
}

function planHabitUpdate(a) {
  const hs = (a.habitTargets || []).map(store.getHabit).filter(Boolean);
  if (!hs.length) return { error: "I couldn't find that habit." };
  const f = habitFields(a.habit || {});
  const cal = a.habit?.calendar;
  const lines = [];
  const ops = [];
  for (const h of hs) {
    const detail = [];
    const t0 = store.habitTime(h);
    if (f.name && f.name !== h.name) detail.push({ label: 'Name', before: h.name, value: f.name });
    if (f.time && f.time !== t0) detail.push({ label: 'Time', before: t0 ? fmtTime(t0) : 'Any time', value: fmtTime(f.time) });
    const nf = { ...h, ...f };
    if (describeFreq(nf) !== describeFreq(h)) detail.push({ label: 'How often', before: describeFreq(h), value: describeFreq(nf) });
    if (f.duration && f.duration !== h.duration) detail.push({ label: 'Duration', before: fmtDuration(h.duration), value: fmtDuration(f.duration) });
    if (f.reminder !== undefined && f.reminder !== h.reminder) detail.push({ label: 'Reminder', before: reminderOf(h), value: reminderOf(nf) });
    if (f.category && f.category !== h.category) detail.push({ label: 'Category', before: store.getCategory(h.category).name, value: store.getCategory(f.category).name });
    if (f.icon && f.icon !== h.icon) detail.push({ label: 'Icon', before: h.icon, value: f.icon });
    if (f.archived !== undefined && f.archived !== Boolean(h.archived)) detail.push({ label: 'Status', before: h.archived ? 'Archived' : 'Active', value: f.archived ? 'Archived' : 'Active' });
    const linked = store.habitEvent(h.id);
    let routine;
    if (cal === true && !linked) {
      if (!(f.time || t0)) return { error: `What time should “${h.name}” go on your calendar?` };
      routine = 'calendar';
      detail.push({ label: 'Calendar', before: 'Not on the calendar', value: 'Repeating routine' });
    } else if (cal === false && linked) {
      routine = 'none';
      detail.push({ label: 'Calendar', before: 'On the calendar', value: linked.habitOwned ? 'Removed from the calendar' : 'Unlinked (the event stays)' });
    }
    if (!detail.length) continue;
    lines.push({ heading: `“${h.name}”` }, ...detail);
    ops.push(() => store.saveHabit({ ...f, id: h.id, time: f.time || t0 }, routine));
  }
  if (!ops.length) return { error: 'That habit already matches. Nothing to change.' };
  return {
    kind: 'habit-update',
    title: `Update ${hs.length > 1 ? `${hs.length} habits` : `“${hs[0].name}”`}`,
    lines,
    warnings: [],
    summary: `Updated ${habitNames(hs)}`,
    apply: () => ops.forEach((op) => op()),
  };
}

function planHabitDelete(a) {
  const hs = (a.habitTargets || []).map(store.getHabit).filter(Boolean);
  if (!hs.length) return { error: "I couldn't find that habit." };
  const lines = hs.map((h) => {
    const n = Object.keys(store.state.checkins[h.id] || {}).length;
    const ev = store.habitEvent(h.id);
    return { label: 'Habit', value: `${h.name} · ${n} check-in${n === 1 ? '' : 's'}${ev?.habitOwned ? ' · its calendar routine' : ''}`, danger: true };
  });
  return {
    kind: 'habit-delete',
    danger: true,
    title: `Delete ${hs.length > 1 ? `${hs.length} habits` : `habit “${hs[0].name}”`}`,
    lines,
    warnings: ['Check-in history is deleted too. You can undo this from the Activity tab, or archive the habit instead to keep its history.'],
    summary: `Deleted habit ${habitNames(hs)}`,
    apply: () => hs.forEach((h) => store.deleteHabit(h.id)),
  };
}

// ---------- unscheduled tasks ----------
function planTaskCreate(t) {
  const raw = String(t.title || '').trim();
  if (!raw) return { error: 'What should the task say?' };
  const title = (raw.charAt(0).toUpperCase() + raw.slice(1)).slice(0, 120);
  const data = {
    title,
    duration: Number.isFinite(t.duration) ? Math.max(5, Math.min(480, t.duration)) : 30,
    category: store.hasCategory(t.category) ? t.category : 'personal',
    priority: ['low', 'medium', 'high'].includes(t.priority) ? t.priority : 'medium',
  };
  const cat = store.getCategory(data.category);
  const lines = [
    { label: 'Task', value: title },
    { label: 'Duration', value: fmtDuration(data.duration) },
    { label: 'Category', value: cat.name, color: cat.color },
  ];
  if (data.priority !== 'medium') lines.push({ label: 'Priority', value: data.priority });
  const dup = store.state.tasks.find((x) => !x.done && x.title.toLowerCase() === title.toLowerCase());
  return {
    kind: 'task-create',
    title: `Add task “${title}”`,
    lines,
    warnings: dup ? ['That task is already on your list.'] : [],
    summary: `Added task “${title}”`,
    apply: () => store.addTask(data),
  };
}

// ---------- a whole written schedule (many blocks at once) ----------
const findLabel = (name) => store.state.categories.find((c) => c.name.toLowerCase() === String(name || '').toLowerCase());
const blockCount = (n) => `${n} block${n === 1 ? '' : 's'}`;

/** Many events (plus any new labels and habits) in one confirmation and one Undo. */
function planBatch(a) {
  const events = (a.events || []).filter(
    (e) => isValidISO(e.date) && isValidTime(e.start) && isValidTime(e.end) && toMin(e.end) > toMin(e.start) && String(e.title || '').trim(),
  );
  if (!events.length) return { error: 'There were no blocks with a date and time to add.' };
  const wanted = new Map((a.labels || []).map((l) => [l.name.toLowerCase(), l]));
  // Labels the plan needs that don't exist yet (checked again at apply time).
  const missing = () => {
    const m = new Map();
    for (const e of events) {
      if (e.category && store.hasCategory(e.category)) continue;
      const name = e.label || 'Personal';
      if (!findLabel(name)) m.set(name.toLowerCase(), wanted.get(name.toLowerCase()) || { name, color: '#9ca3af' });
    }
    return [...m.values()];
  };
  const newLabels = missing();
  const labelInfo = (e) => {
    if (e.category && store.hasCategory(e.category)) return store.getCategory(e.category);
    const c = findLabel(e.label);
    if (c) return c;
    const w = wanted.get(String(e.label || '').toLowerCase());
    return { id: null, name: e.label || 'Personal', color: w?.color || '#9ca3af' };
  };

  const from = events[0].date;
  const to = events.reduce((m, e) => (e.date > m ? e.date : m), from);
  const byDay = new Map();
  for (const e of events) byDay.set(e.date, [...(byDay.get(e.date) || []), e]);
  const perLabel = new Map();
  for (const e of events) {
    const c = labelInfo(e);
    const cur = perLabel.get(c.name) || { min: 0, color: c.color };
    cur.min += toMin(e.end) - toMin(e.start) + (e.end === '23:59' ? 1 : 0);
    perLabel.set(c.name, cur);
  }

  // Overlaps: between the new blocks themselves, and with what is already on the calendar.
  let inner = 0;
  for (const list of byDay.values()) {
    const sorted = [...list].sort((x, y) => toMin(x.start) - toMin(y.start));
    for (let i = 1; i < sorted.length; i++) if (toMin(sorted[i].start) < toMin(sorted[i - 1].end)) inner++;
  }
  const existing = store.occurrences(from, to, { all: true });
  const clashes = [];
  for (const e of events) {
    const hit = existing.find((o) => o.date === e.date && toMin(o.start) < toMin(e.end) && toMin(o.end) > toMin(e.start));
    if (hit) clashes.push({ e, hit });
  }

  const days = [...byDay.keys()].sort();
  const lines = [
    { label: 'Dates', value: from === to ? fmtShortDate(from) : `${fmtShortDate(from)} – ${fmtShortDate(to)}` },
    { label: 'Blocks', value: `${events.length} on ${days.length} day${days.length === 1 ? '' : 's'}` },
    { heading: 'Per day' },
    ...days.map((d) => {
      const l = byDay.get(d);
      return { label: fmtShortDate(d), value: blockCount(l.length) };
    }),
    { heading: 'Time by label' },
    ...[...perLabel.entries()].sort((x, y) => y[1].min - x[1].min).map(([name, v]) => ({ label: name, value: fmtDuration(v.min), color: v.color })),
  ];
  if (newLabels.length) lines.push({ label: 'New labels', value: newLabels.map((l) => l.name).join(', ') });
  const habits = (a.habits || []).filter((h) => h.name && !store.state.habits.some((x) => x.name.toLowerCase() === h.name.toLowerCase()));
  if (habits.length) lines.push({ label: 'Habits', value: habits.map((h) => `${h.name} (${h.frequency})`).join(', ') });

  const warnings = [];
  if (inner) warnings.push(`${inner} of the new blocks overlap each other. You can fix them after adding, or ask again.`);
  if (clashes.length) {
    const ex = clashes.slice(0, 2).map(({ hit }) => `“${hit.title}” (${fmtShortDate(hit.date).replace(/,.*$/, '')} ${fmtRange(hit.start, hit.end)})`).join(' and ');
    warnings.push(`${clashes.length} block${clashes.length === 1 ? '' : 's'} overlap events already on your calendar, e.g. ${ex}.`);
  }
  if (events.some((e) => e.continued)) warnings.push('Blocks that run past midnight are split at 12:00 AM into two back-to-back events.');

  return {
    kind: 'plan',
    title: `Add ${events.length} blocks to your calendar`,
    lines,
    warnings,
    summary: `Added ${events.length} blocks (${from === to ? fmtShortDate(from) : `${fmtShortDate(from)} – ${fmtShortDate(to)}`})`,
    apply: () => {
      for (const l of missing()) store.addCategory(l.name, l.color);
      store.createEvents(
        events.map((e) => ({
          title: e.title.trim(),
          date: e.date,
          start: e.start,
          end: e.end,
          category: e.category && store.hasCategory(e.category) ? e.category : findLabel(e.label)?.id || 'personal',
          description: e.note || '',
          priority: 'medium',
          reminder: null, // 100+ reminders a week would be noise; add them per block if wanted
        })),
      );
      for (const h of habits) {
        store.saveHabit(
          { name: h.name, icon: guessHabitIcon(h.name), category: 'personal', freq: h.frequency === 'weekly' ? 'weekly' : h.frequency, perWeek: 1, duration: 30, reminder: null, time: null },
          'none',
        );
      }
    },
  };
}

// ---------- a day task for one of the yearly goals ----------
function planGoalTask(t) {
  const g = store.getGoal(t.goalId);
  if (!g || g.level !== 'year') return { error: 'I couldn’t find that goal. Check its name on the Year tab.' };
  if (g.status !== 'active') return { error: `“${g.title}” is ${g.status}. Make it active again to add tasks.` };
  const title = String(t.title || '').trim().slice(0, 120);
  if (!title) return { error: 'What should the task say?' };
  const date = isValidISO(t.date) ? t.date : todayISO();
  const timed = isValidTime(t.start) && isValidTime(t.end) && toMin(t.end) > toMin(t.start);
  const value = g.type === 'numeric' && Number(t.value) > 0 ? Number(t.value) : null;
  // The task hangs under the most specific plan for its day: week, else month, else quarter, else the goal.
  const ws = store.state.settings.weekStart ?? 1;
  const planOf = (level) => store.state.goals.find((x) => x.rootId === g.id && x.level === level && x.period === periodOf(level, date, ws));
  const parent = planOf('week') || planOf('month') || planOf('quarter') || g;
  const lines = [
    { label: 'Task', value: title },
    { label: 'Goal', value: g.title, color: g.color },
    { label: 'When', value: timed ? when(date, t.start, t.end) : `${fmtShortDate(date)} · any time` },
  ];
  if (value) lines.push({ label: 'Adds', value: `${value}${g.unit ? ` ${g.unit}` : ''}` });
  if (timed) lines.push({ label: 'Calendar', value: 'Also added to your calendar in the goal’s colour' });
  return {
    kind: 'goal-task',
    title: `Add “${title}” to ${g.title}`,
    lines,
    warnings: [],
    summary: `Added “${title}” for “${g.title}” on ${fmtShortDate(date)}`,
    apply: () => store.addGoalTask({ goalId: g.id, parentId: parent.id, date, title, value, start: timed ? t.start : null, end: timed ? t.end : null }),
  };
}
