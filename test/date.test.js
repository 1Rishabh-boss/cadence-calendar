// The date helpers were rewritten for speed; these tests pin them to the original implementations.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, dayDiff, fromISO, toISO, toMin, weekday } from '../public/js/date.js';

const ref = {
  fromISO: (s) => {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
  },
  addDays(iso, n) {
    const d = ref.fromISO(iso);
    d.setDate(d.getDate() + n);
    return toISO(d);
  },
  dayDiff: (a, b) => Math.round((ref.fromISO(b) - ref.fromISO(a)) / 86400000),
  weekday: (iso) => ref.fromISO(iso).getDay(),
  toMin: (t) => {
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  },
};

// Every day from 2019 to 2031 covers leap years and every DST transition in that span.
const days = [];
for (let d = '2019-01-01'; d <= '2031-12-31'; d = ref.addDays(d, 1)) days.push(d);

test('addDays matches the original for every day 2019–2031 and many offsets', () => {
  for (const d of days) for (const n of [-400, -31, -7, -1, 0, 1, 2, 7, 30, 366]) assert.equal(addDays(d, n), ref.addDays(d, n), `${d} ${n}`);
});

test('weekday, dayDiff and fromISO match the original', () => {
  for (let i = 0; i < days.length; i++) {
    const d = days[i];
    assert.equal(weekday(d), ref.weekday(d), d);
    assert.equal(fromISO(d).getTime(), ref.fromISO(d).getTime(), d);
    assert.equal(dayDiff(days[0], d), ref.dayDiff(days[0], d), d);
    assert.equal(dayDiff(d, '2025-03-30'), ref.dayDiff(d, '2025-03-30'), d);
  }
});

test('fromISO returns a new Date each time (callers mutate it)', () => {
  const a = fromISO('2026-12-13');
  a.setDate(20);
  assert.equal(toISO(fromISO('2026-12-13')), '2026-12-13');
});

test('toMin matches the original, including unpadded hours', () => {
  for (const t of ['00:00', '09:05', '9:05', '12:30', '23:59', '07:45:00']) assert.equal(toMin(t), ref.toMin(t.slice(0, 5).replace(/:$/, '')), t);
});
