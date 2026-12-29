// Year tab: yearly goals broken down Quarter → Month → Week → Day task, with progress roll-up,
// pace, just-in-time planning, a year heatmap and standalone habit streaks.
// Data lives in store.js (goals, goalTasks); the maths is in goalStats.js.
import * as store from './store.js';
import { requestRender, ui } from './context.js';
import { addDays, dayDiff, fmtDate, fmtTime, fromMin, isValidTime, todayISO, toMin } from './date.js';
import { esc, icon, openModal, toast, choose, announce } from './ui.js';
import { weekStart } from './calendar.js';
import { getStats, openHabitEditor } from './habits.js';
import { postAssistant } from './assistant.js';
import {
  CHILD, MAX_ACTIVE, WARN_ACTIVE, canPlan, childPeriods, createGoalStats, elapsed, periodName, periodOf, periodRange, suggestTargets,
} from './goalStats.js';

const LEVEL_NAME = { year: 'Year', quarter: 'Quarter', month: 'Month', week: 'Week' };
const thisYear = () => Number(todayISO().slice(0, 4));
const pctText = (p) => (p == null ? '–' : `${Math.round(p * 100)}%`);
const fmtNum = (n) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));
const plural = (n, w) => `${fmtNum(n)} ${w}${n === 1 ? '' : 's'}`;
const unitOf = (root) => (root.type === 'milestone' ? 'milestones' : root.unit || '');
const amount = (root, n) => `${fmtNum(n)}${unitOf(root) ? ` ${unitOf(root)}` : ''}`;

let cache = { key: '', st: null };
/** Goal stats for the current data and day (rebuilt only when something changed). */
export function goalStats() {
  const today = todayISO();
  const key = `${store.getRevision()}|${today}|${weekStart()}`;
  if (cache.key !== key) {
    cache = {
      key,
      st: createGoalStats({ goals: store.state.goals, tasks: store.state.goalTasks, today, weekStart: weekStart(), taskDate: store.goalTaskDate, habitLogs: store.habitLogs }),
    };
  }
  return cache.st;
}

export const yearTitle = () => `Year ${ui.gYear}`;
export function stepYear(dir) {
  ui.gYear += dir;
  ui.goalOpen = null;
  requestRender();
}

// ---------- check-off (calendar, sidebar and this tab) ----------
export function toggleGoalTask(id) {
  const t = store.getGoalTask(id);
  if (!t) return;
  const root = store.getGoal(t.goalId);
  const done = !t.done;
  const { changes } = store.transact(() => store.setGoalTaskDone(id, done));
  const msg = done ? `Done: ${t.title}${t.value && root?.type === 'numeric' ? ` (+${amount(root, t.value)})` : ''}` : `Not done: ${t.title}`;
  toast(msg, { type: done ? 'success' : 'info', timeout: 3000, action: { label: 'Undo', fn: () => store.revertChanges(changes) } });
  announce(msg);
}

// ---------- rendering ----------
function paceBadge(p) {
  return `<span class="gl-pace is-${p.status}">${icon(p.status === 'behind' ? 'alert' : p.status === 'done' ? 'check' : 'trend')}${p.label}</span>`;
}
function bar(pct, expected = null, color = '') {
  return `<div class="gl-bar" ${color ? `style="--c:${color}"` : ''} aria-hidden="true"><i style="width:${Math.round((pct ?? 0) * 100)}%"></i>${
    expected != null ? `<b style="left:${Math.round(Math.min(1, expected) * 100)}%" title="Expected by today"></b>` : ''
  }</div>`;
}
const gIcon = (g) => `<span class="gl-ic" style="--c:${g.color}">${icon(g.icon)}</span>`;

function goalCard(g, st, today) {
  const p = st.progress(g);
  const pace = st.pace(g);
  const curQ = periodOf('quarter', today);
  const inYear = String(g.year) === today.slice(0, 4);
  const qPlan = inYear ? st.planFor(g, 'quarter', curQ) : null;
  const qProg = qPlan ? st.progress(qPlan) : null;
  const status = g.status !== 'active' ? `<span class="gl-status">${g.status === 'completed' ? 'Completed' : 'Archived'}</span>` : paceBadge(pace);
  const label = `${g.title}: ${pctText(p.pct)} done, expected ${pctText(pace.expected)}. ${g.status === 'active' ? pace.label : g.status}.`;
  return `<article class="gl-card ${g.status !== 'active' ? 'is-muted' : ''}" style="--c:${g.color}" role="button" tabindex="0" data-goal-open="${g.id}" aria-label="${esc(label)} Open.">
    <header class="gl-card-head">${gIcon(g)}<h3>${esc(g.title)}</h3>${status}</header>
    <div class="gl-big"><strong>${pctText(p.pct)}</strong><span>${amount(g, p.actual)} of ${amount(g, p.target)}</span></div>
    ${bar(p.pct, g.status === 'active' ? pace.expected : null, g.color)}
    <p class="gl-sub">Expected ${pctText(pace.expected)} by today${g.status === 'active' && pace.status !== 'done' ? ` · ${pace.diff >= 0 ? 'ahead by' : 'behind by'} ${Math.abs(Math.round(pace.diff * 100))}%` : ''}</p>
    ${inYear && g.status === 'active'
      ? `<p class="gl-q">${qPlan ? `${curQ.slice(5)} target: <strong>${amount(g, qProg.target)}</strong> · ${fmtNum(qProg.actual)} done` : `${curQ.slice(5)} not planned yet`}</p>`
      : ''}
  </article>`;
}

function taskRow(t, today, { missed = false, showGoal = false, compact = false } = {}) {
  const root = store.getGoal(t.goalId);
  const ev = t.eventId ? store.getEvent(t.eventId) : null;
  const d = store.goalTaskDate(t);
  const meta = [
    showGoal && root ? esc(root.title) : '',
    ev ? `${fmtTime(ev.start)}–${fmtTime(ev.end)}` : '',
    t.value && root?.type === 'numeric' ? `+${esc(amount(root, t.value))}` : '',
    missed ? esc(fmtDate(d, { weekday: 'short', month: 'short', day: 'numeric' })) : '',
  ].filter(Boolean).join(' · ');
  return `<li class="gl-task ${t.done ? 'is-done' : ''} ${t.dropped ? 'is-dropped' : ''}" style="--c:${root?.color || 'var(--accent)'}">
    <button type="button" class="gl-check" data-goal-check="${t.id}" aria-pressed="${t.done}" aria-label="${esc(`${t.title}: ${t.done ? 'done, click to undo' : 'mark as done'}`)}" ${t.dropped ? 'disabled' : ''}>${icon('check')}</button>
    <span class="gl-task-main"><span class="gl-task-title">${esc(t.title)}</span>${meta ? `<span class="gl-task-meta">${meta}</span>` : ''}</span>
    ${missed
      ? `<span class="gl-task-acts"><button type="button" class="btn btn-soft btn-sm" data-gt-move="${t.id}">Move to tomorrow</button><button type="button" class="btn btn-ghost btn-sm" data-gt-drop="${t.id}">Drop</button></span>`
      : t.dropped ? '<span class="gl-task-meta">Dropped</span>' : compact ? '' : `<button type="button" class="icon-btn xs" data-gt-del="${t.id}" aria-label="Delete task ${esc(t.title)}">${icon('x')}</button>`}
  </li>`;
}

function heatCard(st, year, today) {
  const heat = st.heat(year);
  const first = `${year}-01-01`;
  const start = addDays(first, -((new Date(`${first}T12:00:00`).getDay() - weekStart() + 7) % 7));
  const cols = [];
  for (let w = start; w <= `${year}-12-31`; w = addDays(w, 7)) cols.push(w);
  const max = Math.max(1, ...heat.values());
  const lv = (n) => (!n ? 'lv0' : n / max < 0.34 ? 'lv1' : n / max < 0.67 ? 'lv2' : n / max < 1 ? 'lv3' : 'lv4');
  let cells = '';
  cols.forEach((w, c) => {
    for (let r = 0; r < 7; r++) {
      const d = addDays(w, r);
      if (!d.startsWith(String(year))) continue;
      const n = heat.get(d) || 0;
      const future = d > today;
      cells += `<i class="hb-hm ${future ? 'lv-x' : lv(n)} ${d === today ? 'is-today' : ''}" style="grid-column:${c + 1};grid-row:${r + 1}" title="${esc(`${fmtDate(d, { weekday: 'short', month: 'short', day: 'numeric' })}: ${n ? plural(n, 'goal item') + ' done' : future ? 'upcoming' : 'nothing logged'}`)}"></i>`;
    }
  });
  const days = [...heat.values()].length;
  return `<section class="hb-card gl-heat-card" aria-labelledby="glHeatH">
    <header class="hb-card-head"><h2 class="hb-label" id="glHeatH">Goal activity · ${year}</h2><span class="hb-sub">${plural(days, 'active day')}</span></header>
    <div class="gl-heat" style="--cols:${cols.length}" role="img" aria-label="${esc(`Goal work done on ${plural(days, 'day')} in ${year}.`)}">${cells}</div>
    <div class="hb-legend" aria-hidden="true"><span>Less</span><i class="hb-hm lv0"></i><i class="hb-hm lv1"></i><i class="hb-hm lv2"></i><i class="hb-hm lv3"></i><i class="hb-hm lv4"></i><span>More</span></div>
  </section>`;
}

