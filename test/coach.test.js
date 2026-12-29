// Advice ("coach") requests, memory notes and the wider context sent to Gemini.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildUserPrompt, interpret, sanitizeAction, validateInput } from '../server/gemini.js';
import { classifyRequest, looksLikeAdvice } from '../public/js/fastPath.js';

process.env.GEMINI_API_KEY = 'test-key';
process.env.GEMINI_MODEL = 'main-model';
process.env.GEMINI_FALLBACK_MODELS = 'backup-a';
process.env.GEMINI_COACH_MODEL = 'coach-model';

const base = {
  message: 'Am I overloading next week?',
  context: { today: '2026-12-16' },
  categories: [{ id: 'work', name: 'Work' }],
  events: [{ id: 'e1', title: 'Standup', date: '2026-12-17', start: '09:00', end: '09:15', category: 'work' }],
  tasks: [{ title: 'Renew passport', priority: 'high', duration: 30 }],
  goalDetails: [{ title: 'Read 24 books', progress: '20 of 24 books (83%)', pace: 'Behind' }],
  bucket: [{ title: 'See the northern lights', plan: 'Save 5,000 a month' }],
  memory: [{ id: 'mem_1', text: 'Studies best in the mornings' }],
};
const answer = (obj) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }), { status: 200 });
function fake(byModel) {
  const calls = [];
  const fn = async (url, init) => {
    const model = url.split('/models/')[1].split(':')[0];
    calls.push({ model, thinking: JSON.parse(init.body).generationConfig.thinkingConfig?.thinkingLevel });
    return byModel[model]();
  };
  return { fn, calls };
}
const advice = { intent: 'advise', reply: 'Next week looks light.\n• Tue 9:00 AM is free' };

test('the wider context reaches the prompt', () => {
  const prompt = buildUserPrompt(validateInput(base));
  for (const s of ['Renew passport', 'Read 24 books', 'See the northern lights', 'Save 5,000 a month', 'Studies best in the mornings']) assert.ok(prompt.includes(s), s);
});

test('advice goes to the coach model with high thinking', async () => {
  const f = fake({ 'coach-model': () => answer(advice) });
  const out = await interpret(validateInput({ ...base, deep: true }), { fetchImpl: f.fn });
  assert.equal(out.model, 'coach-model');
  assert.equal(out.action.intent, 'advise');
  assert.deepEqual(f.calls, [{ model: 'coach-model', thinking: 'HIGH' }]);
});

test('a busy coach model falls back to the usual model at its default thinking', async () => {
  const f = fake({ 'coach-model': () => new Response('{}', { status: 429 }), 'main-model': () => answer(advice) });
  const out = await interpret(validateInput({ ...base, deep: true }), { fetchImpl: f.fn });
  assert.equal(out.model, 'main-model');
  assert.deepEqual(f.calls.map((c) => c.thinking), ['HIGH', undefined]);
});

test('ordinary requests never touch the coach model', async () => {
  const f = fake({ 'main-model': () => answer(advice) });
  await interpret(validateInput(base), { fetchImpl: f.fn });
  assert.deepEqual(f.calls.map((c) => c.model), ['main-model']);
});

test('remember and forget are cleaned: short notes, only known ids', () => {
  const input = validateInput(base);
  const out = sanitizeAction({ intent: 'advise', reply: 'Noted.', remember: ['Prefers workouts at 6 AM', 'x', 'Prefers workouts at 6 AM'], forget: ['mem_1', 'mem_unknown'] }, input);
  assert.deepEqual(out.remember, ['Prefers workouts at 6 AM']);
  assert.deepEqual(out.forget, ['mem_1']);
});

test('advice and memory requests are routed as deep; commands are not', () => {
  assert.ok(looksLikeAdvice('Which goal am I neglecting?'));
  assert.ok(looksLikeAdvice('Remember that I hate early meetings'));
  assert.ok(!looksLikeAdvice('Remember to call mom at 5 PM'));
  assert.ok(!looksLikeAdvice('Move my dentist appointment to Friday'));
  assert.equal(classifyRequest('What should I focus on today?', { today: '2026-12-16', events: [], categories: [] }).deep, true);
});
