// @ts-check
// One shared calendar for every device: the server keeps the master copy in a JSON file.
// Clients send their whole shared state with the revision they started from (optimistic
// concurrency). A stale revision gets 409 plus the current copy; the client merges and retries.
// Changes are announced to open pages over Server-Sent Events.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** The parts of the app state that are shared. Settings, filters and the activity log stay per device. */
export const SHARED_KEYS = ['events', 'tasks', 'habits', 'categories', 'quotes', 'checkins', 'goals', 'goalTasks', 'reviews', 'bucket', 'memory', 'todos', 'todoReviews'];

/** @typedef {{ rev: number, updatedAt: number, data: Record<string, unknown> | null }} SyncDoc */

/**
 * @param {string} file where the shared copy is stored
 */
export function createSyncStore(file) {
  /** @type {SyncDoc} */
  let doc = { rev: 0, updatedAt: 0, data: null };
  let loaded = false;
  /** @type {Set<import('node:http').ServerResponse>} */
  const clients = new Set();
  let writing = Promise.resolve();

  async function load() {
    if (loaded) return;
    loaded = true;
    try {
      const d = JSON.parse(await readFile(file, 'utf8'));
      if (d && Number.isInteger(d.rev) && d.data && typeof d.data === 'object') doc = d;
    } catch {
      /* no file yet (or unreadable): start empty and let the first device seed it */
    }
  }

  async function persist() {
    const snapshot = JSON.stringify(doc);
    writing = writing.then(async () => {
      await mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      await writeFile(tmp, snapshot);
      await rename(tmp, file); // atomic replace: a crash never leaves half a file
    });
    return writing;
  }

  /**
   * @param {unknown} data
   * @param {Record<string, unknown> | null} [prev] the current copy: a section the client left out (an older app
   *   version that doesn't know it yet) is kept from here instead of being wiped
   */
  function validate(data, prev = null) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    /** @type {Record<string, unknown>} */
    const out = {};
    const d = /** @type {Record<string, unknown>} */ (data);
    // The core sections must come from the client itself; only newer optional ones may be carried over.
    if (!Array.isArray(d.events) || !Array.isArray(d.categories)) return null;
    for (const k of SHARED_KEYS) {
      const v = d[k];
      if (v === undefined && prev && prev[k] !== undefined) {
        out[k] = prev[k];
        continue;
      }
      if (k === 'checkins') {
        if (v && typeof v === 'object' && !Array.isArray(v)) out[k] = v;
        else out[k] = {};
      } else if (Array.isArray(v)) out[k] = v;
      else out[k] = [];
    }
    if (!Array.isArray(out.events) || !Array.isArray(out.categories) || !(/** @type {unknown[]} */ (out.categories)).length) return null;
    return out;
  }

  function broadcast() {
    const msg = `event: rev\ndata: ${JSON.stringify({ rev: doc.rev })}\n\n`;
    for (const res of clients) res.write(msg);
  }

  return {
    async get() {
      await load();
      return doc;
    },
    /**
     * @param {number} baseRev revision the client started from
     * @param {unknown} data the client's shared state
     * @param {boolean} force replace whatever is there (explicit "use this device's data")
     */
    async put(baseRev, data, force = false) {
      await load();
      const clean = validate(data, doc.data);
      if (!clean) return { status: 400, body: { ok: false, error: { code: 'bad_data', message: 'That is not Cadence data.' } } };
      if (!force && baseRev !== doc.rev) return { status: 409, body: { ok: false, conflict: true, rev: doc.rev, data: doc.data } };
      doc = { rev: doc.rev + 1, updatedAt: Date.now(), data: clean };
      await persist();
      broadcast();
      return { status: 200, body: { ok: true, rev: doc.rev } };
    },
    /** @param {import('node:http').ServerResponse} res */
    subscribe(res) {
      clients.add(res);
      res.on('close', () => clients.delete(res));
    },
    keepAlive() {
      for (const res of clients) res.write(': ping\n\n');
    },
  };
}