function habitsCard() {
  const hs = getStats();
  const list = store.state.habits.filter((h) => !h.archived && !h.goalId);
  if (!list.length) return '';
  return `<section class="hb-card" aria-labelledby="glHabH">
    <header class="hb-card-head"><h2 class="hb-label" id="glHabH">Standalone habits</h2><button type="button" class="btn btn-ghost btn-sm" data-goto-progress>${icon('habit')}Open Progress</button></header>
    <ul class="gl-habits">${list
      .map((h) => {
        const s = hs.habitStreak(h);
        const unit = h.freq === 'weekly' ? 'week' : 'day';
        return `<li style="--c:${h.color}"><span class="gl-ic" style="--c:${h.color}">${icon(h.icon)}</span><span class="gl-hab-name">${esc(h.name)}</span>
          <span class="gl-streak"><strong>${s.current}</strong> ${unit}${s.current === 1 ? '' : 's'}</span><span class="gl-best">best ${s.best}</span></li>`;
      })
      .join('')}</ul>
  </section>`;
}

function overview(st, today) {
  const year = ui.gYear;
  const goals = store.yearGoals(year).sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || a.createdAt - b.createdAt);
  const active = store.activeGoals();
  const isThis = year === thisYear();
  const prompts = isThis ? goals.filter((g) => g.status === 'active').flatMap((g) => st.unplanned(g).map((u) => ({ ...u, g }))) : [];
  const todays = store.state.goalTasks.filter((t) => store.goalTaskDate(t) === today && !t.dropped && store.getGoal(t.goalId));
  const missed = isThis ? st.missed() : [];
  const yearPct = elapsed('year', String(year), today);

  const head = `<div class="gl-head">
      <div><h2 class="gl-title">Your ${year} goals</h2><p class="muted small">${isThis ? `${Math.round(yearPct * 100)}% of the year has passed` : year < thisYear() ? 'A past year: goals stay here for reference' : 'Plan ahead for next year'}</p></div>
      <div class="gl-head-acts">${active.length ? `<button type="button" class="btn btn-outline" data-review>${icon('history')}Weekly review</button>` : ''}
      <button type="button" class="btn btn-primary" data-goal-new ${active.length >= MAX_ACTIVE ? 'aria-disabled="true"' : ''}>${icon('plus')}New goal</button></div>
    </div>
    ${isThis && reviewDue(today) ? `<div class="gl-prompt gl-review-due" style="--c:var(--accent)"><span class="gl-ic">${icon('history')}</span><p><strong>Your weekly review is ready.</strong> See how ${esc(periodName('week', reviewWeeks(today).lastWeek))} went, then plan this week.</p>
      <button type="button" class="btn btn-primary btn-sm" data-review>Start review</button><button type="button" class="btn btn-ghost btn-sm" data-review-skip>Skip</button></div>` : ''}
    ${active.length > WARN_ACTIVE ? `<p class="gl-note">${icon('info')}You have ${active.length} active goals${active.length >= MAX_ACTIVE ? ` (the most you can have is ${MAX_ACTIVE})` : ''}. Fewer goals usually means more progress on each.</p>` : ''}`;

  const promptHtml = prompts
    .map(
      (p) => `<div class="gl-prompt" style="--c:${p.g.color}">${gIcon(p.g)}<p><strong>${esc(periodName(p.level, p.period))}</strong> isn't planned yet for “${esc(p.g.title)}”. A quick target keeps it on track.</p>
      <button type="button" class="btn btn-soft btn-sm" data-plan="${p.g.id}|${p.level}|${p.period}|${p.parent.id}">Plan ${esc(periodName(p.level, p.period, { short: true }))}</button></div>`,
    )
    .join('');

  const todayCard = todays.length || missed.length
    ? `<section class="hb-card" aria-labelledby="glTodayH">
        <header class="hb-card-head"><h2 class="hb-label" id="glTodayH">Today's goal tasks</h2><span class="hb-sub">${todays.filter((t) => t.done).length}/${todays.length} done</span></header>
        ${todays.length ? `<ul class="gl-tasks">${todays.map((t) => taskRow(t, today, { showGoal: true })).join('')}</ul>` : '<p class="muted small">Nothing planned for today.</p>'}
        ${missed.length ? `<h3 class="gl-h3">${icon('alert')}Missed (${missed.length})</h3><ul class="gl-tasks">${missed.slice(0, 12).map((t) => taskRow(t, today, { missed: true, showGoal: true })).join('')}</ul>` : ''}
      </section>`
    : '';

  const cards = goals.length
    ? `<div class="gl-grid">${goals.map((g) => goalCard(g, st, today)).join('')}</div>`
    : `<div class="gl-empty">${icon('target')}<h3>No goals for ${year} yet</h3><p class="muted">Set up to ${MAX_ACTIVE} yearly goals, then break each one into quarters, months and weeks as you go.</p>
        <button type="button" class="btn btn-primary" data-goal-new>${icon('plus')}Set a goal</button></div>`;

  return `${head}${promptHtml}${cards}${todayCard}${heatCard(st, year, today)}${reflectionsCard()}${habitsCard()}`;
}

function periodTiles(root, parent, st, today, selected) {
  const kids = st.children(parent);
  if (!kids.length) return '';
  const level = kids[0].level;
  return `<div class="gl-tiles gl-tiles-${level}" role="list">${kids
    .map((k) => {
      const name = periodName(level, k.period, { short: level !== 'week' });
      const p = k.progress;
      const sel = selected === k.period;
      const state = k.plan
        ? `<span class="gl-tile-amt">${amount(root, p.actual)} / ${amount(root, p.target)}</span>${bar(p.pct, null, root.color)}`
        : k.unlocked
          ? `<span class="gl-tile-amt muted">${p.actual ? `${amount(root, p.actual)} logged · ` : ''}Not planned yet</span>
             <button type="button" class="btn btn-soft btn-xs" data-plan="${root.id}|${level}|${k.period}|${parent.id}">Plan this now</button>`
          : `<span class="gl-tile-amt muted">Not planned yet</span><span class="gl-lock">${icon('clock')}Opens ${esc(fmtDate(addDays(k.from, -7), { month: 'short', day: 'numeric' }))}</span>`;
      return `<div class="gl-tile ${sel ? 'is-selected' : ''} ${k.current ? 'is-current' : ''} ${k.past ? 'is-past' : ''}" role="listitem">
        <button type="button" class="gl-tile-name" data-gsel="${level}|${k.period}" aria-pressed="${sel}">${esc(name)}${k.current ? ' <em>now</em>' : ''}</button>
        ${state}
        ${k.plan ? `<button type="button" class="icon-btn xs gl-tile-edit" data-plan="${root.id}|${level}|${k.period}|${parent.id}" aria-label="Edit ${esc(name)} plan">${icon('edit')}</button>` : ''}
      </div>`;
    })
    .join('')}</div>`;
}

