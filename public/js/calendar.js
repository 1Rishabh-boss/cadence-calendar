// Calendar views: time grid (day/week), month grid, and the mobile agenda.
import * as store from './store.js';
import { goToDate, requestRender, ui } from './context.js';
import {
  addDays, fmtDate, fmtDuration, fmtHour, fmtRange, fmtShortDate, fmtTime, fromISO, fromMin,
  nowMinutes, relDay, startOfMonth, startOfWeek, toMin, todayISO, tzAbbr,
} from './date.js';
import { clickSuppressed, reschedule } from './drag.js';
import { applyLanding } from './fx.js';
import { openEventDialog, openOccurrenceByKey, deleteOccurrenceFlow, duplicateFlow } from './eventDialog.js';
import { taskListHTML } from './tasks.js';
import { esc, icon, openModal, setHTML } from './ui.js';
import { toggleCheckin } from './habits.js';

/** Check-off button for an event that is a habit's routine (only on today and past days, only for active habits). */
function habitCheck(o, today) {
  if (!o.habitId || o.date > today) return '';
  const h = store.getHabit(o.habitId);
  if (!h || h.archived) return '';
  const done = store.isDoneOn(h.id, o.date);
  return `<button type="button" class="ev-habit ${done ? 'is-on' : ''}" data-habit-check="${h.id}" data-date="${o.date}" aria-pressed="${done}"
    aria-label="${esc(`Habit ${h.name}: ${done ? 'done' : 'mark as done'} for ${fmtDate(o.date, { month: 'long', day: 'numeric' })}`)}" title="${done ? 'Habit done · click to undo' : 'Mark habit done'}">${icon('check')}</button>`;
}

/** A goal task's calendar slot: its goal (for the colour tag) and a check-off button. */
function goalOf(o) {
  const t = o.goalTaskId ? store.getGoalTask(o.goalTaskId) : null;
  const g = t ? store.getGoal(t.goalId) : null;
  return t && g ? { t, g } : null;
}
const evColor = (o, cat) => goalOf(o)?.g.color || cat.color;

// Category icons: the built-in labels have fixed icons; custom labels are matched by name; anything else gets a calendar.
const CAT_ICONS = { work: 'brain', meeting: 'users', personal: 'home', study: 'book', health: 'heart' };
const ICON_WORDS = [
  [/\b(gym|fitness|workout|lift|strength)/, 'dumbbell'], [/\b(run|jog|cardio|sport)/, 'run'], [/\b(meet|call|sync|1:1|team)/, 'users'],
  [/\b(read|book|study|learn|class|school|exam|course|lecture)/, 'book'], [/\b(code|dev|program|build|project)/, 'code'],
  [/\b(music|piano|guitar|sing|practice)/, 'music'], [/\b(yoga|medita|mind|calm)/, 'lotus'], [/\b(sleep|rest|nap)/, 'moon'],
  [/\b(doctor|med|pill|clinic)/, 'pill'], [/\b(health|care|self)/, 'heart'], [/\b(home|family|chore|personal|errand)/, 'home'],
  [/\b(work|focus|deep|job|office)/, 'brain'], [/\b(garden|plant|nature|walk|outdoor)/, 'leaf'], [/\b(water|drink|hydrat)/, 'droplet'],
  [/\b(meal|lunch|dinner|breakfast|food|eat)/, 'utensils'], [/\b(class|lecture|college|lesson|coach|tuition|tutor)/, 'cap'],
  [/\b(want|fun|hobby|leisure|game|chess)/, 'star'], [/\b(buffer|free|slack|spare)/, 'hourglass'],
];
/** A label's icon: the one picked in the label editor, else a sensible default from its id or name. */
export function catIcon(cat) {
  if (cat.icon) return cat.icon;
  if (CAT_ICONS[cat.id]) return CAT_ICONS[cat.id];
  const name = String(cat.name || '').toLowerCase();
  return ICON_WORDS.find(([re]) => re.test(name))?.[1] || 'calendar';
}
/** Dark or white text on a solid fill of `hex`, whichever reads better. */
export function onColor(hex) {
  const n = parseInt(String(hex).slice(1), 16);
  const lin = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return L > 0.3 ? '#0b0f0e' : '#ffffff';
}
/** style="" parts every event view shares: colour, text colour for solid fills. */
const catVars = (color) => `--c:${color};--on-c:${onColor(color)}`;
/** The icon for an occurrence: its habit's icon, a target for goal work, else its category's icon. */
export function evIcon(o, cat) {
  if (o.habitId) {
    const h = store.getHabit(o.habitId);
    if (h?.icon) return h.icon;
  }
  if (o.goalTaskId) return 'target';
  return catIcon(cat);
}
/** Past / happening now, for one occurrence on its own date. */
function evState(o, today, nowMin) {
  const s = toMin(o.start);
  const e = toMin(o.end);
  if (o.date < today) return 'past';
  if (o.date > today) return '';
  return e <= nowMin ? 'past' : s <= nowMin ? 'live' : '';
}
function goalCheck(o) {
  const x = goalOf(o);
  if (!x) return '';
  const { t, g } = x;
  return `<button type="button" class="ev-habit ev-goal ${t.done ? 'is-on' : ''}" data-goal-check="${t.id}" aria-pressed="${t.done}" style="--c:${g.color}"
    aria-label="${esc(`Goal task ${t.title} (${g.title}): ${t.done ? 'done' : 'mark as done'}`)}" title="${t.done ? 'Done · click to undo' : `Mark done · ${esc(g.title)}`}">${icon('check')}</button>`;
}

