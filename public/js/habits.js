// Progress tab (formerly Habits): the daily quote, where your time goes, the tracker (day / week / month / quarter / year), the analytics dashboard,
// the habit editor and manager, and check-ins (also used by the calendar's event controls).
import * as store from './store.js';
import { requestRender, setTab, ui } from './context.js';
import { addDays, fmtDate, fmtDuration, fromISO, fmtShortDate, fmtTime, isValidTime, startOfWeek, todayISO, toMin, weekday } from './date.js';
import { createStats, describeFreq, periodLabel, periodRange, stepCursor } from './habitStats.js';
import { describeRecurrence, isRecurring } from './recurrence.js';
import { dotBar, dotNumber, pctText } from './dotmatrix.js';
import { taskListHTML } from './tasks.js';
import { announce, confirmDialog, esc, icon, openModal, setHTML, toast } from './ui.js';
import { applyBanner, bannerHTML, bannerOn, clockHTML, startBannerClock } from './banner.js';

export const HABIT_VIEWS = ['day', 'week', 'month', 'quarter', 'year'];
const VIEW_NAME = { day: 'Day', week: 'Week', month: 'Month', quarter: 'Quarter', year: 'Year' };
const TRENDS = [['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['quarterly', 'Quarterly']];
// Built-in quotes for the Daily quote card. The user's own quotes (store.state.quotes) join the rotation.
export const BUILTIN_QUOTES = [
  'Small steps, every day.',
  'You don’t need a perfect day. You need the next step.',
  'Consistency beats intensity.',
  'Show up for five minutes. Momentum does the rest.',
  'Missed a day? Never miss two.',
  'Progress, not perfection.',
  'The streak is a side effect. The habit is the point.',
  'Today’s check-in is tomorrow’s foundation.',
  'Tiny wins compound.',
  'Rest is part of the routine.',
  'One dot at a time.',
  'Energy follows attention.',
  'Discipline is choosing what you want most over what you want now.',
  'Start where you are. Use what you have. Do what you can.',
  'The best time to start was yesterday. The next best time is now.',
  'Focus on the process and the results will follow.',
  'Done is better than perfect.',
  'You will never always be motivated, so learn to be disciplined.',
  'A little progress each day adds up to big results.',
  'Plan the day, or the day will plan you.',
  'Hard choices, easy life. Easy choices, hard life.',
  'Your future is created by what you do today, not tomorrow.',
  'Don’t count the days. Make the days count.',
  'Slow progress is still progress.',
].map((text, i) => ({ id: `builtin-${i}`, text, author: '', builtin: true }));

const H = { trend: 'daily', quoteOffset: 0, tgWeek: null, undoClose: null };
const weekStart = () => store.state.settings.weekStart ?? 1;

// ---------- stats (memoised per data revision, day and week start) ----------
let cache = { key: '', stats: null };
export function getStats() {
  const today = todayISO();
  const key = `${store.getRevision()}|${today}|${weekStart()}`;
  if (cache.key !== key) cache = { key, stats: createStats({ habits: store.state.habits, checkins: store.state.checkins, today, weekStart: weekStart() }) };
  return cache.stats;
}

export const rangeTitle = ({ compact = false } = {}) => periodLabel(ui.hView, ui.hCursor, weekStart(), compact);
export function stepHabits(dir) {
  ui.hCursor = stepCursor(ui.hView, ui.hCursor, dir);
  requestRender();
}
export function setHabitView(v) {
  if (HABIT_VIEWS.includes(v)) ui.hView = v;
  requestRender();
}

// ---------- check-ins ----------
/** Toggle (or set) one habit for one day, with an Undo toast. Used by the tracker, the calendar and the assistant. */
export function toggleCheckin(habitId, date, done) {
  const h = store.getHabit(habitId);
  if (!h) return;
  const today = todayISO();
  if (date > today) return toast('That day hasn’t happened yet, so it can’t be checked off.');
  const value = done ?? !store.isDoneOn(habitId, date);
  store.setCheckin(habitId, date, value);
  const d = getStats().day(date);
  const all = value && d.total > 0 && d.done === d.total;
  document.dispatchEvent(new CustomEvent('cadence:habit', { detail: { done: value, all, left: d.total - d.done, date } }));
  const when = date === today ? '' : ` for ${fmtShortDate(date)}`;
  const g = h.goalId ? store.getGoal(h.goalId) : null;
  const counts = g && (!h.goalSince || date >= h.goalSince);
  const toward = counts ? (g.type === 'numeric' ? ` +${h.goalValue ?? 1}${g.unit ? ` ${g.unit}` : ''} toward “${g.title}”.` : ` Logged for “${g.title}”.`) : '';
  const msg = value ? `“${h.name}” done${when}.${toward}${all ? ' Every habit is done!' : ''}` : `“${h.name}” unchecked${when}.`;
  announce(msg);
  H.undoClose?.();
  H.undoClose = toast(msg, { type: value ? 'success' : 'info', timeout: 4000, action: { label: 'Undo', fn: () => store.setCheckin(habitId, date, !value) } });
}

// ---------- small pieces ----------
const hIcon = (h, cls = '') => `<span class="hb-ic ${cls}" style="--c:${h.color}">${icon(h.icon)}</span>`;
const card = (title, body, { cls = '', actions = '', id = '' } = {}) =>
  `<section class="hb-card ${cls}" ${id ? `aria-labelledby="${id}"` : ''}><header class="hb-card-head"><h2 class="hb-label" ${id ? `id="${id}"` : ''}>${title}</h2>${actions}</header>${body}</section>`;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function habitMeta(h) {
  const t = store.habitTime(h);
  const linked = store.habitEvent(h.id);
  const g = h.goalId ? store.getGoal(h.goalId) : null;
  return [describeFreq(h), t ? fmtTime(t) : '', linked ? 'On calendar' : '', g ? `Goal: ${g.title}` : ''].filter(Boolean).join(' · ');
}

// ---------- render ----------
export function renderHabits(main) {
  const st = getStats();
  const today = todayISO();
  const ws = weekStart();
  const [from, to] = periodRange(ui.hView, ui.hCursor, ws);
  const any = store.state.habits.length > 0;

  const viewSeg = `<div class="seg seg-full hb-views" role="group" aria-label="Tracker view">${HABIT_VIEWS.map(
    (v) => `<button type="button" data-hview="${v}" aria-pressed="${ui.hView === v}">${VIEW_NAME[v]}</button>`,
  ).join('')}</div>`;

  const body = any
    ? `${metrics(st, today, from, to)}
      <div class="hb-layout">
        <div class="hb-col">
          ${trackerCard(st, today, from, to)}
          ${trendCard(st, to)}
          ${breakdownCard(st, from, to)}
        </div>
        <div class="hb-col">
          ${timeCard(today)}
          ${heatmapCard(st, today)}
          ${weekdayCard(st, to)}
          ${tasksCard()}
        </div>
      </div>`
    : `${onboarding()}<div class="hb-layout hb-layout-empty"><div class="hb-col">${tasksCard()}</div><div class="hb-col">${timeCard(today)}</div></div>`;

  setHTML(main, `${bannerHTML()}<div class="hb${bannerOn('habits') ? ' has-banner' : ''}" role="region" aria-label="Progress">${greeting(today)}${quoteCard(today)}${any ? viewSeg : ''}${body}</div>`);
  applyBanner(main);
}

function greeting(today) {
  const h = new Date().getHours();
  const part = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  return `<header class="pg-hello"><div class="pg-hello-main">${clockHTML()}<div><h2 class="pg-hello-title">${part}<span class="pg-hello-dot">.</span></h2>
    <p class="pg-hello-sub">Stay focused. Make progress.</p></div></div>
    <span class="pg-date">${icon('calendar')}${esc(fmtDate(today, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }))}</span></header>`;
}

function onboarding() {
  return `<section class="hb-card hb-onboard">
    ${dotNumber('0', 'No habits yet', 'dm-xl')}
    <h2 class="hb-onboard-title">Build your first habit</h2>
    <p class="muted">Track anything you want to do regularly. Give it a time and it appears on your calendar as a routine, with a check-off button right on the event.</p>
    <div class="btn-row">
      <button type="button" class="btn btn-primary" data-hb-new>${icon('plus')}New habit</button>
      <button type="button" class="btn btn-soft" data-hb-sample>${icon('sparkles')}Add sample habits</button>
    </div>
    <p class="muted small">Or ask the assistant: “Add a daily water habit at 9 AM.”</p>
  </section>`;
}

function metrics(st, today, from, to) {
  const d = st.day(today);
  const s = st.streaks();
  const total = st.totalCheckins();
  const inPeriod = st.totalCheckins(from, to);
  const avg = st.overallRate(from, to);
  const pct = d.pct == null ? null : d.pct;
  // Numbers count up from what was shown before (fx.js); dot-matrix ones are redrawn frame by frame.
  const cnt = (key, to, fmt, label, html) => (to == null ? html : `<span class="count-up" data-count-key="${key}" data-count-to="${to}" data-count-fmt="${fmt}" data-count-dot="dm-lg" data-count-label="${esc(label)}">${html}</span>`);
  const m = (label, value, sub, extra = '') => `<div class="hb-metric"><span class="hb-label">${label}</span><div class="hb-metric-val">${value}</div>${extra}<span class="hb-sub">${sub}</span></div>`;
  return `<section class="hb-metrics" aria-label="Summary">
    ${m('Today', cnt('today', pct == null ? null : Math.round(pct * 100), 'pct', `${Math.round((pct || 0) * 100)} percent done today`, dotNumber(pctText(pct).replace('–', '-'), pct == null ? 'Nothing due today' : `${Math.round(pct * 100)} percent done today`, 'dm-lg')), d.total ? `${d.done} of ${d.total} done` : 'Nothing due', dotBar(pct, { dots: 20, label: 'Today’s progress', cls: 'hb-today-bar' }))}
    ${m('Current streak', `${cnt('streak', s.current, 'int', plural(s.current, 'day'), dotNumber(s.current, plural(s.current, 'day'), 'dm-lg'))}<span class="hb-unit">${s.current === 1 ? 'day' : 'days'}</span>`, 'Perfect days in a row')}
    ${m('Longest streak', `${cnt('longest', s.longest, 'int', plural(s.longest, 'day'), dotNumber(s.longest, plural(s.longest, 'day'), 'dm-lg'))}<span class="hb-unit">${s.longest === 1 ? 'day' : 'days'}</span>`, 'Every due habit done')}
    ${m('Check-ins', cnt('checkins', total, 'int', `${total} check-ins in total`, dotNumber(total.toLocaleString('en-US'), `${total} check-ins in total`, 'dm-lg')), `+${inPeriod} this ${ui.hView}`)}
    ${m(`Average · ${VIEW_NAME[ui.hView]}`, cnt(`avg-${ui.hView}`, avg.pct == null ? null : Math.round(avg.pct * 100), 'pct', `${Math.round((avg.pct || 0) * 100)} percent average completion`, dotNumber(pctText(avg.pct).replace('–', '-'), avg.pct == null ? 'No data for this period' : `${Math.round(avg.pct * 100)} percent average completion`, 'dm-lg')), avg.expected ? `${Math.round(avg.done)} of ${Math.round(avg.expected)} planned` : 'No data yet')}
  </section>`;
}

// ----- tracker -----
function trackerCard(st, today, from, to) {
  const habits = st.active;
  const actions = `<div class="hb-card-actions">
    <button type="button" class="btn btn-ghost btn-sm" data-hb-manage>${icon('settings')}<span>Manage</span></button>
    <button type="button" class="btn btn-soft btn-sm" data-hb-new>${icon('plus')}<span>New habit</span></button></div>`;
  let body;
  if (!habits.length) {
    body = `<div class="empty">${icon('archive', 'empty-icon')}<p><strong>Every habit is archived.</strong></p><p class="muted">Restore one from Manage, or add a new habit.</p></div>`;
  } else if (ui.hView === 'day') body = dayView(st, ui.hCursor, today);
  else if (ui.hView === 'week' || ui.hView === 'month') body = gridView(st, from, to, today);
  else body = summaryView(st, from, to, today);
  return card(`Tracker <span class="hb-period">${esc(rangeTitle())}</span>`, body, { cls: 'hb-tracker', actions, id: 'hbTrackerH' });
}

function checkBtn(h, d, st, today, cls, rc = '') {
  const done = st.isDone(h.id, d);
  const due = st.dueOn(h, d);
  const future = d > today;
  const state = done ? 'done' : future ? 'upcoming' : due ? 'not done' : 'rest day';
  return `<button type="button" class="${cls} ${done ? 'is-on' : ''} ${!due && !done ? 'is-rest' : ''} ${d === today ? 'is-today' : ''}" style="--c:${h.color}"
    data-hb-toggle="${h.id}" data-date="${d}" data-key="hb:${h.id}:${d}" ${rc} aria-pressed="${done}" ${future ? 'disabled' : ''}
    aria-label="${esc(`${h.name}, ${fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric' })}: ${state}`)}">${icon('check')}</button>`;
}

function dayView(st, d, today) {
  const r = st.day(d);
  const ws = startOfWeek(d, weekStart());
  const week = [...Array(7)].map((_, i) => addDays(ws, i));
  const rows = st.active.map((h) => {
    const streak = st.habitStreak(h);
    return `<li class="hb-row" style="--c:${h.color}">
      ${checkBtn(h, d, st, today, 'hb-check')}
      ${hIcon(h)}
      <div class="hb-row-main"><span class="hb-name">${esc(h.name)}</span><span class="hb-meta">${esc(habitMeta(h))}</span></div>
      <span class="hb-streak" title="Current streak">${icon('flame')}${streak.current}<span class="sr-only"> ${streak.unit}${streak.current === 1 ? '' : 's'} in a row</span></span>
      <span class="hb-week" aria-hidden="true">${week.map((x) => `<i class="${st.isDone(h.id, x) ? 'on' : ''} ${x === d ? 'cur' : ''}"></i>`).join('')}</span>
      <button type="button" class="icon-btn sm" data-hb-edit="${h.id}" aria-label="Edit ${esc(h.name)}">${icon('edit')}</button>
    </li>`;
  });
  return `<div class="hb-dayhead">${dotBar(r.pct, { dots: 24, label: `Progress on ${fmtShortDate(d)}` })}<strong class="hb-dayhead-pct">${pctText(r.pct)}</strong>
      <span class="muted small">${r.total ? `${r.done} of ${r.total} done` : 'Nothing due'}${d !== today ? ` · ${esc(fmtShortDate(d))}` : ''}</span></div>
    <ul class="hb-daylist" data-rove="list">${rows.join('')}</ul>`;
}

function gridView(st, from, to, today) {
  const habits = st.active;
  const days = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  const monthly = ui.hView === 'month';
  const lastDow = (weekStart() + 6) % 7;
  const focusDate = days.includes(today) ? today : days[0];
  const rows = [];
  let wkFrom = from;
  days.forEach((d, r) => {
    const day = st.day(d);
    rows.push(`<tr class="${d === today ? 'is-today' : ''} ${d > today ? 'is-future' : ''}">
      <th scope="row"><button type="button" class="hb-date" data-hb-open="day|${d}" aria-label="Open ${esc(fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric' }))}">
        <span class="hb-date-dow">${fmtDate(d, { weekday: 'short' })}</span><span class="hb-date-num">${+d.slice(8)}</span></button></th>
      ${habits.map((h, c) => `<td>${checkBtn(h, d, st, today, 'hb-dot', `data-r="${r}" data-c="${c}" tabindex="${d === focusDate && c === 0 ? 0 : -1}"`)}</td>`).join('')}
      <td class="hb-rowpct">${dotBar(d > today ? null : day.pct, { dots: 10 })}<span>${d > today ? '' : pctText(day.pct)}</span></td></tr>`);
    if (monthly && (weekday(d) === lastDow || d === to)) {
      rows.push(`<tr class="hb-sum"><th scope="row"><button type="button" class="hb-date" data-hb-open="week|${wkFrom}">Week ${esc(fmtDate(wkFrom, { month: 'short', day: 'numeric' }))}</button></th>
        ${habits.map((h) => `<td>${pctText(st.habitRate(h, wkFrom, d).pct)}</td>`).join('')}<td class="hb-rowpct"><span>${pctText(st.overallRate(wkFrom, d).pct)}</span></td></tr>`);
      wkFrom = addDays(d, 1);
    }
  });
  return `<div class="hb-table-wrap"><table class="hb-table" data-rove="grid">
    <caption class="sr-only">Habit check-ins, ${esc(rangeTitle())}. Rows are dates, columns are habits. Use arrow keys to move, Space to check off.</caption>
    <thead><tr><th scope="col" class="hb-th-date"><span class="sr-only">Date</span></th>${habits.map((h) => `<th scope="col" title="${esc(h.name)}"><span class="hb-th">${hIcon(h, 'sm')}<span class="hb-th-name">${esc(h.name)}</span></span></th>`).join('')}<th scope="col" class="hb-th-pct">Day</th></tr></thead>
    <tbody>${rows.join('')}</tbody>
    <tfoot><tr><th scope="row">${esc(VIEW_NAME[ui.hView])}</th>${habits.map((h) => `<td>${pctText(st.habitRate(h, from, to).pct)}</td>`).join('')}<td class="hb-rowpct"><span>${pctText(st.overallRate(from, to).pct)}</span></td></tr></tfoot>
  </table></div>`;
}

/** Quarter: one row per week. Year: one row per month. Cells are completion percentages. */
function summaryView(st, from, to, today) {
  const habits = st.active;
  const periods = [];
  if (ui.hView === 'quarter') {
    for (let s = startOfWeek(from, weekStart()); s <= to; s = addDays(s, 7)) {
      const a = s < from ? from : s;
      const e = addDays(s, 6);
      periods.push({ from: a, to: e > to ? to : e, open: `week|${a}`, label: `${fmtDate(a, { month: 'short', day: 'numeric' })}`, aria: `Week of ${fmtDate(a, { month: 'long', day: 'numeric' })}` });
    }
  } else {
    for (let m = 0; m < 12; m++) {
      const s = `${from.slice(0, 4)}-${String(m + 1).padStart(2, '0')}-01`;
      const [a, e] = periodRange('month', s);
      periods.push({ from: a, to: e, open: `month|${a}`, label: fmtDate(a, { month: 'short' }), aria: fmtDate(a, { month: 'long', year: 'numeric' }) });
    }
  }
  const cell = (r) => (r.pct == null ? '<span class="hb-na">–</span>' : `${dotBar(r.pct, { dots: 5 })}<span>${pctText(r.pct)}</span>`);
  return `<div class="hb-table-wrap"><table class="hb-table hb-table-sum">
    <caption class="sr-only">Completion by ${ui.hView === 'quarter' ? 'week' : 'month'}, ${esc(rangeTitle())}.</caption>
    <thead><tr><th scope="col" class="hb-th-date"><span class="sr-only">${ui.hView === 'quarter' ? 'Week' : 'Month'}</span></th>${habits.map((h) => `<th scope="col" title="${esc(h.name)}"><span class="hb-th">${hIcon(h, 'sm')}<span class="hb-th-name">${esc(h.name)}</span></span></th>`).join('')}<th scope="col" class="hb-th-pct">All</th></tr></thead>
    <tbody>${periods
      .map((p) => {
        const future = p.from > today;
        return `<tr class="${future ? 'is-future' : ''} ${p.from <= today && p.to >= today ? 'is-today' : ''}"><th scope="row"><button type="button" class="hb-date" data-hb-open="${p.open}" aria-label="Open ${esc(p.aria)}">${esc(p.label)}</button></th>
        ${habits.map((h) => `<td style="--c:${h.color}">${future ? '' : cell(st.habitRate(h, p.from, p.to))}</td>`).join('')}
        <td class="hb-rowpct">${future ? '' : cell(st.overallRate(p.from, p.to))}</td></tr>`;
      })
      .join('')}</tbody></table></div>`;
}

// ----- analytics -----
function trendCard(st, anchor) {
  const pts = st.trend(H.trend, anchor);
  const vals = pts.map((p) => p.pct).filter((v) => v != null);
  const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  const every = pts.length > 14 ? 5 : pts.length > 8 ? 2 : 1;
  const seg = `<div class="seg seg-sm" role="group" aria-label="Trend period">${TRENDS.map(([k, l]) => `<button type="button" data-trend="${k}" aria-pressed="${H.trend === k}">${l}</button>`).join('')}</div>`;
  const cols = pts
    .map((p, i) => {
      const lit = p.pct == null ? 0 : Math.round(p.pct * 10);
      const text = `${p.label}: ${p.pending ? 'in progress' : pctText(p.pct)}`;
      return `<button type="button" class="hb-colbar ${p.pending ? 'is-pending' : ''}" data-hb-open="${p.view}|${p.from}" data-tip="${esc(text)}" data-r="0" data-c="${i}" tabindex="${i === pts.length - 1 ? 0 : -1}" aria-label="${esc(text)}. Open.">
        ${[...Array(10)].map((_, k) => `<i class="${9 - k < lit ? 'on' : ''}"></i>`).join('')}</button>`;
    })
    .join('');
  const chart = `<div class="hb-chart">
      <div class="hb-yaxis" aria-hidden="true"><span>100%</span><span>50%</span><span>0%</span></div>
      <div class="hb-plot">
        <div class="hb-cols" data-rove="grid" style="--n:${pts.length}" role="group" aria-label="Completion trend, ${H.trend}. Arrow keys move between ${H.trend === 'daily' ? 'days' : 'periods'}.">${cols}
          ${avg != null ? `<div class="hb-avg" style="bottom:${avg * 100}%" aria-hidden="true"><span>Avg ${pctText(avg)}</span></div>` : ''}
        </div>
        <div class="hb-xaxis" aria-hidden="true" style="--n:${pts.length}">${pts.map((p, i) => `<span>${i % every === (pts.length - 1) % every ? esc(p.short) : ''}</span>`).join('')}</div>
      </div>
      <div class="hb-tip" role="tooltip" hidden></div>
    </div>
    <details class="hb-tableview"><summary>Show as table</summary><table><thead><tr><th scope="col">Period</th><th scope="col">Completion</th></tr></thead>
      <tbody>${pts.map((p) => `<tr><td>${esc(p.label)}</td><td>${p.pending ? 'In progress' : pctText(p.pct)}</td></tr>`).join('')}</tbody></table></details>`;
  return card('Trend', chart, { cls: 'hb-trend', actions: seg, id: 'hbTrendH' });
}

function breakdownCard(st, from, to) {
  const rows = st.active
    .map((h) => ({ h, r: st.habitRate(h, from, to), s: st.habitStreak(h) }))
    .sort((a, b) => (b.r.pct ?? -1) - (a.r.pct ?? -1));
  const rated = rows.filter((x) => x.r.pct != null);
  const best = rated.length > 1 ? rated[0].h.id : null;
  const weak = rated.length > 1 ? rated.at(-1).h.id : null;
  const body = rows.length
    ? `<ul class="hb-bk-list">${rows
        .map(({ h, r, s }) => `<li class="hb-bk">
          ${hIcon(h, 'sm')}
          <span class="hb-bk-name"><button type="button" class="hb-bk-link" data-hb-edit="${h.id}">${esc(h.name)}</button>
            ${h.id === best ? '<span class="hb-tag">Strongest</span>' : h.id === weak ? '<span class="hb-tag is-weak">Needs focus</span>' : ''}</span>
          ${dotBar(r.pct, { dots: 16, color: h.color, label: `${h.name} completion` })}
          <span class="hb-bk-pct">${pctText(r.pct)}</span>
          <span class="hb-bk-streak" title="Current streak · best ${s.best}">${icon('flame')}${s.current}${s.unit === 'week' ? 'w' : 'd'}</span>
        </li>`)
        .join('')}</ul>`
    : '<p class="muted small">No active habits.</p>';
  return card(`Habit breakdown <span class="hb-period">${esc(VIEW_NAME[ui.hView])}</span>`, body, { cls: 'hb-breakdown', id: 'hbBreakH' });
}

function weekdayCard(st, anchor) {
  const today = todayISO();
  const end = anchor < today ? anchor : today;
  const from = addDays(end, -83);
  const data = st.weekdays(from, end);
  const order = [...Array(7)].map((_, i) => (weekStart() + i) % 7);
  let best = null;
  order.forEach((w) => data[w].pct != null && (best === null || data[w].pct > data[best].pct) && (best = w));
  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const body = `<p class="hb-best">${best === null ? 'Not enough history yet.' : `Best day: <strong>${names[best]}</strong> · ${pctText(data[best].pct)}`}</p>
    <div class="hb-wd" role="img" aria-label="${esc(order.map((w) => `${names[w]} ${pctText(data[w].pct)}`).join(', '))}">
      ${order
        .map((w) => {
          const lit = data[w].pct == null ? 0 : Math.round(data[w].pct * 10);
          return `<div class="hb-wd-col ${w === best ? 'is-best' : ''}" title="${names[w]}: ${pctText(data[w].pct)}"><span class="hb-wd-val">${pctText(data[w].pct)}</span>
            <span class="hb-wd-dots">${[...Array(10)].map((_, k) => `<i class="${9 - k < lit ? 'on' : ''}"></i>`).join('')}</span><span class="hb-wd-name">${names[w].slice(0, 1)}</span></div>`;
        })
        .join('')}
    </div><p class="muted small">Last 12 weeks</p>`;
  return card('Best weekday', body, { cls: 'hb-weekday', id: 'hbWdH' });
}

function heatmapCard(st, today) {
  const cols = st.heatmap(today, 18);
  const lv = (c) => (c.future || c.pct == null ? 'lv-x' : c.pct === 0 ? 'lv0' : c.pct < 0.34 ? 'lv1' : c.pct < 0.67 ? 'lv2' : c.pct < 1 ? 'lv3' : 'lv4');
  let lastMonth = '';
  const months = cols.map((col) => {
    const m = col[0].date.slice(0, 7);
    const show = m !== lastMonth;
    lastMonth = m;
    return `<span>${show ? fmtDate(col[0].date, { month: 'short' }) : ''}</span>`;
  });
  const dowNames = [...Array(7)].map((_, i) => ((weekStart() + i) % 7));
  const grid = cols
    .map((col, c) => col
      .map((cell, r) => {
        const text = `${fmtDate(cell.date, { weekday: 'short', month: 'short', day: 'numeric' })}: ${cell.future ? 'upcoming' : cell.total ? `${cell.done} of ${cell.total} done` : 'nothing due'}`;
        return `<button type="button" class="hb-hm ${lv(cell)} ${cell.date === today ? 'is-today' : ''}" style="grid-column:${c + 2};grid-row:${r + 2}" data-hb-open="day|${cell.date}"
          data-r="${r}" data-c="${c}" tabindex="${cell.date === today ? 0 : -1}" ${cell.future ? 'disabled' : ''} title="${esc(text)}" aria-label="${esc(text)}. Open day."></button>`;
      })
      .join(''))
    .join('');
  const body = `<div class="hb-heat" data-rove="grid" role="group" aria-label="Last 18 weeks. Arrow keys move between days, Enter opens a day.">
      ${months.map((m, i) => `<span class="hb-hm-month" style="grid-column:${i + 2};grid-row:1" aria-hidden="true">${m.replace(/<\/?span>/g, '')}</span>`).join('')}
      ${dowNames.map((w, r) => `<span class="hb-hm-dow" style="grid-row:${r + 2}" aria-hidden="true">${r % 2 === 0 ? 'SMTWTFS'[w] : ''}</span>`).join('')}
      ${grid}
    </div>
    <div class="hb-legend" aria-hidden="true"><span>Less</span><i class="hb-hm lv0"></i><i class="hb-hm lv1"></i><i class="hb-hm lv2"></i><i class="hb-hm lv3"></i><i class="hb-hm lv4"></i><span>More</span></div>`;
  return card('18 weeks', body, { cls: 'hb-heatmap', id: 'hbHeatH' });
}

function tasksCard() {
  const tasks = store.state.tasks;
  const done = tasks.filter((t) => t.done).length;
  const open = tasks.length - done;
  const actions = `<div class="hb-card-actions">
    <button type="button" class="btn btn-ghost btn-sm" data-hb-clear="done" ${done ? '' : 'disabled'}>Clear completed</button>
    <button type="button" class="btn btn-ghost btn-sm btn-danger-text" data-hb-clear="all" ${tasks.length ? '' : 'disabled'}>Clear all</button></div>`;
  return card(`Tasks <span class="count">${open || ''}</span>`, `<div class="hb-tasks">${taskListHTML('hb')}</div>`, { cls: 'hb-taskcard', actions, id: 'hbTasksH' });
}

// ----- daily quote -----
const quotePool = () => [...BUILTIN_QUOTES, ...store.state.quotes];
/** Days since 1970 for a local ISO date: picks the same quote all day, a new one each day. */
const dayNumber = (iso) => Math.round(fromISO(iso).getTime() / 864e5 - fromISO(iso).getTimezoneOffset() / 1440);
function currentQuote(today) {
  const pool = quotePool();
  const n = pool.length;
  const i = (((dayNumber(today) + H.quoteOffset) % n) + n) % n;
  return { q: pool[i], i, n };
}

function quoteCard(today) {
  const { q, i, n } = currentQuote(today);
  const mine = !q.builtin;
  return `<section class="pg-quote" aria-labelledby="pgQuoteH">
    <div class="pg-quote-ic" aria-hidden="true">${icon('quote')}</div>
    <div class="pg-quote-main">
      <h2 class="pg-quote-label" id="pgQuoteH">Daily quote ${mine ? '<span class="pg-tag">Yours</span>' : ''}</h2>
      <blockquote class="pg-quote-text" aria-live="polite"><p>${esc(q.text)}</p>${q.author ? `<footer>— ${esc(q.author)}</footer>` : ''}</blockquote>
    </div>
    <div class="pg-quote-tools">
      <div class="pg-quote-nav">
        <button type="button" class="icon-btn sm" data-quote-step="-1" aria-label="Previous quote">${icon('chevron-left')}</button>
        <span class="pg-quote-pos" aria-label="Quote ${i + 1} of ${n}">${i + 1} / ${n}</span>
        <button type="button" class="icon-btn sm" data-quote-step="1" aria-label="Next quote">${icon('chevron-right')}</button>
      </div>
      <div class="pg-quote-actions">
        ${mine ? `<button type="button" class="btn btn-ghost btn-sm" data-quote-edit="${esc(q.id)}">${icon('edit')}<span>Edit</span></button>` : ''}
        ${H.quoteOffset ? `<button type="button" class="btn btn-ghost btn-sm" data-quote-today>${icon('today')}<span>Today’s</span></button>` : ''}
        <button type="button" class="btn btn-soft btn-sm" data-quote-manage>${icon('plus')}<span>My quotes</span></button>
      </div>
    </div>
  </section>`;
}

function stepQuote(dir) {
  H.quoteOffset += dir;
  requestRender();
  requestAnimationFrame(() => {
    const t = document.querySelector('.pg-quote-text');
    t?.classList.add('is-in');
    document.querySelector(`[data-quote-step="${dir}"]`)?.focus();
  });
}
/** Show a specific quote (by id) on the card, e.g. one just added. */
function showQuote(id) {
  const pool = quotePool();
  const at = pool.findIndex((x) => x.id === id);
  if (at < 0) return;
  const base = dayNumber(todayISO()) % pool.length;
  H.quoteOffset = at - base;
  requestRender();
}

export function openQuotes({ editId = null } = {}) {
  let editing = editId;
  const m = openModal({
    className: 'modal-md',
    labelledBy: 'qmTitle',
    sheet: true,
    html: `<div class="dlg-head"><h2 class="dlg-title" id="qmTitle">My quotes</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <div class="dlg-body">
      <form class="qm-form" id="qmForm" novalidate>
        <div class="field"><label class="field-label" for="qmText" id="qmFormLabel">Add a quote</label>
          <textarea id="qmText" class="input qm-text" rows="3" maxlength="280" required placeholder="Words that keep you going…"></textarea></div>
        <div class="field"><label class="field-label" for="qmAuthor">Author <span class="muted">(optional)</span></label>
          <input id="qmAuthor" class="input" maxlength="80" autocomplete="off"></div>
        <p class="qm-error small" id="qmErr" role="alert" hidden>Write the quote first.</p>
        <div class="btn-row"><button type="submit" class="btn btn-primary btn-sm" id="qmSubmit">${icon('plus')}Add quote</button>
          <button type="button" class="btn btn-ghost btn-sm" data-qm-cancel hidden>Cancel edit</button></div>
      </form>
      <h3 class="qm-h">Saved quotes <span class="count" id="qmCount"></span></h3>
      <ul class="qm-list" id="qmList"></ul>
      <p class="muted small">Your quotes are saved in this browser and join the daily rotation alongside ${BUILTIN_QUOTES.length} built-in quotes.</p>
    </div>
    <div class="dlg-foot"><span class="spacer"></span><button type="button" class="btn btn-primary" data-close>Done</button></div>`,
    initialFocus: '#qmText',
  });
  const $ = (sel) => m.el.querySelector(sel);
  const text = $('#qmText');
  const author = $('#qmAuthor');
  const drawList = () => {
    const qs = store.state.quotes;
    $('#qmCount').textContent = qs.length || '';
    $('#qmList').innerHTML = qs.length
      ? qs.map((q) => `<li class="qm-item ${q.id === editing ? 'is-editing' : ''}"><div class="qm-item-text"><p>${esc(q.text)}</p>${q.author ? `<span class="muted small">— ${esc(q.author)}</span>` : ''}</div>
          <div class="qm-item-actions"><button type="button" class="icon-btn sm" data-qm-show="${q.id}" aria-label="Show on dashboard: ${esc(q.text.slice(0, 40))}">${icon('arrow-right')}</button>
          <button type="button" class="icon-btn sm" data-qm-edit="${q.id}" aria-label="Edit quote: ${esc(q.text.slice(0, 40))}">${icon('edit')}</button>
          <button type="button" class="icon-btn sm btn-danger-text" data-qm-del="${q.id}" aria-label="Delete quote: ${esc(q.text.slice(0, 40))}">${icon('trash')}</button></div></li>`).join('')
      : `<li class="qm-empty muted">No quotes of your own yet. Add one above.</li>`;
  };
  const setMode = (id) => {
    editing = id;
    const q = id && store.state.quotes.find((x) => x.id === id);
    text.value = q ? q.text : '';
    author.value = q ? q.author : '';
    $('#qmFormLabel').textContent = q ? 'Edit quote' : 'Add a quote';
    $('#qmSubmit').innerHTML = q ? `${icon('check')}Save changes` : `${icon('plus')}Add quote`;
    $('[data-qm-cancel]').hidden = !q;
    $('#qmErr').hidden = true;
    drawList();
  };
  setMode(editing);
  $('#qmForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!text.value.trim()) {
      $('#qmErr').hidden = false;
      return text.focus();
    }
    if (editing) {
      store.updateQuote(editing, { text: text.value, author: author.value });
      announce('Quote saved.');
      toast('Quote updated.', { type: 'success' });
    } else {
      const q = store.addQuote({ text: text.value, author: author.value });
      if (q) showQuote(q.id);
      announce('Quote added.');
      toast('Quote added. It’s on your dashboard now.', { type: 'success' });
    }
    setMode(null);
    text.focus();
  });
  $('[data-qm-cancel]').addEventListener('click', () => {
    setMode(null);
    text.focus();
  });
  $('#qmList').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.qmEdit) {
      setMode(b.dataset.qmEdit);
      return text.focus();
    }
    if (b.dataset.qmShow) {
      showQuote(b.dataset.qmShow);
      return m.close();
    }
    if (b.dataset.qmDel) {
      const removed = store.deleteQuote(b.dataset.qmDel);
      if (!removed) return;
      if (editing === b.dataset.qmDel) setMode(null);
      else drawList();
      H.quoteOffset = 0;
      requestRender();
      text.focus();
      toast('Quote deleted.', { timeout: 8000, action: { label: 'Undo', fn: () => { store.restoreQuote(removed); if (document.contains(m.el)) drawList(); } } });
    }
  });
}