function weekTasks(root, weekKey, parentId, today) {
  const days = [...Array(7)].map((_, i) => addDays(weekKey, i));
  const tasks = store.state.goalTasks.filter((t) => t.goalId === root.id && days.includes(store.goalTaskDate(t)));
  const done = tasks.filter((t) => t.done).length;
  const defDay = days.includes(today) ? today : days[0];
  return `<section class="hb-card gl-week" aria-labelledby="glWeekH">
    <header class="hb-card-head"><h2 class="hb-label" id="glWeekH">Day tasks · ${esc(periodName('week', weekKey))}</h2><span class="hb-sub">${done}/${tasks.length} done</span></header>
    <div class="gl-days">${days
      .map((d) => {
        const list = tasks.filter((t) => store.goalTaskDate(t) === d);
        return `<div class="gl-day ${d === today ? 'is-today' : ''}"><h4>${esc(fmtDate(d, { weekday: 'short', day: 'numeric' }))}</h4>
          ${list.length ? `<ul class="gl-tasks">${list.map((t) => taskRow(t, today, { missed: !t.done && !t.dropped && d < today })).join('')}</ul>` : '<p class="muted small">–</p>'}</div>`;
      })
      .join('')}</div>
    <form class="gl-add" data-gt-form="${root.id}|${parentId}">
      <label class="sr-only" for="glTaskTitle">New task</label>
      <input id="glTaskTitle" name="title" class="input input-sm" maxlength="120" placeholder="${root.type === 'numeric' ? 'e.g. Read 30 pages' : 'e.g. Draft chapter outline'}" autocomplete="off" required>
      <label class="sr-only" for="glTaskDay">Day</label>
      <select id="glTaskDay" name="date" class="input input-sm">${days.map((d) => `<option value="${d}" ${d === defDay ? 'selected' : ''}>${esc(fmtDate(d, { weekday: 'short', day: 'numeric' }))}</option>`).join('')}</select>
      ${root.type === 'numeric' ? `<label class="gl-val"><span>+</span><input name="value" type="number" min="0" step="any" class="input input-sm" placeholder="0" aria-label="Value in ${esc(unitOf(root) || 'units')}"><span class="muted">${esc(unitOf(root))}</span></label>` : ''}
      <label class="sr-only" for="glTaskTime">Time (optional)</label>
      <input id="glTaskTime" name="time" type="time" class="input input-sm" title="Optional: put it on your calendar">
      <select name="dur" class="input input-sm" aria-label="Duration">${[15, 30, 45, 60, 90, 120].map((m) => `<option value="${m}" ${m === 30 ? 'selected' : ''}>${m < 60 ? `${m} min` : `${m / 60} h`}</option>`).join('')}</select>
      <button type="submit" class="btn btn-primary btn-sm">${icon('plus')}Add</button>
    </form>
    <p class="hint small">With a time, the task also goes on your calendar in this goal's colour.</p>
  </section>`;
}

/** Habits that count toward this goal, with their streak and what they've added this year. */
function linkedHabits(root, today) {
  const hs = getStats();
  const list = store.state.habits.filter((h) => h.goalId === root.id);
  const logs = store.habitLogs(root.id).filter((l) => l.date.startsWith(String(root.year)));
  const add = `<button type="button" class="btn btn-ghost btn-sm" data-goal-habit="${root.id}">${icon('plus')}New linked habit</button>`;
  const body = list.length
    ? `<ul class="gl-habits">${list
        .map((h) => {
          const n = logs.filter((l) => l.habitId === h.id);
          const sum = n.reduce((a, l) => a + l.value, 0);
          const s = hs.habitStreak(h);
          const doneToday = store.isDoneOn(h.id, today);
          return `<li style="--c:${h.color}"><span class="gl-ic" style="--c:${h.color}">${icon(h.icon)}</span>
            <span class="gl-hab-name">${esc(h.name)}${h.archived ? ' <span class="muted">(archived)</span>' : ''}<span class="gl-task-meta">${
              root.type === 'numeric' ? `+${esc(amount(root, h.goalValue ?? 1))} per check-off · ${esc(amount(root, sum))} this year` : `${plural(n.length, 'check-off')} this year`
            } · ${s.current} ${h.freq === 'weekly' ? 'week' : 'day'} streak</span></span>
            ${!h.archived ? `<button type="button" class="ev-habit ${doneToday ? 'is-on' : ''}" data-habit-check="${h.id}" data-date="${today}" aria-pressed="${doneToday}" aria-label="${esc(`${h.name}: ${doneToday ? 'done today, click to undo' : 'mark done today'}`)}">${icon('check')}</button>` : ''}
            <button type="button" class="icon-btn xs" data-habit-edit="${h.id}" aria-label="Edit ${esc(h.name)}">${icon('edit')}</button></li>`;
        })
        .join('')}</ul>`
    : `<p class="muted small">No habits count toward this goal yet. Link one to log progress every time you check it off${root.type === 'numeric' ? ` (e.g. +20 pages a day)` : ''}. You can also link an existing habit from its editor.</p>`;
  return `<section class="hb-card" aria-labelledby="glHabLinkH"><header class="hb-card-head"><h2 class="hb-label" id="glHabLinkH">Linked habits</h2>${add}</header>${body}</section>`;
}

function detail(root, st, today) {
  const p = st.progress(root);
  const pace = st.pace(root);
  const year = String(root.year);
  const inYear = year === today.slice(0, 4);
  // Drill-down selection: defaults to the current period (or the first one for other years).
  const qKey = ui.gSel.quarter?.startsWith(year) ? ui.gSel.quarter : inYear ? periodOf('quarter', today) : `${year}-Q1`;
  const qPlan = st.planFor(root, 'quarter', qKey);
  const months = childPeriods('quarter', qKey);
  const mKey = months.includes(ui.gSel.month) ? ui.gSel.month : months.includes(periodOf('month', today)) ? periodOf('month', today) : months[0];
  const mPlan = st.planFor(root, 'month', mKey);
  const weeks = childPeriods('month', mKey, weekStart());
  const wKey = weeks.includes(ui.gSel.week) ? ui.gSel.week : weeks.includes(periodOf('week', today, weekStart())) ? periodOf('week', today, weekStart()) : weeks[0];
  const wPlan = st.planFor(root, 'week', wKey);
  const taskParent = wPlan?.id || mPlan?.id || qPlan?.id || root.id;

  const ms = root.type === 'milestone'
    ? `<section class="hb-card" aria-labelledby="glMsH"><header class="hb-card-head"><h2 class="hb-label" id="glMsH">Milestones</h2><span class="hb-sub">${p.actual}/${p.target}</span></header>
        <ul class="gl-tasks">${(root.milestones || []).map((m) => `<li class="gl-task ${m.done ? 'is-done' : ''}" style="--c:${root.color}">
          <button type="button" class="gl-check" data-ms="${root.id}|${m.id}" aria-pressed="${m.done}" aria-label="${esc(`${m.title}: ${m.done ? 'done, click to undo' : 'mark as done'}`)}">${icon('check')}</button>
          <span class="gl-task-main"><span class="gl-task-title">${esc(m.title)}</span>${m.done ? `<span class="gl-task-meta">Done ${esc(fmtDate(m.doneOn, { month: 'short', day: 'numeric' }))}</span>` : ''}</span></li>`).join('')}</ul></section>`
    : '';

  const level = (title, parent, sel, extra = '') => `<section class="hb-card" aria-label="${esc(title)}"><header class="hb-card-head"><h2 class="hb-label">${esc(title)}</h2>${extra}</header>${periodTiles(root, parent, st, today, sel)}</section>`;
  const monthLevel = qPlan
    ? level(`Months · ${periodName('quarter', qKey)}`, qPlan, mKey)
    : `<section class="hb-card"><header class="hb-card-head"><h2 class="hb-label">Months · ${esc(periodName('quarter', qKey))}</h2></header><p class="muted small">Plan ${esc(qKey.slice(5))} first, then break it into months.</p></section>`;
  const weekLevel = mPlan
    ? level(`Weeks · ${periodName('month', mKey)}`, mPlan, wKey)
    : qPlan ? `<section class="hb-card"><header class="hb-card-head"><h2 class="hb-label">Weeks · ${esc(periodName('month', mKey))}</h2></header><p class="muted small">Plan ${esc(periodName('month', mKey))} first, then break it into weeks.</p></section>` : '';

  return `<div class="gl-detail" style="--c:${root.color}">
    <button type="button" class="btn btn-ghost btn-sm gl-back" data-goal-back>${icon('chevron-left')}All goals</button>
    <header class="gl-dhead">${gIcon(root)}<div><h2 class="gl-title">${esc(root.title)}</h2>${root.description ? `<p class="muted">${esc(root.description)}</p>` : ''}</div>
      <div class="gl-dacts">${root.status === 'active' ? `<button type="button" class="btn btn-soft btn-sm" data-goal-ai="${root.id}">${icon('sparkles')}AI breakdown</button>` : ''}<button type="button" class="btn btn-outline btn-sm" data-goal-edit="${root.id}">${icon('edit')}Edit</button></div></header>
    <section class="hb-card gl-summary">
      <div class="gl-big"><strong>${pctText(p.pct)}</strong><span>${amount(root, p.actual)} of ${amount(root, p.target)} · ${year}</span>${root.status === 'active' ? paceBadge(pace) : `<span class="gl-status">${root.status === 'completed' ? 'Completed' : 'Archived'}</span>`}</div>
      ${bar(p.pct, root.status === 'active' ? pace.expected : null, root.color)}
      <p class="gl-sub">Actual ${pctText(pace.actual)} · expected ${pctText(pace.expected)} by today${childPeriods('year', year).every((q) => st.planFor(root, 'quarter', q)) ? ' (from your quarterly targets)' : root.start > `${year}-01-01` ? ` (since you set it on ${esc(fmtDate(root.start, { month: 'short', day: 'numeric' }))})` : ''} · ${p.done}/${p.planned} day tasks done</p>
    </section>
    ${ms}
    ${linkedHabits(root, today)}
    ${level(`Quarters · ${year}`, root, qKey)}
    ${monthLevel}
    ${weekLevel}
    ${weekTasks(root, wKey, taskParent, today)}
  </div>`;
}