const hourPx = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hour-h')) || 56;
let savedScroll = null;
let scrolledOnce = false;

export const weekStart = () => store.state.settings.weekStart ?? 1;
export function visibleRange() {
  if (ui.view === 'month') {
    const first = startOfWeek(startOfMonth(ui.cursor), weekStart());
    return [first, addDays(first, 41)];
  }
  if (ui.view === 'day') return [ui.cursor, ui.cursor];
  const s = startOfWeek(ui.cursor, weekStart());
  return [s, addDays(s, 6)];
}

const evLabel = (o) => {
  const cat = store.getCategory(o.category);
  return `${o.title}, ${fmtDate(o.date, { weekday: 'long', month: 'long', day: 'numeric' })}, ${fmtRange(o.start, o.end)}, ${cat.name}${o.location ? `, at ${o.location}` : ''}${o.recurring ? ', repeating' : ''}${o.priority === 'high' ? ', high priority' : ''}. Press Enter to edit, Alt plus arrow keys to move.`;
};

// ---------- render entry ----------
export function renderCalendar(main) {
  const sc = main.querySelector('.tg-scroll');
  if (sc) savedScroll = sc.scrollTop;
  if (ui.view === 'month') renderMonth(main);
  else if (ui.view === 'day' && ui.mobile) renderAgenda(main);
  else renderTimeGrid(main, ui.view === 'day' ? [ui.cursor] : [...Array(7)].map((_, i) => addDays(startOfWeek(ui.cursor, weekStart()), i)));

  if (ui.focusKey) {
    const target = main.querySelector(`[data-key="${CSS.escape(ui.focusKey)}"]`);
    if (target) {
      target.focus({ preventScroll: false });
      target.scrollIntoView?.({ block: 'nearest' });
    }
    ui.focusKey = null;
  }
  applyLanding(main);
  if (ui.scrollToTasks) {
    main.querySelector('#agendaTasks')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    ui.scrollToTasks = false;
  }
}

