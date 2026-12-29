// @ts-check
// Small, short animations: a checkmark burst when something is completed, count-up numbers on the
// Progress stat cards, and the settle-bounce of a dropped event. Transform/opacity only; under
// prefers-reduced-motion the burst becomes a plain fade, and numbers and drops don't move.
import { dotNumber } from './dotmatrix.js';

const mqReduce = matchMedia('(prefers-reduced-motion: reduce)');
const reduced = () => mqReduce.matches;

// ---------- checkmark burst ----------
/** A ring and a few particles bursting from the centre of `el`, in its colour. Drawn above the page, so redraws don't cut it short. */
export function burstAt(el) {
  if (!el?.isConnected) return;
  const r = el.getBoundingClientRect();
  if (!r.width) return;
  const cs = getComputedStyle(el);
  const color = cs.getPropertyValue('--hc').trim() || cs.getPropertyValue('--c').trim() || getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  const b = document.createElement('div');
  b.className = `fx-burst ${reduced() ? 'is-reduced' : ''}`;
  b.setAttribute('aria-hidden', 'true');
  b.style.left = `${r.left + r.width / 2}px`;
  b.style.top = `${r.top + r.height / 2}px`;
  b.style.setProperty('--fx-c', color);
  b.style.setProperty('--fx-r', `${Math.max(r.width, r.height) / 2}px`);
  b.innerHTML = `<i class="fx-ring"></i>${[...Array(8)].map((_, i) => `<i class="fx-p" style="--a:${i * 45 + 22}deg"></i>`).join('')}`;
  document.body.append(b);
  setTimeout(() => b.remove(), 700);
}

/** After the next redraw, pop the checkmark in on the element matching `sel` (the old one is gone by then). */
function popLater(sel) {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const n = document.querySelector(sel);
      if (!n || reduced()) return;
      n.classList.remove('fx-pop');
      void (/** @type {HTMLElement} */ (n).offsetWidth);
      n.classList.add('fx-pop');
      n.addEventListener('animationend', () => n.classList.remove('fx-pop'), { once: true });
    }),
  );
}

const CHECKS = '[data-hb-toggle], [data-habit-check], [data-goal-check]';
export function initFx() {
  // Capture phase: measure the button before the click handler redraws it.
  document.addEventListener(
    'click',
    (e) => {
      const b = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest?.(CHECKS));
      if (!b || /** @type {HTMLButtonElement} */ (b).disabled) return;
      const completing = b.getAttribute('aria-pressed') !== 'true' && !b.classList.contains('is-on');
      if (!completing) return;
      burstAt(b);
      const d = b.dataset;
      const sel = d.hbToggle
        ? `[data-hb-toggle="${CSS.escape(d.hbToggle)}"][data-date="${CSS.escape(d.date || '')}"]`
        : d.habitCheck
          ? `[data-habit-check="${CSS.escape(d.habitCheck)}"][data-date="${CSS.escape(d.date || '')}"]`
          : `[data-goal-check="${CSS.escape(d.goalCheck || '')}"]`;
      popLater(sel);
    },
    true,
  );
  document.addEventListener(
    'change',
    (e) => {
      const t = /** @type {HTMLInputElement} */ (e.target);
      if (t.matches?.('[data-task-action="toggle"]') && t.checked) burstAt(t);
    },
    true,
  );
}

// ---------- count-up numbers ----------
const shown = new Map(); // count key -> last value shown
const FMT = {
  pct: (v) => `${Math.round(v)}%`,
  int: (v) => Math.round(v).toLocaleString('en-US'),
  h: (v) => (Math.round(v * 10) / 10).toFixed(Math.round(v * 10) % 10 ? 1 : 0),
};
const ease = (t) => 1 - (1 - t) ** 3;

/**
 * Animate every `[data-count-key]` under `root` from the value last shown (0 the first time) to `data-count-to`.
 * Dot-matrix numbers (data-count-dot) are redrawn as SVG each frame; others just change their text.
 * At the end the element gets its exact original markup back.
 */
export function runCountUps(root) {
  if (!root) return;
  root.querySelectorAll('[data-count-key]').forEach((node) => {
    const el = /** @type {HTMLElement} */ (node);
    const d = el.dataset;
    const to = Number(d.countTo);
    if (!Number.isFinite(to) || el.dataset.counting) return;
    const key = d.countKey || '';
    const from = shown.has(key) ? shown.get(key) : 0;
    shown.set(key, to);
    if (from === to || reduced()) return;
    const fmt = FMT[d.countFmt || 'int'] || FMT.int;
    const final = el.innerHTML;
    const draw = (v) => {
      if (d.countDot != null) el.innerHTML = dotNumber(fmt(v), d.countLabel || '', d.countDot);
      else el.textContent = fmt(v);
    };
    const dur = Math.min(600, 260 + Math.abs(to - from) * 6);
    const t0 = performance.now();
    el.dataset.counting = '1';
    const frame = (now) => {
      if (!el.isConnected) return;
      const t = Math.min(1, (now - t0) / dur);
      if (t < 1) {
        draw(from + (to - from) * ease(t));
        requestAnimationFrame(frame);
      } else {
        el.innerHTML = final;
        delete el.dataset.counting;
      }
    };
    draw(from);
    requestAnimationFrame(frame);
  });
}

// ---------- drop bounce ----------
let landing = null;
/** Remember which occurrence was just dropped, so the next calendar render can settle it with a bounce. */
export function markLanding(key) {
  landing = key || null;
}
export function applyLanding(root) {
  if (!landing) return;
  const key = landing;
  landing = null;
  if (reduced()) return;
  const el = root.querySelector(`[data-key="${CSS.escape(key)}"]`);
  if (!el) return;
  el.classList.add('fx-land');
  el.addEventListener('animationend', () => el.classList.remove('fx-land'), { once: true });
}
