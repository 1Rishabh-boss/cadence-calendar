// @ts-check
// Three-way merge for sync (pure, no DOM): what this device changed since the last sync wins;
// everything else follows the server. Used when two devices save at the same time.
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Merge lists of {id} items: local changes since base win, everything else follows remote. */
export function mergeList(base = [], local = [], remote = []) {
  const B = new Map(base.map((x) => [x.id, x]));
  const L = new Map(local.map((x) => [x.id, x]));
  const R = new Map(remote.map((x) => [x.id, x]));
  const pick = (id) => {
    const changedHere = B.has(id) ? !L.has(id) || !same(L.get(id), B.get(id)) : L.has(id);
    return changedHere ? L.get(id) : R.get(id); // undefined = deleted
  };
  const out = [];
  const seen = new Set();
  for (const x of local) {
    seen.add(x.id);
    const v = pick(x.id);
    if (v) out.push(v);
  }
  for (const x of remote) {
    if (seen.has(x.id)) continue;
    seen.add(x.id);
    const v = pick(x.id);
    if (v) out.push(v);
  }
  return out;
}
/** Check-ins are {habitId: {date: 1}}: merge per habit-day. */
export function mergeCheckins(base = {}, local = {}, remote = {}) {
  const flat = (o) => new Set(Object.entries(o || {}).flatMap(([h, days]) => Object.keys(days || {}).map((d) => `${h}|${d}`)));
  const b = flat(base);
  const l = flat(local);
  const r = flat(remote);
  const out = {};
  for (const k of new Set([...b, ...l, ...r])) {
    // Was there before: kept unless either side removed it. New: kept if either side added it.
    const keep = b.has(k) ? l.has(k) && r.has(k) : l.has(k) || r.has(k);
    if (!keep) continue;
    const [h, d] = k.split('|');
    (out[h] ||= {})[d] = 1;
  }
  return out;
}
export function mergeShared(keys, base, local, remote) {
  const b = base || {};
  const out = {};
  for (const k of keys) {
    // A copy from an older server or device that doesn't know this section yet: keep ours.
    if (remote[k] === undefined) {
      out[k] = local[k] ?? (k === 'checkins' ? {} : []);
      continue;
    }
    out[k] = k === 'checkins' ? mergeCheckins(b[k], local[k], remote[k]) : mergeList(b[k], local[k], remote[k]);
  }
  if (!out.categories.length) out.categories = local.categories;
  return out;
}

