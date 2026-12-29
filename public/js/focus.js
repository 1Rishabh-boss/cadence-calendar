// @ts-check
// Focus tab: a big flip-card clock, plus a focus timer that flips down the minutes.
// State lives in its own localStorage key on this device only (it is not synced).
import { ui } from './context.js';
import { icon, toast } from './ui.js';
import { dotBar, dotNumber } from './dotmatrix.js';

const KEY = 'cadence.focus.v1';
const PRESETS = [15, 25, 45, 60];
const mqReduce = window.matchMedia('(prefers-reduced-motion: reduce)');
const defaultH24 = (() => {
  try {
    const hc = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hourCycle;
    return hc === 'h23' || hc === 'h24';
  } catch {
    return false;
  }
})();

/** @type {{style:'flip'|'led', mode:'clock'|'timer', h24:boolean, seconds:boolean, len:number, endAt:number|null, left:number|null, day:string, done:number}} */
const F = load();
let tickTimer = 0;
let wakeLock = /** @type {any} */ (null);
let idleTimer = 0;
let customOpen = false;

function load() {
  const base = { style: 'flip', mode: 'clock', h24: defaultH24, seconds: false, len: 25, endAt: null, left: null, day: '', done: 0 };
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { ...base, ...s, mode: s.mode === 'timer' ? 'timer' : 'clock', style: s.style === 'led' ? 'led' : 'flip', len: clampLen(s.len ?? 25) };
  } catch {
    return /** @type {any} */ (base);
  }
}
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(F));
  } catch {
    /* storage blocked: the clock still works */
  }
  announceState();
}
/** Lets Blip look focused while a session runs, and cheer when one finishes. */
function announceState(finished = false) {
  document.dispatchEvent(new CustomEvent('cadence:focus', { detail: { running: running(), finished, minutes: F.len } }));
}
function clampLen(n) {
  return Math.min(180, Math.max(1, Math.round(Number(n) || 25)));
}
const pad = (n) => String(n).padStart(2, '0');
const localDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const sessionsToday = () => (F.day === localDay() ? F.done : 0);

/** Milliseconds left on the timer (full length when it hasn't started). */
function remaining() {
  if (F.endAt) return Math.max(0, F.endAt - Date.now());
  if (F.left != null) return F.left;
  return F.len * 60000;
}
const running = () => Boolean(F.endAt);

// ---------- what the cards show ----------
function faces() {
  if (F.mode === 'timer') {
    const s = Math.ceil(remaining() / 1000);
    const m = Math.floor(s / 60);
    return { a: pad(m), b: pad(s % 60), c: null, tag: running() ? 'FOCUS' : F.left != null ? 'PAUSED' : 'READY' };
  }
  const d = new Date();
  const h = d.getHours();
  return {
    a: F.h24 ? pad(h) : String(h % 12 || 12),
    b: pad(d.getMinutes()),
    c: F.seconds ? pad(d.getSeconds()) : null,
    tag: F.h24 ? '' : h < 12 ? 'AM' : 'PM',
  };
}
function spoken() {
  if (F.mode === 'timer') {
    const m = Math.ceil(remaining() / 60000);
    return `${m} minute${m === 1 ? '' : 's'} left${running() ? '' : ', paused'}`;
  }
  return new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: !F.h24 });
}

// ---------- flip card ----------
const card = (unit) =>
  `<div class="flip" data-unit="${unit}"><div class="fl-top"><span></span></div><div class="fl-bot"><span></span></div></div>`;

/** Show `val` on a card, flipping from the old value unless motion is reduced. */
function setFlip(el, val) {
  if (!el || el.dataset.val === val) return;
  el.classList.toggle('is-wide', val.length > 2);
  const old = el.dataset.val;
  el.dataset.val = val;
  const top = el.querySelector('.fl-top span');
  const bot = el.querySelector('.fl-bot span');
  el.querySelectorAll('.fl-ft, .fl-fb').forEach((n) => n.remove());
  if (old === undefined || mqReduce.matches || document.hidden) {
    top.textContent = val;
    bot.textContent = val;
    return;
  }
  top.textContent = val;
  bot.textContent = old;
  const ft = document.createElement('div');
  ft.className = 'fl-ft';
  ft.innerHTML = `<span>${old}</span>`;
  const fb = document.createElement('div');
  fb.className = 'fl-fb';
  fb.innerHTML = `<span>${val}</span>`;
  el.append(ft, fb);
  fb.addEventListener(
    'animationend',
    () => {
      bot.textContent = val;
      ft.remove();
      fb.remove();
    },
    { once: true },
  );
}

