// Blip: a small companion on the Calendar and Habits tabs, and a quick way to give commands.
// Click it (or press B) to tell it what to do: it uses the same assistant (Gemini or on-device) and the same
// confirmations, without opening the assistant panel. It cheers check-ins, thinks while the assistant works,
// naps when idle, and keeps out of the way: it wanders rarely (only on the Habits tab), never talks unprompted
// except to cheer, stands still under reduced motion, and can be turned off in Settings.
import * as store from './store.js';
import { ui } from './context.js';
import { todayISO } from './date.js';
import { getStats } from './habits.js';
import { esc, icon, modalOpen } from './ui.js';
import { chatAction, openAssistant, send, toggleVoice } from './assistant.js';
import { outfitFor } from './blipOutfits.js';

const mqReduce = matchMedia('(prefers-reduced-motion: reduce)');
const mqFine = matchMedia('(hover: hover) and (pointer: fine)');
const SIZE = () => (ui.mobile ? 52 : 64);

const B = {
  el: null, bubble: null, shown: false,
  mode: 'roam',
  x: 0, y: 0, placed: false,
  mood: '', moodTimer: 0, bubbleTimer: 0, wanderTimer: 0, idleTimer: 0, saveTimer: 0, lastWake: 0,
  drag: null, thinking: false, frame: 0, pointer: null,
  chat: null, chatOpen: false, waiting: false,
  outfit: null, focusing: false,
};

const CHIPS = {
  calendar: [['What’s on today?', 'send'], ['Add a task to ', 'fill'], ['Schedule ', 'fill'], ['Add a daily habit to ', 'fill']],
  habits: [['Mark ', 'fill', 'Mark … done'], ['Add a task to ', 'fill'], ['Show my weakest habit this month', 'send'], ['Add a daily habit to ', 'fill']],
};

// Faces: the eyes/mouth parts below are shown or hidden per expression (data-expr) in CSS.
// Outfits (blipOutfits.js) fill the skin slot (on the body, clipped to it) and the front slot.
const SVG = `<svg class="blip-svg" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
  <defs><clipPath id="blipBodyClip"><rect x="9" y="13" width="46" height="39" rx="16"/></clipPath></defs>
  <g class="blip-rig">
    <path class="blip-antenna" d="M32 13V6"/><circle class="blip-led" cx="32" cy="5" r="2.6"/>
    <rect class="blip-foot" x="18" y="51" width="10" height="5" rx="2.5"/><rect class="blip-foot" x="36" y="51" width="10" height="5" rx="2.5"/>
    <rect class="blip-body" x="9" y="13" width="46" height="39" rx="16"/>
    <g class="blip-skin" clip-path="url(#blipBodyClip)"></g>
    <rect class="blip-body-line" x="9" y="13" width="46" height="39" rx="16"/>
    <g class="blip-eyes">
      <circle class="blip-sclera" cx="24" cy="30" r="6.5"/><circle class="blip-sclera blip-sclera-r" cx="40" cy="30" r="6.5"/>
      <circle class="blip-pupil" data-eye="0" cx="24" cy="30" r="3"/><circle class="blip-pupil blip-pupil-r" data-eye="1" cx="40" cy="30" r="3"/>
      <circle class="blip-glint" cx="25.4" cy="28.4" r="1"/><circle class="blip-glint blip-glint-r" cx="41.4" cy="28.4" r="1"/>
    </g>
    <path class="blip-focus-lids" d="M17 23.5h14v6.5H17zM33 23.5h14v6.5H33z"/><path class="blip-focus-line" d="M17.5 30h13M33.5 30h13"/>
    <path class="blip-lids" d="M18.5 31q5.5 3 11 0M34.5 31q5.5 3 11 0"/>
    <path class="blip-happy-eyes" d="M19 31.5q5-6.5 10 0M35 31.5q5-6.5 10 0"/>
    <path class="blip-wink" d="M35 31q5-4 10 0"/>
    <path class="blip-mouth" d="M27.5 41.5q4.5 3.5 9 0"/>
    <path class="blip-mouth-big" d="M25.5 39.5q6.5 7.5 13 0z"/>
    <path class="blip-mouth-flat" d="M28.5 42.5h7"/>
    <path class="blip-mouth-open" d="M27 40.5q5 7.5 10 0z"/>
    <circle class="blip-cheek" cx="17" cy="38" r="2.2"/><circle class="blip-cheek" cx="47" cy="38" r="2.2"/>
    <g class="blip-front"></g>
  </g>
  <g class="blip-fx blip-star"><path d="M32 -9l1.7 3.6 3.9.5-2.9 2.7.8 3.9L32 -.2l-3.5 1.9.8-3.9-2.9-2.7 3.9-.5z"/></g>
  <g class="blip-fx blip-heart"><path d="M55 7.5c-2-1.8-4.5-.4-4.5 1.6 0 2.3 4.5 5.2 4.5 5.2s4.5-2.9 4.5-5.2c0-2-2.5-3.4-4.5-1.6z"/></g>
  <g class="blip-fx blip-spark"><circle cx="6" cy="14" r="1.6"/><circle cx="58" cy="11" r="1.6"/><circle cx="4" cy="30" r="1.1"/><circle cx="60" cy="27" r="1.1"/></g>
  <g class="blip-fx blip-zzz"><path d="M50 8h5l-5 5h5M56 1h3.5l-3.5 3.5h3.5"/></g>
  <g class="blip-fx blip-think"><circle cx="52" cy="10" r="1.5"/><circle cx="57" cy="6" r="2"/><circle cx="62" cy="1.5" r="1.5"/></g>
</svg>`;

