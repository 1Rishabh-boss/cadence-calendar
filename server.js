// @ts-check
import http from 'node:http';
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { brotliCompressSync, gzipSync, constants as zlib } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AssistantError, getConfig, interpret, validateInput } from './server/gemini.js';
import { createSyncStore } from './server/sync.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const MAX_BODY = 8 * 1024 * 1024;
const RATE_LIMIT = { windowMs: 60_000, max: 20 };
// The shared calendar lives here (kept out of git). SYNC_FILE lets tests use a scratch copy.
const SYNC_FILE = process.env.SYNC_FILE || path.join(ROOT, 'data', 'cadence-sync.json');
const sync = createSyncStore(SYNC_FILE);
// Bucket-list photos are files next to the shared calendar (not inside it, so every sync stays small).
const PHOTOS = process.env.PHOTOS_DIR || path.join(path.dirname(SYNC_FILE), 'photos');
const MAX_PHOTO = 3 * 1024 * 1024;
setInterval(() => sync.keepAlive(), 25_000).unref();

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'microphone=(self), camera=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}
const sendJSON = (res, status, obj) =>
  send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });

function readBody(req, { limit = MAX_BODY, raw = false } = {}) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new AssistantError('too_large', 'Request is too large.', 413));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      const buf = Buffer.concat(chunks);
      resolve(raw ? buf : buf.toString('utf8'));
    });
    req.on('error', reject);
  });
}

const buckets = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const b = buckets.get(ip);
  if (!b || now > b.reset) {
    buckets.set(ip, { count: 1, reset: now + RATE_LIMIT.windowMs });
    return false;
  }
  b.count += 1;
  return b.count > RATE_LIMIT.max;
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, b] of buckets) if (now > b.reset) buckets.delete(ip);
}, 60_000).unref();

const isLoopback = (a = '') => a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
// Only same-origin pages may spend the Gemini quota or change the shared calendar.
// Behind a local reverse proxy (Tailscale Serve) the page's host arrives as X-Forwarded-Host.
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const host = new URL(origin).host;
    if (host === req.headers.host) return true;
    const fwd = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
    return Boolean(fwd) && isLoopback(req.socket.remoteAddress) && host === fwd;
  } catch {
    return false;
  }
}

async function handleSync(req, res, pathname) {
  if (pathname === '/api/sync/stream') {
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const { rev } = await sync.get();
    res.write(`retry: 3000\nevent: rev\ndata: ${JSON.stringify({ rev })}\n\n`);
    sync.subscribe(res);
    return;
  }
  if (req.method === 'GET') {
    const doc = await sync.get();
    return sendJSON(res, 200, { ok: true, rev: doc.rev, updatedAt: doc.updatedAt, data: doc.data });
  }
  if (req.method !== 'PUT') return sendJSON(res, 405, { ok: false, error: { code: 'method', message: 'Use GET or PUT.' } });
  if (!sameOrigin(req)) return sendJSON(res, 403, { ok: false, error: { code: 'forbidden', message: 'Cross-origin requests are not allowed.' } });
  if (!String(req.headers['content-type'] || '').includes('application/json')) {
    return sendJSON(res, 415, { ok: false, error: { code: 'content_type', message: 'Send JSON.' } });
  }
  let body;
  try {
    body = JSON.parse(await readBody(req));
  } catch {
    return sendJSON(res, 400, { ok: false, error: { code: 'bad_json', message: 'Request body is not valid JSON.' } });
  }
  const { status, body: out } = await sync.put(Number(body?.baseRev), body?.data, body?.force === true);
  return sendJSON(res, status, out);
}

// ---------- bucket-list photos ----------
// POST a JPEG/PNG/WebP body; it is stored under its content hash and served back with a long cache.
const PHOTO_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const PHOTO_NAME = /^\/api\/photos\/([a-f0-9]{40}\.(?:jpg|png|webp))$/;
function sniffImage(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}
async function handlePhotos(req, res, pathname) {
  if (pathname === '/api/photos') {
    if (req.method !== 'POST') return sendJSON(res, 405, { ok: false, error: { code: 'method', message: 'Use POST.' } });
    if (!sameOrigin(req)) return sendJSON(res, 403, { ok: false, error: { code: 'forbidden', message: 'Cross-origin requests are not allowed.' } });
    let buf;
    try {
      buf = await readBody(req, { limit: MAX_PHOTO, raw: true });
    } catch (err) {
      return sendJSON(res, err?.status || 400, { ok: false, error: { code: 'too_large', message: 'That photo is too large.' } });
    }
    const type = sniffImage(buf);
    if (!type) return sendJSON(res, 415, { ok: false, error: { code: 'not_image', message: 'Send a JPEG, PNG or WebP image.' } });
    const name = createHash('sha1').update(buf).digest('hex') + PHOTO_TYPES[type];
    const file = path.join(PHOTOS, name);
    await mkdir(PHOTOS, { recursive: true });
    const exists = await stat(file).then(() => true, () => false);
    if (!exists) {
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, buf);
      await rename(tmp, file);
    }
    return sendJSON(res, 200, { ok: true, url: `/api/photos/${name}` });
  }
  const m = PHOTO_NAME.exec(pathname);
  if (!m || (req.method !== 'GET' && req.method !== 'HEAD')) return sendJSON(res, 404, { ok: false, error: { code: 'not_found', message: 'Unknown photo.' } });
  let raw;
  try {
    raw = await readFile(path.join(PHOTOS, m[1]));
  } catch {
    return send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
  }
  // The name is the content hash, so the bytes never change.
  send(res, 200, req.method === 'HEAD' ? undefined : raw, { 'Content-Type': TYPES[path.extname(m[1])], 'Content-Length': String(raw.length), 'Cache-Control': 'private, max-age=31536000, immutable' });
}