// ---------- time grid ----------
/** list: [{ o, off }]: off shifts an event drawn in the previous day's column (after midnight) by 24 h. */
function layout(list) {
  const items = list
    .map(({ o, off }) => ({ o, s: toMin(o.start) + off, e: Math.max(toMin(o.end), toMin(o.start) + 15) + off }))
    .sort((a, b) => a.s - b.s || b.e - a.e);
  const out = [];
  let cluster = [];
  let clusterEnd = -1;
  const flush = () => {
    const cols = [];
    for (const it of cluster) {
      let c = cols.findIndex((end) => end <= it.s);
      if (c === -1) {
        c = cols.length;
        cols.push(it.e);
      } else cols[c] = it.e;
      it.col = c;
    }
    cluster.forEach((it) => out.push({ ...it, cols: cols.length }));
    cluster = [];
  };
  for (const it of items) {
    if (cluster.length && it.s >= clusterEnd) {
      flush();
      clusterEnd = -1;
    }
    cluster.push(it);
    clusterEnd = Math.max(clusterEnd, it.e);
  }
  if (cluster.length) flush();
  return out;
}

function evBlock({ o, s, e, col, cols }, today, nowMin, base = 0, gridEnd = 1440) {
  const cat = store.getCategory(o.category);
  const dur = toMin(o.end) - toMin(o.start);
  const compact = dur < 45;
  const st = evState(o, today, nowMin);
  const past = st === 'past';
  // Events that start before the grid's first hour are pinned to its top edge (their label keeps the real time).
  const early = s < base;
  const vs = Math.max(s, base);
  const ve = Math.min(Math.max(e, vs + 15), gridEnd);
  const style = `top:calc(var(--hour-h) * ${(vs - base) / 60});height:calc(var(--hour-h) * ${(ve - vs) / 60} - 2px);left:calc(${(col / cols) * 100}% + 2px);width:calc(${100 / cols}% - 4px);${catVars(evColor(o, cat))}`;
  const hc = habitCheck(o, today) || goalCheck(o);
  return `<div data-cat="${cat.id}" data-style="${cat.style || 'tint'}" class="ev ${compact || ve - vs < 45 ? 'ev-compact' : ''} ${past ? 'is-past' : ''} ${hc ? 'has-habit' : ''} ${early ? 'ev-early' : ''} prio-${o.priority} ${st === 'live' ? 'is-live' : ''}" role="button" tabindex="0"
    data-key="${o.key}" data-id="${o.id}" data-date="${o.date}" data-start="${o.start}" data-end="${o.end}"
    aria-label="${esc(evLabel(o))}${st === 'live' ? ', happening now' : ''}" style="${style}">
    <div class="ev-title">${icon(evIcon(o, cat), 'ev-ic')}${o.priority === 'high' ? icon('flag', 'ev-flag') : ''}<span>${esc(o.title)}</span></div>
    <div class="ev-time">${fmtRange(o.start, o.end)}${compact ? '' : ` · ${fmtDuration(dur)}`}${o.recurring ? icon('repeat', 'ev-rec') : ''}${o.reminder != null && !compact ? icon('bell', 'ev-rec') : ''}</div>
    ${!compact && o.location && dur >= 60 ? `<div class="ev-meta">${icon('pin')}${esc(o.location)}</div>` : ''}
    ${hc}
    <div class="ev-resize" aria-hidden="true"></div>
  </div>`;
}

