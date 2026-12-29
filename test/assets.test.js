// Guards the hand-maintained module preload list in index.html.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../public/', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

/** Every module reachable from app.js through static imports. */
function reachable(entry) {
  const seen = new Set();
  const visit = (name) => {
    if (seen.has(name)) return;
    seen.add(name);
    for (const [, dep] of read(`js/${name}`).matchAll(/^import[^'"]*['"]\.\/([\w-]+\.js)['"]/gm)) visit(dep);
  };
  visit(entry);
  seen.delete(entry);
  return [...seen].sort();
}

test('index.html preloads exactly the modules app.js imports', () => {
  const html = read('index.html');
  const preloaded = [...html.matchAll(/<link rel="modulepreload" href="\/js\/([\w-]+\.js)">/g)].map((m) => m[1]).sort();
  assert.deepEqual(preloaded, reachable('app.js'));
});