async function handleAssistant(req, res) {
  if (req.method !== 'POST') return sendJSON(res, 405, { ok: false, error: { code: 'method', message: 'Use POST.' } });
  if (!sameOrigin(req)) return sendJSON(res, 403, { ok: false, error: { code: 'forbidden', message: 'Cross-origin requests are not allowed.' } });
  if (!String(req.headers['content-type'] || '').includes('application/json')) {
    return sendJSON(res, 415, { ok: false, error: { code: 'content_type', message: 'Send JSON.' } });
  }
  if (rateLimited(req.socket.remoteAddress || 'unknown')) {
    return sendJSON(res, 429, { ok: false, error: { code: 'rate_limited', message: 'Too many requests. Wait a minute and try again.' } });
  }
  try {
    const raw = await readBody(req);
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new AssistantError('bad_json', 'Request body is not valid JSON.', 400);
    }
    const input = validateInput(body);
    const { action, model } = await interpret(input);
    sendJSON(res, 200, { ok: true, source: 'gemini', model, action });
  } catch (err) {
    if (err instanceof AssistantError) {
      return sendJSON(res, err.status, { ok: false, error: { code: err.code, message: err.message } });
    }
    console.error('[assistant] unexpected error:', err?.message);
    sendJSON(res, 500, { ok: false, error: { code: 'internal', message: 'Something went wrong on the server.' } });
  }
}

// Static files are read, hashed and compressed once, then served from memory.
// The entry is refreshed when the file's modification time changes, so edits show up on reload.
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.svg', '.webmanifest']);
const fileCache = new Map();
async function loadFile(file) {
  const { mtimeMs, size } = await stat(file);
  const hit = fileCache.get(file);
  if (hit && hit.mtimeMs === mtimeMs && hit.size === size) return hit;
  const raw = await readFile(file);
  const ext = path.extname(file).toLowerCase();
  const entry = {
    mtimeMs,
    size,
    raw,
    type: TYPES[ext] || 'application/octet-stream',
    etag: `"${createHash('sha1').update(raw).digest('base64url').slice(0, 20)}"`,
    br: null,
    gzip: null,
  };
  if (COMPRESSIBLE.has(ext) && raw.length > 1024) {
    entry.br = brotliCompressSync(raw, { params: { [zlib.BROTLI_PARAM_QUALITY]: 11, [zlib.BROTLI_PARAM_SIZE_HINT]: raw.length } });
    entry.gzip = gzipSync(raw, { level: 9 });
  }
  fileCache.set(file, entry);
  return entry;
}

function sendFile(req, res, entry) {
  const headers = { 'Content-Type': entry.type, 'Cache-Control': 'no-cache', ETag: entry.etag, Vary: 'Accept-Encoding' };
  if (req.headers['if-none-match'] === entry.etag) return send(res, 304, undefined, headers);
  const accept = String(req.headers['accept-encoding'] || '');
  let body = entry.raw;
  if (entry.br && /\bbr\b/.test(accept)) [body, headers['Content-Encoding']] = [entry.br, 'br'];
  else if (entry.gzip && /\bgzip\b/.test(accept)) [body, headers['Content-Encoding']] = [entry.gzip, 'gzip'];
  headers['Content-Length'] = String(body.length);
  send(res, 200, req.method === 'HEAD' ? undefined : body, headers);
}

async function serveStatic(req, res, pathname) {
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    return send(res, 400, 'Bad request');
  }
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (file !== PUBLIC && !file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Forbidden');
  try {
    sendFile(req, res, await loadFile(file));
  } catch {
    // Unknown paths without an extension are app routes: serve the app shell.
    if (!path.extname(rel)) return sendFile(req, res, await loadFile(path.join(PUBLIC, 'index.html')));
    send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname === '/api/health') {
      const cfg = getConfig();
      return sendJSON(res, 200, { ok: true, gemini: Boolean(cfg.apiKey), model: cfg.apiKey ? cfg.model : null });
    }
    if (pathname === '/api/assistant') return handleAssistant(req, res);
    if (pathname === '/api/sync' || pathname === '/api/sync/stream') return handleSync(req, res, pathname);
    if (pathname === '/api/photos' || pathname.startsWith('/api/photos/')) return handlePhotos(req, res, pathname);
    if (pathname.startsWith('/api/')) return sendJSON(res, 404, { ok: false, error: { code: 'not_found', message: 'Unknown endpoint.' } });
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
    await serveStatic(req, res, pathname);
  } catch (err) {
    console.error('[server]', err?.message);
    if (!res.headersSent) send(res, 500, 'Internal error');
  }
});

/** Compress every static file up front so the first visitor doesn't wait for it. */
async function warmCache(dir = PUBLIC) {
  for (const d of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, d.name);
    if (d.isDirectory()) await warmCache(full);
    else await loadFile(full).catch(() => {});
  }
}

server.listen(PORT, HOST, () => {
  warmCache().catch((err) => console.warn('[server] cache warm-up skipped:', err?.message));
  const cfg = getConfig();
  console.log(`Cadence running at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log(cfg.apiKey ? `Gemini: enabled (${cfg.model})` : 'Gemini: not configured — the assistant will use the on-device parser. Set GEMINI_API_KEY in .env.');
});