export function renderYear(main) {
  if (!ui.gYear) ui.gYear = thisYear();
  const st = goalStats();
  const today = todayISO();
  const open = ui.goalOpen ? store.getGoal(ui.goalOpen) : null;
  if (ui.goalOpen && !open) ui.goalOpen = null;
  main.innerHTML = `<div class="hb gl" role="region" aria-label="Year">${open ? detail(open, st, today) : overview(st, today)}</div>`;
  // Only on the overview, so it never interrupts work inside a goal.
  if (!open && ui.gYear === thisYear() && !ui.assistantOpen && !document.querySelector('.blip-chat:not([hidden])')) maybeAutoReview();
}


// ---------- weekly review ----------
const weekKey = (iso) => periodOf('week', iso, weekStart());
/** The week a review looks back on (the previous week) and the week it plans (this one). */
function reviewWeeks(today = todayISO()) {
  const thisWeek = weekKey(today);
  return { thisWeek, lastWeek: addDays(thisWeek, -7) };
}
/** Goals worth reviewing for last week: active, and already set by the end of that week. */
function reviewGoals(lastWeek) {
  const end = addDays(lastWeek, 6);
  return store.activeGoals().filter((g) => (g.start || new Date(g.createdAt).toISOString().slice(0, 10)) <= end);
}
/** Last week's review is due: there are goals to review and it hasn't been done or skipped. */
export function reviewDue(today = todayISO()) {
  const { lastWeek } = reviewWeeks(today);
  return reviewGoals(lastWeek).length > 0 && !store.getReview(lastWeek);
}
/** Open the review by itself once per week, the first time the Year tab is shown. */
function maybeAutoReview() {
  const { thisWeek } = reviewWeeks();
  if (!reviewDue() || store.state.settings.reviewSeen === thisWeek || document.querySelector('.modal')) return;
  store.setSetting('reviewSeen', thisWeek);
  setTimeout(() => openWeeklyReview(), 250);
}

/** Parent for a week plan: the month plan if there is one, else the quarter plan, else the goal. */
function weekParent(root, week) {
  const st = goalStats();
  return st.planFor(root, 'month', periodOf('month', week)) || st.planFor(root, 'quarter', periodOf('quarter', week)) || root;
}