// ---------- render ----------
export function renderFocus(main) {
  let root = main.querySelector('#focusView');
  if (!root) {
    main.innerHTML = `<section class="focus" id="focusView" aria-labelledby="fcTitle">
      <h2 id="fcTitle" class="sr-only">Focus</h2>
      <div class="fc-bar">
        <div class="seg" role="group" aria-label="Focus mode">
          <button type="button" data-fc-mode="clock">${icon('clock')}Clock</button>
          <button type="button" data-fc-mode="timer">${icon('focus')}Timer</button>
        </div>
        <div class="fc-opts"></div>
      </div>
      <div class="fc-stage" id="fcStage">
        <div class="fc-clock" role="timer" aria-live="off">
          <div class="fc-unit">${card('a')}<span class="fc-tag" aria-hidden="true"></span></div>
          <div class="fc-unit">${card('b')}</div>
          <div class="fc-unit fc-sec">${card('c')}</div>
          <div class="fc-led" aria-hidden="true"><span class="fc-led-tag"></span><div class="fc-led-digits"></div><div class="fc-led-bar"></div></div>
        </div>
        <p class="fc-sub" aria-hidden="true"></p>
        <button type="button" class="fc-exit" data-fc="exit" aria-label="Exit full screen">${icon('x')}</button>
      </div>
      <div class="fc-controls"></div>
    </section>`;
    root = main.querySelector('#focusView');
  }
  paintChrome(root);
  paint(root);
}

