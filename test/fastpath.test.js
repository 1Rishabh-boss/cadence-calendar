// The fast path for AI task creation: which requests skip Gemini, which use the small task call,
// and how the task call's answer maps onto the app's actions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyRequest } from '../public/js/fastPath.js';
import { buildTaskPrompt, taskSchema, taskToAction, validateInput } from '../server/gemini.js';

const categories = [
  { id: 'work', name: 'Work' },
  { id: 'meeting', name: 'Meetings' },
  { id: 'personal', name: 'Personal' },
  { id: 'study', name: 'Study' },
  { id: 'health', name: 'Health' },
];
const ctx = { today: '2026-12-16', nowMin: 600, visible: { from: '2026-12-14', to: '2026-12-20', view: 'week' }, events: [], categories, habits: [] };
const kind = (t, o) => classifyRequest(t, ctx, o).kind;

test('simple, clear commands are handled on-device', () => {
  const r = classifyRequest('gym tomorrow 7am', ctx);
  assert.equal(r.kind, 'local');
  assert.equal(r.action.event.title, 'Gym');
  assert.equal(r.action.event.date, '2026-12-17');
  assert.equal(r.action.event.start, '07:00');
  assert.equal(kind('add a task to buy groceries'), 'local');
  assert.equal(kind('dentist friday at 4:30pm'), 'local');
});

test('new items the parser is unsure about use the fast Gemini task call', () => {
  assert.equal(kind('need to finish the quarterly report sometime thursday afternoon'), 'task');
  assert.equal(kind('call mom tomorrow evening'), 'task');
  assert.equal(kind('schedule a team standup every weekday at 9:15 or so'), 'task');
});

test('anything needing calendar or habit data keeps the full call', () => {
  assert.equal(kind('move my dentist appointment to friday'), 'full');
  assert.equal(kind('what do I have tomorrow?'), 'full');
  assert.equal(kind('cancel my 4 PM meeting'), 'full');
  assert.equal(kind('schedule lunch after my meeting tomorrow'), 'full');
  assert.equal(kind('make it 8pm instead', { followUp: true }), 'full');
  assert.equal(kind(''), 'full');
});

const input = validateInput({ mode: 'task', message: 'gym tomorrow 7am', context: { today: '2026-12-16', time: '10:00', timezone: 'Asia/Kolkata' }, categories, habitNames: ['Drink water'] });

test('task mode: small prompt without the calendar, schema with the requested fields', () => {
  assert.equal(input.mode, 'task');
  const { system, user } = buildTaskPrompt(input);
  assert.equal(user, 'gym tomorrow 7am');
  assert.match(system, /2026-12-16/);
  assert.match(system, /Asia\/Kolkata/);
  assert.match(system, /Drink water/);
  assert.ok(system.length < 700, `prompt is small (${system.length} chars)`);
  const props = Object.keys(taskSchema(input).properties);
  for (const k of ['title', 'date', 'startTime', 'duration', 'type', 'recurrence']) assert.ok(props.includes(k), k);
  assert.deepEqual(taskSchema(input).properties.type.enum, ['event', 'task', 'habit', 'unclear']);
});

test('task answers map onto the existing actions', () => {
  const ev = taskToAction({ type: 'event', title: 'Gym', date: '2026-12-17', startTime: '07:00', duration: 45, category: 'health' }, input);
  assert.equal(ev.intent, 'create');
  assert.deepEqual(ev.event, { title: 'Gym', date: '2026-12-17', start: '07:00', end: '07:45', category: 'health', reminderMinutes: 10 });
  assert.equal(ev.reply, 'Create “Gym” on Thu, Dec 17, 7:00 AM–7:45 AM.');

  const rep = taskToAction({ type: 'event', title: 'Standup', date: '2026-12-17', startTime: '09:15', recurrence: { freq: 'weekdays' } }, input);
  assert.deepEqual(rep.event.recurrence, { freq: 'weekdays' });

  const task = taskToAction({ type: 'task', title: 'Buy groceries' }, input);
  assert.deepEqual([task.intent, task.task.title], ['task_create', 'Buy groceries']);

  const habit = taskToAction({ type: 'habit', title: 'Drink water', startTime: '09:00', recurrence: { freq: 'daily' } }, input);
  assert.equal(habit.intent, 'habit_create');
  assert.deepEqual([habit.habit.frequency, habit.habit.time, habit.habit.calendar], ['daily', '09:00', true]);

  const days = taskToAction({ type: 'habit', title: 'Run', recurrence: { freq: 'weekly', byWeekday: [1, 3, 5] } }, input);
  assert.deepEqual([days.habit.frequency, days.habit.days], ['days', [1, 3, 5]]);

  assert.equal(taskToAction({ type: 'event', title: 'Gym' }, input).intent, 'clarify', 'an event without a time asks for one');
  assert.equal(taskToAction({ type: 'unclear', title: 'x', question: 'What should I add?' }, input).reply, 'What should I add?');
});

test('a time already past today moves to tomorrow when no date is given', () => {
  const a = taskToAction({ type: 'event', title: 'Gym', startTime: '07:00' }, input);
  assert.equal(a.event.date, '2026-12-17');
});

test('a model that rejects MINIMAL thinking is retried once without the thinking setting', async () => {
  process.env.GEMINI_API_KEY = 'test-key';
  process.env.GEMINI_TASK_MODEL = 'gemini-flash-latest';
  process.env.GEMINI_FALLBACK_MODELS = '';
  const { interpret } = await import('../server/gemini.js');
  const bodies = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    if (body.generationConfig.thinkingConfig) {
      return new Response(JSON.stringify({ error: { message: 'Thinking level MINIMAL is not supported for this model.' } }), { status: 400 });
    }
    const answer = { type: 'task', title: 'Buy groceries' };
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }), { status: 200 });
  };
  const log = console.log;
  const warn = console.warn;
  console.log = console.warn = () => {};
  try {
    const out = await interpret(input, { fetchImpl });
    assert.equal(out.action.intent, 'task_create');
    assert.equal(bodies.length, 2);
    assert.deepEqual(bodies[0].generationConfig.thinkingConfig, { thinkingLevel: 'MINIMAL' });
    assert.equal(bodies[1].generationConfig.thinkingConfig, undefined);
    assert.equal(bodies[0].generationConfig.responseMimeType, 'application/json');
  } finally {
    console.log = log;
    console.warn = warn;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_TASK_MODEL;
    delete process.env.GEMINI_FALLBACK_MODELS;
  }
});