export function openWeeklyReview() {
  const today = todayISO();
  const { thisWeek, lastWeek } = reviewWeeks(today);
  const [lf, lt] = periodRange('week', lastWeek);
  const st = goalStats();
  const past = reviewGoals(lastWeek);
  const now = store.activeGoals().filter((g) => String(g.year) === today.slice(0, 4) || String(g.year) === addDays(thisWeek, 6).slice(0, 4));
  if (!now.length && !past.length) return toast('Set a goal first; the weekly review looks at your goals.');
  const prev = store.getReview(lastWeek);
  const weekDays = [...Array(7)].map((_, i) => addDays(thisWeek, i));
  let tp = 0;
  let td = 0;
  const rows = past
    .map((g) => {
      const c = st.taskCounts(g.id, lf, lt);
      tp += c.planned;
      td += c.done;
      const got = st.achieved(g, lf, lt);
      const plan = st.planFor(g, 'week', lastWeek);
      const pace = st.pace(g);
      const left = store.state.goalTasks.filter((t) => t.goalId === g.id && !t.done && !t.dropped && store.goalTaskDate(t) >= lf && store.goalTaskDate(t) <= lt).length;
      return `<li class="rv-row" style="--c:${g.color}">${gIcon(g)}
        <div class="rv-main"><strong>${esc(g.title)}</strong>
          <span class="rv-meta">${c.planned ? `${c.done}/${c.planned} tasks done` : 'No tasks planned'} · ${g.type === 'numeric' ? `+${esc(amount(g, got))}${plan ? ` of ${esc(amount(g, plan.target))} planned` : ''}` : `${plural(got, 'milestone')} done`}${left ? ` · ${left} unfinished` : ''}</span>
          ${bar(c.planned ? c.done / c.planned : null, null, g.color)}</div>
        ${paceBadge(pace)}</li>`;
    })
    .join('');
  const planRows = now
    .map((g) => {
      const plan = st.planFor(g, 'week', thisWeek);
      const parent = weekParent(g, thisWeek);
      // Suggested weekly target: what's left of the parent's target, spread over the weeks left in it.
      const [pf, pto] = periodRange(parent.level, parent.level === 'year' ? String(parent.year) : parent.period);
      const left = Math.max(0, (parent.level === 'year' ? st.yearTarget(g) : Number(parent.target) || 0) - st.achieved(g, pf, addDays(thisWeek, -1)));
      const weeksLeft = Math.max(1, Math.ceil((dayDiff(thisWeek, pto) + 1) / 7));
      const sugg = Math.round((left / weeksLeft) * 10) / 10;
      const tasks = store.state.goalTasks.filter((t) => t.goalId === g.id && weekDays.includes(store.goalTaskDate(t)));
      return `<li class="rv-plan" style="--c:${g.color}" data-rv-goal="${g.id}">
        <div class="rv-plan-head">${gIcon(g)}<strong>${esc(g.title)}</strong>
          ${g.type === 'numeric' ? `<label class="gl-val rv-target"><span>Target</span><input type="number" min="0" step="any" class="input input-sm" name="wt_${g.id}" value="${esc(plan?.target ?? '')}" placeholder="${esc(fmtNum(sugg))}" title="Suggested: ${esc(fmtNum(sugg))} (what's left over ${weeksLeft} week${weeksLeft === 1 ? '' : 's'})" aria-label="This week's target for ${esc(g.title)} in ${esc(unitOf(g) || 'units')}"><span class="muted">${esc(unitOf(g))}</span></label>` : ''}</div>
        ${parent.level === 'year' && g.type === 'numeric' ? `<p class="muted small">${esc(periodName('month', periodOf('month', thisWeek)))} isn't planned yet; the week still counts toward the year.</p>` : ''}
        <ul class="gl-tasks rv-tasks">${tasks.map((t) => taskRow(t, today, { compact: true })).join('')}</ul>
        <div class="gl-add rv-add">
          <input class="input input-sm" data-rv-title placeholder="${g.type === 'numeric' ? 'e.g. Read 30 pages' : 'Next step'}" maxlength="120" aria-label="New task for ${esc(g.title)}">
          <select class="input input-sm" data-rv-day aria-label="Day">${weekDays.map((d) => `<option value="${d}" ${d === (today > thisWeek ? today : thisWeek) ? 'selected' : ''}>${esc(fmtDate(d, { weekday: 'short', day: 'numeric' }))}</option>`).join('')}</select>
          ${g.type === 'numeric' ? `<label class="gl-val"><span>+</span><input class="input input-sm" data-rv-value type="number" min="0" step="any" placeholder="0" aria-label="Value"></label>` : ''}
          <button type="button" class="btn btn-soft btn-sm" data-rv-add="${g.id}">${icon('plus')}Add</button>
        </div></li>`;
    })
    .join('');

  const m = openModal({
    className: 'modal-md rv',
    labelledBy: 'rvTitle',
    sheet: true,
    html: `<div class="dlg-head"><h2 class="dlg-title" id="rvTitle">Weekly review</h2><span class="rv-step muted small" aria-live="polite">Step 1 of 2</span><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <div class="dlg-body">
      <section data-rv-step="1">
        <h3 class="rv-h">Last week · ${esc(periodName('week', lastWeek))}</h3>
        ${past.length ? `<p class="rv-total"><strong>${td}/${tp}</strong> planned tasks done${tp ? ` (${Math.round((td / tp) * 100)}%)` : ''}</p><ul class="rv-list">${rows}</ul>` : '<p class="muted">No goals were running last week.</p>'}
        <div class="field"><label class="field-label" for="rvText">Reflection</label>
          <textarea id="rvText" class="input" rows="4" maxlength="2000" placeholder="What went well? What got in the way? One thing to change this week?">${esc(prev?.reflection || '')}</textarea></div>
      </section>
      <section data-rv-step="2" hidden>
        <h3 class="rv-h">This week · ${esc(periodName('week', thisWeek))}</h3>
        <p class="muted small">Set a target and add a few day tasks for each goal. Tasks added here are saved straight away.</p>
        <ul class="rv-list">${planRows || '<li class="muted">No active goals for this year.</li>'}</ul>
      </section>
    </div>
    <div class="dlg-foot">
      <button type="button" class="btn btn-ghost" data-rv-skip>${prev ? 'Close' : 'Skip this week'}</button><span class="spacer"></span>
      <button type="button" class="btn btn-ghost" data-rv-back hidden>${icon('chevron-left')}Back</button>
      <button type="button" class="btn btn-primary" data-rv-next>${icon('chevron-right')}Plan this week</button>
      <button type="button" class="btn btn-primary" data-rv-done hidden>${icon('check')}Finish review</button>
    </div>`,
    initialFocus: '#rvText',
  });
  const el = m.el;
  const show = (n) => {
    el.querySelectorAll('[data-rv-step]').forEach((s) => (s.hidden = s.dataset.rvStep !== String(n)));
    el.querySelector('[data-rv-back]').hidden = n === 1;
    el.querySelector('[data-rv-next]').hidden = n === 2;
    el.querySelector('[data-rv-done]').hidden = n === 1;
    el.querySelector('.rv-step').textContent = `Step ${n} of 2`;
    (n === 1 ? el.querySelector('#rvText') : el.querySelector('[data-rv-step="2"] input'))?.focus({ preventScroll: true });
  };
  const saveReflection = () => store.saveReview(lastWeek, { reflection: el.querySelector('#rvText').value });
  el.addEventListener('click', (e) => {
    const t = e.target;
    if (t.closest('[data-rv-next]')) {
      saveReflection();
      return show(2);
    }
    if (t.closest('[data-rv-back]')) return show(1);
    if (t.closest('[data-rv-skip]')) {
      if (!prev && !store.getReview(lastWeek)) store.saveReview(lastWeek, { skipped: true });
      return m.close();
    }
    const add = t.closest('[data-rv-add]');
    if (add) {
      const row = add.closest('[data-rv-goal]');
      const g = store.getGoal(add.dataset.rvAdd);
      const title = row.querySelector('[data-rv-title]');
      if (!title.value.trim()) return title.focus();
      const parent = st.planFor(g, 'week', thisWeek) || weekParent(g, thisWeek);
      const task = store.addGoalTask({ goalId: g.id, parentId: parent.id, date: row.querySelector('[data-rv-day]').value, title: title.value, value: row.querySelector('[data-rv-value]')?.value });
      if (!task) return;
      row.querySelector('.rv-tasks').insertAdjacentHTML('beforeend', taskRow(task, today, { compact: true }));
      title.value = '';
      if (row.querySelector('[data-rv-value]')) row.querySelector('[data-rv-value]').value = '';
      title.focus();
      return announce(`Added ${task.title}`);
    }
    if (t.closest('[data-rv-done]')) {
      store.transact(() => {
        saveReflection();
        for (const g of now) {
          const input = el.querySelector(`[name="wt_${g.id}"]`);
          if (!input || input.value === '') continue;
          const existing = goalStats().planFor(g, 'week', thisWeek);
          if (existing && Number(existing.target) === Number(input.value)) continue;
          store.savePlan({ rootId: g.id, parentId: weekParent(g, thisWeek).id, level: 'week', period: thisWeek, target: Number(input.value) });
        }
      });
      m.close();
      toast('Weekly review done. Have a good week!', { type: 'success' });
      requestRender();
    }
  });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('[data-rv-title], [data-rv-value]')) {
      e.preventDefault();
      e.target.closest('[data-rv-goal]').querySelector('[data-rv-add]').click();
    }
  });
}

/** The last few reflections, newest first. */
function reflectionsCard() {
  const list = (store.state.reviews || []).filter((r) => !r.skipped && r.reflection).sort((a, b) => b.week.localeCompare(a.week)).slice(0, 4);
  if (!list.length) return '';
  return `<section class="hb-card" aria-labelledby="glRefH"><header class="hb-card-head"><h2 class="hb-label" id="glRefH">Recent reflections</h2></header>
    <ul class="rv-refl">${list.map((r) => `<li><span class="rv-refl-wk">${esc(periodName('week', r.week))}</span><p>${esc(r.reflection)}</p></li>`).join('')}</ul></section>`;
}


// ---------- AI breakdown (Gemini) ----------
/**
 * Ask Gemini for quarterly targets (and monthly ones for the current quarter). Only the goal and
 * its progress so far are sent. The answer is an editable draft; nothing is saved until confirmed.
 */
export function openBreakdown(goalId) {
  const g = store.getGoal(goalId);
  if (!g) return;
  const today = todayISO();
  const year = String(g.year);
  const inYear = year === today.slice(0, 4);
  const qs = childPeriods('year', year);
  const m = openModal({
    className: 'modal-md bd',
    labelledBy: 'bdTitle',
    sheet: true,
    html: `<div class="dlg-head"><h2 class="dlg-title" id="bdTitle">${icon('sparkles')}AI breakdown</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
      <div class="dlg-body" id="bdBody"></div><div class="dlg-foot" id="bdFoot"></div>`,
  });
  const body = m.el.querySelector('#bdBody');
  const foot = m.el.querySelector('#bdFoot');
  const loading = () => {
    body.innerHTML = `<div class="draft-card" aria-busy="true"><span class="draft-spin" aria-hidden="true"></span><span class="draft-main"><strong>Asking Gemini to split “${esc(g.title)}”…</strong><span>Only the goal and your progress so far are sent.</span></span></div>`;
    foot.innerHTML = `<span class="spacer"></span><button type="button" class="btn btn-ghost" data-close>Cancel</button>`;
  };
  const failed = (msg) => {
    body.innerHTML = `<p class="cc-warn">${icon('alert')}${esc(msg)}</p><p class="muted small">Nothing was changed. You can try again, or set the targets yourself with “Plan this now”.</p>`;
    foot.innerHTML = `<span class="spacer"></span><button type="button" class="btn btn-ghost" data-close>Close</button><button type="button" class="btn btn-primary" data-bd-retry>${icon('undo')}Try again</button>`;
    foot.querySelector('[data-bd-retry]').addEventListener('click', run);
  };
  const draft = (a) => {
    const st = goalStats();
    const unit = esc(unitOf(g));
    const row = (name, key, level, sugg, cur, done, locked = false) => `<div class="bd-row ${locked ? 'is-locked' : ''}">
        <span class="bd-name">${esc(name)}</span>
        <label class="gl-val"><input type="number" min="0" step="any" class="input input-sm" name="t_${key}" value="${esc(fmtNum(sugg.target))}" aria-label="${esc(name)} target"><span class="muted">${unit}</span></label>
        <input class="input input-sm bd-focus" name="f_${key}" value="${esc(sugg.focus || '')}" maxlength="300" aria-label="${esc(name)} focus" placeholder="Focus">
        <span class="bd-now muted small">${cur != null ? `now ${esc(fmtNum(cur))}` : 'not set'}${done ? ` · ${esc(fmtNum(done))} done` : ''}</span>
        <input type="hidden" name="l_${key}" value="${level}"></div>`;
    const qRows = a.quarters.map((x, i) => {
      const q = qs[i];
      const [f, t] = periodRange('quarter', q);
      return row(periodName('quarter', q), q, 'quarter', x, st.planFor(g, 'quarter', q)?.target ?? null, st.achieved(g, f, t));
    }).join('');
    const showMonths = inYear && a.months.length;
    const mRows = showMonths
      ? a.months.map((x) => {
          const [f, t] = periodRange('month', x.month);
          return row(periodName('month', x.month), x.month, 'month', x, st.planFor(g, 'month', x.month)?.target ?? null, st.achieved(g, f, t), !canPlan('month', x.month, today));
        }).join('')
      : '';
    const sumQ = a.quarters.reduce((s, x) => s + x.target, 0);
    body.innerHTML = `<form id="bdForm">
      <p class="bd-note">${icon('sparkles')}${esc(a.reply)}</p>
      <h3 class="rv-h">Quarters · ${year} <span class="muted small" id="bdSum">${esc(fmtNum(sumQ))} of ${esc(amount(g, st.yearTarget(g)))}</span></h3>
      <div class="bd-rows">${qRows}</div>
      ${showMonths ? `<h3 class="rv-h">Months · ${esc(periodName('quarter', qs[a.quarter - 1]))}</h3><div class="bd-rows">${mRows}</div>
        <p class="muted small">Months that haven't started yet (more than 7 days away) are skipped; plan them when they come up.</p>` : ''}
      <p class="muted small">This is a draft: change anything, then save. Existing targets are replaced only for the rows you keep ticked.</p>
      <label class="bd-keep"><input type="checkbox" name="keepMonths" ${showMonths ? 'checked' : 'disabled'}> Also save the monthly targets</label>
    </form>`;
    foot.innerHTML = `<button type="button" class="btn btn-ghost" data-bd-retry>${icon('undo')}Ask again</button><span class="spacer"></span>
      <button type="button" class="btn btn-ghost" data-close>Cancel</button><button type="submit" form="bdForm" class="btn btn-primary">${icon('check')}Save targets</button>`;
    foot.querySelector('[data-bd-retry]').addEventListener('click', run);
    const form = body.querySelector('#bdForm');
    form.addEventListener('input', () => {
      const s = qs.reduce((n, q) => n + (Number(form[`t_${q}`].value) || 0), 0);
      body.querySelector('#bdSum').textContent = `${fmtNum(s)} of ${amount(g, st.yearTarget(g))}`;
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const { changes } = store.transact(() => {
        for (const q of qs) store.savePlan({ rootId: g.id, parentId: g.id, level: 'quarter', period: q, target: Number(form[`t_${q}`].value) || 0, note: form[`f_${q}`].value });
        if (form.keepMonths.checked && showMonths) {
          for (const x of a.months) {
            if (!canPlan('month', x.month, today)) continue;
            const parent = goalStats().planFor(g, 'quarter', periodOf('quarter', `${x.month}-01`));
            store.savePlan({ rootId: g.id, parentId: parent?.id || g.id, level: 'month', period: x.month, target: Number(form[`t_${x.month}`].value) || 0, note: form[`f_${x.month}`].value });
          }
        }
      });
      m.close();
      requestRender();
      toast('Targets saved from the AI breakdown.', { type: 'success', action: { label: 'Undo', fn: () => store.revertChanges(changes) } });
    });
    form.querySelector('input[type="number"]')?.focus({ preventScroll: true });
  };
  async function run() {
    loading();
    const st = goalStats();
    const done = qs.map((q) => {
      const [f, t] = periodRange('quarter', q);
      return st.achieved(g, f, t);
    });
    try {
      const res = await postAssistant({
        mode: 'goal',
        goal: { title: g.title, description: g.description, year: g.year, type: g.type, target: g.target, unit: g.unit, milestones: (g.milestones || []).map((x) => x.title), done },
        context: { today, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata' },
      });
      if (!m.el.isConnected) return;
      draft(res.action);
    } catch (err) {
      if (m.el.isConnected) failed(err.code === 'not_configured' ? 'Gemini isn’t set up on the server, so AI breakdown is unavailable.' : `Gemini couldn’t suggest a split right now (${err.message}).`);
    }
  }
  run();
}

// ---------- dialogs ----------
const COLORS = store.HABIT_COLORS;
export function openGoalEditor({ id = null } = {}) {
  const g = id ? store.getGoal(id) : null;
  const active = store.activeGoals();
  if (!g && active.length >= MAX_ACTIVE) {
    toast(`You already have ${MAX_ACTIVE} active goals. Complete or archive one first.`, { type: 'error' });
    return;
  }
  const d = g || { title: '', description: '', type: 'numeric', target: '', unit: '', milestones: [], color: COLORS[store.state.goals.length % COLORS.length], icon: 'sparkles', year: ui.gYear || thisYear(), status: 'active' };
  const yearOpts = [thisYear() - 1, thisYear(), thisYear() + 1];
  if (!yearOpts.includes(Number(d.year))) yearOpts.push(Number(d.year));
  const m = openModal({
    className: 'modal-md hb-editor',
    labelledBy: 'glEdTitle',
    sheet: true,
    html: `<div class="dlg-head"><h2 class="dlg-title" id="glEdTitle">${g ? 'Edit goal' : 'New yearly goal'}</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <form class="dlg-body hb-form" id="glForm" novalidate>
      ${!g && active.length >= WARN_ACTIVE ? `<p class="gl-note">${icon('info')}This will be goal ${active.length + 1} of ${MAX_ACTIVE}. Fewer goals usually means more progress on each.</p>` : ''}
      <div class="field"><label class="field-label" for="glTitle">Goal</label>
        <input id="glTitle" name="title" class="input" maxlength="80" required autocomplete="off" placeholder="e.g. Read 24 books" value="${esc(d.title)}">
        <p class="field-error small" id="glTitleErr" hidden>Give the goal a name.</p></div>
      <div class="field"><label class="field-label" for="glDesc">Why it matters <span class="muted">(optional)</span></label>
        <textarea id="glDesc" name="description" class="input" rows="2" maxlength="600">${esc(d.description)}</textarea></div>
      <fieldset class="field"><legend class="field-label">How it's measured</legend>
        <div class="seg seg-full seg-sm">
          <label class="seg-opt"><input type="radio" name="type" value="numeric" ${d.type !== 'milestone' ? 'checked' : ''}><span>A number (e.g. 24 books)</span></label>
          <label class="seg-opt"><input type="radio" name="type" value="milestone" ${d.type === 'milestone' ? 'checked' : ''}><span>Milestones (a checklist)</span></label>
        </div></fieldset>
      <div class="field-row two" data-show="numeric">
        <div class="field"><label class="field-label" for="glTarget">Target</label><input id="glTarget" name="target" type="number" min="1" step="any" class="input" value="${esc(d.target ?? '')}" placeholder="24">
          <p class="field-error small" id="glTargetErr" hidden>Enter a target above 0.</p></div>
        <div class="field"><label class="field-label" for="glUnit">Unit</label><input id="glUnit" name="unit" class="input" maxlength="20" value="${esc(d.unit || '')}" placeholder="books, km, hours"></div>
      </div>
      <div class="field" data-show="milestone"><label class="field-label" for="glMs">Milestones <span class="muted">(one per line)</span></label>
        <textarea id="glMs" name="milestones" class="input" rows="5" placeholder="Finish chapter 1&#10;Send draft to an editor">${esc((d.milestones || []).map((x) => x.title).join('\n'))}</textarea>
        <p class="field-error small" id="glMsErr" hidden>Add at least one milestone.</p></div>
      <div class="field-row two">
        <div class="field"><label class="field-label" for="glYear">Year</label><select id="glYear" name="year" class="input">${yearOpts.sort().map((y) => `<option value="${y}" ${Number(d.year) === y ? 'selected' : ''}>${y}</option>`).join('')}</select></div>
        <fieldset class="field"><legend class="field-label">Colour</legend>
          <div class="hb-colorpick">${COLORS.map((c, i) => `<label class="hb-coloropt" style="--c:${c}"><input type="radio" name="color" value="${c}" ${d.color === c ? 'checked' : ''} aria-label="Colour ${i + 1}"><span></span></label>`).join('')}</div></fieldset>
      </div>
      <fieldset class="field"><legend class="field-label">Icon</legend>
        <div class="hb-iconpick">${store.HABIT_ICONS.map((ic) => `<label class="hb-iconopt" title="${ic}"><input type="radio" name="icon" value="${ic}" ${d.icon === ic ? 'checked' : ''} aria-label="${ic.replace('-', ' ')} icon"><span>${icon(ic)}</span></label>`).join('')}</div></fieldset>
    </form>
    <div class="dlg-foot">
      ${g ? `<button type="button" class="btn btn-ghost btn-danger-text" data-gl-del>${icon('trash')}<span>Delete</span></button>
        ${g.status === 'active'
          ? `<button type="button" class="btn btn-ghost" data-gl-status="completed">${icon('check')}<span>Mark complete</span></button><button type="button" class="btn btn-ghost" data-gl-status="archived">${icon('archive')}<span>Archive</span></button>`
          : `<button type="button" class="btn btn-ghost" data-gl-status="active">${icon('undo')}<span>Make active again</span></button>`}` : ''}
      <span class="spacer"></span>
      <button type="button" class="btn btn-ghost" data-close>Cancel</button>
      <button type="submit" form="glForm" class="btn btn-primary">${icon('check')}${g ? 'Save' : 'Create goal'}</button>
    </div>`,
    initialFocus: '#glTitle',
  });
  const f = m.el.querySelector('#glForm');
  const sync = () => {
    const t = f.type.value;
    m.el.querySelector('[data-show="numeric"]').hidden = t !== 'numeric';
    m.el.querySelector('[data-show="milestone"]').hidden = t !== 'milestone';
  };
  sync();
  f.addEventListener('change', sync);
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const title = f.title.value.trim();
    const type = f.type.value;
    const target = Number(f.target.value);
    const lines = f.milestones.value.split('\n').map((s) => s.trim()).filter(Boolean);
    const errs = { glTitleErr: !title, glTargetErr: type === 'numeric' && !(target > 0), glMsErr: type === 'milestone' && !lines.length };
    Object.entries(errs).forEach(([k, v]) => (m.el.querySelector(`#${k}`).hidden = !v));
    const firstBad = Object.entries(errs).find(([, v]) => v);
    if (firstBad) return m.el.querySelector(`#${firstBad[0]}`).previousElementSibling?.focus?.() ?? f.title.focus();
    // Keep ticked milestones ticked when the list is edited.
    const old = new Map((g?.milestones || []).map((x) => [x.title.toLowerCase(), x]));
    const milestones = lines.map((t) => old.get(t.toLowerCase()) || { title: t, done: false });
    const saved = store.saveGoal({ id: g?.id, title, description: f.description.value, type, target, unit: f.unit.value, milestones, color: f.color.value, icon: f.icon.value, year: Number(f.year.value), status: g?.status });
    m.close();
    toast(g ? 'Goal saved.' : `Goal “${saved.title}” created.`, { type: 'success' });
    if (!g) {
      ui.gYear = saved.year;
      ui.goalOpen = saved.id;
      requestRender();
      openQuarterTargets(saved.id);
    }
  });
  m.el.addEventListener('click', async (e) => {
    const st = e.target.closest('[data-gl-status]');
    if (st && g) {
      const status = st.dataset.glStatus;
      if (status === 'active' && store.activeGoals().length >= MAX_ACTIVE) return toast(`You already have ${MAX_ACTIVE} active goals.`, { type: 'error' });
      store.setGoalStatus(g.id, status);
      m.close();
      toast(status === 'completed' ? `“${g.title}” marked complete. Well done!` : status === 'archived' ? `“${g.title}” archived. Its history is kept.` : `“${g.title}” is active again.`, { type: 'success' });
      return;
    }
    if (e.target.closest('[data-gl-del]') && g) {
      m.close();
      deleteGoalFlow(g.id);
    }
  });
}

