import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interpret, validateInput } from '../server/gemini.js';

process.env.GEMINI_API_KEY = 'test-key';
process.env.GEMINI_MODEL = 'main-model';
process.env.GEMINI_FALLBACK_MODELS = 'backup-a,backup-b';

const input = validateInput({
  message: 'Schedule a meeting with Maya tomorrow at 3 PM',
  context: { today: '2026-12-13' },
  categories: [{ id: 'meeting', name: 'Meetings' }],
  events: [{ id: 'e1', title: 'Dentist', date: '2026-12-17', start: '16:30', end: '17:15', category: 'meeting' }],
});

const answer = (obj) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }), { status: 200 });
const good = { intent: 'create', reply: 'Create it.', event: { title: 'Meeting with Maya', date: '2026-12-14', start: '15:00', end: '16:00', category: 'meeting' } };

/** Fake fetch: replies per model name, records which models were called. */
function fake(byModel) {
  const calls = [];
  const fn = async (url) => {
    const model = url.split('/models/')[1].split(':')[0];
    calls.push(model);
    const r = byModel[model];
    return typeof r === 'function' ? r() : r;
  };
  return { fn, calls };
}
const overloaded = () => new Response('{"error":{"code":503}}', { status: 503 });

test('uses the main model when it answers', async () => {
  const f = fake({ 'main-model': () => answer(good) });
  const out = await interpret(input, { fetchImpl: f.fn });
  assert.equal(out.model, 'main-model');
  assert.deepEqual(f.calls, ['main-model']);
});

test('falls back to the next model when the main one is overloaded', async () => {
  const f = fake({ 'main-model': overloaded, 'backup-a': () => answer(good) });
  const out = await interpret(input, { fetchImpl: f.fn });
  assert.equal(out.model, 'backup-a');
  assert.equal(out.action.event.start, '15:00');
});

test('an incomplete create (no date/time) is rejected and the next model is tried', async () => {
  const f = fake({
    'main-model': () => answer({ intent: 'create', reply: 'ok', event: { title: 'Deep work' } }),
    'backup-a': () => answer(good),
  });
  const out = await interpret(input, { fetchImpl: f.fn });
  assert.equal(out.model, 'backup-a');
});

test('a rambling title is treated as a bad answer', async () => {
  const f = fake({
    'main-model': () => answer({ ...good, event: { ...good.event, title: 'Deep work '.repeat(20) } }),
    'backup-a': overloaded,
    'backup-b': overloaded,
  });
  await assert.rejects(interpret(input, { fetchImpl: f.fn }), (e) => e.code === 'upstream_error' || e.code === 'bad_response');
  assert.deepEqual(f.calls, ['main-model', 'backup-a', 'backup-b']);
});

test('a move with no changes is rejected', async () => {
  const f = fake({
    'main-model': () => answer({ intent: 'move', reply: 'ok', targets: [{ id: 'e1' }], changes: {} }),
    'backup-a': () => answer({ intent: 'move', reply: 'ok', targets: [{ id: 'e1' }], changes: { date: '2026-12-18' } }),
  });
  const out = await interpret(input, { fetchImpl: f.fn });
  assert.equal(out.action.changes.date, '2026-12-18');
});

test('a bad API key stops immediately without trying other models', async () => {
  const f = fake({ 'main-model': () => new Response('{}', { status: 403 }) });
  await assert.rejects(interpret(input, { fetchImpl: f.fn }), (e) => e.code === 'auth');
  assert.deepEqual(f.calls, ['main-model']);
});

test('bulk delete from Gemini is kept and needs no targets', async () => {
  const f = fake({
    'main-model': () => answer({ intent: 'delete', reply: 'Delete everything this week.', bulkDelete: { scope: 'range', from: '2026-12-13', to: '2026-12-07' } }),
  });
  const out = await interpret(input, { fetchImpl: f.fn });
  assert.equal(out.action.intent, 'delete');
  assert.deepEqual(out.action.bulkDelete, { scope: 'range', from: '2026-12-07', to: '2026-12-13' });
});

test('a bulk delete with an unknown category drops the category instead of guessing', async () => {
  const f = fake({ 'main-model': () => answer({ intent: 'delete', reply: 'x', bulkDelete: { scope: 'all', category: 'nope' } }) });
  const out = await interpret(input, { fetchImpl: f.fn });
  assert.deepEqual(out.action.bulkDelete, { scope: 'all' });
});

test('a bulk range missing its start is completed from the visible range', async () => {
  const withView = validateInput({
    message: 'clear everything on screen',
    context: { today: '2026-12-13', visibleFrom: '2026-12-07', visibleTo: '2026-12-13', view: 'week' },
    categories: [{ id: 'meeting', name: 'Meetings' }],
    events: [],
  });
  const f = fake({ 'main-model': () => answer({ intent: 'delete', reply: 'x', bulkDelete: { scope: 'range', to: '2026-12-13' } }) });
  const out = await interpret(withView, { fetchImpl: f.fn });
  assert.deepEqual(out.action.bulkDelete, { scope: 'range', from: '2026-12-07', to: '2026-12-13' });
});
