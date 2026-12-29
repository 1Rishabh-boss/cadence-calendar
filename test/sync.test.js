// Sync: the three-way merge and the server's shared copy (revisions, conflicts, persistence).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mergeCheckins, mergeList, mergeShared } from '../public/js/syncMerge.js';
import { createSyncStore, SHARED_KEYS } from '../server/sync.js';

const ev = (id, title) => ({ id, title });

test('merge: both sides add different items, both are kept', () => {
  const base = [ev('a', 'A')];
  const out = mergeList(base, [...base, ev('b', 'Laptop')], [...base, ev('c', 'iPad')]);
  assert.deepEqual(out.map((x) => x.id).sort(), ['a', 'b', 'c']);
});

test('merge: an edit here wins over an untouched remote copy, a remote edit is taken otherwise', () => {
  const base = [ev('a', 'A'), ev('b', 'B')];
  const out = mergeList(base, [ev('a', 'A edited here'), ev('b', 'B')], [ev('a', 'A'), ev('b', 'B edited there')]);
  assert.equal(out.find((x) => x.id === 'a').title, 'A edited here');
  assert.equal(out.find((x) => x.id === 'b').title, 'B edited there');
});

test('merge: deletions on either side stick', () => {
  const base = [ev('a', 'A'), ev('b', 'B'), ev('c', 'C')];
  const out = mergeList(base, [ev('b', 'B'), ev('c', 'C')], [ev('a', 'A'), ev('b', 'B')]);
  assert.deepEqual(out.map((x) => x.id), ['b']);
});

test('merge: never synced (no base) keeps everything from both sides', () => {
  const out = mergeList(undefined, [ev('a', 'A')], [ev('b', 'B')]);
  assert.deepEqual(out.map((x) => x.id), ['a', 'b']);
});

test('merge: check-ins per habit-day', () => {
  const base = { h1: { '2026-12-01': 1, '2026-12-02': 1 } };
  const local = { h1: { '2026-12-01': 1, '2026-12-03': 1 } }; // unchecked 02, checked 03
  const remote = { h1: { '2026-12-01': 1, '2026-12-02': 1 }, h2: { '2026-12-03': 1 } };
  assert.deepEqual(mergeCheckins(base, local, remote), { h1: { '2026-12-01': 1, '2026-12-03': 1 }, h2: { '2026-12-03': 1 } });
});

test('mergeShared covers every shared key', () => {
  const empty = { events: [], tasks: [], habits: [], categories: [{ id: 'personal' }], quotes: [], checkins: {} };
  const out = mergeShared(SHARED_KEYS, empty, { ...empty, quotes: [{ id: 'q1', text: 'x' }] }, empty);
  assert.deepEqual(Object.keys(out).sort(), [...SHARED_KEYS].sort());
  assert.equal(out.quotes.length, 1);
});

test('server store: seeds, bumps revisions, rejects stale writes with the current copy, persists', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'cadence-sync-'));
  const file = path.join(dir, 'sync.json');
  try {
    const s = createSyncStore(file);
    assert.equal((await s.get()).data, null);
    const data = { events: [ev('a', 'A')], categories: [{ id: 'personal' }] };
    assert.equal((await s.put(0, data)).body.rev, 1);
    const stale = await s.put(0, { ...data, events: [] });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.rev, 1);
    assert.equal(stale.body.data.events.length, 1);
    assert.equal((await s.put(1, { ...data, events: [] })).body.rev, 2);
    assert.equal((await s.put(0, data, true)).status, 200, 'force replaces regardless of revision');
    assert.equal((await s.put(3, { nope: true })).status, 400);
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(saved.rev, 3);
    assert.equal((await createSyncStore(file).get()).rev, 3, 'a restarted server picks up where it left off');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('server store keeps a section an older client leaves out (goals), but rejects junk', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'cadence-sync-'));
  const file = path.join(dir, 'sync.json');
  try {
    const s = createSyncStore(file);
    const goals = [{ id: 'g1', level: 'year', title: 'Read 24 books' }];
    await s.put(0, { events: [], categories: [{ id: 'personal' }], goals });
    // An app version from before goals existed saves without the section.
    assert.equal((await s.put(1, { events: [ev('a', 'A')], categories: [{ id: 'personal' }] })).status, 200);
    const doc = await s.get();
    assert.deepEqual(doc.data.goals, goals);
    assert.equal(doc.data.events.length, 1);
    assert.equal((await s.put(2, { goals: [] })).status, 400);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('merge keeps local goals when the other copy has no goals section yet', () => {
  const local = { events: [], categories: [{ id: 'p' }], goals: [{ id: 'g1' }] };
  const remote = { events: [], categories: [{ id: 'p' }] };
  const out = mergeShared(['events', 'categories', 'goals'], local, local, remote);
  assert.deepEqual(out.goals, [{ id: 'g1' }]);
});
