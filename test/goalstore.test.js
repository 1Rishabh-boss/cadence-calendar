// Goal data in the store: habit links count from the day they're made; deleting a goal unlinks, never deletes, habits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as store from '../public/js/store.js';
import { todayISO, addDays } from '../public/js/date.js';

test('linking a habit counts only check-ins from the link day; deleting the goal keeps the habit', () => {
  const g = store.saveGoal({ title: 'Read 24 books', type: 'numeric', target: 24, unit: 'books' });
  const h = store.saveHabit({ name: 'Read 20 pages', freq: 'daily' }, 'none');
  const today = todayISO();
  const yesterday = addDays(today, -1);
  store.setCheckin(h.id, yesterday, true);
  store.saveHabit({ id: h.id, goalId: g.id, goalValue: 0.25 }, 'none');
  assert.equal(store.getHabit(h.id).goalSince, today);
  store.setCheckin(h.id, today, true);
  const logs = store.habitLogs(g.id);
  assert.deepEqual(logs.map((l) => [l.date, l.value]), [[today, 0.25]], 'yesterday was before the link');
  // A day task with a time owns a calendar slot; deleting the slot keeps the task as a checklist item.
  const t = store.addGoalTask({ goalId: g.id, date: today, title: 'Finish book', value: 1, start: '20:00', end: '21:00' });
  assert.ok(store.getEvent(t.eventId).goalTaskId === t.id);
  store.deleteEvent(t.eventId);
  assert.equal(store.getGoalTask(t.id).eventId, null);
  // Undo covers goals, tasks and habits together.
  const { changes } = store.transact(() => store.deleteGoalItem(g.id, 'delete'));
  assert.equal(store.getGoal(g.id), undefined);
  assert.equal(store.getHabit(h.id).goalId, null, 'the habit stays, unlinked');
  store.revertChanges(changes);
  assert.ok(store.getGoal(g.id));
  assert.equal(store.getHabit(h.id).goalId, g.id);
  assert.ok(store.getGoalTask(t.id));
});

test('weekly reviews: one per week, a reflection or a skip, updated in place', () => {
  const r = store.saveReview('2026-12-07', { reflection: '  Read on the train most days. ' });
  assert.equal(r.reflection, 'Read on the train most days.');
  store.saveReview('2026-12-07', { reflection: 'Edited' });
  assert.equal(store.state.reviews.filter((x) => x.week === '2026-12-07').length, 1);
  assert.equal(store.getReview('2026-12-07').reflection, 'Edited');
  assert.equal(store.saveReview('2026-11-30', { skipped: true }).skipped, true);
  assert.equal(store.saveReview('bad-date'), null);
});