function renderTimeGrid(main, days) {
  const today = todayISO();
  const nowMin = nowMinutes();
  const w = store.dayWindow();
  const base = w.start;
  // With a day that ends after midnight, each column also shows the next date's early hours.
  const occs = store.occurrences(days[0], w.tail ? addDays(days.at(-1), 1) : days.at(-1));
  const byDay = Object.fromEntries(days.map((d) => [d, []]));
  occs.forEach((o) => {
    const sp = store.gridSpot(o.date, toMin(o.start), w);
    byDay[sp.col]?.push({ o, off: sp.m - toMin(o.start) });
  });
  const single = days.length === 1;
  const now = store.gridSpot(today, nowMin, w);
  const nowShown = now.m >= base && now.m <= w.end;

  const replaced = setHTML(main, `
  <section class="tg ${single ? 'tg-single' : ''}" style="--days:${days.length};--grid-hours:${(w.end - base) / 60}" aria-label="${single ? 'Day' : 'Week'} schedule">
    <div class="tg-head">
      <div class="tg-corner">${esc(tzAbbr())}</div>
      ${days
        .map((d) => {
          const n = byDay[d].length;
          return `<button type="button" class="tg-dayhead ${d === today ? 'is-today' : ''} ${d === ui.cursor && !single ? 'is-cursor' : ''}" data-goto="${d}"
            aria-label="${esc(fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric' }))}, ${n} event${n === 1 ? '' : 's'}. Open day view.">
            <span class="dow">${fmtDate(d, { weekday: 'short' })}</span><span class="dnum">${fromISO(d).getDate()}</span>
            ${single ? `<span class="dsum">${n} event${n === 1 ? '' : 's'}</span>` : ''}
          </button>`;
        })
        .join('')}
    </div>
    <div class="tg-scroll">
      <div class="tg-body">
        <div class="tg-gutter" aria-hidden="true">${base ? `<span class="tg-hour tg-hour-first">${fmtHour(base / 60)}</span>` : ''}${[...Array((w.end - base) / 60 - 1)].map((_, i) => `<span class="tg-hour" style="top:calc(var(--hour-h) * ${i + 1})">${fmtHour((base / 60 + i + 1) % 24)}</span>`).join('')}</div>
        <div class="tg-cols">
          ${days
            .map(
              (d) => `<div class="day-col ${d === today ? 'is-today' : ''} ${d < today ? 'is-past-day' : ''}" data-date="${d}" role="group"
                aria-label="${esc(fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric' }))}">
                ${layout(byDay[d]).map((it) => evBlock(it, today, nowMin, base, w.end)).join('')}
                ${d === now.col ? `<div class="now-line" aria-hidden="true" ${nowShown ? '' : 'hidden'} style="top:calc(var(--hour-h) * ${Math.max(0, now.m - base) / 60})"><span class="now-dot"></span><span class="now-label">${fmtTime(fromMin(nowMin))}</span></div>` : ''}
              </div>`,
            )
            .join('')}
        </div>
      </div>
    </div>
  </section>`);
  if (!replaced) return; // nothing changed: keep the DOM and its scroll position as they are

  const sc = main.querySelector('.tg-scroll');
  if (savedScroll !== null && scrolledOnce) sc.scrollTop = savedScroll;
  else {
    // Open near the current time (or 8 AM); before the day's first hour, open at the top.
    const target = days.includes(now.col) && nowShown ? now.m : Math.max(8 * 60, base);
    sc.scrollTop = Math.max(0, ((target - base) / 60 - 1.5) * hourPx());
    scrolledOnce = true;
  }
}

export function updateNowLine() {
  const line = document.querySelector('.now-line');
  if (!line) return;
  const m = nowMinutes();
  const w = store.dayWindow();
  const spot = store.gridSpot(todayISO(), m, w);
  // Past midnight the line belongs to the previous column; if that changed, redraw.
  if (line.closest('.day-col')?.dataset.date !== spot.col) return requestRender();
  line.hidden = spot.m < w.start || spot.m > w.end;
  line.style.top = `calc(var(--hour-h) * ${Math.max(0, spot.m - w.start) / 60})`;
  const label = line.querySelector('.now-label');
  if (label) label.textContent = fmtTime(fromMin(m));
  // Events pass and start while the page is open: keep their faded / glowing look current without a redraw.
  const today = todayISO();
  document.querySelectorAll('.tg .ev[data-key]').forEach((el) => {
    const d = /** @type {HTMLElement} */ (el).dataset;
    const st = evState({ date: d.date, start: d.start, end: d.end }, today, m);
    el.classList.toggle('is-past', st === 'past');
    el.classList.toggle('is-live', st === 'live');
  });
}

