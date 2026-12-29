// Todos: plain words → goal, zone and horizon; the Sunday review.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guessZone, horizonOf, matchGoal, parseTodo, reviewSunday, weeklyReview } from '../public/js/todoSort.js';

const today = '2026-12-16'; // a Wednesday
const goals = [
  { id: 'py', title: 'Learn Python', description: 'Get a developer job' },
  { id: 'run', title: 'Run a half marathon' },
  { id: 'books', title: 'Read 24 books', unit: 'books' },
];
const p = (s) => parseTodo(s, { today, goals });

test('date, title, goal and zone come out of plain words', () => {
  assert.deepEqual(p('Finish chapter 3 of the Python course by Friday'), { title: 'Finish chapter 3 of the Python course', due: '2026-12-18', goalId: 'py', zone: 'study', zoneGuessed: false });
  const gym = p('go to the gym tomorrow');
  assert.equal(gym.due, '2026-12-17');
  assert.equal(gym.goalId, 'run'); // gym ~ fitness ~ run
  assert.equal(gym.zone, 'zones');
  assert.equal(p('Add a todo to renew my passport by end of year').title, 'Renew my passport');
  assert.equal(p('Add a todo to renew my passport by end of year').due, '2026-12-31');
});

test('no matching goal means unaligned', () => {
  assert.equal(p('call mom').goalId, null);
  assert.equal(matchGoal('pay electricity bill', goals), null);
});

test('"book" as a verb is not about reading', () => {
  const t = p('book flights to Goa in 2 months');
  assert.equal(t.goalId, null);
  assert.equal(t.zone, 'wants');
  assert.equal(t.due, '2027-02-16');
  assert.equal(p('finish the book I started').goalId, 'books');
});

test('zones: study, zones, wants, and an unclear one is flagged as a guess', () => {
  assert.equal(guessZone('practice leetcode').zone, 'study');
  assert.equal(guessZone('meditate for 10 minutes').zone, 'zones');
  assert.equal(guessZone('watch a movie with friends').zone, 'wants');
  assert.deepEqual(guessZone('call mom'), { zone: 'zones', guessed: true });
});

test('horizons follow the spec: day, week, then month / quarter / year', () => {
  const h = (d) => horizonOf(d, today, 1);
  assert.equal(h('2026-12-15'), 'overdue');
  assert.equal(h('2026-12-16'), 'today');
  assert.equal(h('2026-12-17'), 'tomorrow');
  assert.equal(h('2026-12-20'), 'week'); // Sunday ends the Monday-start week
  assert.equal(h('2026-12-21'), 'month');
  assert.equal(h('2027-01-05'), 'later');
  assert.equal(h(null), 'nodate');
  // In February: March is still this quarter, June is later this year.
  assert.equal(horizonOf('2027-03-20', '2027-02-10', 1), 'quarter');
  assert.equal(horizonOf('2027-06-20', '2027-02-10', 1), 'year');
});

test('Sunday review rolls overdue todos to Monday and counts done per goal', () => {
  const todos = [
    { id: 'a', title: 'Late one', due: '2026-12-15', goalId: 'py', done: false },
    { id: 'b', title: 'Done one', due: '2026-12-18', goalId: 'py', done: true },
    { id: 'c', title: 'Future', due: '2026-12-22', goalId: 'run', done: false },
    { id: 'd', title: 'Dropped', due: '2026-12-10', goalId: 'run', done: true, dropped: true },
  ];
  const r = weeklyReview({ todos, goals, today: '2026-12-20' });
  assert.equal(r.id, 'tr_2026-12-20');
  assert.deepEqual(r.rolled, [{ id: 'a', title: 'Late one', from: '2026-12-15', to: '2026-12-21' }]);
  assert.deepEqual(r.progress.map((x) => `${x.goal}: ${x.done} of ${x.total}`), ['Learn Python: 1 of 2', 'Run a half marathon: 0 of 1', 'Read 24 books: 0 of 0']);
  // A review that runs late (Tuesday) belongs to the last Sunday and moves late todos to today.
  assert.equal(reviewSunday('2026-12-22'), '2026-12-20');
  assert.equal(weeklyReview({ todos, goals, today: '2026-12-22' }).rolled[0].to, '2026-12-22');
});
