// Pointer-based drag and drop for events and tasks.
// Mouse: drag after a few pixels. Touch/pen: long-press an event (so scrolling still works),
// or drag immediately from a resize handle or task grip.
import * as store from './store.js';
import { ui } from './context.js';
import { fmtRange, fmtShortDate, fmtTime, fromMin, relDay, toMin } from './date.js';
import { isRecurring } from './recurrence.js';
import { announce, esc, toast } from './ui.js';
import { markLanding } from './fx.js';

const SNAP = 15;
const LONG_PRESS_MS = 380;
const MOUSE_SLOP = 5;
const TOUCH_SLOP = 10;

let drag = null;
let suppressUntil = 0;
export const clickSuppressed = () => Date.now() < suppressUntil;

const hourPx = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hour-h')) || 56;
const snap = (m) => Math.round(m / SNAP) * SNAP;

export function initDrag() {
  document.addEventListener('pointerdown', onDown);
  // Once a touch drag is live, stop the page from scrolling underneath it.
  document.addEventListener('touchmove', (e) => drag?.active && e.cancelable && e.preventDefault(), { passive: false });
  document.addEventListener('contextmenu', (e) => {
    if (drag && e.target.closest('.ev, [data-task-drag]')) e.preventDefault();
  });
}

function onDown(e) {
  if (e.button !== 0 || drag || e.target.closest('[data-habit-check], [data-goal-check]')) return;
  const handle = e.target.closest('[data-task-drag]');
  const evEl = handle ? null : e.target.closest('.tg .ev, .month .m-chip');
  if (!handle && !evEl) return;
  const resize = Boolean(e.target.closest('.ev-resize'));
  const mode = handle ? 'task' : evEl.classList.contains('m-chip') ? 'month' : resize ? 'resize' : 'move';
  const immediate = e.pointerType === 'mouse' || mode === 'task' || mode === 'resize';

  drag = { mode, el: handle || evEl, pointerId: e.pointerId, x0: e.clientX, y0: e.clientY, immediate, active: false, timer: null, target: null };
  if (mode === 'resize' || mode === 'task') e.preventDefault();
  if (!immediate) {
    drag.timer = setTimeout(() => drag && !drag.active && activate({ clientX: drag.x0, clientY: drag.y0 }), LONG_PRESS_MS);
  }
  window.addEventListener('pointermove', onMove, { passive: false });
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('keydown', onKey, true);
}

function onMove(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  if (!drag.active) {
    const dist = Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0);
    if (drag.immediate) {
      if (dist > MOUSE_SLOP) activate(e);
    } else if (dist > TOUCH_SLOP) {
      cleanup(); // the user is scrolling, not dragging
    }
    return;
  }
  e.preventDefault();
  update(e);
}

function onUp(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  if (drag.active) {
    commitDrop();
    suppressUntil = Date.now() + 350;
  }
  cleanup();
}
function onCancel() {
  cleanup();
}
function onKey(e) {
  if (e.key === 'Escape' && drag?.active) {
    e.stopPropagation();
    drag.target = null;
    cleanup();
    announce('Drag cancelled');
  }
}

