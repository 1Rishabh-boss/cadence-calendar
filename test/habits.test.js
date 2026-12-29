import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStats, habitRecurrence, periodRange } from '../public/js/habitStats.js';
import { parseHabitRequest, parseTaskRequest } from '../public/js/habitParser.js';
import { parseRequest } from '../public/js/parser.js';
import { interpret, validateInput } from '../server/gemini.js';

// Monday, Dec 14 2026
const today = '2026-12-14';
const habits = [
  { id: 'run', name: 'Morning workout', freq: 'days', days: [1, 3, 5], start: '2026-11-30' },
  { id: 'read', name: 'Read 20 pages', freq: 'daily', start: '2026-12-07' },
  { id: 'study', name: 'Study session', freq: 'weekly', perWeek: 3, start: '2026-11-30' },
];
const on = (...dates) => Object.fromEntries(dates.map((d) => [d, 1]));

test('periods: week, month, quarter and year ranges', () => {
  assert.deepEqual(periodRange('week', today, 1), ['2026-12-14', '2026-12-20']);
  assert.deepEqual(periodRange('week', today, 0), ['2026-12-13', '2026-12-19']);
  assert.deepEqual(periodRange('month', '2027-02-10'), ['2027-02-01', '2027-02-28']);
  assert.deepEqual(periodRange('quarter', '2026-11-05'), ['2026-10-01', '2026-12-31']);
  assert.deepEqual(periodRange('year', today), ['2026-01-01', '2026-12-31']);
});

test('completion rate counts only scheduled days, and today only once done', () => {
  const st = createStats({ habits, checkins: { read: on('2026-12-07', '2026-12-08', '2026-12-10') }, today });
  // Dec 7–13 = 7 scheduled days, 3 done. Today (not done) is left out.
  const r = st.habitRate(habits[1], '2026-12-07', '2026-12-14');
  assert.equal(r.expected, 7);
  assert.equal(r.done, 3);
  // Mon/Wed/Fri habit: Dec 7–13 has 3 scheduled days.
  assert.equal(createStats({ habits, checkins: { run: on('2026-12-09') }, today }).habitRate(habits[0], '2026-12-07', '2026-12-13').pct, 1 / 3);
});

test('weekly target: not penalised early in the week, counted once a week is over', () => {
  const st = createStats({ habits, checkins: { study: on('2026-12-08', '2026-12-10', '2026-12-12') }, today });
  assert.equal(st.habitRate(habits[2], '2026-12-07', '2026-12-13').pct, 1); // 3 of 3 last week
  const thisWeek = st.habitRate(habits[2], '2026-12-14', '2026-12-20');
  assert.equal(thisWeek.expected, 0); // Monday: 3 sessions can still fit in the 6 days left
  // Saturday with nothing done: 3 sessions can no longer fit in 1 day, so 2 are already missed.
  const sat = createStats({ habits, checkins: {}, today: '2026-12-19' }).habitRate(habits[2], '2026-12-14', '2026-12-20');
  assert.equal(sat.expected, 2);
  assert.equal(sat.done, 0);
});

test('day totals: weekly habits drop off once the week target is met; rest days are not due', () => {
  const st = createStats({ habits, checkins: { study: on('2026-12-08', '2026-12-09', '2026-12-10') }, today: '2026-12-11' });
  const fri = st.day('2026-12-11');
  assert.deepEqual(fri.due.map((h) => h.id).sort(), ['read', 'run']);
  const tue = st.day('2026-12-08'); // run is Mon/Wed/Fri: not due Tuesday
  assert.deepEqual(tue.due.map((h) => h.id).sort(), ['read', 'study']);
});