/** Ask what happens to everything under a goal item, then delete it (with Undo). */
export async function deleteGoalFlow(id) {
  const g = store.getGoal(id);
  if (!g) return;
  const { plans, tasks } = store.goalChildCount(id);
  const name = g.level === 'year' ? `“${g.title}”` : `the ${periodName(g.level, g.period)} plan`;
  let mode = 'delete';
  if (plans || tasks) {
    const what = [plans ? plural(plans, 'plan') : '', tasks ? plural(tasks, 'day task') : ''].filter(Boolean).join(' and ');
    mode = await choose({
      title: `Delete ${name}?`,
      message: `It has ${what} under it.`,
      options:
        g.level === 'year'
          ? [
              { label: 'Delete everything', value: 'delete', variant: 'danger' },
              { label: 'Delete the goal, keep its tasks as normal events and to-dos', value: 'unlink' },
            ]
          : [
              { label: 'Delete it and everything under it', value: 'delete', variant: 'danger' },
              { label: `Delete only this plan; move its children up a level`, value: 'unlink' },
            ],
    });
    if (!mode) return;
  } else if (!(await choose({ title: `Delete ${name}?`, options: [{ label: 'Delete', value: true, variant: 'danger' }] }))) return;
  const { changes } = store.transact(() => store.deleteGoalItem(id, mode));
  if (g.level === 'year' && ui.goalOpen === id) ui.goalOpen = null;
  requestRender();
  toast(`Deleted ${name}.`, { action: { label: 'Undo', fn: () => store.revertChanges(changes) } });
}