// ----- where your time goes -----
const tgWeekStart = (today) => H.tgWeek || startOfWeek(today, weekStart());
function timeCard(today) {
  const from = tgWeekStart(today);
  const to = addDays(from, 6);
  const isThis = from === startOfWeek(today, weekStart());
  const totals = new Map();
  for (const o of store.occurrences(from, to, { all: true })) {
    const min = Math.max(0, toMin(o.end) - toMin(o.start));
    if (min) totals.set(o.category, (totals.get(o.category) || 0) + min);
  }
  const sum = [...totals.values()].reduce((a, b) => a + b, 0);
  const rows = [...totals]
    .map(([id, min]) => ({ cat: store.getCategory(id), min }))
    .sort((a, b) => b.min - a.min);
  const hours = (m) => (m / 60).toFixed(m % 60 ? 1 : 0).replace(/\.0$/, '');
  const pct = (m) => Math.round((m / sum) * 100);
  const range = `${fmtDate(from, { month: 'short', day: 'numeric' })} – ${fmtDate(to, { month: 'short', day: 'numeric' })}`;
  const actions = `<div class="hb-card-actions tg-nav">
    ${isThis ? '' : '<button type="button" class="btn btn-ghost btn-sm" data-tg-today>This week</button>'}
    <div class="pg-quote-nav"><button type="button" class="icon-btn sm" data-tg-step="-1" aria-label="Previous week">${icon('chevron-left')}</button>
    <span class="tg-range" aria-live="polite">${isThis ? 'This week' : esc(range)}</span>
    <button type="button" class="icon-btn sm" data-tg-step="1" aria-label="Next week">${icon('chevron-right')}</button></div></div>`;
  const body = sum
    ? `<div class="tg-total"><span class="tg-total-num"><span data-count-key="tg-hours" data-count-to="${Number(hours(sum))}" data-count-fmt="h">${hours(sum)}</span><small> h</small></span><span class="tg-total-sub">planned · ${esc(range)}</span></div>
      <div class="tg-stack" aria-hidden="true">${rows.map((r) => `<i style="--c:${r.cat.color};flex-grow:${r.min}"></i>`).join('')}</div>
      <ul class="tg-list">${rows
        .map((r) => `<li class="tg-row" style="--c:${r.cat.color}" title="${esc(`${r.cat.name}: ${fmtDuration(r.min)} (${pct(r.min)}%)`)}">
          <span class="tg-sw" aria-hidden="true"></span>
          <span class="tg-name">${esc(r.cat.name)}</span>
          <span class="tg-val">${fmtDuration(r.min)}</span>
          <span class="tg-pct">${pct(r.min)}%</span>
          <span class="tg-bar" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct(r.min)}" aria-label="${esc(r.cat.name)} share of planned time"><i style="width:${(r.min / rows[0].min) * 100}%"></i></span>
        </li>`)
        .join('')}</ul>`
    : `<div class="empty tg-empty">${icon('clock', 'empty-icon')}<p><strong>Nothing planned ${isThis ? 'this week' : `for ${esc(range)}`}.</strong></p>
        <p class="muted">Add events on the Plan tab and you’ll see where your hours go, by label.</p>
        <button type="button" class="btn btn-soft btn-sm" data-tg-plan>${icon('calendar')}Open Plan</button></div>`;
  return card('Where your time goes', body, { cls: 'tg-card', actions, id: 'tgH' });
}

