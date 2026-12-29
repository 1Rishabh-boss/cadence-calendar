// Left sidebar: new event, mini calendar, category filters, reminders, tasks.
import * as store from './store.js';
import { goToDate, requestRender, ui } from './context.js';
import { addDays, addMonths, fmtCountdown, fmtDate, fmtTime, fromISO, nowMinutes, relDay, startOfMonth, startOfWeek, toMin, todayISO } from './date.js';
import { catIcon, onColor, visibleRange, weekStart } from './calendar.js';
import { openLabelEditor, refreshLabelColors } from './labels.js';
import { openOccurrenceByKey } from './eventDialog.js';
import { taskListHTML } from './tasks.js';
import { esc, icon, setHTML, toast } from './ui.js';
import { todayGoalTasksHTML } from './goals.js';

let miniFocus = null;
let labelColor = store.LABEL_COLORS[0];
function miniCal() {
  const today = todayISO();
  const month = ui.miniMonth;
  const first = startOfWeek(month, weekStart());
  const [rs, re] = visibleRange();
  const busy = new Set(store.occurrences(first, addDays(first, 41)).map((o) => o.date));
  const focusDate = miniFocus && miniFocus.slice(0, 7) === month.slice(0, 7) ? miniFocus : ui.cursor.slice(0, 7) === month.slice(0, 7) ? ui.cursor : month;
  const rows = [];
  for (let r = 0; r < 6; r++) {
    const cells = [...Array(7)].map((_, c) => {
      const d = addDays(first, r * 7 + c);
      const cls = [
        'mini-day',
        d.slice(0, 7) !== month.slice(0, 7) && 'is-other',
        d === today && 'is-today',
        d === ui.cursor && 'is-selected',
        ui.view !== 'month' && d >= rs && d <= re && 'in-range',
        busy.has(d) && 'has-ev',
      ].filter(Boolean).join(' ');
      return `<button type="button" role="gridcell" class="${cls}" data-mini-date="${d}" tabindex="${d === focusDate ? 0 : -1}"
        aria-label="${esc(fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }))}${busy.has(d) ? ', has events' : ''}"
        ${d === today ? 'aria-current="date"' : ''} aria-pressed="${d === ui.cursor}">${fromISO(d).getDate()}</button>`;
    });
    rows.push(`<div role="row" class="mini-row">${cells.join('')}</div>`);
  }
  const dows = [...Array(7)].map((_, i) => addDays(first, i));
  return `<section class="mini-cal" aria-labelledby="miniTitle">
    <div class="mini-head">
      <h2 class="mini-title" id="miniTitle">${esc(fmtDate(month, { month: 'long', year: 'numeric' }))}</h2>
      <button type="button" class="icon-btn sm" data-mini-nav="-1" aria-label="Previous month">${icon('chevron-left')}</button>
      <button type="button" class="icon-btn sm" data-mini-nav="1" aria-label="Next month">${icon('chevron-right')}</button>
    </div>
    <div class="mini-grid" role="grid" aria-labelledby="miniTitle">
      <div role="row" class="mini-row mini-dows">${dows.map((d) => `<span role="columnheader" aria-label="${fmtDate(d, { weekday: 'long' })}">${fmtDate(d, { weekday: 'narrow' })}</span>`).join('')}</div>
      ${rows.join('')}
    </div>
  </section>`;
}