export function initBlip() {
  const el = document.createElement('div');
  el.className = 'blip';
  el.id = 'blip';
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', 'Blip, your assistant buddy. Enter to talk to Blip, arrow keys to move. Drag to move.');
  el.setAttribute('aria-haspopup', 'dialog');
  el.setAttribute('aria-expanded', 'false');
  el.hidden = true;
  el.innerHTML = `${SVG}<div class="blip-bubble" aria-live="off"></div>`;
  document.body.append(el, buildChat());
  Object.assign(B, { el, bubble: el.querySelector('.blip-bubble') });

  const saved = store.state.settings.blip;
  if (saved && typeof saved === 'object') {
    if (Number.isFinite(saved.fx) && Number.isFinite(saved.fy)) {
      B.x = saved.fx * innerWidth;
      B.y = saved.fy * innerHeight;
      B.placed = true;
    }
  }

  el.addEventListener('pointerdown', onDown);
  el.addEventListener('dblclick', () => react('dance', 1800));
  el.addEventListener('keydown', onKey);

  document.addEventListener('cadence:habit', (e) => {
    const { done, all, left } = e.detail;
    const s = streakNow(); // also keeps the remembered streak current
    if (!B.shown) return;
    if (s.change > 0) {
      // A streak just grew: a milestone or a new record gets the big reaction.
      const big = MILESTONES.includes(s.current) || (s.current > s.prevLongest && s.current > 1);
      react(big ? 'excited' : 'proud', big ? 2600 : 1800);
      const lead = all ? 'All done today! ' : '';
      return say(big ? `${lead}${s.current}-day streak! ${s.current > s.prevLongest ? 'A new record!' : 'Amazing!'}` : `${lead}Streak: ${s.current} day${s.current === 1 ? '' : 's'}. Keep it rolling!`, false);
    }
    if (s.change < 0 && s.current === 0 && s.before >= 2 && e.detail.date !== todayISO()) {
      react('encouraging', 2200);
      return say('Streaks restart. One check-in and you’re rolling again.', false);
    }
    if (!done) return react('think', 1200);
    if (all) {
      react('excited', 2600);
      say('All done today. Brilliant!', false);
    } else {
      react('happy', 1500);
      say(left > 0 ? `+1! ${left} to go.` : '+1!', false);
    }
  });
  document.addEventListener('cadence:task', (e) => {
    if (!B.shown || !e.detail.done) return;
    if (e.detail.left === 0) {
      react('excited', 2600);
      say('Every task done. Take a bow!', false);
    } else react('happy', 900);
  });
  document.addEventListener('cadence:focus', (e) => {
    const { running, finished, minutes } = e.detail;
    B.focusing = Boolean(running);
    if (!B.shown) return;
    if (finished) {
      react('proud', 2400);
      say(`${minutes} focused minutes. Nice work! Take a break.`, false);
    } else paint();
  });
  document.addEventListener('cadence:thinking', (e) => {
    B.thinking = Boolean(e.detail);
    paint();
  });
  document.addEventListener('pointermove', (e) => {
    B.pointer = { x: e.clientX, y: e.clientY };
    wake();
    if (!B.frame && B.shown && mqFine.matches && !mqReduce.matches) B.frame = requestAnimationFrame(lookAt);
  }, { passive: true });
  document.addEventListener('keydown', wake, true);
  addEventListener('resize', () => B.shown && place(true));
  document.addEventListener('visibilitychange', () => !document.hidden && B.shown && schedule());
  mqReduce.addEventListener('change', () => B.shown && (paint(), schedule()));
}

