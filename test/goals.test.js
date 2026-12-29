// Goals: periods, progress roll-up, pace, just-in-time planning.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canPlan, childPeriods, createGoalStats, elapsed, periodName, periodOf, periodRange, quarterOf, suggestTargets,
} from '../public/js/goalStats.js';

test('periods: keys, ranges and children', () => {
  assert.equal(quarterOf('2026-12-16'), '2026-Q4');
  assert.deepEqual(periodRange('quarter', '2026-Q4'), ['2026-10-01', '2026-12-31']);
  assert.deepEqual(periodRange('quarter', '2026-Q1'), ['2026-01-01', '2026-03-31']);
  assert.deepEqual(periodRange('month', '2024-02'), ['2024-02-01', '2024-02-29']);
  assert.deepEqual(periodRange('month', '2026-12'), ['2026-12-01', '2026-12-31']);
  assert.equal(periodOf('week', '2026-12-16', 1), '2026-12-14'); // Monday start
  assert.equal(periodOf('week', '2026-12-16', 0), '2026-12-13'); // Sunday start (the week-start setting)
  assert.deepEqual(childPeriods('year', '2026'), ['2026-Q1', '2026-Q2', '2026-Q3', '2026-Q4']);
  assert.deepEqual(childPeriods('quarter', '2026-Q4'), ['2026-10', '2026-11', '2026-12']);
  assert.deepEqual(childPeriods('month', '2026-12', 1), ['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28']);
  assert.equal(periodName('week', '2026-12-14'), 'Dec 14 – Dec 20');
  assert.equal(periodName('month', '2026-12', { short: true }), 'Dec');
});

test('just-in-time planning: open once a period starts or is within 7 days', () => {
  assert.equal(canPlan('quarter', '2027-Q1', '2026-12-16'), false);
  assert.equal(canPlan('quarter', '2027-Q1', '2026-12-25'), true);
  assert.equal(canPlan('month', '2026-12', '2026-12-16'), true);
  assert.equal(canPlan('month', '2026-10', '2026-12-16'), true, 'past periods can still be filled in');
  assert.ok(Math.abs(elapsed('year', '2026', '2026-07-02') - 183 / 365) < 1e-9);
  assert.deepEqual(suggestTargets(24, 4), [6, 6, 6, 6]);
  assert.deepEqual(suggestTargets(10, 4), [3, 3, 2, 2]);
  assert.deepEqual(suggestTargets(24, 2, 20), [2, 2]);
});

const book = { id: 'g', level: 'year', rootId: 'g', parentId: null, year: 2026, period: '2026', type: 'numeric', target: 24, unit: 'books', status: 'active', milestones: [] };
const plan = (level, period, target, parentId = 'g') => ({ id: `${level}-${period}`, level, rootId: 'g', parentId, year: 2026, period, target });
const task = (date, value, done = true, extra = {}) => ({ id: `t-${date}-${value}`, goalId: 'g', parentId: 'g', date, value, done, dropped: false, ...extra });

test('roll-up: a done day task counts in its week, month, quarter and year; dropped ones never do', () => {
  const goals = [book, plan('quarter', '2026-Q4', 6), plan('month', '2026-12', 2, 'quarter-2026-Q4'), plan('week', '2026-12-14', 1, 'month-2026-12')];
  const tasks = [task('2026-12-15', 1), task('2026-12-16', 1, false), task('2026-11-03', 2), task('2026-03-01', 3), task('2026-12-15', 5, true, { dropped: true })];
  const st = createGoalStats({ goals, tasks, today: '2026-12-16' });
  assert.equal(st.progress(goals[3]).actual, 1, 'week');
  assert.equal(st.progress(goals[2]).actual, 1, 'month');
  assert.equal(st.progress(goals[1]).actual, 3, 'quarter');
  const y = st.progress(book);
  assert.equal(y.actual, 6);
  assert.equal(y.pct, 0.25);
  assert.deepEqual([y.planned, y.done], [4, 3]);
  // A task's date can come from its calendar slot.
  const moved = createGoalStats({ goals, tasks: [task('2026-01-01', 4)], today: '2026-12-16', taskDate: () => '2026-12-15' });
  assert.equal(moved.progress(goals[3]).actual, 4);
});