/** Right after a goal is created: set the four quarterly targets (just-in-time planning starts here). */
export function openQuarterTargets(goalId) {
  const g = store.getGoal(goalId);
  if (!g) return;
  const st = goalStats();
  const qs = childPeriods('year', String(g.year));
  const total = st.yearTarget(g);
  const sugg = suggestTargets(total, 4);
  const cur = qs.map((q, i) => st.planFor(g, 'quarter', q)?.target ?? sugg[i]);
  const m = openModal({
    className: 'modal-sm',
    labelledBy: 'glQTitle',
    html: `<div class="dlg-head"><h2 class="dlg-title" id="glQTitle">Quarterly targets</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <form class="dlg-body" id="glQForm">
      <p class="muted small">Split “${esc(g.title)}” (${esc(amount(g, total))}) across the four quarters of ${g.year}. You can change these any time; months and weeks are planned when they come up.</p>
      <div class="gl-qgrid">${qs.map((q, i) => `<label class="field"><span class="field-label">${q.slice(5)} <span class="muted">${['Jan–Mar', 'Apr–Jun', 'Jul–Sep', 'Oct–Dec'][i]}</span></span>
        <input type="number" min="0" step="any" name="q${i}" class="input" value="${esc(cur[i])}" aria-label="${q.slice(5)} target in ${esc(unitOf(g) || 'units')}"></label>`).join('')}</div>
      <p class="small" id="glQSum" aria-live="polite"></p>
    </form>
    <div class="dlg-foot"><button type="button" class="btn btn-ghost" data-close>Skip for now</button><span class="spacer"></span>
      <button type="submit" form="glQForm" class="btn btn-primary">${icon('check')}Save targets</button></div>`,
    initialFocus: '[name="q0"]',
  });
  const f = m.el.querySelector('#glQForm');
  const sum = () => {
    const s = qs.reduce((a, _, i) => a + (Number(f[`q${i}`].value) || 0), 0);
    m.el.querySelector('#glQSum').textContent = `Total ${fmtNum(s)} of ${amount(g, total)}${s < total ? ` · ${fmtNum(total - s)} short` : s > total ? ` · ${fmtNum(s - total)} over (fine as a stretch)` : ''}`;
  };
  sum();
  f.addEventListener('input', sum);
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    store.transact(() => qs.forEach((q, i) => store.savePlan({ rootId: g.id, parentId: g.id, level: 'quarter', period: q, target: Number(f[`q${i}`].value) || 0 })));
    m.close();
    toast('Quarterly targets saved.', { type: 'success' });
  });
}