function categories() {
  const [rs, re] = visibleRange();
  const counts = {};
  store.occurrences(rs, re, { all: true }).forEach((o) => (counts[o.category] = (counts[o.category] || 0) + 1));
  return `<section class="sb-section" aria-labelledby="calsH">
    <div class="sb-h-row"><h2 class="sb-h" id="calsH">Calendars</h2>
      <button type="button" class="icon-btn xs" data-cat-fresh aria-label="Give every label a fresh colour" title="Fresh colours">${icon('sparkles')}</button></div>
    <ul class="cat-list">
      ${store.state.categories
        .map(
          (c) => `<li class="cat-item ${store.state.hidden[c.id] ? 'is-hidden' : ''}" style="--c:${c.color};--on-c:${onColor(c.color)}">
          <label class="cat-label" data-cat="${c.id}" title="Show or hide ${esc(c.name)}">
            <input type="checkbox" id="cat-${c.id}" data-cat-toggle="${c.id}" ${store.state.hidden[c.id] ? '' : 'checked'}>
            <span class="cat-chip" data-style="${c.style || 'tint'}" aria-hidden="true">${icon(catIcon(c))}</span>
            <span class="cat-name">${esc(c.name)}</span>
          </label>
          <span class="cat-count" aria-label="${counts[c.id] || 0} in view">${counts[c.id] || 0}</span>
          <button type="button" class="icon-btn xs cat-edit" data-cat-edit="${c.id}" aria-label="Edit label ${esc(c.name)}" title="Edit label">${icon('edit')}</button>
        </li>`,
        )
        .join('')}
    </ul>
    <details class="label-add" id="labelAdd">
      <summary>${icon('plus')} Add a label</summary>
      <form class="label-form" data-label-form>
        <label class="sr-only" for="labelName">Label name</label>
        <input id="labelName" name="name" class="input input-sm" maxlength="40" placeholder="e.g. Side project" autocomplete="off">
        <div class="swatches" role="radiogroup" aria-label="Label color">
          ${store.LABEL_COLORS.map((col, i) => `<button type="button" role="radio" class="swatch" style="--c:${col}" data-swatch="${col}" aria-checked="${col === labelColor}" aria-label="Color ${i + 1}" tabindex="${col === labelColor ? 0 : -1}"></button>`).join('')}
        </div>
        <button type="submit" class="btn btn-soft btn-sm">Add</button>
      </form>
    </details>
  </section>`;
}

function reminders() {
  const today = todayISO();
  const nowAbs = nowMinutes();
  const list = store
    .occurrences(today, addDays(today, 7))
    .filter((o) => o.reminder != null)
    .map((o) => ({ o, mins: (fromISO(o.date) - fromISO(today)) / 60000 + toMin(o.start) - nowAbs }))
    .filter((x) => x.mins > 0)
    .slice(0, 5);
  const canAsk = 'Notification' in window && Notification.permission === 'default';
  return `<section class="sb-section" aria-labelledby="remH">
    <h2 class="sb-h" id="remH">Upcoming reminders</h2>
    ${list.length
      ? `<ul class="rem-list">${list
          .map(({ o, mins }) => {
            const c = store.getCategory(o.category).color;
            return `<li><button type="button" class="rem-item" data-open-key="${o.key}" style="--c:${c}">
              <span class="rem-bar"></span>
              <span class="rem-main"><span class="rem-title">${esc(o.title)}</span>
              <span class="rem-meta">${esc(relDay(o.date))} · ${fmtTime(o.start)}</span></span>
              <span class="rem-when">${icon('bell')}${fmtCountdown(mins)}</span>
            </button></li>`;
          })
          .join('')}</ul>`
      : '<p class="muted small">No reminders in the next 7 days.</p>'}
    ${canAsk ? `<button type="button" class="btn btn-ghost btn-sm btn-block" data-enable-notifs>${icon('bell')} Enable desktop notifications</button>` : ''}
  </section>`;
}

export function renderSidebar(el) {
  // Keep any text the user is typing across re-renders.
  const keep = {};
  el.querySelectorAll('input[id]:not([type="checkbox"])').forEach((i) => i.value && (keep[i.id] = i.value));
  const labelOpen = el.querySelector('#labelAdd')?.open;
  const doneOpen = el.querySelector('.task-done')?.open;
  const open = store.state.tasks.filter((t) => !t.done).length;

  const replaced = setHTML(el, `<div class="sb-inner">
    <button type="button" class="btn btn-primary btn-new" data-new-event>${icon('plus')}<span>New event</span><kbd>N</kbd></button>
    ${miniCal()}
    ${categories()}
    ${todayGoalTasksHTML()}
    ${reminders()}
    <section class="sb-section" aria-labelledby="tasksH">
      <h2 class="sb-h" id="tasksH">Unscheduled tasks <span class="count">${open}</span></h2>
      ${taskListHTML('sb')}
    </section>
    <p class="sb-foot small muted">${store.storageAvailable() ? 'Saved on this device' : `${icon('alert')} Storage unavailable — changes won't persist`}</p>
  </div>`);
  if (!replaced) return;

  Object.entries(keep).forEach(([id, v]) => {
    const i = el.querySelector(`#${CSS.escape(id)}`);
    if (i) i.value = v;
  });
  if (labelOpen) el.querySelector('#labelAdd').open = true;
  if (doneOpen && el.querySelector('.task-done')) el.querySelector('.task-done').open = true;
}