function activate(pt) {
  const d = drag;
  d.active = true;
  clearTimeout(d.timer);
  navigator.vibrate?.(12);
  document.body.classList.add('is-dragging');
  const el = d.el;

  if (d.mode === 'task') {
    const task = store.state.tasks.find((t) => t.id === el.dataset.taskId);
    if (!task) return cleanup();
    d.task = task;
    d.dur = task.duration;
    d.grab = 0;
    d.color = store.getCategory(task.category).color;
    d.ghost = makeGhost(task.title, d.color, d.dur);
    d.float = document.createElement('div');
    d.float.className = 'drag-float';
    d.float.style.setProperty('--c', d.color);
    d.float.textContent = task.title;
    document.body.appendChild(d.float);
  } else {
    d.id = el.dataset.id;
    d.origDate = el.dataset.date;
    d.s = toMin(el.dataset.start);
    d.e = toMin(el.dataset.end);
    d.dur = d.e - d.s;
    // Drawn in the previous day's column (after midnight, when the day ends past midnight): 24 h further down.
    d.off = el.closest('.day-col') && el.closest('.day-col').dataset.date !== el.dataset.date ? 1440 : 0;
    el.classList.add('is-drag-source');
    if (d.mode === 'month') {
      d.float = document.createElement('div');
      d.float.className = 'drag-float';
      d.float.style.setProperty('--c', getComputedStyle(el).getPropertyValue('--c'));
      d.float.textContent = el.querySelector('.m-chip-title')?.textContent || 'Event';
      document.body.appendChild(d.float);
    } else {
      const r = el.getBoundingClientRect();
      d.grab = d.mode === 'move' ? ((pt.clientY - r.top) / hourPx()) * 60 : 0;
      d.ghost = el.cloneNode(true);
      d.ghost.className = `${el.className} ev-ghost`.replace('is-drag-source', '');
      d.ghost.removeAttribute('tabindex');
      d.ghost.removeAttribute('role');
      d.ghost.setAttribute('aria-hidden', 'true');
      el.parentElement.appendChild(d.ghost);
    }
  }
  update(pt);
}

function makeGhost(title, color, dur) {
  const g = document.createElement('div');
  g.className = 'ev ev-ghost';
  g.setAttribute('aria-hidden', 'true');
  g.style.setProperty('--c', color);
  g.innerHTML = `<div class="ev-title">${esc(title)}</div><div class="ev-time"></div>`;
  g.hidden = true;
  if (dur < 45) g.classList.add('ev-compact');
  return g;
}

function placeGhost(col, startMin, endMin) {
  const g = drag.ghost;
  if (g.parentElement !== col) col.appendChild(g);
  g.hidden = false;
  const w = store.dayWindow();
  const vs = Math.max(startMin, w.start); // the grid starts at the day's first hour
  g.style.top = `calc(var(--hour-h) * ${(vs - w.start) / 60})`;
  g.style.height = `calc(var(--hour-h) * ${Math.max(15, Math.min(endMin, w.end) - vs) / 60} - 2px)`;
  g.style.left = '2px';
  g.style.width = 'calc(100% - 4px)';
  const t = g.querySelector('.ev-time');
  if (t) t.textContent = fmtRange(fromMin(startMin), fromMin(endMin));
}

function autoScroll(y) {
  const sc = document.querySelector('.tg-scroll');
  if (!sc) return;
  const r = sc.getBoundingClientRect();
  if (y < r.top + 36) sc.scrollTop -= 14;
  else if (y > r.bottom - 36) sc.scrollTop += 14;
}

function update(pt) {
  const d = drag;
  if (!d) return;
  if (d.float) {
    d.float.style.transform = `translate(${pt.clientX + 12}px, ${pt.clientY + 12}px)`;
  }
  const hit = document.elementFromPoint(pt.clientX, pt.clientY);

  if (d.mode === 'move' || d.mode === 'task') {
    autoScroll(pt.clientY);
    const col = hit?.closest('.day-col');
    if (!col) {
      if (d.ghost) d.ghost.hidden = true;
      if (d.float) d.float.hidden = false;
      d.target = null;
      return;
    }
    if (d.float) d.float.hidden = true;
    const r = col.getBoundingClientRect();
    const w = store.dayWindow();
    let start = snap(w.start + ((pt.clientY - r.top) / hourPx()) * 60 - d.grab);
    start = Math.max(w.start, Math.min(start, w.end - d.dur));
    // An event can't straddle midnight: snap to whichever side most of it is on.
    if (start < 1440 && start + d.dur > 1440) start = start + d.dur / 2 < 1440 || w.end - 1440 < d.dur ? 1440 - d.dur : 1440;
    placeGhost(col, start, start + d.dur);
    const real = store.realSpot(col.dataset.date, start);
    d.target = { date: real.date, start: real.min };
  } else if (d.mode === 'resize') {
    const col = d.el.closest('.day-col');
    autoScroll(pt.clientY);
    const r = col.getBoundingClientRect();
    const off = d.off || 0;
    let end = snap(store.dayWindow().start + ((pt.clientY - r.top) / hourPx()) * 60) - off;
    end = Math.max(d.s + SNAP, Math.min(end, 1439));
    placeGhost(col, d.s + off, end + off);
    d.target = { end };
  } else if (d.mode === 'month') {
    const cell = hit?.closest('.m-cell');
    document.querySelectorAll('.m-cell.is-drop').forEach((c) => c !== cell && c.classList.remove('is-drop'));
    if (cell) cell.classList.add('is-drop');
    d.target = cell ? { date: cell.dataset.date } : null;
  }
}