/** Plan one period: a target (and a note). Opens from "Plan this now" and the prompts. */
export function openPlanDialog(rootId, level, period, parentId) {
  const root = store.getGoal(rootId);
  if (!root) return;
  const today = todayISO();
  if (!canPlan(level, period, today)) return toast(`${periodName(level, period)} can be planned from ${fmtDate(addDays(periodRange(level, period)[0], -7), { month: 'short', day: 'numeric' })}.`);
  const st = goalStats();
  const existing = st.planFor(root, level, period);
  const parent = store.getGoal(parentId) || root;
  // Suggest an even share of what's left of the parent's target across its remaining periods.
  const siblings = childPeriods(parent.level, parent.level === 'year' ? String(parent.year) : parent.period, weekStart());
  const parentTarget = parent.level === 'year' ? st.yearTarget(root) : Number(parent.target) || 0;
  const plannedElsewhere = siblings.filter((k) => k !== period).reduce((s, k) => s + (Number(st.planFor(root, level, k)?.target) || 0), 0);
  const open = siblings.filter((k) => k === period || !st.planFor(root, level, k)).length;
  const suggestion = existing?.target ?? suggestTargets(parentTarget, open, plannedElsewhere)[0] ?? 0;
  const m = openModal({
    className: 'modal-sm',
    labelledBy: 'glPTitle',
    html: `<div class="dlg-head"><h2 class="dlg-title" id="glPTitle">${existing ? 'Edit' : 'Plan'} ${esc(periodName(level, period))}</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <form class="dlg-body" id="glPForm">
      <p class="muted small">${esc(root.title)} · ${LEVEL_NAME[parent.level]} target ${esc(amount(root, parentTarget))}${plannedElsewhere ? `, ${esc(amount(root, plannedElsewhere))} already planned in other ${level}s` : ''}.</p>
      <div class="field"><label class="field-label" for="glPTarget">Target for this ${level}</label>
        <div class="gl-val"><input id="glPTarget" name="target" type="number" min="0" step="any" class="input" value="${esc(suggestion)}"><span class="muted">${esc(unitOf(root))}</span></div></div>
      <div class="field"><label class="field-label" for="glPNote">Focus <span class="muted">(optional)</span></label><input id="glPNote" name="note" class="input" maxlength="300" value="${esc(existing?.note || '')}" placeholder="e.g. Finish the two fantasy novels"></div>
    </form>
    <div class="dlg-foot">${existing ? `<button type="button" class="btn btn-ghost btn-danger-text" data-gp-del>${icon('trash')}<span>Remove plan</span></button>` : ''}<span class="spacer"></span>
      <button type="button" class="btn btn-ghost" data-close>Cancel</button><button type="submit" form="glPForm" class="btn btn-primary">${icon('check')}Save</button></div>`,
    initialFocus: '#glPTarget',
  });
  const f = m.el.querySelector('#glPForm');
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    store.savePlan({ rootId, parentId: parent.id, level, period, target: Number(f.target.value) || 0, note: f.note.value });
    ui.gSel[level] = period;
    m.close();
    toast(`${periodName(level, period)} planned.`, { type: 'success' });
    requestRender();
  });
  m.el.querySelector('[data-gp-del]')?.addEventListener('click', () => {
    m.close();
    deleteGoalFlow(existing.id);
  });
}

// ---------- interaction ----------
export function initGoals(main) {
  // Check-offs can come from the calendar, the sidebar or this tab.
  document.addEventListener('click', (e) => {
    const gc = e.target.closest?.('[data-goal-check]');
    if (gc) {
      e.preventDefault();
      toggleGoalTask(gc.dataset.goalCheck);
    }
  });
  main.addEventListener('click', (e) => {
    if (ui.tab !== 'year') return;
    const t = e.target;
    if (t.closest('[data-goal-check]')) return;
    if (t.closest('[data-goal-new]')) return openGoalEditor();
    if (t.closest('[data-review]')) return openWeeklyReview();
    if (t.closest('[data-review-skip]')) {
      store.saveReview(reviewWeeks().lastWeek, { skipped: true });
      return toast('Skipped this week’s review. You can still open it from “Weekly review”.');
    }
    if (t.closest('[data-goal-back]')) {
      ui.goalOpen = null;
      return requestRender();
    }
    if (t.closest('[data-goto-progress]')) return (location.hash = '#habits');
    const gh = t.closest('[data-goal-habit]');
    if (gh) {
      const g = store.getGoal(gh.dataset.goalHabit);
      return openHabitEditor({ draft: { goalId: g.id, goalValue: 1, color: g.color, icon: g.icon } });
    }
    const he = t.closest('[data-habit-edit]');
    if (he) return openHabitEditor({ id: he.dataset.habitEdit });
    if (t.closest('[data-habit-check]')) return; // the calendar's handler on this same element checks it off
    const ai = t.closest('[data-goal-ai]');
    if (ai) return openBreakdown(ai.dataset.goalAi);
    const edit = t.closest('[data-goal-edit]');
    if (edit) return openGoalEditor({ id: edit.dataset.goalEdit });
    const plan = t.closest('[data-plan]');
    if (plan) {
      const [rootId, level, period, parentId] = plan.dataset.plan.split('|');
      return openPlanDialog(rootId, level, period, parentId);
    }
    const sel = t.closest('[data-gsel]');
    if (sel) {
      const [level, period] = sel.dataset.gsel.split('|');
      ui.gSel[level] = period;
      if (level === 'quarter') ui.gSel.month = ui.gSel.week = null;
      if (level === 'month') ui.gSel.week = null;
      return requestRender();
    }
    const msb = t.closest('[data-ms]');
    if (msb) {
      const [gid, mid] = msb.dataset.ms.split('|');
      const done = msb.getAttribute('aria-pressed') !== 'true';
      const { changes } = store.transact(() => store.setMilestone(gid, mid, done));
      return toast(done ? 'Milestone done.' : 'Milestone reopened.', { type: done ? 'success' : 'info', action: { label: 'Undo', fn: () => store.revertChanges(changes) } });
    }
    const mv = t.closest('[data-gt-move]');
    if (mv) {
      const tomorrow = addDays(todayISO(), 1);
      const { changes } = store.transact(() => store.moveGoalTask(mv.dataset.gtMove, tomorrow));
      return toast('Moved to tomorrow.', { action: { label: 'Undo', fn: () => store.revertChanges(changes) } });
    }
    const dr = t.closest('[data-gt-drop]');
    if (dr) {
      const { changes } = store.transact(() => store.dropGoalTask(dr.dataset.gtDrop));
      return toast('Dropped. It stays in your history.', { action: { label: 'Undo', fn: () => store.revertChanges(changes) } });
    }
    const del = t.closest('[data-gt-del]');
    if (del) {
      const { changes } = store.transact(() => store.deleteGoalTask(del.dataset.gtDel));
      return toast('Task deleted.', { action: { label: 'Undo', fn: () => store.revertChanges(changes) } });
    }
    const card = t.closest('[data-goal-open]');
    if (card) {
      ui.goalOpen = card.dataset.goalOpen;
      ui.gSel = {};
      requestRender();
      requestAnimationFrame(() => main.querySelector('[data-goal-back]')?.focus({ preventScroll: true }));
    }
  });
  main.addEventListener('keydown', (e) => {
    if (ui.tab !== 'year' || (e.key !== 'Enter' && e.key !== ' ')) return;
    const card = e.target.closest('[data-goal-open]');
    if (card && e.target === card) {
      e.preventDefault();
      card.click();
    }
  });
  main.addEventListener('submit', (e) => {
    const f = e.target.closest('[data-gt-form]');
    if (!f || ui.tab !== 'year') return;
    e.preventDefault();
    const [goalId, parentId] = f.dataset.gtForm.split('|');
    const time = f.time.value;
    const start = isValidTime(time) ? time : null;
    const end = start ? fromMin(Math.min(toMin(start) + Number(f.dur.value || 30), 1439)) : null;
    const t = store.addGoalTask({ goalId, parentId, date: f.date.value, title: f.title.value, value: f.value?.value, start, end });
    if (!t) return f.title.focus();
    toast(`Added “${t.title}”${start ? ' to your calendar' : ''}.`, { type: 'success' });
    requestAnimationFrame(() => document.getElementById('glTaskTitle')?.focus());
  });
}

/** Sidebar list: today's goal tasks with check boxes (empty string when there are none). */
export function todayGoalTasksHTML() {
  const today = todayISO();
  const list = store.state.goalTasks.filter((t) => store.goalTaskDate(t) === today && !t.dropped && store.getGoal(t.goalId)?.status === 'active');
  if (!list.length) return '';
  return `<section class="sb-section" aria-labelledby="gtH"><h2 class="sb-h" id="gtH">Goal tasks today <span class="count">${list.filter((t) => t.done).length}/${list.length}</span></h2>
    <ul class="gl-tasks gl-tasks-sb">${list.map((t) => taskRow(t, today, { showGoal: true, compact: true })).join('')}</ul></section>`;
}

export { CHILD };