export function initSidebar(el) {
  el.addEventListener('click', async (e) => {
    const t = e.target;
    const nav = t.closest('[data-mini-nav]');
    if (nav) {
      ui.miniMonth = startOfMonth(addMonths(ui.miniMonth, Number(nav.dataset.miniNav)));
      miniFocus = null;
      return requestRender();
    }
    const day = t.closest('[data-mini-date]');
    if (day) {
      miniFocus = day.dataset.miniDate;
      goToDate(day.dataset.miniDate);
      if (!ui.desktop) ui.drawerOpen = false;
      return;
    }
    const edit = t.closest('[data-cat-edit]');
    if (edit) return openLabelEditor(edit.dataset.catEdit);
    if (t.closest('[data-cat-fresh]')) return refreshLabelColors();
    const sw = t.closest('[data-swatch]');
    if (sw) {
      labelColor = sw.dataset.swatch;
      el.querySelectorAll('[data-swatch]').forEach((s) => {
        s.setAttribute('aria-checked', String(s === sw));
        s.tabIndex = s === sw ? 0 : -1;
      });
      return;
    }
    const rem = t.closest('[data-open-key]');
    if (rem) return openOccurrenceByKey(rem.dataset.openKey);
    if (t.closest('[data-enable-notifs]')) {
      const p = await Notification.requestPermission();
      toast(p === 'granted' ? 'Desktop notifications enabled.' : 'Notifications were not enabled. Reminders will still show in the app.', { type: p === 'granted' ? 'success' : 'info' });
      requestRender();
    }
  });

  el.addEventListener('change', (e) => {
    const c = e.target.closest('[data-cat-toggle]');
    if (c) store.toggleCategory(c.dataset.catToggle, c.checked);
  });

  el.addEventListener('submit', (e) => {
    const f = e.target.closest('[data-label-form]');
    if (!f) return;
    e.preventDefault();
    const cat = store.addCategory(f.name.value, labelColor);
    if (cat) {
      toast(`Added label “${cat.name}”`, { type: 'success' });
      f.name.value = '';
    } else f.name.focus();
  });

  // Mini calendar keyboard navigation (roving tabindex).
  el.addEventListener('keydown', (e) => {
    const day = e.target.closest('[data-mini-date]');
    if (day) {
      const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
      let nd = null;
      if (moves[e.key]) nd = addDays(day.dataset.miniDate, moves[e.key]);
      else if (e.key === 'PageUp') nd = addMonths(day.dataset.miniDate, -1);
      else if (e.key === 'PageDown') nd = addMonths(day.dataset.miniDate, 1);
      if (!nd) return;
      e.preventDefault();
      miniFocus = nd;
      if (nd.slice(0, 7) !== ui.miniMonth.slice(0, 7)) {
        ui.miniMonth = startOfMonth(nd);
        requestRender();
        requestAnimationFrame(() => requestAnimationFrame(() => el.querySelector(`[data-mini-date="${nd}"]`)?.focus()));
      } else {
        el.querySelectorAll('[data-mini-date]').forEach((b) => (b.tabIndex = -1));
        const b = el.querySelector(`[data-mini-date="${nd}"]`);
        b.tabIndex = 0;
        b.focus();
      }
      return;
    }
    const sw = e.target.closest('[data-swatch]');
    if (sw && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      const all = [...el.querySelectorAll('[data-swatch]')];
      const next = all[(all.indexOf(sw) + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length];
      next.click();
      next.focus();
    }
  });
}
