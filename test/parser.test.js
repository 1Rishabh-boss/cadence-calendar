import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRequest } from '../public/js/parser.js';
import { expand } from '../public/js/recurrence.js';
import { buildSampleData } from '../public/js/sample.js';

// Sunday, Dec 13 2026, 10:00
const today = '2026-12-13';
const sample = buildSampleData(today).events;
const ctx = {
  today,
  nowMin: 600,
  events: expand(sample, '2026-12-01', '2027-02-10'),
  categories: [{ id: 'work', name: 'Work' }, { id: 'meeting', name: 'Meetings' }],
};

test('create: meeting with Maya tomorrow at 3 PM for one hour', () => {
  const a = parseRequest('Schedule a meeting with Maya tomorrow at 3 PM for one hour.', ctx);
  assert.equal(a.intent, 'create');
  assert.equal(a.event.title, 'Meeting with Maya');
  assert.deepEqual(a.event.invitees, ['Maya']);
  assert.equal(a.event.date, '2026-12-14');
  assert.equal(a.event.start, '15:00');
  assert.equal(a.event.end, '16:00');
  assert.equal(a.event.category, 'meeting');
});

test('create: recurring deep work block', () => {
  const a = parseRequest('Block two hours of deep work every weekday at 9 AM', ctx);
  assert.equal(a.intent, 'create');
  assert.equal(a.event.title, 'Deep work');
  assert.equal(a.event.category, 'work');
  assert.equal(a.event.recurrence.freq, 'weekdays');
  assert.equal(a.event.date, '2026-12-14');
  assert.equal(a.event.start, '09:00');
  assert.equal(a.event.end, '11:00');
});

test('move: dentist appointment to Friday keeps the time', () => {
  const a = parseRequest('Move my dentist appointment to Friday.', ctx);
  assert.equal(a.intent, 'move');
  const dentist = sample.find((e) => e.title === 'Dentist appointment');
  assert.equal(a.targets[0].id, dentist.id);
  assert.equal(a.changes.date, '2026-12-18');
  assert.equal(a.changes.start, undefined);
});

test('query: next week', () => {
  const a = parseRequest('What do I have planned next week?', ctx);
  assert.equal(a.intent, 'query');
  assert.deepEqual(a.queryRange, { from: '2026-12-14', to: '2026-12-20' });
  assert.match(a.reply, /events next week/);
});

test('delete: my 4 PM meeting picks the next Team sync occurrence', () => {
  const a = parseRequest('Cancel my 4 PM meeting.', ctx);
  assert.equal(a.intent, 'delete');
  const sync = sample.find((e) => e.title === 'Team sync');
  assert.equal(a.targets[0].id, sync.id);
  assert.equal(a.targets[0].occurrenceDate, '2026-12-15');
  assert.equal(a.targets[0].scope, 'occurrence');
});

test('move: relative shift and time-only destination', () => {
  const a = parseRequest('Push the design review 30 minutes later', ctx);
  assert.equal(a.intent, 'move');
  assert.ok(a.changes.start);
  const b = parseRequest('Move lunch with Sam to 1pm', { ...ctx, today: '2026-12-07', nowMin: 0 });
  assert.equal(b.intent, 'move');
  assert.equal(b.changes.start, '13:00');
  assert.equal(b.changes.end, '14:00');
});

test('names that start like weekdays are kept', () => {
  const a = parseRequest('Lunch with Sunil on Friday at noon', ctx);
  assert.deepEqual(a.event.invitees, ['Sunil']);
  assert.equal(a.event.date, '2026-12-18');
  assert.equal(a.event.start, '12:00');
});

test('unknown target asks to clarify', () => {
  assert.equal(parseRequest('Cancel the zebra parade', ctx).intent, 'clarify');
});

test('recurrence: weekdays and exdates', () => {
  const ev = { id: 'x', date: '2026-12-07', start: '09:00', end: '10:00', recurrence: { freq: 'weekdays' }, exdates: ['2026-12-09'] };
  const dates = expand([ev], '2026-12-07', '2026-12-13').map((o) => o.date);
  assert.deepEqual(dates, ['2026-12-07', '2026-12-08', '2026-12-10', '2026-12-11']);
});

// ---------- bulk delete ----------
const vctx = { ...ctx, visible: { from: '2026-12-07', to: '2026-12-13', view: 'week' } };

test('bulk delete: "clear every task I am seeing on the screen" uses the visible range', () => {
  const a = parseRequest('clear every task which I am seeing right now on the screen', vctx);
  assert.equal(a.intent, 'delete');
  assert.deepEqual(a.bulkDelete, { scope: 'range', from: '2026-12-07', to: '2026-12-13' });
  assert.equal(a.targets, undefined);
});

test('bulk delete: all meetings tomorrow is limited to that day and category', () => {
  const a = parseRequest('Cancel all meetings tomorrow', vctx);
  assert.deepEqual(a.bulkDelete, { scope: 'range', from: '2026-12-14', to: '2026-12-14', category: 'meeting' });
});

test('bulk delete: "delete all my events" wipes the whole calendar', () => {
  const a = parseRequest('Delete all my events', vctx);
  assert.deepEqual(a.bulkDelete, { scope: 'all' });
});

test('bulk delete: "clear my week" uses the current week', () => {
  const a = parseRequest('Clear my week', vctx);
  assert.deepEqual(a.bulkDelete, { scope: 'range', from: '2026-12-07', to: '2026-12-13' });
});

test('single delete is unchanged: "cancel my 4 PM meeting" is not a bulk delete', () => {
  const a = parseRequest('Cancel my 4 PM meeting', vctx);
  assert.equal(a.bulkDelete, undefined);
  assert.equal(a.targets.length, 1);
});

test('"at 9 AM" is a time, not a one-minute duration', () => {
  for (const q of ['Schedule gym tomorrow at 9 AM', 'Call mom at 9 a.m. tomorrow']) {
    const a = parseRequest(q, ctx);
    assert.equal(a.event.start, '09:00', q);
    assert.equal(a.event.end, '10:00', q);
  }
  assert.equal(parseRequest('Gym tomorrow at 9 AM for a minute', ctx).event.end, '09:01');
  assert.equal(parseRequest('Gym tomorrow at 9 AM for 45 min', ctx).event.end, '09:45');
});