// ---------- month ----------
function renderMonth(main) {
  const today = todayISO();
  const [first, last] = visibleRange();
  const month = ui.cursor.slice(0, 7);
  const occs = store.occurrences(first, last);
  const byDay = {};
  occs.forEach((o) => (byDay[o.date] ||= []).push(o));
  const dows = [...Array(7)].map((_, i) => addDays(first, i));
  const max = 3; // chips per day cell before "+N more"

  const cells = [...Array(42)].map((_, i) => {
    const d = addDays(first, i);
    const list = byDay[d] || [];
    const other = d.slice(0, 7) !== month;
    const sel = d === ui.cursor;
    return `<div class="m-cell ${other ? 'is-other' : ''} ${d === today ? 'is-today' : ''} ${sel ? 'is-selected' : ''}" role="gridcell" data-date="${d}"
        tabindex="${sel ? 0 : -1}" aria-selected="${sel}" aria-label="${esc(fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric' }))}, ${list.length} event${list.length === 1 ? '' : 's'}">
      <button type="button" class="m-date" data-goto="${d}" tabindex="-1" aria-hidden="true">${fromISO(d).getDate()}</button>
      <div class="m-events">
        ${list
          .slice(0, max)
          .map((o) => {
            const c = evColor(o, store.getCategory(o.category));
            return `<div class="m-chip" data-cat="${o.category}" data-style="${store.getCategory(o.category).style || 'tint'}" role="button" tabindex="-1" data-key="${o.key}" data-id="${o.id}" data-date="${o.date}" data-start="${o.start}" data-end="${o.end}" style="${catVars(c)}" title="${esc(`${fmtTime(o.start)} ${o.title}`)}">
              <span class="m-chip-dot"></span><span class="m-chip-time">${fmtTime(o.start, { short: true })}</span><span class="m-chip-title">${esc(o.title)}</span></div>`;
          })
          .join('')}
        ${list.length > max ? `<button type="button" class="m-more" data-goto="${d}" tabindex="-1">+${list.length - max} more</button>` : ''}
      </div>
      <div class="m-dots" aria-hidden="true">${list.slice(0, 4).map((o) => `<i style="--c:${store.getCategory(o.category).color}"></i>`).join('')}</div>
    </div>`;
  });

  const rows = [];
  for (let r = 0; r < 6; r++) rows.push(`<div class="m-row" role="row">${cells.slice(r * 7, r * 7 + 7).join('')}</div>`);

  const selList = (byDay[ui.cursor] || []);
  setHTML(main, `
  <section class="month" aria-label="Month of ${esc(fmtDate(ui.cursor, { month: 'long', year: 'numeric' }))}">
    <div class="m-head" role="row">${dows.map((d) => `<div class="m-dow" role="columnheader">${fmtDate(d, { weekday: ui.mobile ? 'narrow' : 'short' })}</div>`).join('')}</div>
    <div class="m-grid" role="grid" aria-label="Month grid. Use arrow keys to move between days, Enter to open the day.">${rows.join('')}</div>
    <div class="m-daylist">
      <h2 class="section-h">${esc(relDay(ui.cursor))} <span class="muted">· ${esc(fmtShortDate(ui.cursor))}</span></h2>
      ${selList.length ? `<ul class="card-list">${selList.map((o) => evCard(o, todayISO(), nowMinutes())).join('')}</ul>` : emptyDay(ui.cursor)}
    </div>
  </section>`);
}

// ---------- agenda (mobile day view) ----------
function evCard(o, today, nowMin) {
  const cat = store.getCategory(o.category);
  const s = toMin(o.start);
  const e = toMin(o.end);
  const past = o.date < today || (o.date === today && e <= nowMin);
  const live = o.date === today && s <= nowMin && e > nowMin;
  return `<li class="ev-card-wrap"><article data-cat="${cat.id}" data-style="${cat.style || 'tint'}" class="ev-card ${past ? 'is-past' : ''} ${live ? 'is-live' : ''}" role="button" tabindex="0"
      data-key="${o.key}" data-id="${o.id}" data-date="${o.date}" style="${catVars(evColor(o, cat))}" aria-label="${esc(evLabel(o))}">
    <div class="ev-card-time"><span class="t1">${fmtTime(o.start)}</span><span class="t2">${fmtTime(o.end)}</span></div>
    <div class="ev-card-body">
      <div class="ev-card-title"><span class="ev-card-ic" aria-hidden="true">${icon(evIcon(o, cat))}</span>${o.priority === 'high' ? icon('flag', 'ev-flag') : ''}${esc(o.title)}</div>
      <div class="ev-card-meta">
        <span>${icon('clock')}${fmtDuration(e - s)}</span>
        ${o.location ? `<span>${icon('pin')}${esc(o.location)}</span>` : ''}
        ${o.invitees.length ? `<span>${icon('users')}${o.invitees.length}</span>` : ''}
        ${o.recurring ? `<span>${icon('repeat')}</span>` : ''}
        ${o.reminder != null ? `<span>${icon('bell')}${o.reminder ? `${o.reminder}m` : ''}</span>` : ''}
      </div>
      <span class="cat-tag" style="--c:${cat.color}">${esc(cat.name)}</span>
      ${live ? '<span class="live-tag">Now</span>' : ''}
    </div>
    ${habitCheck(o, today) || goalCheck(o)}
    <button type="button" class="icon-btn ev-card-more" data-quick="${o.key}" aria-label="Reschedule or manage ${esc(o.title)}">${icon('more')}</button>
  </article></li>`;
}