test('streaks: perfect days in a row; an unfinished today does not break it', () => {
  const daily = [{ id: 'a', name: 'A', freq: 'daily', start: '2026-12-01' }];
  const st = createStats({ habits: daily, checkins: { a: on('2026-12-02', '2026-12-03', '2026-12-04', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13') }, today });
  assert.deepEqual(st.streaks(), { current: 4, longest: 4 });
  const h = st.habitStreak(daily[0]);
  assert.equal(h.current, 4);
  assert.equal(h.best, 4);
});

test('heatmap is 18 weeks of 7 days ending this week; trend modes have the right length', () => {
  const st = createStats({ habits, checkins: {}, today });
  const cols = st.heatmap(today, 18);
  assert.equal(cols.length, 18);
  assert.ok(cols.every((c) => c.length === 7));
  assert.equal(cols.at(-1)[0].date, '2026-12-14');
  assert.equal(st.trend('daily', today).length, 30);
  assert.equal(st.trend('weekly', today).length, 12);
  assert.equal(st.trend('monthly', today).length, 12);
  assert.equal(st.trend('quarterly', today).length, 8);
});

test('calendar routine recurrence follows the habit frequency', () => {
  assert.deepEqual(habitRecurrence({ freq: 'daily' }), { freq: 'daily', interval: 1 });
  assert.deepEqual(habitRecurrence({ freq: 'days', days: [5, 1, 3] }), { freq: 'weekly', interval: 1, byDay: [1, 3, 5] });
  assert.deepEqual(habitRecurrence({ freq: 'weekly', perWeek: 3 }), { freq: 'weekly', interval: 1, byDay: [1, 3, 5] });
});

// ---------- on-device parser ----------
const ctx = {
  today,
  categories: [{ id: 'health', name: 'Health' }, { id: 'study', name: 'Study' }, { id: 'personal', name: 'Personal' }],
  habits: [
    { id: 'run', name: 'Morning workout', monthPct: 80, weekPct: 100, streak: 3 },
    { id: 'read', name: 'Read 20 pages', monthPct: 45, weekPct: 50, streak: 1 },
    { id: 'water', name: 'Drink water', monthPct: 92, weekPct: 100, streak: 9 },
  ],
};

test('parser: "Mark my workout and reading habits complete"', () => {
  const a = parseHabitRequest('Mark my workout and reading habits complete.', ctx);
  assert.equal(a.intent, 'habit_check');
  assert.deepEqual(a.habitTargets.sort(), ['read', 'run']);
  assert.equal(a.checkDate, today);
  assert.equal(a.checkDone, true);
  assert.deepEqual(parseHabitRequest('I worked out yesterday', ctx).habitTargets, ['run']);
  assert.equal(parseHabitRequest('I worked out yesterday', ctx).checkDate, '2026-12-13');
});

test('parser: "Add a daily water habit at 9 AM"', () => {
  const a = parseHabitRequest('Add a daily water habit at 9 AM', ctx);
  assert.equal(a.intent, 'habit_create');
  assert.equal(a.habit.name, 'Drink water');
  assert.equal(a.habit.frequency, 'daily');
  assert.equal(a.habit.time, '09:00');
  assert.equal(a.habit.calendar, true);
  assert.equal(a.habit.icon, 'droplet');
  assert.equal(a.habit.duration, 30);
});

test('parser: "Schedule a 30-minute meditation routine every evening"', () => {
  const a = parseHabitRequest('Schedule a 30-minute meditation routine every evening', ctx);
  assert.equal(a.intent, 'habit_create');
  assert.equal(a.habit.name, 'Meditation');
  assert.equal(a.habit.time, '19:00');
  assert.equal(a.habit.duration, 30);
  assert.equal(a.habit.calendar, true);
  assert.equal(a.habit.icon, 'lotus');
  const b = parseHabitRequest('Add a gym habit 3 times a week', ctx);
  assert.equal(b.habit.frequency, 'weekly');
  assert.equal(b.habit.perWeek, 3);
  assert.equal(b.habit.calendar, undefined);
  const c = parseHabitRequest('Track a journal habit every Monday and Thursday', ctx);
  assert.equal(c.habit.frequency, 'days');
  assert.deepEqual(c.habit.days, [1, 4]);
  assert.equal(c.habit.name, 'Journal');
});

test('parser: "Show my weakest habit this month"', () => {
  const a = parseHabitRequest('Show my weakest habit this month', ctx);
  assert.equal(a.intent, 'query');
  assert.match(a.reply, /weakest habit this month is “Read 20 pages” at 45%/);
  assert.deepEqual(a.habitView, { view: 'month', date: today });
});

test('parser: delete and archive habits; calendar requests are left alone', () => {
  assert.deepEqual(parseHabitRequest('Delete my water habit', ctx).habitTargets, ['water']);
  assert.equal(parseHabitRequest('Archive the reading habit', ctx).habit.archived, true);
  for (const req of ['Schedule a meeting with Maya tomorrow at 3 PM', 'Cancel my 4 PM meeting', 'Move my dentist appointment to Friday', 'What do I have planned next week?']) {
    assert.equal(parseHabitRequest(req, ctx), null, req);
    assert.notEqual(parseRequest(req, { ...ctx, events: [], nowMin: 600 }).intent, undefined);
  }
});

// ---------- server sanitising ----------
process.env.GEMINI_API_KEY = 'test-key';
process.env.GEMINI_MODEL = 'm';
process.env.GEMINI_FALLBACK_MODELS = 'm2';
const answer = (obj) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }), { status: 200 });
const serverInput = validateInput({
  message: 'x',
  context: { today },
  categories: [{ id: 'health', name: 'Health' }],
  habits: [{ id: 'run', name: 'Morning workout', weekPct: 100, monthPct: 80, streak: 3, doneToday: false }],
});

test('server: habit check keeps only known habit ids and defaults to today', async () => {
  const { action } = await interpret(serverInput, { fetchImpl: async () => answer({ intent: 'habit_check', reply: 'Done.', habitTargets: ['run', 'made-up'], checkDate: '2030-01-01' }) });
  assert.deepEqual(action.habitTargets, ['run']);
  assert.equal(action.checkDate, today); // a future date is not allowed
  assert.equal(action.checkDone, true);
  const { action: b } = await interpret(serverInput, { fetchImpl: async () => answer({ intent: 'habit_delete', reply: 'Delete it.', habitTargets: ['nope'] }) });
  assert.equal(b.intent, 'clarify');
});

test('server: a habit routine without a time is incomplete, so the next model is tried', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url.includes('/m2:') ? 'm2' : 'm');
    return calls.length === 1
      ? answer({ intent: 'habit_create', reply: 'Add it.', habit: { name: 'Meditation', calendar: true } })
      : answer({ intent: 'habit_create', reply: 'Add it.', habit: { name: 'Meditation', calendar: true, time: '19:00', duration: 30, icon: 'lotus', frequency: 'daily', category: 'bogus' } });
  };
  const { action, model } = await interpret(serverInput, { fetchImpl });
  assert.equal(model, 'm2');
  assert.deepEqual(action.habit, { name: 'Meditation', icon: 'lotus', frequency: 'daily', time: '19:00', duration: 30, calendar: true });
});

