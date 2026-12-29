// Todos tab: type a todo in plain words and it is sorted for you (goal, zone, horizon).
// One list (store.state.todos) is shown as Day, Week, Year, Calendar, Goals and Done views.
// The Sunday review (roll overdue todos forward, progress per goal) runs by itself.
import * as store from './store.js';
import { requestRender, ui } from './context.js';
import { addDays, fmtDate, fmtShortDate, relDay, todayISO } from './date.js';
import { weekStart } from './calendar.js';
import { openGoalEditor } from './goals.js';
import { announce, esc, icon, openModal, toast } from './ui.js';
import { ZONES, ZONE_INFO, horizonOf, parseTodo, reviewSunday, weeklyReview } from './todoSort.js';

export const TODO_VIEWS = [
  ['day', 'Day'],
  ['week', 'Week'],
  ['year', 'Year'],
  ['calendar', 'Calendar'],
  ['goals', 'Goals'],
  ['done', 'Done'],
];
const PLACE = { overdue: 'Day · Overdue', today: 'Day · Today', tomorrow: 'Day · Tomorrow', week: 'Week', month: 'Year · Month', quarter: 'Year · Quarter', year: 'Year · Year', later: 'Year · Later', nodate: 'Year · No date yet' };
const ZONE_ICON = { study: 'book', zones: 'focus', wants: 'sparkles' };

