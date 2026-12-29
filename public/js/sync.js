// One calendar on every device. The Cadence server keeps the master copy (server/sync.js);
// each device keeps working from localStorage, pushes its changes and pulls everyone else's.
//
// Rules that keep real data safe:
// - A device that has never synced adopts the server's copy (a new iPad's demo data never leaks in).
// - An empty server is seeded only from the computer running it (localhost), or by an explicit
//   "Use this device's data everywhere" in Settings.
// - Two devices editing at once: a three-way merge per item (events, tasks, habits, labels,
//   quotes, check-ins) against the last synced copy, so neither side's change is lost.
import * as store from './store.js';
import { mergeShared as merge3 } from './syncMerge.js';

const META_KEY = 'cadence.sync.v1';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const isServerMachine = () => LOCAL_HOSTS.has(location.hostname);

const S = {
  meta: { rev: 0, base: null, pending: false, lastSync: 0 },
  status: 'off', // off | connecting | synced | syncing | offline | waiting
  pushing: false,
  again: false,
  timer: 0,
  stream: null,
};

function loadMeta() {
  try {
    const m = JSON.parse(localStorage.getItem(META_KEY) || 'null');
    if (m && Number.isInteger(m.rev)) S.meta = { rev: m.rev, base: m.base || null, pending: Boolean(m.pending), lastSync: m.lastSync || 0 };
  } catch {
    /* unavailable storage: sync still works for this session */
  }
}
function saveMeta() {
  try {
    localStorage.setItem(META_KEY, JSON.stringify(S.meta));
  } catch {
    /* ignore */
  }
}
function setStatus(s) {
  if (S.status === s && s !== 'synced') return;
  S.status = s;
  document.dispatchEvent(new CustomEvent('cadence:sync', { detail: syncStatus() }));
}
export const syncStatus = () => ({ status: S.status, lastSync: S.meta.lastSync, pending: S.meta.pending });

async function api(method, body) {
  const res = await fetch('/api/sync', {
    method,
    cache: 'no-store',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

// ---------- pull & push ----------
function adopt(data, rev) {
  store.applyShared(data);
  S.meta = { rev, base: data, pending: false, lastSync: Date.now() };
  saveMeta();
  setStatus('synced');
}

async function pull() {
  if (S.pushing) return;
  let r;
  try {
    r = await api('GET');
  } catch {
    return setStatus('offline');
  }
  if (!r.json.ok) return setStatus('offline');
  const { rev, data } = r.json;
  if (!data) {
    // Nothing shared yet. Only the computer that runs Cadence seeds it.
    if (isServerMachine()) return push();
    return setStatus('waiting');
  }
  if (!S.meta.base) return adopt(data, rev); // first sync on this device: take the shared calendar
  if (rev === S.meta.rev) {
    if (S.meta.pending) return push();
    return setStatus('synced');
  }
  if (S.meta.pending) return push(); // the server will answer 409 with its copy, and we merge
  adopt(data, rev);
}

async function push({ force = false } = {}) {
  if (S.pushing) {
    S.again = true;
    return;
  }
  S.pushing = true;
  setStatus('syncing');
  const data = store.sharedData();
  S.meta.pending = false;
  saveMeta();
  try {
    const r = await api('PUT', { baseRev: S.meta.rev, data, force });
    if (r.status === 200 && r.json.ok) {
      S.meta = { rev: r.json.rev, base: data, pending: S.meta.pending, lastSync: Date.now() };
      saveMeta();
      setStatus('synced');
    } else if (r.status === 409 && r.json.data) {
      // Someone else saved first: fold their changes in, keep ours, and try again.
      const merged = merge3(store.SHARED_KEYS, S.meta.base, data, r.json.data);
      store.applyShared(merged);
      S.meta.rev = r.json.rev;
      S.meta.base = r.json.data;
      S.meta.pending = true;
      saveMeta();
      S.again = true;
    } else {
      S.meta.pending = true;
      saveMeta();
      setStatus('offline');
    }
  } catch {
    S.meta.pending = true;
    saveMeta();
    setStatus('offline');
  } finally {
    S.pushing = false;
    if (S.again) {
      S.again = false;
      schedulePush(50);
    }
  }
}

function schedulePush(ms = 400) {
  clearTimeout(S.timer);
  S.timer = setTimeout(() => push(), ms);
}

function openStream() {
  if (!('EventSource' in window)) return;
  S.stream?.close();
  const es = new EventSource('/api/sync/stream');
  S.stream = es;
  es.addEventListener('rev', (e) => {
    try {
      const { rev } = JSON.parse(e.data);
      if (rev !== S.meta.rev || S.meta.pending) pull();
    } catch {
      /* ignore */
    }
  });
  es.onerror = () => S.status !== 'offline' && S.status !== 'waiting' && setStatus('connecting');
}

/** Replace the shared calendar with this device's data (Settings → Sync). */
export async function useThisDevice() {
  await push({ force: true });
  return S.status === 'synced';
}
/** Fetch now (Settings → Sync now). */
export async function syncNow() {
  if (S.meta.pending) await push();
  else await pull();
}

export function initSync() {
  if (!/^https?:$/.test(location.protocol)) return;
  loadMeta();
  setStatus('connecting');
  store.subscribe((reason) => {
    if (reason === 'settings' || reason === 'activity' || reason === 'sync') return;
    S.meta.pending = true;
    saveMeta();
    // Before the first sync, hold changes: pull() decides whether this device adopts or seeds.
    if (S.meta.base || isServerMachine()) schedulePush();
  });
  pull();
  openStream();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (!S.stream || S.stream.readyState === 2) openStream();
    pull();
  });
  addEventListener('online', () => pull());
  setInterval(() => !document.hidden && pull(), 60_000);
}