// ---------- interaction ----------
export function initHabits(main) {
  startBannerClock();
  main.addEventListener('click', (e) => {
    if (ui.tab !== 'habits') return;
    const t = e.target.closest('button');
    if (!t || t.disabled) return;
    const d = t.dataset;
    if (d.hbToggle) return toggleCheckin(d.hbToggle, d.date);
    if (d.hbOpen) {
      const [view, date] = d.hbOpen.split('|');
      ui.hView = view;
      ui.hCursor = date;
      requestRender();
      requestAnimationFrame(() => requestAnimationFrame(() => main.querySelector('.hb-tracker')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })));
      return;
    }
    if (d.hview) return setHabitView(d.hview);
    if (d.trend) {
      H.trend = d.trend;
      return requestRender();
    }
    if ('hbNew' in d) return openHabitEditor();
    if (d.hbEdit) return openHabitEditor({ id: d.hbEdit });
    if ('hbManage' in d) return openManager();
    if ('hbSample' in d) {
      store.addSampleHabits();
      return toast('Sample habits added. Edit or delete them any time from Manage.', { type: 'success' });
    }
    if (d.quoteStep) return stepQuote(Number(d.quoteStep));
    if ('quoteToday' in d) {
      H.quoteOffset = 0;
      return requestRender();
    }
    if ('quoteManage' in d) return openQuotes();
    if (d.quoteEdit) return openQuotes({ editId: d.quoteEdit });
    if (d.tgStep) {
      H.tgWeek = addDays(tgWeekStart(todayISO()), 7 * Number(d.tgStep));
      return requestRender();
    }
    if ('tgToday' in d) {
      H.tgWeek = null;
      return requestRender();
    }
    if ('tgPlan' in d) return setTab('calendar');
    if (d.hbClear) return clearTasksFlow(d.hbClear === 'done');
  });

  // Roving focus inside grids (tracker, heatmap, trend): arrows, Home and End.
  main.addEventListener('keydown', (e) => {
    const item = e.target.closest('[data-r][data-c]');
    const group = item?.closest('[data-rove]');
    if (!group) return;
    const moves = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
    let r = +item.dataset.r;
    let c = +item.dataset.c;
    const at = (rr, cc) => group.querySelector(`[data-r="${rr}"][data-c="${cc}"]`);
    let next = null;
    if (moves[e.key]) {
      // Step in that direction, skipping disabled cells (days that haven't happened yet).
      const [dr, dc] = moves[e.key];
      for (let i = 0; i < 400; i++) {
        [r, c] = [r + dr, c + dc];
        const x = at(r, c);
        if (!x) break;
        if (!x.disabled) {
          next = x;
          break;
        }
      }
    } else if (e.key === 'Home' || e.key === 'End') {
      const row = [...group.querySelectorAll(`[data-r="${r}"]:not(:disabled)`)];
      next = e.key === 'Home' ? row[0] : row.at(-1);
    } else return;
    e.preventDefault();
    e.stopPropagation();
    if (!next) return;
    group.querySelectorAll('[data-r][data-c]').forEach((x) => (x.tabIndex = -1));
    next.tabIndex = 0;
    next.focus();
  });

  // Trend tooltip: on hover and on keyboard focus.
  const tip = (bar, show) => {
    const chart = bar.closest('.hb-chart');
    const el = chart?.querySelector('.hb-tip');
    if (!el) return;
    if (!show) return (el.hidden = true);
    el.textContent = bar.dataset.tip;
    el.hidden = false;
    const cr = chart.getBoundingClientRect();
    const br = bar.getBoundingClientRect();
    el.style.left = `${Math.max(0, Math.min(cr.width - el.offsetWidth, br.left - cr.left + br.width / 2 - el.offsetWidth / 2))}px`;
    el.style.top = `${br.top - cr.top - el.offsetHeight - 6}px`;
  };
  main.addEventListener('pointerover', (e) => {
    const bar = e.target.closest('.hb-colbar');
    if (bar) tip(bar, true);
  });
  main.addEventListener('pointerout', (e) => {
    const bar = e.target.closest('.hb-colbar');
    if (bar && !bar.contains(e.relatedTarget)) tip(bar, false);
  });
  main.addEventListener('focusin', (e) => e.target.classList?.contains('hb-colbar') && tip(e.target, true));
  main.addEventListener('focusout', (e) => e.target.classList?.contains('hb-colbar') && tip(e.target, false));
}