const today = () => todayISO();
const open = () => store.state.todos.filter((t) => !t.done);
const goalsForMatching = () => store.activeGoals().map((g) => ({ id: g.id, title: g.title, description: g.description, unit: g.unit }));
const horizon = (t) => horizonOf(t.due, today(), weekStart());
const byDue = (a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999')) || a.createdAt - b.createdAt;

// ---------- rows ----------
function chips(t) {
  const g = t.goalId ? store.getGoal(t.goalId) : null;
  const h = horizon(t);
  const date = t.due
    ? `<span class="td-chip ${h === 'overdue' && !t.done ? 'is-late' : ''}">${icon('calendar')}${esc(relDay(t.due))}${t.rolledFrom ? ` <span class="muted" title="Rolled forward from ${esc(t.rolledFrom)}">↪</span>` : ''}</span>`
    : '';
  const goal = g
    ? `<span class="td-chip td-goal" style="--c:${g.color}"><span class="cat-dot"></span>${esc(g.title)}</span>`
    : `<span class="td-chip td-unaligned">${icon('help')}Unaligned</span>`;
  const zone = `<span class="td-chip td-zone" data-zone="${t.zone}">${icon(ZONE_ICON[t.zone])}${ZONE_INFO[t.zone].label}</span>`;
  return `${date}${goal}${zone}${t.dropped ? '<span class="td-chip">Dropped</span>' : ''}`;
}
function row(t) {
  return `<li class="td-row ${t.done ? 'is-done' : ''}">
    <input type="checkbox" class="task-check" id="td-${t.id}" data-td-check="${t.id}" ${t.done ? 'checked' : ''} aria-label="${t.done ? 'Mark not done' : 'Mark done'}: ${esc(t.title)}">
    <button type="button" class="td-title" data-td-edit="${t.id}">${esc(t.title)}</button>
    <span class="td-chips">${chips(t)}</span>
  </li>`;
}
const list = (items, empty = '') => (items.length ? `<ul class="td-list">${items.map(row).join('')}</ul>` : empty ? `<p class="muted small td-empty">${empty}</p>` : '');
function section(title, items, { hint = '', empty = 'Nothing here.', cls = '' } = {}) {
  return `<section class="hb-card td-section ${cls}"><header class="hb-card-head"><h3 class="hb-label">${title}</h3><span class="hb-sub">${hint || items.length}</span></header>${list(items, empty)}</section>`;
}
const inHorizon = (...hs) => open().filter((t) => hs.includes(horizon(t))).sort(byDue);

// ---------- views ----------
function dayView() {
  const late = inHorizon('overdue');
  return `${late.length ? section(`${icon('alert')}Overdue`, late, { cls: 'is-late' }) : ''}
    ${section('Today', inHorizon('today'), { hint: fmtDate(today(), { weekday: 'long', month: 'short', day: 'numeric' }), empty: 'Nothing due today.' })}
    ${section('Tomorrow', inHorizon('tomorrow'), { hint: fmtDate(addDays(today(), 1), { weekday: 'long', month: 'short', day: 'numeric' }), empty: 'Nothing due tomorrow.' })}`;
}
function weekView() {
  const items = inHorizon('week');
  if (!items.length) return section('Rest of this week', [], { empty: 'Nothing else due this week. Today and tomorrow are in Day.' });
  const days = [...new Set(items.map((t) => t.due))];
  return days.map((d) => section(esc(fmtShortDate(d)), items.filter((t) => t.due === d), { hint: relDay(d) })).join('');
}
function yearView() {
  return `${section('Month', inHorizon('month'), { empty: 'Nothing else due this month.' })}
    ${section('Quarter', inHorizon('quarter'), { empty: 'Nothing else due this quarter.' })}
    ${section('Year', inHorizon('year'), { empty: 'Nothing else due this year.' })}
    ${inHorizon('later').length ? section('Later', inHorizon('later')) : ''}
    ${section('No date yet', inHorizon('nodate'), { empty: 'Every todo has a date.' })}`;
}
function calendarView() {
  const dated = open().filter((t) => t.due).sort(byDue);
  return `<div class="td-zones">${ZONES.map((z) => {
    const items = dated.filter((t) => t.zone === z);
    const days = [...new Set(items.map((t) => t.due))];
    return `<section class="hb-card td-section td-zone-col" data-zone="${z}"><header class="hb-card-head"><h3 class="hb-label">${icon(ZONE_ICON[z])}${ZONE_INFO[z].label}</h3><span class="hb-sub">${items.length}</span></header>
      <p class="muted small">${ZONE_INFO[z].hint}</p>
      ${days.length ? days.map((d) => `<h4 class="td-day">${esc(fmtShortDate(d))}</h4>${list(items.filter((t) => t.due === d))}`).join('') : '<p class="muted small td-empty">No dated todos.</p>'}
    </section>`;
  }).join('')}</div>`;
}
function goalsView() {
  const goals = store.activeGoals();
  const all = store.state.todos.filter((t) => !t.dropped);
  const cards = goals.map((g) => {
    const mine = all.filter((t) => t.goalId === g.id);
    const done = mine.filter((t) => t.done).length;
    const pct = mine.length ? Math.round((done / mine.length) * 100) : 0;
    return `<section class="hb-card td-section" style="--c:${g.color}"><header class="hb-card-head"><h3 class="hb-label"><span class="cat-dot"></span>${esc(g.title)}</h3><span class="hb-sub">${done} of ${mine.length} done</span></header>
      <div class="td-bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="${esc(g.title)} todos done"><span style="width:${pct}%"></span></div>
      ${list(open().filter((t) => t.goalId === g.id).sort(byDue), 'No open todos for this goal.')}</section>`;
  });
  const unaligned = open().filter((t) => !t.goalId).sort(byDue);
  const reviews = [...store.state.todoReviews].sort((a, b) => b.week.localeCompare(a.week)).slice(0, 12);
  const log = reviews.length
    ? `<ul class="td-log">${reviews.map((r) => `<li><strong>${esc(fmtDate(r.week, { month: 'short', day: 'numeric', year: 'numeric' }))}</strong>
        ${r.progress.length ? r.progress.map((p) => `<span>${esc(p.goal)}: ${p.done} of ${p.total} done</span>`).join('') : '<span class="muted">No goals yet</span>'}
        ${r.rolled.length ? `<span class="muted">Rolled forward: ${r.rolled.map((x) => esc(x.title)).join(', ')}</span>` : ''}</li>`).join('')}</ul>`
    : '<p class="muted small">The first lines appear after your first Sunday review.</p>';
  return `${goals.length ? cards.join('') : `<div class="gl-empty">${icon('target')}<h3>No goals yet</h3><p class="muted">Todos are matched to your yearly goals. Add your goals first.</p><button type="button" class="btn btn-primary" data-td-newgoal>${icon('plus')}New goal</button></div>`}
    ${section(`${icon('help')}Unaligned`, unaligned, { empty: 'Every todo fits a goal.', hint: unaligned.length ? `<button type="button" class="btn btn-soft btn-sm" data-td-unaligned>Review</button>` : '0' })}
    <section class="hb-card td-section"><header class="hb-card-head"><h3 class="hb-label">${icon('history')}Progress log</h3><span class="hb-sub">every Sunday</span></header>${log}</section>`;
}
function doneView() {
  const items = store.state.todos.filter((t) => t.done).sort((a, b) => String(b.doneAt).localeCompare(String(a.doneAt)) || b.updatedAt - a.updatedAt);
  return section('Done', items, { empty: 'Ticked-off todos collect here. Nothing is ever deleted.' });
}

function unalignedPrompt() {
  const r = store.state.todoReviews.find((x) => x.id === `tr_${reviewSunday(today())}`);
  const n = open().filter((t) => !t.goalId).length;
  if (!r || r.unaligned !== 'pending' || !n) return '';
  return `<div class="gl-prompt" style="--c:var(--accent)"><span class="gl-ic">${icon('help')}</span><p><strong>${n} todo${n === 1 ? '' : 's'} fit${n === 1 ? 's' : ''} none of your goals.</strong> Keep, drop or create a goal for ${n === 1 ? 'it' : 'each'}.</p>
    <button type="button" class="btn btn-primary btn-sm" data-td-unaligned>Review</button><button type="button" class="btn btn-ghost btn-sm" data-td-unaligned-later>Not now</button></div>`;
}

export function renderTodos(main) {
  if (!ui.todoView) ui.todoView = 'day';
  const counts = {
    day: inHorizon('overdue', 'today', 'tomorrow').length,
    week: inHorizon('week').length,
    year: inHorizon('month', 'quarter', 'year', 'later', 'nodate').length,
    calendar: open().filter((t) => t.due).length,
    goals: store.activeGoals().length,
    done: store.state.todos.filter((t) => t.done).length,
  };
  const views = { day: dayView, week: weekView, year: yearView, calendar: calendarView, goals: goalsView, done: doneView };
  main.innerHTML = `<div class="hb gl td" role="region" aria-label="Todos">
    <div class="gl-head"><div><h2 class="gl-title">Todos</h2><p class="muted small">Type it in plain words. It's matched to a goal and a zone, and shows up in the right view by its date.</p></div></div>
    <form class="td-add" data-td-add>
      <label class="sr-only" for="tdInput">New todo</label>
      <input id="tdInput" class="input" name="text" maxlength="200" autocomplete="off" placeholder="e.g. Finish chapter 3 of the Python course by Friday">
      <button type="submit" class="btn btn-primary">${icon('plus')}Add</button>
    </form>
    ${unalignedPrompt()}
    <div class="seg td-views" role="tablist" aria-label="Todo views">${TODO_VIEWS.map(([v, label]) => `<button type="button" role="tab" data-td-view="${v}" aria-selected="${ui.todoView === v}">${label}<span class="td-count">${counts[v]}</span></button>`).join('')}</div>
    <div class="td-body">${views[ui.todoView]()}</div>
  </div>`;
}

// ---------- add, edit, review ----------
function addFromText(text) {
  const p = parseTodo(text, { today: today(), goals: goalsForMatching() });
  const t = store.addTodo(p);
  if (!t) return;
  const g = t.goalId ? store.getGoal(t.goalId) : null;
  const where = PLACE[horizon(t)];
  const msg = `Added to ${where} · ${g ? g.title : 'Unaligned'} · ${ZONE_INFO[t.zone].label}${p.zoneGuessed ? ' (best guess)' : ''}`;
  toast(msg, { type: 'success', timeout: 7000, action: { label: 'Change', fn: () => openTodoEditor(t.id) } });
  announce(msg);
}

export function openTodoEditor(id) {
  const t = store.getTodo(id);
  if (!t) return;
  const goals = store.activeGoals();
  const goalOpts = [`<option value="">Unaligned (no goal)</option>`, ...goals.map((g) => `<option value="${g.id}" ${t.goalId === g.id ? 'selected' : ''}>${esc(g.title)}</option>`)];
  if (t.goalId && !goals.some((g) => g.id === t.goalId)) goalOpts.push(`<option value="${t.goalId}" selected>${esc(store.getGoal(t.goalId)?.title || 'Old goal')}</option>`);
  const m = openModal({
    className: 'modal-md hb-editor',
    labelledBy: 'tdEdTitle',
    sheet: true,
    html: `<div class="dlg-head"><h2 class="dlg-title" id="tdEdTitle">Edit todo</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <form class="dlg-body hb-form" id="tdForm" novalidate>
      <div class="field"><label class="field-label" for="tdTitle">Todo</label><input id="tdTitle" name="title" class="input" maxlength="140" value="${esc(t.title)}" required></div>
      <div class="field-row two">
        <div class="field"><label class="field-label" for="tdDue">Due</label><input id="tdDue" name="due" type="date" class="input" value="${esc(t.due || '')}"></div>
        <div class="field"><label class="field-label" for="tdGoal">Goal</label><select id="tdGoal" name="goal" class="input">${goalOpts.join('')}</select></div>
      </div>
      <fieldset class="field"><legend class="field-label">Zone</legend>
        <div class="seg seg-full seg-sm">${ZONES.map((z) => `<label class="seg-opt" title="${ZONE_INFO[z].hint}"><input type="radio" name="zone" value="${z}" ${t.zone === z ? 'checked' : ''}><span>${icon(ZONE_ICON[z])}${ZONE_INFO[z].label}</span></label>`).join('')}</div>
        <p class="muted small">${ZONES.map((z) => `<strong>${ZONE_INFO[z].label}</strong>: ${ZONE_INFO[z].hint}`).join(' · ')}</p></fieldset>
      ${t.rolledFrom ? `<p class="muted small">Rolled forward from ${esc(fmtDate(t.rolledFrom, { weekday: 'short', month: 'short', day: 'numeric' }))} at a Sunday review.</p>` : ''}
    </form>
    <div class="dlg-foot">
      ${t.done ? `<button type="button" class="btn btn-ghost" data-td-reopen>${icon('undo')}<span>Not done</span></button>` : `<button type="button" class="btn btn-ghost btn-danger-text" data-td-drop>${icon('archive')}<span>Drop</span></button>`}
      <span class="spacer"></span>
      <button type="button" class="btn btn-ghost" data-close>Cancel</button>
      <button type="submit" form="tdForm" class="btn btn-primary">${icon('check')}Save</button>
    </div>`,
    initialFocus: '#tdTitle',
  });
  const f = m.el.querySelector('#tdForm');
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!f.title.value.trim()) return f.title.focus();
    store.updateTodo(id, { title: f.title.value, due: f.due.value || null, goalId: f.goal.value || null, zone: f.zone.value });
    m.close();
    const nt = store.getTodo(id);
    toast(`Saved · now in ${PLACE[horizon(nt)]}`, { type: 'success' });
  });
  m.el.addEventListener('click', (e) => {
    if (e.target.closest('[data-td-drop]')) {
      store.setTodoDone(id, true, { dropped: true });
      m.close();
      toast(`Dropped “${t.title}”. It stays in Done.`, { action: { label: 'Undo', fn: () => store.setTodoDone(id, false) } });
    }
    if (e.target.closest('[data-td-reopen]')) {
      store.setTodoDone(id, false);
      m.close();
    }
  });
}