function commitDrop() {
  const d = drag;
  const t = d.target;
  if (!t) return;
  if (d.mode === 'task') {
    const ev = store.createEvent({
      title: d.task.title,
      category: d.task.category,
      priority: d.task.priority,
      date: t.date,
      start: fromMin(t.start),
      end: fromMin(Math.min(t.start + d.dur, 1439)),
      reminder: 10,
    });
    const removed = store.deleteTask(d.task.id);
    ui.focusKey = `${ev.id}@${ev.date}`;
    markLanding(ui.focusKey);
    toast(`Scheduled “${ev.title}” · ${relDay(ev.date)} ${fmtTime(ev.start)}`, {
      type: 'success',
      action: {
        label: 'Undo',
        fn: () => {
          store.deleteEvent(ev.id);
          if (removed) store.restoreTask(removed.task, removed.index);
        },
      },
    });
    return;
  }
  if (d.mode === 'resize') {
    if (t.end === d.e) return;
    markLanding(reschedule(d.id, d.origDate, { end: fromMin(t.end) }));
    return;
  }
  const start = d.mode === 'month' ? d.s : t.start;
  if (t.date === d.origDate && start === d.s) return;
  markLanding(reschedule(d.id, d.origDate, { date: t.date, start: fromMin(start), end: fromMin(Math.min(start + d.dur, 1439)) }));
}

function cleanup() {
  if (!drag) return;
  clearTimeout(drag.timer);
  drag.ghost?.remove();
  drag.float?.remove();
  drag.el?.classList.remove('is-drag-source');
  document.querySelectorAll('.m-cell.is-drop').forEach((c) => c.classList.remove('is-drop'));
  document.body.classList.remove('is-dragging');
  window.removeEventListener('pointermove', onMove);
  window.removeEventListener('pointerup', onUp);
  window.removeEventListener('pointercancel', onCancel);
  window.removeEventListener('keydown', onKey, true);
  drag = null;
}

/**
 * Move/resize one occurrence. Recurring events are split so only this occurrence changes.
 * Returns the key of the moved occurrence so focus can follow it.
 */
export function reschedule(id, occDate, patch, { quiet = false } = {}) {
  const ev = store.getEvent(id);
  if (!ev) return null;
  const recurring = isRecurring(ev);
  let key = null;
  const { changes } = store.transact(() => {
    if (recurring) {
      const copy = store.detachOccurrence(id, occDate, patch);
      key = copy ? `${copy.id}@${copy.date}` : null;
    } else {
      store.updateEvent(id, patch);
      key = `${id}@${patch.date || occDate}`;
    }
  });
  const date = patch.date || occDate;
  const start = patch.start || ev.start;
  const end = patch.end || ev.end;
  const msg = `“${ev.title}” → ${fmtShortDate(date)}, ${fmtRange(start, end)}${recurring ? ' (this occurrence)' : ''}`;
  ui.focusKey = key;
  if (!quiet) toast(msg, { action: { label: 'Undo', fn: () => store.revertChanges(changes) } });
  announce(msg);
  return key;
}
