// Week planning: a written schedule becomes many blocks in one confirmation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksLikePlan, classifyRequest } from '../public/js/fastPath.js';
import { buildPlanPrompt, planSchema, planToAction, validateInput, PLAN_COLORS } from '../server/gemini.js';

const WEEK = `Plan my week in my calendar from Monday 14 Dec 2026 to Sunday 20 Dec 2026 (time zone: IST).
FIXED EVERY DAY (Mon–Sun)
- 1:00 AM–7:00 AM: Sleep
- 7:00 AM–2:00 PM: Classes
- 10:30–11:00 PM: Wants – break
- 12:30–1:00 AM: Wants – wind down`;

test('a written schedule is routed to the plan call; single commands are not', () => {
  assert.equal(looksLikePlan(WEEK), true);
  assert.equal(looksLikePlan('plan my week: gym 7-8am and study 6-8pm every day'), true);
  assert.equal(looksLikePlan('gym tomorrow 7am'), false);
  assert.equal(looksLikePlan('lunch with Sam friday 1-2pm'), false);
  assert.equal(classifyRequest(WEEK, { today: '2026-12-16', nowMin: 600, events: [], categories: [], habits: [] }).kind, 'plan');
});

test('plan input keeps a long message and sends no calendar', () => {
  const long = WEEK + '\n' + 'x'.repeat(4000);
  const input = validateInput({ mode: 'plan', message: long, context: { today: '2026-12-16' }, categories: [{ id: 'study', name: 'Study' }], events: [{ id: 'e1', date: '2026-12-16', title: 'secret' }] });
  assert.equal(input.mode, 'plan');
  assert.equal(input.message.length, long.trim().length);
  const { system, user } = buildPlanPrompt(input);
  assert.match(system, /Wednesday, 2026-12-16/);
  assert.match(system, /Existing labels: Study/);
  assert.doesNotMatch(system + user, /secret/);
  assert.equal(validateInput({ message: 'y'.repeat(5000) }).message.length, 2000);
});

test('plan schema uses short keys and requires the essentials', () => {
  const s = planSchema();
  assert.deepEqual(s.properties.events.items.required, ['d', 's', 'e', 't', 'l']);
  assert.ok(s.properties.labels.items.properties.color.enum.includes('grey'));
});

test('planToAction: labels, colours, midnight split, sorting, junk dropped', () => {
  const input = { categories: [{ id: 'study', name: 'Study' }, { id: 'personal', name: 'Personal' }] };
  const a = planToAction(
    {
      reply: 'Planned 4 blocks.',
      labels: [{ name: 'Sleep', color: 'grey' }, { name: 'Meals', color: 'none' }, { name: 'Unused', color: 'red' }],
      events: [
        { d: '2026-12-14', s: '23:00', e: '00:30', t: 'Mixed practice', l: 'study', n: 'Target: 18 questions' },
        { d: '2026-12-14', s: '01:00', e: '07:00', t: 'Sleep', l: 'Sleep' },
        { d: '2026-12-14', s: '14:00', e: '14:45', t: 'Lunch', l: 'Meals' },
        { d: '2026-12-14', s: '22:00', e: '00:00', t: 'Late study', l: 'Study' },
        { d: '2026-13-40', s: '10:00', e: '11:00', t: 'Bad date', l: 'Study' },
        { d: '2026-12-15', s: '10:00', e: '10:00', t: 'Zero length', l: 'Study' },
        { d: '2026-12-15', s: '09:00', e: '10:00', t: 'Wants', l: 'Wants' },
      ],
    },
    input,
  );
  assert.equal(a.intent, 'plan');
  const key = (e) => `${e.date} ${e.start}-${e.end} ${e.title}`;
  assert.deepEqual(a.events.map(key), [
    '2026-12-14 01:00-07:00 Sleep',
    '2026-12-14 14:00-14:45 Lunch',
    '2026-12-14 22:00-23:59 Late study',
    '2026-12-14 23:00-23:59 Mixed practice',
    '2026-12-15 00:00-00:30 Mixed practice',
    '2026-12-15 09:00-10:00 Wants',
  ]);
  assert.equal(a.events[3].category, 'study');
  assert.equal(a.events[3].note, 'Target: 18 questions');
  assert.equal(a.events[4].continued, true);
  assert.equal(a.events[0].label, 'Sleep');
  // Only labels actually used; a label the model forgot to declare gets the neutral colour.
  assert.deepEqual(a.labels, [
    { name: 'Sleep', color: PLAN_COLORS.grey },
    { name: 'Meals', color: PLAN_COLORS.none },
    { name: 'Wants', color: PLAN_COLORS.none },
  ]);
});

test('planToAction with nothing usable asks a question instead', () => {
  const a = planToAction({ reply: '', question: 'Which week?', events: [] }, { categories: [{ id: 'personal', name: 'Personal' }] });
  assert.deepEqual(a, { intent: 'clarify', reply: 'Which week?' });
});