test('tasks: "Add a task to buy groceries" is an unscheduled task; a dated one is left to the calendar', () => {
  const a = parseTaskRequest('Add a task to buy groceries', ctx);
  assert.equal(a.intent, 'task_create');
  assert.equal(a.task.title, 'Buy groceries');
  assert.equal(parseTaskRequest('Put review PR on my to-do list', ctx).task.title, 'Review PR');
  assert.equal(parseTaskRequest('Add a 45 minute task to draft the roadmap', ctx).task.duration, 45);
  assert.equal(parseTaskRequest('Add a task to call mom tomorrow at 5', ctx), null);
  assert.equal(parseTaskRequest('Clear all tasks', ctx), null);
  assert.equal(parseTaskRequest('Add a daily water habit at 9 AM', ctx), null);
});

test('server: task_create keeps a clean task and rejects one without a title', async () => {
  const { action } = await interpret(serverInput, { fetchImpl: async () => answer({ intent: 'task_create', reply: 'Add it.', task: { title: 'Buy groceries', duration: 2, category: 'health', priority: 'urgent' } }) });
  assert.deepEqual(action.task, { title: 'Buy groceries', category: 'health' });
  let n = 0;
  await assert.rejects(interpret(serverInput, { fetchImpl: async () => (n++, answer({ intent: 'task_create', reply: 'Add it.', task: {} })) }), { code: 'bad_response' });
  assert.equal(n, 2); // the backup model was tried too
});