/** Called on every app render: show Blip (on both tabs) if it is enabled. */
export function syncBlip() {
  if (!B.el) return;
  if (B.shown && B.chatOpen) setChips();
  if (B.shown) {
    dressUp(); // the date may have changed, or outfits were switched off
    if (B.focusing) paint();
  }
  const show = store.state.settings.pet !== false;
  const covered = ui.mobile && ui.assistantOpen;
  const visible = show && !covered;
  if (visible === B.shown) return;
  B.shown = visible;
  B.el.hidden = !visible;
  if (visible) {
    place(false);
    dressUp();
    checkLapsedStreak();
    paint();
    schedule();
  } else {
    closeChat(false);
    clearTimeout(B.wanderTimer);
    clearTimeout(B.idleTimer);
  }
}

// ---------- chat ----------
function buildChat() {
  const c = document.createElement('div');
  c.className = 'blip-chat';
  c.id = 'blipChat';
  c.hidden = true;
  c.setAttribute('role', 'dialog');
  c.setAttribute('aria-labelledby', 'blipChatTitle');
  c.innerHTML = `<div class="bc-head">
      <h2 class="hb-label" id="blipChatTitle">Blip</h2><span class="bc-sub">tasks · habits · events</span>
      <span class="spacer"></span>
      <button type="button" class="icon-btn sm" data-bc-full aria-label="Open the full assistant" title="Open the full assistant">${icon('sparkles')}</button>
      <button type="button" class="icon-btn sm" data-bc-close aria-label="Close Blip chat">${icon('x')}</button>
    </div>
    <div class="bc-log" role="log" aria-live="polite"></div>
    <div class="bc-chips" aria-label="Ideas"></div>
    <form class="bc-form">
      <label class="sr-only" for="bcInput">Tell Blip what to do</label>
      <textarea id="bcInput" class="input" rows="1" autocomplete="off" maxlength="8000" placeholder="Tell me what to do…" aria-describedby="bcHint"></textarea>
      <button type="button" class="mic-btn mic-sm" data-blip-mic aria-label="Speak to Blip" aria-pressed="false">${icon('mic')}</button>
      <button type="submit" class="icon-btn primary send-btn" aria-label="Send">${icon('send')}</button>
    </form>
    <p class="bc-note" id="bcHint">Changes need your OK first. Check-offs apply at once, with Undo. Shift+Enter for a new line; paste a whole week plan to add it in one go.</p>`;
  B.chat = c;
  const input = c.querySelector('#bcInput');
  // Grows with what is typed or pasted (a pasted week plan keeps its lines), up to a few lines.
  const fit = () => {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight + 2, 160)}px`;
  };
  input.addEventListener('input', fit);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      c.querySelector('.bc-form').requestSubmit();
    }
  });
  c.querySelector('.bc-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return input.focus();
    input.value = '';
    fit();
    ask(text);
  });
  c.addEventListener('click', (e) => {
    const t = e.target;
    if (t.closest('[data-bc-close]')) return closeChat(true);
    if (t.closest('[data-bc-full]')) {
      closeChat(false);
      return openAssistant();
    }
    if (t.closest('[data-blip-mic]')) return toggleVoice({ quiet: true });
    const chip = t.closest('[data-bc-chip]');
    if (chip) {
      if (chip.dataset.mode === 'send') return ask(chip.dataset.bcChip);
      input.value = chip.dataset.bcChip;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      return;
    }
    if (chatAction(t)) {
      // Confirming may open an editor or move to another view; keep the chat tidy either way.
      if (t.closest('[data-cc="edit"], [data-open-key], [data-open-habits], [data-goto-range]')) closeChat(false);
    }
  });
  c.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modalOpen()) {
      e.stopPropagation();
      closeChat(true);
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (!B.chatOpen || modalOpen() || e.target.closest('.blip-chat, .blip, .toast, .modal-backdrop')) return;
    closeChat(false);
  });
  // Optimistic draft of a new item while the assistant works on it.
  document.addEventListener('cadence:draft', (e) => {
    const log = c.querySelector('.bc-log');
    log.querySelectorAll('.bc-draft').forEach((d) => d.remove());
    if (e.detail.remove || !e.detail.quiet || !e.detail.el) return;
    const copy = e.detail.el.cloneNode(true);
    copy.classList.add('bc-msg', 'bc-draft');
    log.appendChild(copy);
    log.scrollTop = log.scrollHeight;
  });
  document.addEventListener('cadence:replies', (e) => {
    c.querySelector('.bc-log').querySelectorAll('.bc-draft').forEach((d) => d.remove());
    if (!e.detail.quiet) return;
    B.waiting = false;
    if (!B.chatOpen) openChat({ greet: false });
    const log = c.querySelector('.bc-log');
    let applied = false;
    for (const m of e.detail.messages) {
      const copy = m.cloneNode(true);
      copy.classList.add('bc-msg');
      log.appendChild(copy);
      if (copy.querySelector('[data-undo]')) applied = true;
    }
    trimLog();
    log.scrollTop = log.scrollHeight;
    const confirm = [...log.querySelectorAll('.confirm-card:not(.is-settled) [data-cc="confirm"]')].at(-1);
    if (confirm) confirm.focus({ preventScroll: true });
    else input.focus({ preventScroll: true });
    if (applied) react('cheer', 1200);
  });
  document.addEventListener('cadence:listening', (e) => {
    if (!B.chatOpen) return;
    input.placeholder = e.detail.on ? e.detail.label : 'Tell me what to do…';
    if (e.detail.on) input.value = '';
  });
  return c;
}
function setChips() {
  const list = CHIPS[ui.tab] || CHIPS.calendar;
  B.chat.querySelector('.bc-chips').innerHTML = list
    .map(([text, mode, label]) => `<button type="button" class="suggest-chip" data-bc-chip="${esc(text)}" data-mode="${mode}">${esc(label || (mode === 'fill' ? `${text.trim()}…` : text))}</button>`)
    .join('');
}
function addLine(cls, text) {
  const log = B.chat.querySelector('.bc-log');
  const d = document.createElement('div');
  d.className = `msg bc-msg ${cls}`;
  d.innerHTML = `<div class="msg-bubble"></div>`;
  d.firstChild.textContent = text;
  log.appendChild(d);
  trimLog();
  log.scrollTop = log.scrollHeight;
}
function trimLog() {
  const log = B.chat.querySelector('.bc-log');
  while (log.children.length > 12) log.firstElementChild.remove();
}
function ask(text) {
  if (B.waiting) return;
  addLine('msg-user', text);
  B.waiting = true;
  send(text, { source: 'text', quiet: true });
}
export function openChat({ greet = true } = {}) {
  if (!B.el || B.el.hidden) return false;
  B.chatOpen = true;
  B.chat.hidden = false;
  B.el.setAttribute('aria-expanded', 'true');
  setChips();
  if (greet && !B.chat.querySelector('.bc-log').children.length) addLine('msg-assistant', `${greeting()} What should I do?`);
  placeChat();
  clearTimeout(B.wanderTimer);
  requestAnimationFrame(() => B.chat.querySelector('#bcInput').focus({ preventScroll: true }));
  return true;
}
function closeChat(focusBlip) {
  if (!B.chatOpen) return;
  B.chatOpen = false;
  B.chat.hidden = true;
  B.el.setAttribute('aria-expanded', 'false');
  if (focusBlip) B.el.focus({ preventScroll: true });
  schedule();
}
/** Open Blip's chat, or report that Blip is off (the caller then opens the assistant instead). */
export const toggleChat = () => (B.chatOpen ? (closeChat(true), true) : openChat());
function placeChat() {
  if (ui.mobile) {
    B.chat.style.cssText = '';
    return;
  }
  const r = B.el.getBoundingClientRect();
  const w = Math.min(360, innerWidth - 16);
  const left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2));
  const above = r.top > 380;
  B.chat.style.cssText = `left:${left}px;width:${w}px;${above ? `bottom:${innerHeight - r.top + 10}px` : `top:${r.bottom + 10}px`}`;
}

// ---------- geometry ----------
function area() {
  const main = document.getElementById('main');
  const r = main?.getBoundingClientRect() || { left: 0, top: 0, right: innerWidth, bottom: innerHeight, width: innerWidth };
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width };
}
function clampPos(x, y) {
  const s = SIZE();
  return { x: Math.max(4, Math.min(innerWidth - s - 4, x)), y: Math.max(4, Math.min(innerHeight - s - 4, y)) };
}
function place(keep) {
  const a = area();
  const s = SIZE();
  if (!B.placed || !keep) {
    if (!B.placed) {
      // Start near the bottom, left of the middle, clear of the + button on the right.
      B.x = a.left + Math.min(a.width * 0.35, 260);
      B.y = a.bottom - s - 18;
      B.placed = true;
    }
  }
  ({ x: B.x, y: B.y } = clampPos(B.x, B.y));
  move(B.x, B.y, false);
}
let walkTimer = 0;
function move(x, y, walk) {
  clearTimeout(walkTimer);
  B.el.classList.toggle('is-walking', Boolean(walk) && !mqReduce.matches);
  if (walk) walkTimer = setTimeout(() => B.el.classList.remove('is-walking'), 2500);
  B.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
}
function persist() {
  store.setSetting('blip', { mode: B.mode, fx: +(B.x / innerWidth).toFixed(4), fy: +(B.y / innerHeight).toFixed(4) });
}

// ---------- behaviour ----------
function paint() {
  const c = B.el.classList;
  const m = B.mood;
  const resting = m === 'sleepy';
  c.toggle('is-resting', resting);
  c.toggle('is-thinking', (B.thinking || m === 'think') && !resting);
  c.toggle('is-cheer', m === 'cheer' || m === 'happy' || m === 'proud' || m === 'encouraging');
  c.toggle('is-dance', m === 'dance' || m === 'excited');
  c.toggle('reduced', mqReduce.matches);
  // Expressions: happy, excited, proud, sleepy, focused, encouraging (none = the everyday smile).
  const expr = m === 'cheer' ? 'happy' : m === 'dance' ? 'excited' : m === 'think' ? '' : m || (B.focusing && ui.tab === 'focus' ? 'focused' : '');
  if (expr) B.el.dataset.expr = expr;
  else delete B.el.dataset.expr;
}

// ---------- streaks (habitStats: perfect days in a row) ----------
const STREAK_KEY = 'cadence.blip.streak';
const MILESTONES = [3, 5, 7, 10, 14, 21, 30, 50, 75, 100, 150, 200, 365];
function readStreak() {
  try {
    return JSON.parse(localStorage.getItem(STREAK_KEY) || 'null');
  } catch {
    return null;
  }
}
/** Compare the current streak with the last one remembered on this device, then remember the new one. */
function streakNow() {
  const prev = readStreak();
  const s = getStats().streaks();
  const before = prev?.current ?? s.current;
  try {
    localStorage.setItem(STREAK_KEY, JSON.stringify({ date: todayISO(), current: s.current, longest: s.longest }));
  } catch {
    /* storage unavailable */
  }
  return { current: s.current, before, change: s.current - before, prevLongest: prev?.longest ?? s.longest };
}
/** Once a day: if a streak of 2+ ended since the last visit, say something kind (never sad). */
function checkLapsedStreak() {
  const prev = readStreak();
  if (!prev || prev.date === todayISO()) return;
  const s = streakNow();
  if (prev.current >= 2 && s.current === 0) {
    setTimeout(() => {
      if (!B.shown) return;
      react('encouraging', 2600);
      say(`Your ${prev.current}-day streak took a rest. Fresh start today. You’ve got this!`, false);
    }, 1800);
  }
}

// ---------- outfits ----------
const HELLO_KEY = 'cadence.blip.hello';
function dressUp() {
  const today = todayISO();
  const on = store.state.settings.blipOutfits !== false;
  const o = on ? outfitFor(today) : null;
  const id = o?.id || '';
  if (B.outfit === id) return;
  B.outfit = id;
  if (id) B.el.dataset.outfit = id;
  else delete B.el.dataset.outfit;
  B.el.classList.toggle('has-hat', Boolean(o?.hat));
  B.el.querySelector('.blip-skin').innerHTML = o?.skin || '';
  B.el.querySelector('.blip-front').innerHTML = o?.front || '';
  if (!o?.hello) return;
  let seen = '';
  try {
    seen = localStorage.getItem(HELLO_KEY) || '';
    localStorage.setItem(HELLO_KEY, `${today}|${id}`);
  } catch {
    /* storage unavailable */
  }
  if (seen !== `${today}|${id}`) setTimeout(() => B.shown && (react('happy', 1400), say(o.hello, false)), 1200);
}
function react(mood, ms) {
  clearTimeout(B.moodTimer);
  B.mood = mood;
  paint();
  B.moodTimer = setTimeout(() => {
    B.mood = '';
    paint();
  }, ms);
}
function say(text, announce = true) {
  clearTimeout(B.bubbleTimer);
  B.bubble.setAttribute('aria-live', announce ? 'polite' : 'off');
  B.bubble.textContent = text;
  // Keep the bubble on screen near the edges.
  B.el.classList.toggle('bubble-left', B.x < 110);
  B.el.classList.toggle('bubble-right', B.x > innerWidth - 180);
  B.bubble.classList.add('is-on');
  B.bubbleTimer = setTimeout(() => B.bubble.classList.remove('is-on'), 3800);
}
/** A one-line progress note for the chat greeting. */
function greeting() {
  const st = getStats();
  const d = st.day(todayISO());
  if (!st.active.length) return 'Hi!';
  if (!d.total) return 'Hi! No habits due today.';
  const left = d.due.filter((h) => !st.isDone(h.id, todayISO()));
  if (!left.length) return 'Hi! Every habit is done today. Proud of you!';
  const names = left.slice(0, 2).map((h) => h.name).join(' and ');
  return `Hi! ${left.length} habit${left.length === 1 ? '' : 's'} left today: ${names}${left.length > 2 ? ' and more' : ''}.`;
}
function tip() {
  react('cheer', 700);
  toggleChat();
}
function wake() {
  // Pointer moves arrive constantly; re-arm the nap timer at most once a second.
  if (Date.now() - B.lastWake < 1000 && B.mood !== 'sleepy') return;
  B.lastWake = Date.now();
  clearTimeout(B.idleTimer);
  if (B.mood === 'sleepy') {
    B.mood = '';
    paint();
  }
  if (B.shown && B.mode === 'roam') B.idleTimer = setTimeout(() => B.mode === 'roam' && !B.mood && ((B.mood = 'sleepy'), paint()), 90000);
}
/** An occasional short stroll along the bottom of the page. Never under reduced motion. */
function schedule() {
  clearTimeout(B.wanderTimer);
  if (!B.shown || B.mode !== 'roam' || mqReduce.matches || ui.tab !== 'habits' || B.chatOpen) return;
  B.wanderTimer = setTimeout(() => {
    if (!B.shown || B.mode !== 'roam' || B.drag || document.hidden || B.mood || ui.tab !== 'habits' || B.chatOpen) return schedule();
    const a = area();
    const s = SIZE();
    const nx = Math.max(a.left + 70, Math.min(a.right - s - 90, B.x + (Math.random() * 2 - 1) * 160));
    const ny = Math.min(B.y, a.bottom - s - 8);
    [B.x, B.y] = [nx, ny];
    move(nx, ny, true);
    schedule();
  }, 30000 + Math.random() * 30000);
}
function lookAt() {
  B.frame = 0;
  if (!B.pointer || B.el.hidden || B.mood === 'sleepy') return;
  const r = B.el.getBoundingClientRect();
  const k = r.width / 64;
  B.el.querySelectorAll('.blip-pupil').forEach((p, i) => {
    const cx = r.left + (i ? 40 : 24) * k;
    const cy = r.top + 30 * k;
    const dx = B.pointer.x - cx;
    const dy = B.pointer.y - cy;
    const d = Math.hypot(dx, dy) || 1;
    const m = Math.min(2.8, d / 40);
    p.style.transform = `translate(${(dx / d) * m}px, ${(dy / d) * m}px)`;
  });
}

// ---------- drag, click and keyboard ----------
function onDown(e) {
  if (e.button !== 0) return;
  e.preventDefault();
  B.el.focus({ preventScroll: true });
  B.el.setPointerCapture(e.pointerId);
  B.drag = { x0: e.clientX, y0: e.clientY, bx: B.x, by: B.y, moved: false };
  const moveH = (ev) => {
    const dx = ev.clientX - B.drag.x0;
    const dy = ev.clientY - B.drag.y0;
    if (!B.drag.moved && Math.hypot(dx, dy) < 5) return;
    if (!B.drag.moved) {
      B.drag.moved = true;
      B.el.classList.add('is-held');
    }
    ({ x: B.x, y: B.y } = clampPos(B.drag.bx + dx, B.drag.by + dy));
    move(B.x, B.y, false);
  };
  const up = () => {
    B.el.removeEventListener('pointermove', moveH);
    B.el.removeEventListener('pointerup', up);
    B.el.removeEventListener('pointercancel', up);
    B.el.classList.remove('is-held');
    const moved = B.drag.moved;
    B.drag = null;
    if (!moved) return tip();
    B.mode = 'roam';
    paint();
    persist();
    schedule();
  };
  B.el.addEventListener('pointermove', moveH);
  B.el.addEventListener('pointerup', up);
  B.el.addEventListener('pointercancel', up);
}
function onKey(e) {
  const k = e.key;
  const steps = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] };
  if (k === 'Enter' || k === ' ') {
    e.preventDefault();
    tip();
  } else if (steps[k]) {
    e.preventDefault();
    ({ x: B.x, y: B.y } = clampPos(B.x + steps[k][0], B.y + steps[k][1]));
    move(B.x, B.y, false);
    paint();
    clearTimeout(B.saveTimer);
    B.saveTimer = setTimeout(persist, 600);
  } else return;
  e.stopPropagation();
}