async function clearTasksFlow(doneOnly) {
  const n = doneOnly ? store.state.tasks.filter((t) => t.done).length : store.state.tasks.length;
  if (!n) return;
  if (!doneOnly && !(await confirmDialog({ title: 'Clear all tasks?', message: `This removes all ${plural(n, 'task')}, done or not. Events and habits are not affected.`, confirmLabel: 'Clear all', danger: true }))) return;
  const snapshot = store.snapshotData();
  store.clearTasks({ doneOnly });
  toast(`${plural(n, doneOnly ? 'completed task' : 'task')} cleared.`, { type: 'success', timeout: 8000, action: { label: 'Undo', fn: () => store.restoreData(snapshot) } });
}

// ---------- editor ----------
const DOW_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DURATIONS = [5, 10, 15, 20, 30, 45, 60, 90, 120];
const REMINDERS = [['', 'No reminder'], ['0', 'At the start time'], ['5', '5 min before'], ['10', '10 min before'], ['15', '15 min before'], ['30', '30 min before'], ['60', '1 hour before']];

/** Open the habit editor. `id` edits an existing habit; `draft` pre-fills a new one (e.g. from the assistant). */
export function openHabitEditor({ id = null, draft = null } = {}) {
  const existing = id ? store.getHabit(id) : null;
  const h = existing
    ? { ...existing, time: store.habitTime(existing) }
    : { name: '', icon: 'sparkles', color: store.HABIT_COLORS[store.state.habits.length % store.HABIT_COLORS.length], category: 'personal', freq: 'daily', days: [], perWeek: 3, time: null, duration: 30, reminder: null, ...draft };
  const linked = existing ? store.habitEvent(existing.id) : null;
  const routine0 = linked ? (linked.habitOwned ? 'calendar' : linked.id) : draft?.calendar && h.time ? 'calendar' : 'none';
  const linkable = store.state.events
    .filter((e) => (!e.habitId || e.habitId === existing?.id) && !e.habitOwned)
    .sort((a, b) => Number(isRecurring(b)) - Number(isRecurring(a)) || a.title.localeCompare(b.title))
    .slice(0, 60);
  const order = [...Array(7)].map((_, i) => (weekStart() + i) % 7);
  // Goals this habit can count toward: active yearly goals, plus its current goal even if archived.
  const goalOpts = store.state.goals.filter((g) => g.level === 'year' && (g.status === 'active' || g.id === h.goalId));
  const radio = (name, value, label, checked) => `<label class="seg-opt"><input type="radio" name="${name}" value="${value}" ${checked ? 'checked' : ''}><span>${label}</span></label>`;

  const m = openModal({
    className: 'modal-md hb-editor',
    labelledBy: 'hbEdTitle',
    sheet: true,
    html: `<div class="dlg-head"><h2 class="dlg-title" id="hbEdTitle">${existing ? 'Edit habit' : 'New habit'}</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <form class="dlg-body hb-form" id="hbForm" novalidate>
      <div class="field"><label class="field-label" for="hbName">Name</label>
        <input id="hbName" name="name" class="input" maxlength="60" required autocomplete="off" placeholder="e.g. Morning workout" value="${esc(h.name)}">
        <p class="field-error small" id="hbNameErr" hidden>Give the habit a name.</p></div>
      <fieldset class="field"><legend class="field-label">Icon</legend>
        <div class="hb-iconpick">${store.HABIT_ICONS.map((ic) => `<label class="hb-iconopt" title="${ic}"><input type="radio" name="icon" value="${ic}" ${h.icon === ic ? 'checked' : ''} aria-label="${ic.replace('-', ' ')} icon"><span>${icon(ic)}</span></label>`).join('')}</div></fieldset>
      <fieldset class="field"><legend class="field-label">Colour</legend>
        <div class="hb-colorpick">${store.HABIT_COLORS.map((c, i) => `<label class="hb-coloropt" style="--c:${c}"><input type="radio" name="color" value="${c}" ${h.color === c ? 'checked' : ''} aria-label="Colour ${i + 1}"><span></span></label>`).join('')}</div></fieldset>
      <fieldset class="field"><legend class="field-label">How often</legend>
        <div class="seg seg-full seg-sm">${radio('freq', 'daily', 'Daily', h.freq === 'daily')}${radio('freq', 'weekdays', 'Weekdays', h.freq === 'weekdays')}${radio('freq', 'days', 'Pick days', h.freq === 'days')}${radio('freq', 'weekly', 'Per week', h.freq === 'weekly')}</div>
        <div class="hb-days" data-show="days" role="group" aria-label="Days">${order.map((d) => `<label class="hb-dayopt"><input type="checkbox" name="days" value="${d}" ${(h.days || []).includes(d) ? 'checked' : ''}><span>${DOW_SHORT[d]}</span></label>`).join('')}</div>
        <div class="hb-perweek" data-show="weekly"><label for="hbPer">Times per week</label><select id="hbPer" name="perWeek" class="input input-sm">${[1, 2, 3, 4, 5, 6, 7].map((n) => `<option value="${n}" ${h.perWeek === n ? 'selected' : ''}>${n}×</option>`).join('')}</select></div>
      </fieldset>
      <div class="field-row two">
        <div class="field"><label class="field-label" for="hbTime">Time <span class="muted">(optional)</span></label><input id="hbTime" type="time" name="time" class="input" value="${h.time || ''}"></div>
        <div class="field"><label class="field-label" for="hbDur">Duration</label><select id="hbDur" name="duration" class="input">${DURATIONS.map((n) => `<option value="${n}" ${h.duration === n ? 'selected' : ''}>${fmtDuration(n)}</option>`).join('')}</select></div>
      </div>
      <div class="field-row two">
        <div class="field"><label class="field-label" for="hbCat">Category</label><select id="hbCat" name="category" class="input">${store.state.categories.map((c) => `<option value="${c.id}" ${h.category === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
        <div class="field"><label class="field-label" for="hbRem">Reminder</label><select id="hbRem" name="reminder" class="input">${REMINDERS.map(([v, l]) => `<option value="${v}" ${String(h.reminder ?? '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      </div>
      <div class="field"><label class="field-label" for="hbGoal">${icon('target')}Goal</label>
        <select id="hbGoal" name="goalId" class="input">
          <option value="">Standalone (doesn't count toward a goal)</option>
          ${goalOpts.map((g) => `<option value="${g.id}" data-type="${g.type}" data-unit="${esc(g.type === 'numeric' ? g.unit || '' : '')}" ${h.goalId === g.id ? 'selected' : ''}>${esc(g.title)} · ${g.year}${g.status !== 'active' ? ` (${g.status})` : ''}</option>`).join('')}
        </select>
        <div class="hb-goalval" data-show="goalval"><label for="hbGoalVal">Each check-off adds</label>
          <input id="hbGoalVal" name="goalValue" type="number" min="0.01" step="any" class="input input-sm" value="${esc(h.goalValue ?? 1)}"><span class="muted" id="hbGoalUnit"></span></div>
        <p class="hint small" id="hbGoalHint"></p></div>
      <div class="field"><label class="field-label" for="hbRoutine">${icon('calendar')}Calendar routine</label>
        <select id="hbRoutine" name="routine" class="input">
          <option value="none" ${routine0 === 'none' ? 'selected' : ''}>Not on my calendar</option>
          <option value="calendar" ${routine0 === 'calendar' ? 'selected' : ''}>Add it to my calendar as a routine</option>
          ${linkable.length ? `<optgroup label="Link an existing event">${linkable.map((e) => `<option value="${e.id}" ${routine0 === e.id ? 'selected' : ''}>${esc(e.title)} · ${esc(isRecurring(e) ? describeRecurrence(e.recurrence, e.date) : fmtShortDate(e.date))}, ${fmtTime(e.start)}</option>`).join('')}</optgroup>` : ''}
        </select>
        <p class="hint small" id="hbRoutineHint"></p>
        <p class="field-error small" id="hbRoutineErr" hidden>Pick a time to put this habit on your calendar.</p></div>
    </form>
    <div class="dlg-foot">
      ${existing ? `<button type="button" class="btn btn-ghost btn-danger-text" data-hb-del>${icon('trash')}<span>Delete</span></button><button type="button" class="btn btn-ghost" data-hb-arch>${icon('archive')}<span>Archive</span></button>` : ''}
      <span class="spacer"></span>
      <button type="button" class="btn btn-ghost" data-close>Cancel</button>
      <button type="submit" form="hbForm" class="btn btn-primary">${icon('check')}${existing ? 'Save' : 'Create habit'}</button>
    </div>`,
    initialFocus: '#hbName',
  });
  const f = m.el.querySelector('#hbForm');
  let routineTouched = Boolean(existing);
  const sync = () => {
    const freq = f.freq.value;
    m.el.querySelector('[data-show="days"]').hidden = freq !== 'days';
    m.el.querySelector('[data-show="weekly"]').hidden = freq !== 'weekly';
    const r = f.routine.value;
    const ev = r !== 'none' && r !== 'calendar' ? store.getEvent(r) : null;
    f.time.disabled = Boolean(ev);
    f.duration.disabled = Boolean(ev);
    if (ev) {
      f.time.value = ev.start;
      const dur = toMin(ev.end) - toMin(ev.start);
      if (![...f.duration.options].some((o) => +o.value === dur)) f.duration.add(new Option(fmtDuration(dur), String(dur)));
      f.duration.value = String(dur);
    }
    m.el.querySelector('#hbRoutineHint').textContent =
      r === 'calendar' ? 'A repeating event is created for this habit, with a check-off button on it. It follows the habit’s name, time and days.'
        : ev ? 'This event keeps its own title and days. Its time is the habit’s time, and it gets a check-off button.'
          : 'Give the habit a time to show it on your calendar.';
    m.el.querySelector('#hbRoutineErr').hidden = !(r === 'calendar' && !f.time.value);
    const gOpt = f.goalId.selectedOptions[0];
    const linked = Boolean(f.goalId.value);
    const numeric = linked && gOpt.dataset.type === 'numeric';
    m.el.querySelector('[data-show="goalval"]').hidden = !numeric;
    m.el.querySelector('#hbGoalUnit').textContent = numeric ? gOpt.dataset.unit || 'units' : '';
    const since = linked && f.goalId.value === (existing?.goalId || '') && existing?.goalSince ? existing.goalSince : null;
    m.el.querySelector('#hbGoalHint').textContent = !linked
      ? 'Works exactly as a normal habit and never changes goal progress.'
      : numeric
        ? `Every check-off ${since ? `since ${fmtShortDate(since)}` : 'from today'} adds to this goal's progress.`
        : `Check-offs ${since ? `since ${fmtShortDate(since)}` : 'from today'} show as goal activity; progress comes from the goal's milestones.`;
  };
  f.addEventListener('change', (e) => {
    if (e.target.name === 'routine') routineTouched = true;
    if (e.target.name === 'time' && !routineTouched && f.time.value && f.routine.value === 'none') f.routine.value = 'calendar';
    sync();
  });
  f.time.addEventListener('input', sync);
  sync();

  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = f.name.value.trim();
    m.el.querySelector('#hbNameErr').hidden = Boolean(name);
    f.name.setAttribute('aria-invalid', String(!name));
    if (!name) return f.name.focus();
    const routine = f.routine.value;
    if (routine === 'calendar' && !isValidTime(f.time.value)) {
      m.el.querySelector('#hbRoutineErr').hidden = false;
      return f.time.focus();
    }
    const data = {
      id: existing?.id,
      name,
      icon: f.icon.value,
      color: f.color.value,
      category: f.category.value,
      freq: f.freq.value,
      days: [...f.querySelectorAll('[name="days"]:checked')].map((x) => +x.value),
      perWeek: +f.perWeek.value,
      time: f.time.value || null,
      duration: +f.duration.value,
      reminder: f.reminder.value === '' ? null : +f.reminder.value,
      goalId: f.goalId.value || null,
      goalValue: f.goalId.value ? Number(f.goalValue.value) || 1 : null,
    };
    if (data.freq === 'days' && !data.days.length) data.freq = 'daily';
    const saved = store.saveHabit(data, routine);
    m.close();
    toast(existing ? `Saved “${saved.name}”.` : `Habit “${saved.name}” created${store.habitEvent(saved.id) ? ' and added to your calendar' : ''}.`, { type: 'success' });
  });
  m.el.querySelector('[data-hb-del]')?.addEventListener('click', () => {
    m.close();
    deleteHabitFlow(existing.id);
  });
  m.el.querySelector('[data-hb-arch]')?.addEventListener('click', () => {
    m.close();
    archiveFlow(existing.id, true);
  });
}

export async function deleteHabitFlow(id) {
  const h = store.getHabit(id);
  if (!h) return;
  const n = Object.keys(store.state.checkins[id] || {}).length;
  const ev = store.habitEvent(id);
  const ok = await confirmDialog({
    title: `Delete “${h.name}”?`,
    message: `This removes the habit and its ${plural(n, 'check-in')}.${ev ? ev.habitOwned ? ' Its calendar routine is removed too.' : ' The linked calendar event stays on your calendar.' : ''} To keep the history, archive it instead.`,
    confirmLabel: 'Delete habit',
    danger: true,
  });
  if (!ok) return;
  const snapshot = store.snapshotData();
  store.deleteHabit(id);
  toast(`Deleted “${h.name}”.`, { type: 'success', timeout: 10000, action: { label: 'Undo', fn: () => store.restoreData(snapshot) } });
}
function archiveFlow(id, archived) {
  const h = store.getHabit(id);
  if (!h) return;
  store.setArchived(id, archived);
  toast(archived ? `Archived “${h.name}”. Its history is kept.` : `Restored “${h.name}”.`, { type: 'success', action: { label: 'Undo', fn: () => store.setArchived(id, !archived) } });
}

// ---------- manager (reorder, archive, delete) ----------
function openManager() {
  const m = openModal({
    className: 'modal-md',
    labelledBy: 'hbMgTitle',
    sheet: true,
    html: `<div class="dlg-head"><h2 class="dlg-title" id="hbMgTitle">Manage habits</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
      <div class="dlg-body" id="hbMgBody"></div>
      <div class="dlg-foot"><button type="button" class="btn btn-soft" data-mg-new>${icon('plus')}New habit</button><span class="spacer"></span><button type="button" class="btn btn-primary" data-close>Done</button></div>`,
  });
  const bodyEl = m.el.querySelector('#hbMgBody');
  const draw = () => {
    const active = store.state.habits.filter((h) => !h.archived);
    const archived = store.state.habits.filter((h) => h.archived);
    const row = (h, i, n) => `<li class="mg-row" data-id="${h.id}" style="--c:${h.color}">
      <span class="mg-grip" data-mg-grip aria-hidden="true" title="Drag to reorder">${icon('grip')}</span>
      ${hIcon(h, 'sm')}<span class="mg-name"><strong>${esc(h.name)}</strong><span class="muted small">${esc(habitMeta(h))}</span></span>
      <button type="button" class="icon-btn sm" data-mg="up" ${i === 0 ? 'disabled' : ''} aria-label="Move ${esc(h.name)} up">${icon('arrow-up')}</button>
      <button type="button" class="icon-btn sm" data-mg="down" ${i === n - 1 ? 'disabled' : ''} aria-label="Move ${esc(h.name)} down">${icon('arrow-down')}</button>
      <button type="button" class="icon-btn sm" data-mg="edit" aria-label="Edit ${esc(h.name)}">${icon('edit')}</button>
      <button type="button" class="icon-btn sm" data-mg="archive" aria-label="Archive ${esc(h.name)}">${icon('archive')}</button></li>`;
    setHTML(bodyEl, `${active.length ? `<ol class="mg-list" aria-label="Active habits, in display order">${active.map((h, i) => row(h, i, active.length)).join('')}</ol>` : '<p class="muted">No active habits.</p>'}
      <p class="hint small">Drag the grip, or use the arrows, to change the order of the tracker’s columns.</p>
      ${archived.length ? `<h3 class="field-label">Archived</h3><ul class="mg-list">${archived.map((h) => `<li class="mg-row is-archived" data-id="${h.id}" style="--c:${h.color}">${hIcon(h, 'sm')}<span class="mg-name"><strong>${esc(h.name)}</strong><span class="muted small">${plural(Object.keys(store.state.checkins[h.id] || {}).length, 'check-in')} kept</span></span>
        <button type="button" class="btn btn-ghost btn-sm" data-mg="restore">${icon('undo')}Restore</button>
        <button type="button" class="icon-btn sm" data-mg="delete" aria-label="Delete ${esc(h.name)}">${icon('trash')}</button></li>`).join('')}</ul>` : ''}`);
  };
  draw();
  const unsub = store.subscribe(() => requestAnimationFrame(draw));
  const close0 = m.close;
  m.close = (r) => {
    unsub();
    close0(r);
  };
  m.el.querySelector('[data-mg-new]').addEventListener('click', () => {
    m.close();
    setTimeout(() => openHabitEditor(), 170);
  });
  bodyEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mg]');
    if (!b) return;
    const id = b.closest('[data-id]').dataset.id;
    const act = b.dataset.mg;
    const ids = store.state.habits.filter((h) => !h.archived).map((h) => h.id);
    if (act === 'up' || act === 'down') {
      const i = ids.indexOf(id);
      const j = i + (act === 'up' ? -1 : 1);
      [ids[i], ids[j]] = [ids[j], ids[i]];
      store.reorderHabits(ids);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const btn = bodyEl.querySelector(`[data-id="${id}"] [data-mg="${act}"]`);
        (btn && !btn.disabled ? btn : bodyEl.querySelector(`[data-id="${id}"] [data-mg="edit"]`))?.focus();
      }));
      announce(`Moved ${act}`);
    } else if (act === 'edit') {
      m.close();
      setTimeout(() => openHabitEditor({ id }), 170);
    } else if (act === 'archive') archiveFlow(id, true);
    else if (act === 'restore') archiveFlow(id, false);
    else if (act === 'delete') deleteHabitFlow(id);
  });

  // Pointer drag to reorder (mouse, touch and pen).
  bodyEl.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest('[data-mg-grip]');
    if (!grip || e.button !== 0) return;
    e.preventDefault();
    const li = grip.closest('li');
    const list = li.parentElement;
    li.classList.add('is-dragging');
    grip.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const sibs = [...list.children].filter((x) => x !== li);
      const after = sibs.find((x) => {
        const r = x.getBoundingClientRect();
        return ev.clientY < r.top + r.height / 2;
      });
      if (after) list.insertBefore(li, after);
      else list.appendChild(li);
    };
    const up = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', up);
      li.classList.remove('is-dragging');
      const ids = [...list.children].map((x) => x.dataset.id);
      const now = store.state.habits.filter((h) => !h.archived).map((h) => h.id);
      if (ids.join() !== now.join()) {
        store.reorderHabits(ids);
        announce('Order saved');
      }
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  });
}

/** Compact stats for the assistant: what Gemini or the on-device parser needs to answer habit questions. */
export function habitSummary() {
  const st = getStats();
  const today = todayISO();
  const ws = weekStart();
  const r = (h, v) => {
    const [a, b] = periodRange(v, today, ws);
    const x = st.habitRate(h, a, b).pct;
    return x == null ? null : Math.round(x * 100);
  };
  return store.state.habits.map((h) => ({
    id: h.id,
    name: h.name,
    frequency: describeFreq(h),
    time: store.habitTime(h) || undefined,
    archived: h.archived || undefined,
    doneToday: st.isDone(h.id, today),
    streak: st.habitStreak(h).current,
    weekPct: r(h, 'week'),
    monthPct: r(h, 'month'),
    quarterPct: r(h, 'quarter'),
    yearPct: r(h, 'year'),
  }));
}