const emptyDay = (d) => `<div class="empty">
  ${icon('calendar', 'empty-icon')}
  <p><strong>Nothing scheduled ${d === todayISO() ? 'today' : 'this day'}.</strong></p>
  <p class="muted">Tap + to add an event, or ask the assistant.</p>
</div>`;

function renderAgenda(main) {
  const today = todayISO();
  const nowMin = nowMinutes();
  const ws = startOfWeek(ui.cursor, weekStart());
  const strip = [...Array(7)].map((_, i) => addDays(ws, i));
  const weekOccs = store.occurrences(strip[0], strip[6]);
  const counts = {};
  weekOccs.forEach((o) => (counts[o.date] = (counts[o.date] || 0) + 1));
  const list = weekOccs.filter((o) => o.date === ui.cursor);
  const total = list.reduce((a, o) => a + toMin(o.end) - toMin(o.start), 0);
  const openTasks = store.state.tasks.filter((t) => !t.done).length;

  const items = [];
  let prevEnd = null;
  let nowPlaced = ui.cursor !== today;
  for (const o of list) {
    const s = toMin(o.start);
    if (!nowPlaced && s > nowMin) {
      items.push(`<li class="now-marker" aria-label="Current time ${fmtTime(fromMin(nowMin))}"><span>${fmtTime(fromMin(nowMin))}</span></li>`);
      nowPlaced = true;
    }
    if (prevEnd !== null && s - prevEnd >= 45) {
      items.push(`<li class="gap-marker">${icon('sparkles')} Free · ${fmtDuration(s - prevEnd)}</li>`);
    }
    items.push(evCard(o, today, nowMin));
    prevEnd = Math.max(prevEnd ?? 0, toMin(o.end));
  }
  if (!nowPlaced && list.length) items.push(`<li class="now-marker"><span>${fmtTime(fromMin(nowMin))}</span></li>`);

  setHTML(main, `
  <section class="agenda" aria-label="Agenda for ${esc(fmtDate(ui.cursor, { weekday: 'long', month: 'long', day: 'numeric' }))}">
    <div class="date-strip">
      <button type="button" class="icon-btn" data-strip="-7" aria-label="Previous week">${icon('chevron-left')}</button>
      <div class="strip-days" role="tablist" aria-label="Choose a day">
        ${strip
          .map(
            (d) => `<button type="button" role="tab" class="strip-day ${d === ui.cursor ? 'is-selected' : ''} ${d === today ? 'is-today' : ''}" data-select="${d}"
              aria-selected="${d === ui.cursor}" aria-label="${esc(fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric' }))}, ${counts[d] || 0} events">
              <span class="sd-dow">${fmtDate(d, { weekday: 'narrow' })}</span><span class="sd-num">${fromISO(d).getDate()}</span>
              <span class="sd-dots">${'<i></i>'.repeat(Math.min(counts[d] || 0, 3))}</span>
            </button>`,
          )
          .join('')}
      </div>
      <button type="button" class="icon-btn" data-strip="7" aria-label="Next week">${icon('chevron-right')}</button>
    </div>
    <div class="agenda-summary">
      <div><h2 class="agenda-day">${esc(relDay(ui.cursor))}</h2><p class="muted">${esc(fmtDate(ui.cursor, { weekday: 'long', month: 'long', day: 'numeric' }))}</p></div>
      <div class="agenda-stats"><span><strong>${list.length}</strong> event${list.length === 1 ? '' : 's'}</span><span><strong>${fmtDuration(total || 0)}</strong> booked</span></div>
    </div>
    ${list.length ? `<ol class="card-list agenda-list">${items.join('')}</ol>` : emptyDay(ui.cursor)}
    <section class="agenda-tasks" id="agendaTasks" aria-labelledby="agendaTasksH">
      <h2 class="section-h" id="agendaTasksH">${icon('tasks')} Unscheduled tasks <span class="count">${openTasks}</span></h2>
      ${taskListHTML('ag')}
    </section>
  </section>`);
}