/** The weekly question for todos that fit no goal: assign, drop, create a goal, or keep. */
function openUnalignedReview() {
  const reviewId = `tr_${reviewSunday(today())}`;
  const goals = store.activeGoals();
  const render = () =>
    open()
      .filter((t) => !t.goalId)
      .map(
        (t) => `<li class="td-ua" data-ua="${t.id}"><span class="td-ua-title">${esc(t.title)}${t.due ? ` <span class="muted small">· ${esc(relDay(t.due))}</span>` : ''}</span>
          <span class="td-ua-acts">
            ${goals.length ? `<select class="input input-sm" data-ua-goal aria-label="Move ${esc(t.title)} to a goal"><option value="">Move to goal…</option>${goals.map((g) => `<option value="${g.id}">${esc(g.title)}</option>`).join('')}</select>` : ''}
            <button type="button" class="btn btn-ghost btn-sm" data-ua-new>${icon('target')}New goal</button>
            <button type="button" class="btn btn-ghost btn-sm btn-danger-text" data-ua-drop>${icon('archive')}Drop</button>
          </span></li>`,
      )
      .join('') || '<li class="muted">All sorted. Nice.</li>';
  const m = openModal({
    className: 'modal-md',
    labelledBy: 'uaTitle',
    sheet: true,
    html: `<div class="dlg-head"><h2 class="dlg-title" id="uaTitle">Todos without a goal</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
      <div class="dlg-body"><p class="muted small">For each one: move it to a goal, create a goal for it, or drop it. Anything you leave stays on your list; you'll be asked again next week.</p><ul class="td-ua-list" id="uaList">${render()}</ul></div>
      <div class="dlg-foot"><span class="spacer"></span><button type="button" class="btn btn-primary" data-close>Done</button></div>`,
    onClose: () => store.setReviewUnaligned(reviewId, 'asked'),
  });
  const ul = m.el.querySelector('#uaList');
  ul.addEventListener('change', (e) => {
    const li = e.target.closest('[data-ua]');
    if (li && e.target.matches('[data-ua-goal]') && e.target.value) {
      store.updateTodo(li.dataset.ua, { goalId: e.target.value });
      ul.innerHTML = render();
    }
  });
  ul.addEventListener('click', (e) => {
    const li = e.target.closest('[data-ua]');
    if (!li) return;
    if (e.target.closest('[data-ua-drop]')) {
      store.setTodoDone(li.dataset.ua, true, { dropped: true });
      ul.innerHTML = render();
    }
    if (e.target.closest('[data-ua-new]')) {
      m.close();
      openGoalEditor();
    }
  });
}