/** Buttons and labels: rebuilt only when the mode or timer state changes. */
function paintChrome(root) {
  const sig = `${F.style}|${customOpen}|${F.mode}|${F.h24}|${F.seconds}|${F.len}|${running()}|${F.left != null}|${sessionsToday()}`;
  if (root.dataset.sig === sig) return;
  const hadFocus = /** @type {HTMLElement|null} */ (root.contains(document.activeElement) ? document.activeElement : null);
  const keep = hadFocus?.dataset.fc || hadFocus?.dataset.fcMode || hadFocus?.dataset.fcLen || hadFocus?.dataset.fcStyle;
  root.dataset.sig = sig;
  root.classList.toggle('is-timer', F.mode === 'timer');
  root.classList.toggle('is-led', F.style === 'led');
  root.querySelectorAll('[data-fc-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.fcMode === F.mode)));
  const style = `<div class="seg" role="group" aria-label="Clock style">
      <button type="button" data-fc-style="flip" aria-pressed="${F.style === 'flip'}">Flip</button>
      <button type="button" data-fc-style="led" aria-pressed="${F.style === 'led'}">LED</button>
    </div>`;
  const full = `${style}<button type="button" class="btn btn-outline" data-fc="full">${icon('expand')}Full screen</button>`;
  root.querySelector('.fc-opts').innerHTML =
    F.mode === 'clock'
      ? `<div class="seg" role="group" aria-label="Clock options">
          <button type="button" data-fc="h24" aria-pressed="${F.h24}">24-hour</button>
          <button type="button" data-fc="seconds" aria-pressed="${F.seconds}">Seconds</button>
        </div>${full}`
      : full;
  const started = running() || F.left != null;
  const n = sessionsToday();
  root.querySelector('.fc-controls').innerHTML =
    F.mode === 'timer'
      ? `<div class="seg fc-presets" role="group" aria-label="Session length">
          ${PRESETS.map((m) => `<button type="button" data-fc-len="${m}" aria-pressed="${F.len === m}" ${started ? 'disabled' : ''}>${m} min</button>`).join('')}
          <button type="button" data-fc="custom" aria-pressed="${!PRESETS.includes(F.len)}" ${started ? 'disabled' : ''}>Custom</button>
        </div>
        <form class="fc-custom" data-fc-form ${PRESETS.includes(F.len) && !customOpen ? 'hidden' : ''}>
          <label for="fcCustom">Minutes</label>
          <input id="fcCustom" type="number" inputmode="numeric" min="1" max="180" step="1" value="${F.len}" ${started ? 'disabled' : ''} aria-describedby="fcCustomHint">
          <button type="submit" class="btn btn-outline" ${started ? 'disabled' : ''}>Set</button>
          <span id="fcCustomHint" class="fc-hint">1 to 180</span>
        </form>
        <div class="fc-actions">
          <button type="button" class="btn btn-primary" data-fc="toggle">${icon(running() ? 'pause' : 'play')}${running() ? 'Pause' : started ? 'Resume' : 'Start focus'}</button>
          <button type="button" class="btn btn-outline" data-fc="reset" ${started ? '' : 'disabled'}>Reset</button>
        </div>
        <p class="fc-count">${n ? `${n} focus session${n === 1 ? '' : 's'} finished today` : 'No focus sessions yet today'}</p>`
      : '';
  if (keep) {
    const sel = hadFocus.dataset.fc
      ? `[data-fc="${keep}"]`
      : hadFocus.dataset.fcMode
        ? `[data-fc-mode="${keep}"]`
        : hadFocus.dataset.fcStyle
          ? `[data-fc-style="${keep}"]`
          : `[data-fc-len="${keep}"]`;
    /** @type {HTMLElement|null} */ (root.querySelector(sel))?.focus({ preventScroll: true });
  }
}

/** The cards themselves: cheap, runs every tick. */
function paint(root) {
  const f = faces();
  if (F.style === 'led') paintLed(root, f);
  else paintFlip(root, f);
  const sub =
    F.mode === 'timer'
      ? `${F.len} minute focus`
      : new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
  const subEl = root.querySelector('.fc-sub');
  if (subEl.textContent !== sub) subEl.textContent = sub;
  const label = spoken();
  const clock = root.querySelector('.fc-clock');
  if (clock.getAttribute('aria-label') !== label) clock.setAttribute('aria-label', label);
}

/** LED style: one dot-matrix readout; the timer adds a row of dots that fills as time passes. */
function paintLed(root, f) {
  const text = [f.a, f.b, f.c].filter(Boolean).join(':');
  const box = root.querySelector('.fc-led-digits');
  if (box.dataset.val !== text) {
    box.dataset.val = text;
    box.innerHTML = dotNumber(text, '', 'fc-dm');
  }
  root.querySelector('.fc-led-tag').textContent = f.tag;
  const bar = root.querySelector('.fc-led-bar');
  const pct = F.mode === 'timer' ? 1 - remaining() / (F.len * 60000) : null;
  const html = pct == null ? '' : dotBar(pct, { dots: 30 });
  if (bar.innerHTML !== html) bar.innerHTML = html;
  root.querySelector('.fc-clock').classList.remove('has-sec');
}

function paintFlip(root, f) {
  setFlip(root.querySelector('[data-unit="a"]'), f.a);
  setFlip(root.querySelector('[data-unit="b"]'), f.b);
  const sec = root.querySelector('.fc-sec');
  sec.hidden = !f.c;
  root.querySelector('.fc-clock').classList.toggle('has-sec', Boolean(f.c));
  if (f.c) setFlip(root.querySelector('[data-unit="c"]'), f.c);
  root.querySelector('.fc-tag').textContent = f.tag;
}

// ---------- timer ----------
function startPause() {
  if (running()) {
    F.left = remaining();
    F.endAt = null;
  } else {
    F.endAt = Date.now() + remaining();
    F.left = null;
  }
  save();
}
function reset() {
  F.endAt = null;
  F.left = null;
  save();
}
function finish() {
  F.endAt = null;
  F.left = null;
  const today = localDay();
  F.done = (F.day === today ? F.done : 0) + 1;
  F.day = today;
  save();
  announceState(true);
  chime();
  toast(`Focus session done: ${F.len} minutes. Take a break.`, { type: 'success', timeout: 8000 });
  try {
    if ('Notification' in window && Notification.permission === 'granted' && document.hidden) new Notification('Focus session done', { body: `${F.len} minutes. Take a break.` });
  } catch {
    /* notifications unavailable */
  }
}
function chime() {
  try {
    const Ctx = window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
    const ac = new Ctx();
    [0, 0.22, 0.44].forEach((t, i) => {
      const o = ac.createOscillator();
      const g = ac.createGain();
      o.frequency.value = [660, 880, 990][i];
      g.gain.setValueAtTime(0.0001, ac.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.2, ac.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + t + 0.35);
      o.connect(g).connect(ac.destination);
      o.start(ac.currentTime + t);
      o.stop(ac.currentTime + t + 0.4);
    });
    setTimeout(() => ac.close(), 1200);
  } catch {
    /* audio blocked */
  }
}

function tick() {
  if (F.endAt && Date.now() >= F.endAt) finish();
  const root = document.getElementById('focusView');
  if (root && ui.tab === 'focus') {
    paintChrome(root);
    paint(root);
  }
  clearTimeout(tickTimer);
  tickTimer = window.setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
}

// ---------- full screen ----------
async function enterFull() {
  const stage = document.getElementById('fcStage');
  if (!stage) return;
  document.body.classList.add('fc-immersive');
  const req = stage.requestFullscreen || /** @type {any} */ (stage).webkitRequestFullscreen;
  try {
    await req?.call(stage);
  } catch {
    /* the immersive overlay still covers the app */
  }
  try {
    wakeLock = await /** @type {any} */ (navigator).wakeLock?.request('screen');
  } catch {
    wakeLock = null;
  }
  poke();
  /** @type {HTMLElement|null} */ (stage.querySelector('.fc-exit'))?.focus({ preventScroll: true });
}
function exitFull() {
  if (!document.body.classList.contains('fc-immersive')) return;
  document.body.classList.remove('fc-immersive', 'fc-idle');
  const d = /** @type {any} */ (document);
  if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen)?.call(d).catch?.(() => {});
  wakeLock?.release?.().catch?.(() => {});
  wakeLock = null;
  /** @type {HTMLElement|null} */ (document.querySelector('[data-fc="full"]'))?.focus({ preventScroll: true });
}
/** Show the exit button and pointer for a moment after any movement. */
function poke() {
  document.body.classList.remove('fc-idle');
  clearTimeout(idleTimer);
  idleTimer = window.setTimeout(() => document.body.classList.add('fc-idle'), 2500);
}