// ---------- quick actions (touch-friendly rescheduling) ----------
function openQuickActions(key) {
  const [id, date] = key.split('@');
  const occ = store.occurrences(date, date, { all: true }).find((o) => o.id === id);
  if (!occ) return;
  const dur = toMin(occ.end) - toMin(occ.start);
  const s = toMin(occ.start);
  const m = openModal({
    sheet: true,
    className: 'modal-sheet',
    labelledBy: 'qaTitle',
    html: `<div class="dlg-head"><h2 class="dlg-title" id="qaTitle">${esc(occ.title)}</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <div class="dlg-body">
      <p class="muted">${esc(fmtShortDate(occ.date))} · ${fmtRange(occ.start, occ.end)}</p>
      <h3 class="field-label">Reschedule</h3>
      <div class="qa-grid">
        <button type="button" class="qa-btn" data-qa="+60m" ${s + dur + 60 > 1439 ? 'disabled' : ''}>${icon('clock')}<span>1 hour later</span></button>
        <button type="button" class="qa-btn" data-qa="-60m" ${s - 60 < 0 ? 'disabled' : ''}>${icon('clock')}<span>1 hour earlier</span></button>
        <button type="button" class="qa-btn" data-qa="+1d">${icon('chevron-right')}<span>Next day</span></button>
        <button type="button" class="qa-btn" data-qa="+7d">${icon('calendar')}<span>Next week</span></button>
      </div>
      <div class="qa-list">
        <button type="button" class="qa-row" data-qa="edit">${icon('edit')}<span>Edit details & pick a time…</span></button>
        <button type="button" class="qa-row" data-qa="dup">${icon('copy')}<span>Duplicate</span></button>
        <button type="button" class="qa-row qa-danger" data-qa="del">${icon('trash')}<span>Delete</span></button>
      </div>
    </div>`,
  });
  m.el.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-qa]')?.dataset.qa;
    if (!a) return;
    if (a === 'edit') {
      m.close();
      setTimeout(() => openEventDialog({ occ }), 170);
    } else if (a === 'dup') {
      m.close();
      duplicateFlow(occ);
    } else if (a === 'del') {
      m.close();
      setTimeout(() => deleteOccurrenceFlow(occ), 170);
    } else {
      const mm = a.match(/^([+-])(\d+)([md])$/);
      const n = Number(mm[2]) * (mm[1] === '-' ? -1 : 1);
      m.close();
      if (mm[3] === 'd') reschedule(occ.id, occ.date, { date: addDays(occ.date, n) });
      else reschedule(occ.id, occ.date, { start: fromMin(s + n), end: fromMin(s + n + dur) });
    }
  });
}