// ---------- the Sunday review, run automatically ----------
/** Runs the review for the latest Sunday once (on any device). Skips Sundays before the first todo existed. */
export function runTodoMaintenance() {
  const todos = store.state.todos;
  if (!todos.length) return;
  const review = weeklyReview({ todos, goals: store.activeGoals(), today: today() });
  if (store.state.todoReviews.some((r) => r.id === review.id)) return;
  const firstTodo = Math.min(...todos.map((t) => t.createdAt || Date.now()));
  if (firstTodo > new Date(`${review.week}T23:59:59`).getTime()) return;
  if (!store.saveTodoReview(review)) return;
  const n = review.rolled.length;
  toast(n ? `Sunday review: moved ${n} overdue todo${n === 1 ? '' : 's'} to ${relDay(review.rolled[0].to)}.` : 'Sunday review done: progress per goal is in Todos → Goals.', {
    timeout: 9000,
    action: { label: 'See', fn: () => ((ui.todoView = 'goals'), (location.hash = '#todos')) },
  });
}

export function initTodos(main) {
  main.addEventListener('submit', (e) => {
    const form = e.target.closest('[data-td-add]');
    if (!form || ui.tab !== 'todos') return;
    e.preventDefault();
    const text = form.text.value.trim();
    if (!text) return form.text.focus();
    addFromText(text);
    form.text.value = '';
    requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById('tdInput')?.focus()));
  });
  main.addEventListener('change', (e) => {
    const c = e.target.closest('[data-td-check]');
    if (!c || ui.tab !== 'todos') return;
    store.setTodoDone(c.dataset.tdCheck, c.checked);
  });
  main.addEventListener('click', (e) => {
    if (ui.tab !== 'todos') return;
    const v = e.target.closest('[data-td-view]');
    if (v) {
      ui.todoView = v.dataset.tdView;
      return requestRender();
    }
    const ed = e.target.closest('[data-td-edit]');
    if (ed) return openTodoEditor(ed.dataset.tdEdit);
    if (e.target.closest('[data-td-unaligned]')) return openUnalignedReview();
    if (e.target.closest('[data-td-unaligned-later]')) return store.setReviewUnaligned(`tr_${reviewSunday(today())}`, 'asked');
    if (e.target.closest('[data-td-newgoal]')) return openGoalEditor();
  });
  // Give sync a moment to bring in the shared list first, then check now and then.
  setTimeout(runTodoMaintenance, 6000);
  setInterval(() => !document.hidden && runTodoMaintenance(), 10 * 60_000);
  document.addEventListener('visibilitychange', () => !document.hidden && setTimeout(runTodoMaintenance, 3000));
}

export const focusTodoInput = () => document.getElementById('tdInput')?.focus();