export function initFocus() {
  setTimeout(() => announceState(), 0); // a session may still be running from before a reload
  document.addEventListener('click', (e) => {
    const t = /** @type {HTMLElement} */ (e.target);
    if (!t.closest?.('#focusView')) return;
    const mode = t.closest('[data-fc-mode]');
    const len = t.closest('[data-fc-len]');
    const styleBtn = /** @type {HTMLElement|null} */ (t.closest('[data-fc-style]'));
    const act = /** @type {HTMLElement|null} */ (t.closest('[data-fc]'))?.dataset.fc;
    if (styleBtn) F.style = styleBtn.dataset.fcStyle === 'led' ? 'led' : 'flip';
    else if (mode) F.mode = /** @type {HTMLElement} */ (mode).dataset.fcMode === 'timer' ? 'timer' : 'clock';
    else if (len && !running() && F.left == null) {
      F.len = clampLen(/** @type {HTMLElement} */ (len).dataset.fcLen);
      customOpen = false;
    } else if (act === 'custom') {
      customOpen = true;
      tick();
      const inp = /** @type {HTMLInputElement|null} */ (document.getElementById('fcCustom'));
      inp?.focus();
      inp?.select();
      return;
    }
    else if (act === 'h24') F.h24 = !F.h24;
    else if (act === 'seconds') F.seconds = !F.seconds;
    else if (act === 'toggle') startPause();
    else if (act === 'reset') reset();
    else if (act === 'full') return void enterFull();
    else if (act === 'exit') return exitFull();
    else if (document.body.classList.contains('fc-immersive')) return poke();
    else return;
    save();
    tick();
  });
  const setCustom = (e) => {
    const form = /** @type {HTMLElement} */ (e.target).closest?.('[data-fc-form]');
    if (!form) return;
    if (e.type === 'submit') e.preventDefault();
    const inp = /** @type {HTMLInputElement} */ (form.querySelector('input'));
    if (running() || F.left != null || inp.value === '') return;
    F.len = clampLen(inp.value);
    inp.value = String(F.len);
    save();
    tick();
    if (e.type === 'submit') toast(`Timer set to ${F.len} minute${F.len === 1 ? '' : 's'}.`, { type: 'success', timeout: 2500 });
  };
  document.addEventListener('submit', setCustom);
  document.addEventListener('change', setCustom);
  document.addEventListener('keydown', (e) => {
    if (!document.body.classList.contains('fc-immersive')) return;
    poke();
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      exitFull();
    } else if (e.key === ' ' && F.mode === 'timer' && !/** @type {HTMLElement} */ (e.target).closest?.('button')) {
      e.preventDefault();
      startPause();
      tick();
    }
  }, true);
  document.addEventListener('pointermove', () => document.body.classList.contains('fc-immersive') && poke());
  const onFsChange = () => {
    const d = /** @type {any} */ (document);
    if (!d.fullscreenElement && !d.webkitFullscreenElement) exitFull();
  };
  document.addEventListener('fullscreenchange', onFsChange);
  document.addEventListener('webkitfullscreenchange', onFsChange);
  document.addEventListener('visibilitychange', async () => {
    if (!document.hidden && document.body.classList.contains('fc-immersive') && !wakeLock) {
      try {
        wakeLock = await /** @type {any} */ (navigator).wakeLock?.request('screen');
      } catch {
        /* not supported */
      }
    }
  });
  tick();
}

/** Leaving the Focus tab closes full screen. */
export function leaveFocus() {
  exitFull();
}
