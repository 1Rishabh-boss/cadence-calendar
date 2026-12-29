// Gemini for goals: the breakdown request/answer, and goal-linked commands (with the on-device fallback).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGoalPrompt, goalToAction, interpret, taskSchema, taskToAction, validateInput, buildTaskPrompt } from '../server/gemini.js';
import { classifyRequest, matchGoal } from '../public/js/fastPath.js';

const goalBody = { mode: 'goal', goal: { title: 'Read 24 books', year: 2026, type: 'numeric', target: 24, unit: 'books', done: [5, 6, 4, 1] }, context: { today: '2026-12-16' }, events: [{ id: 'e', date: '2026-12-16', title: 'secret' }] };

test('breakdown request: only the goal and progress, months of the current quarter', () => {
  const input = validateInput(goalBody);
  assert.equal(input.mode, 'goal');
  const { system, curQ, months } = buildGoalPrompt(input);
  assert.equal(curQ, 4);
  assert.deepEqual(months, ['2026-10', '2026-11', '2026-12']);
  assert.match(system, /Read 24 books/);
  assert.match(system, /Q1 5, Q2 6, Q3 4, Q4 1/);
  assert.doesNotMatch(system, /secret/);
  assert.throws(() => validateInput({ mode: 'goal', goal: { title: '' } }), /goal/i);
});

test('breakdown answer is cleaned into four quarters and the current quarter\'s months', () => {
  const input = validateInput(goalBody);
  const a = goalToAction({ note: 'Catch up in Q4.', quarters: [{ q: 1, target: 5 }, { q: 2, target: 6 }, { q: 4, target: 9, focus: 'Short novels' }, { q: 9, target: 99 }], months: [{ month: '2026-12', target: 4 }, { month: '2027-01', target: 3 }] }, input);
  assert.equal(a.intent, 'goal_breakdown');
  assert.deepEqual(a.quarters.map((q) => q.target), [5, 6, 0, 9]);
  assert.equal(a.quarters[3].focus, 'Short novels');
  assert.deepEqual(a.months.map((m) => [m.month, m.target]), [['2026-10', 0], ['2026-11', 0], ['2026-12', 4]]);
  assert.throws(() => goalToAction({ quarters: [] }, input), /empty/);
});

test('breakdown call uses the small model, LOW thinking, and never sends the calendar', async () => {
  process.env.GEMINI_API_KEY ||= 'test-key';
  let sent;
  const fetchImpl = async (_url, init) => {
    sent = JSON.parse(init.body);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ note: 'ok', quarters: [1, 2, 3, 4].map((q) => ({ q, target: 6 })), months: [] }) }] } }] }), { status: 200 });
  };
  const { action } = await interpret(validateInput(goalBody), { fetchImpl });
  assert.equal(action.quarters.length, 4);
  assert.equal(sent.generationConfig.thinkingConfig.thinkingLevel, 'LOW');
  assert.doesNotMatch(JSON.stringify(sent), /secret/);
});

const goals = [{ id: 'g1', title: 'Read 24 books', unit: 'books', type: 'numeric' }, { id: 'g2', title: 'Run 500 km', unit: 'km', type: 'numeric' }];
test('commands: the task call knows the goals and returns a goal-linked task', () => {
  const input = validateInput({ mode: 'task', message: 'add 30 min reading for my books goal tomorrow', context: { today: '2026-12-16', time: '10:00' }, categories: [{ id: 'personal' }], goals });
  assert.match(buildTaskPrompt(input).system, /g1: Read 24 books, books/);
  assert.deepEqual(taskSchema(input).properties.goal.enum, ['g1', 'g2']);
  const a = taskToAction({ type: 'task', title: 'Reading', date: '2026-12-17', duration: 30, goal: 'g1' }, input);
  assert.equal(a.intent, 'goal_task_create');
  assert.deepEqual(a.goalTask, { goalId: 'g1', title: 'Reading', date: '2026-12-17' });
  const b = taskToAction({ type: 'event', title: '5 km run', date: '2026-12-17', startTime: '07:00', duration: 40, goal: 'g2', amount: 5 }, input);
  assert.deepEqual(b.goalTask, { goalId: 'g2', title: '5 km run', date: '2026-12-17', start: '07:00', end: '07:40', value: 5 });
  // An unknown goal id is ignored: it stays a normal task.
  assert.equal(taskToAction({ type: 'task', title: 'Reading', goal: 'nope' }, input).intent, 'task_create');
});

test('on-device fallback finds the goal by name', () => {
  assert.equal(matchGoal('for my running goal', goals).id, 'g2');
  assert.equal(matchGoal('for my books goal', goals).id, 'g1');
  const ctx = { today: '2026-12-16', nowMin: 600, events: [], categories: [{ id: 'personal', name: 'Personal' }], habits: [], goals };
  const r = classifyRequest('5 km run tomorrow at 7am for my running goal', ctx);
  assert.equal(r.kind, 'task');
  assert.deepEqual(r.action.goalTask, { goalId: 'g2', title: '5 km run', date: '2026-12-17', start: '07:00', end: '08:00', value: 5 });
  assert.equal(classifyRequest('gym tomorrow 7am', ctx).kind, 'local', 'normal commands are unchanged');
});