test('pace: ahead / on track / behind against the year, or the quarterly targets when set', () => {
  const at = (tasks, goals = [book]) => createGoalStats({ goals, tasks, today: '2026-07-02' }).pace(book);
  // Half the year gone → 12 books expected.
  assert.equal(at([task('2026-02-01', 12)]).status, 'on-track');
  assert.equal(at([task('2026-02-01', 14)]).status, 'ahead');
  assert.equal(at([task('2026-02-01', 9)]).status, 'behind');
  // Back-loaded quarterly targets: only about 4.2 books due by today, so 7 is ahead (12 would be needed by the plain year).
  const qs = [plan('quarter', '2026-Q1', 2), plan('quarter', '2026-Q2', 2), plan('quarter', '2026-Q3', 10), plan('quarter', '2026-Q4', 10)];
  const p = at([task('2026-02-01', 7)], [book, ...qs]);
  assert.equal(p.status, 'ahead');
  assert.equal(at([task('2026-02-01', 7)]).status, 'behind');
  assert.ok(p.expected > 4 / 24 && p.expected < 5 / 24);
  assert.equal(at([task('2026-02-01', 24)]).status, 'done');
  // A goal set on Jul 1 starts its pace there: 1 day of 184 gone, so nothing is expected yet.
  const late = { ...book, start: '2026-07-01' };
  const lp = createGoalStats({ goals: [late], tasks: [], today: '2026-07-01' }).pace(late);
  assert.equal(lp.status, 'on-track');
  assert.ok(lp.expected < 0.01);
});

test('milestone goals: progress = ticked milestones / total', () => {
  const g = { ...book, type: 'milestone', target: null, milestones: [
    { id: 'a', title: 'Outline', done: true, doneOn: '2026-02-01' },
    { id: 'b', title: 'Draft', done: true, doneOn: '2026-11-20' },
    { id: 'c', title: 'Edit', done: false },
    { id: 'd', title: 'Publish', done: false },
  ] };
  const st = createGoalStats({ goals: [g, plan('quarter', '2026-Q4', 2)], tasks: [], today: '2026-12-16' });
  assert.equal(st.progress(g).pct, 0.5);
  assert.equal(st.progress(st.planFor(g, 'quarter', '2026-Q4')).actual, 1);
});

test('unplanned prompts go top-down, and missed tasks are listed', () => {
  const tasks = [task('2026-12-10', 1, false), task('2026-12-16', 1, false), task('2026-12-09', 1, false, { dropped: true })];
  let st = createGoalStats({ goals: [book], tasks, today: '2026-12-16' });
  assert.deepEqual(st.unplanned(book).map((u) => `${u.level}:${u.period}`), ['quarter:2026-Q4']);
  st = createGoalStats({ goals: [book, plan('quarter', '2026-Q4', 6)], tasks, today: '2026-12-16' });
  assert.deepEqual(st.unplanned(book).map((u) => `${u.level}:${u.period}`), ['month:2026-12']);
  assert.deepEqual(st.missed().map((t) => t.date), ['2026-12-10']);
  const kids = st.children(book);
  assert.equal(kids.length, 4);
  assert.equal(kids[3].current, true);
  assert.ok(kids[3].plan);
  assert.equal(kids[0].plan, null);
  assert.equal(st.heat(2026).size, 0);
});

test('linked habits add their check-offs to a number goal; standalone habits and milestone goals do not', () => {
  const logs = (id) => (id === 'g' ? [{ date: '2026-12-15', value: 0.5 }, { date: '2026-12-16', value: 0.5 }, { date: '2025-12-31', value: 9 }] : []);
  const goals = [book, plan('quarter', '2026-Q4', 6), plan('week', '2026-12-14', 2, 'quarter-2026-Q4')];
  const st = createGoalStats({ goals, tasks: [task('2026-12-14', 1)], today: '2026-12-16', habitLogs: logs });
  assert.equal(st.progress(book).actual, 2, 'task 1 + two habit check-offs of 0.5; last year ignored');
  assert.equal(st.progress(goals[2]).actual, 2);
  assert.equal(st.heat(2026).get('2026-12-16'), 1);
  const ms = { ...book, type: 'milestone', milestones: [{ id: 'a', title: 'x', done: false }] };
  assert.equal(createGoalStats({ goals: [ms], tasks: [], today: '2026-12-16', habitLogs: logs }).progress(ms).actual, 0);
});