// ---------- interaction (delegated once) ----------
export function initCalendar(main) {
  main.addEventListener('click', (e) => {
    if (clickSuppressed()) return;
    if (e.target.closest('[data-goal-check]')) return; // handled in goals.js
    const hc = e.target.closest('[data-habit-check]');
    if (hc) return toggleCheckin(hc.dataset.habitCheck, hc.dataset.date);
    const quick = e.target.closest('[data-quick]');
    if (quick) return openQuickActions(quick.dataset.quick);
    const stripBtn = e.target.closest('[data-strip]');
    if (stripBtn) return goToDate(addDays(ui.cursor, Number(stripBtn.dataset.strip)));
    const sel = e.target.closest('[data-select]');
    if (sel) return goToDate(sel.dataset.select);
    const goto = e.target.closest('[data-goto]');
    if (goto) return goToDate(goto.dataset.goto, ui.mobile && ui.view === 'month' && !goto.classList.contains('m-more') ? 'month' : 'day');
    const ev = e.target.closest('.ev, .m-chip, .ev-card');
    if (ev) return openOccurrenceByKey(ev.dataset.key);

    const col = e.target.closest('.day-col');
    if (col) {
      const r = col.getBoundingClientRect();
      const w = store.dayWindow();
      const m = Math.min(w.start + Math.floor((((e.clientY - r.top) / hourPx()) * 60) / 30) * 30, w.end - 30);
      const { date, min } = store.realSpot(col.dataset.date, m);
      const start = Math.min(min, 23 * 60);
      return openEventDialog({ draft: { date, start: fromMin(start), end: fromMin(Math.min(start + 60, 1439)) } });
    }
    const cell = e.target.closest('.m-cell');
    if (cell) {
      if (ui.cursor === cell.dataset.date && !ui.mobile) {
        openEventDialog({ draft: { date: cell.dataset.date, start: '09:00', end: '10:00' } });
      } else {
        ui.cursor = cell.dataset.date;
        requestRender();
      }
    }
  });

  main.addEventListener('dblclick', (e) => {
    const cell = e.target.closest('.m-cell');
    if (cell && !e.target.closest('.m-chip')) openEventDialog({ draft: { date: cell.dataset.date, start: '09:00', end: '10:00' } });
  });

  main.addEventListener('keydown', (e) => {
    const ev = e.target.closest('.ev, .ev-card');
    if (ev && e.target === ev) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        return openOccurrenceByKey(ev.dataset.key);
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        const [id, date] = ev.dataset.key.split('@');
        const occ = store.occurrences(date, date, { all: true }).find((o) => o.id === id);
        if (occ) deleteOccurrenceFlow(occ);
        return;
      }
      if (e.altKey && ev.classList.contains('ev') && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        const id = ev.dataset.id;
        const date = ev.dataset.date;
        const s = toMin(ev.dataset.start);
        const en = toMin(ev.dataset.end);
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          const nd = addDays(date, e.key === 'ArrowLeft' ? -1 : 1);
          reschedule(id, date, { date: nd }, { quiet: true });
          const [ws, we] = visibleRange();
          if (nd < ws || nd > we) goToDate(nd);
        } else if (e.shiftKey) {
          const ne = en + (e.key === 'ArrowUp' ? -15 : 15);
          if (ne > s && ne <= 1439) reschedule(id, date, { end: fromMin(ne) }, { quiet: true });
        } else {
          const d = e.key === 'ArrowUp' ? -15 : 15;
          if (s + d >= 0 && en + d <= 1439) reschedule(id, date, { start: fromMin(s + d), end: fromMin(en + d) }, { quiet: true });
        }
      }
      return;
    }
    const cell = e.target.closest('.m-cell');
    if (cell && e.target === cell) {
      const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
      if (moves[e.key]) {
        e.preventDefault();
        const nd = addDays(cell.dataset.date, moves[e.key]);
        const sameMonth = nd.slice(0, 7) === ui.cursor.slice(0, 7);
        ui.cursor = nd;
        requestRender();
        requestAnimationFrame(() => requestAnimationFrame(() => main.querySelector(`.m-cell[data-date="${nd}"]`)?.focus()));
        if (!sameMonth) ui.miniMonth = startOfMonth(nd);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        goToDate(cell.dataset.date, 'day');
      } else if (e.key.toLowerCase() === 'n') {
        e.preventDefault();
        e.stopPropagation();
        openEventDialog({ draft: { date: cell.dataset.date, start: '09:00', end: '10:00' } });
      }
    }
  });
}

