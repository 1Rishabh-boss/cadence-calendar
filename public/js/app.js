// App bootstrap: layout state, header, responsive behaviour, keyboard shortcuts, gestures.
import * as store from './store.js';
import { goToDate, requestRender, setRenderer, setTab, setView, tabFromHash, ui } from './context.js';
import { addDays, addMonths, fmtDate, fromISO, startOfMonth, startOfWeek, todayISO } from './date.js';
import { initCalendar, renderCalendar, updateNowLine, weekStart } from './calendar.js';
import { initSidebar, renderSidebar } from './sidebar.js';
import { initAssistant, toggleAssistant, toggleVoice, closeAssistant, openAssistant } from './assistant.js';
import { openEventDialog, suggestSlot } from './eventDialog.js';
import { initDrag } from './drag.js';
import { initTasks } from './tasks.js';
import { focusSearch, initSearch } from './search.js';
import { applyTheme, openSettings, openShortcuts, toggleDark } from './settings.js';
import { initReminders } from './reminders.js';
import { icon, modalOpen, toast } from './ui.js';
import { initHabits, openHabitEditor, rangeTitle as habitRangeTitle, renderHabits, setHabitView, stepHabits } from './habits.js';
import { initBlip, syncBlip, toggleChat } from './blip.js';
import { initSync } from './sync.js';
import { initFocus, leaveFocus, renderFocus } from './focus.js';
import { initGoals, openGoalEditor, renderYear, stepYear, yearTitle } from './goals.js';
import { initBucket, openBucketEditor, renderBucket } from './bucket.js';
import { focusTodoInput, initTodos, renderTodos } from './todos.js';
import { initFx, runCountUps } from './fx.js';
import { mountCover } from './banner.js';

const $ = (id) => document.getElementById(id);
const mqMobile = window.matchMedia('(max-width: 767px)');
const mqDesktop = window.matchMedia('(min-width: 1100px)');
const mqWide = window.matchMedia('(min-width: 1280px)');

function syncMedia(first = false) {
  const wasMobile = ui.mobile;
  ui.mobile = mqMobile.matches;
  ui.desktop = mqDesktop.matches;
  ui.wide = mqWide.matches;
  if (first && ui.mobile) {
    ui.view = 'day';
    ui.hView = 'day';
  }
  if (!first && ui.mobile !== wasMobile) {
    ui.view = ui.mobile ? 'day' : 'week';
    ui.drawerOpen = false;
  }
  if (ui.desktop) ui.drawerOpen = false;
}

// ---------- header ----------
function rangeTitle() {
  const c = ui.cursor;
  // Narrow phones share the header with the Calendar/Habits tabs, so they get "Dec 2026".
  if (ui.view === 'month' || ui.mobile) return fmtDate(c, { month: ui.mobile && innerWidth < 430 ? 'short' : 'long', year: 'numeric' });
  if (ui.view === 'day') return fmtDate(c, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const s = startOfWeek(c, weekStart());
  const e = addDays(s, 6);
  const sd = fromISO(s);
  const ed = fromISO(e);
  if (sd.getMonth() === ed.getMonth()) return `${fmtDate(s, { month: 'short' })} ${sd.getDate()} – ${ed.getDate()}, ${ed.getFullYear()}`;
  if (sd.getFullYear() === ed.getFullYear()) return `${fmtDate(s, { month: 'short', day: 'numeric' })} – ${fmtDate(e, { month: 'short', day: 'numeric' })}, ${ed.getFullYear()}`;
  return `${fmtDate(s, { month: 'short', day: 'numeric', year: 'numeric' })} – ${fmtDate(e, { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

function renderHeader() {
  const habits = ui.tab === 'habits';
  $('rangeTitle').textContent = ui.tab === 'year' ? yearTitle() : ui.tab === 'focus' ? 'Focus' : ui.tab === 'bucket' ? 'Bucket list' : ui.tab === 'todos' ? 'Todos' : habits ? habitRangeTitle({ compact: ui.mobile }) : rangeTitle();
  document.querySelectorAll('#viewSwitch [data-view]').forEach((b) => {
    const on = b.dataset.view === ui.view;
    b.setAttribute('aria-pressed', String(on));
  });
  document.querySelectorAll('#habitViewSwitch [data-hview]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.hview === ui.hView)));
  document.querySelectorAll('#appTabs [data-tab]').forEach((b) => {
    const on = b.dataset.tab === ui.tab;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
  });
  $('fab').setAttribute('aria-label', ui.tab === 'todos' ? 'New todo' : ui.tab === 'bucket' ? 'Add to bucket list' : ui.tab === 'year' ? 'New goal' : habits ? 'New habit' : 'New event');
  $('btnPrev').setAttribute('aria-label', habits ? `Previous ${ui.hView}` : 'Previous period');
  $('btnNext').setAttribute('aria-label', habits ? `Next ${ui.hView}` : 'Next period');
  const dark = document.documentElement.dataset.theme === 'dark';
  $('btnTheme').innerHTML = icon(dark ? 'sun' : 'moon');
  $('btnTheme').setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
  const sbOpen = ui.desktop ? !ui.sidebarCollapsed : ui.drawerOpen;
  $('btnSidebar').setAttribute('aria-expanded', String(sbOpen));
  $('btnToday').disabled = false;
}

function renderBottomNav() {
  const today = todayISO();
  const cal = ui.tab === 'calendar' && !ui.assistantOpen;
  const state = {
    today: cal && ui.view === 'day' && ui.cursor === today,
    month: cal && ui.view === 'month',
    week: cal && ui.view === 'week',
    assistant: ui.assistantOpen,
  };
  document.querySelectorAll('#bottomNav [data-nav]').forEach((b) => {
    const on = state[b.dataset.nav];
    if (on === undefined) return;
    b.classList.toggle('is-active', on);
    if (on) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
}

// ---------- render ----------
function captureFocus() {
  const a = document.activeElement;
  if (!a || a === document.body) return null;
  if (a.id) return { id: a.id };
  if (a.dataset?.key) return { key: a.dataset.key };
  if (a.dataset?.miniDate) return { sel: `[data-mini-date="${a.dataset.miniDate}"]` };
  if (a.dataset?.goto) return { sel: `[data-goto="${a.dataset.goto}"]` };
  if (a.dataset?.select) return { sel: `[data-select="${a.dataset.select}"]` };
  return null;
}
function restoreFocus(f) {
  if (!f || document.activeElement !== document.body) return;
  const el = f.id ? document.getElementById(f.id) : f.key ? document.querySelector(`[data-key="${CSS.escape(f.key)}"]`) : document.querySelector(f.sel);
  el?.focus({ preventScroll: true });
}

function render() {
  const f = captureFocus();
  const body = document.body.classList;
  body.toggle('sidebar-collapsed', ui.desktop && ui.sidebarCollapsed);
  body.toggle('drawer-open', !ui.desktop && ui.drawerOpen);
  body.toggle('assistant-open', ui.assistantOpen);
  body.toggle('is-mobile', ui.mobile);
  const habits = ui.tab === 'habits';
  const focus = ui.tab === 'focus';
  const year = ui.tab === 'year';
  const bucket = ui.tab === 'bucket';
  const todos = ui.tab === 'todos';
  body.toggle('tab-bucket', bucket);
  body.toggle('tab-todos', todos);
  body.toggle('tab-habits', habits);
  body.toggle('tab-year', year);
  body.toggle('tab-focus', focus);
  if (!focus) leaveFocus();
  if ((habits || focus || year || bucket || todos) && ui.drawerOpen) ui.drawerOpen = false;
  body.toggle('drawer-open', !ui.desktop && ui.drawerOpen);
  const sb = $('sidebar');
  sb.inert = habits || focus || year || bucket || todos || (ui.desktop ? ui.sidebarCollapsed : !ui.drawerOpen);
  const hash = ui.tab === 'calendar' ? '' : `#${ui.tab}`;
  if (location.hash !== hash) history.replaceState(null, '', hash || location.pathname + location.search);
  $('scrim').hidden = !((!ui.desktop && ui.drawerOpen) || (ui.assistantOpen && !ui.wide));
  $('main').inert = ui.assistantOpen && ui.mobile;

  renderHeader();
  if (focus) renderFocus($('main'));
  else if (year) renderYear($('main'));
  else if (bucket) renderBucket($('main'));
  else if (todos) renderTodos($('main'));
  else if (habits) renderHabits($('main'));
  else {
    renderSidebar(sb);
    renderCalendar($('main'));
  }
  mountCover($('main'), ui.tab);
  renderBottomNav();
  syncBlip();
  runCountUps($('main'));
  restoreFocus(f);
}

// ---------- navigation ----------
function step(dir) {
  if (ui.tab === 'focus' || ui.tab === 'bucket' || ui.tab === 'todos') return;
  if (ui.tab === 'year') return stepYear(dir);
  if (ui.tab === 'habits') return stepHabits(dir);
  if (ui.view === 'month') ui.cursor = addMonths(ui.cursor, dir);
  else ui.cursor = addDays(ui.cursor, (ui.view === 'week' ? 7 : 1) * dir);
  ui.miniMonth = startOfMonth(ui.cursor);
  requestRender();
}
const toggleSidebar = () => {
  if (ui.desktop) ui.sidebarCollapsed = !ui.sidebarCollapsed;
  else {
    ui.drawerOpen = !ui.drawerOpen;
    if (ui.drawerOpen) requestAnimationFrame(() => $('sidebar').querySelector('button, input')?.focus({ preventScroll: true }));
  }
  requestRender();
};
const newEvent = () => {
  if (ui.tab === 'year') return openGoalEditor();
  if (ui.tab === 'bucket') return openBucketEditor();
  if (ui.tab === 'todos') return focusTodoInput();
  if (ui.tab === 'habits') return openHabitEditor();
  const today = todayISO();
  const draft = ui.cursor === today ? suggestSlot(60) : { date: ui.cursor, start: '09:00', end: '10:00' };
  openEventDialog({ draft });
};

function bindHeader() {
  $('btnSidebar').addEventListener('click', toggleSidebar);
  $('btnToday').addEventListener('click', () => {
    if (ui.tab === 'year') {
      ui.gYear = Number(todayISO().slice(0, 4));
      ui.goalOpen = null;
      return requestRender();
    }
    if (ui.tab === 'bucket' || ui.tab === 'todos') return;
    if (ui.tab !== 'habits') return goToDate(todayISO());
    ui.hCursor = todayISO();
    requestRender();
  });
  $('appTabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) setTab(b.dataset.tab);
  });
  $('appTabs').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    e.stopPropagation();
    const order = ['calendar', 'habits', 'year', 'todos', 'focus', 'bucket'];
    const i = order.indexOf(ui.tab) + (e.key === 'ArrowRight' ? 1 : -1);
    setTab(order[(i + order.length) % order.length]);
    requestAnimationFrame(() => $({ calendar: 'tabCalendar', habits: 'tabHabits', year: 'tabYear', focus: 'tabFocus', bucket: 'tabBucket', todos: 'tabTodos' }[ui.tab]).focus());
  });
  $('habitViewSwitch').addEventListener('click', (e) => {
    const b = e.target.closest('[data-hview]');
    if (b) setHabitView(b.dataset.hview);
  });
  $('btnPrev').addEventListener('click', () => step(-1));
  $('btnNext').addEventListener('click', () => step(1));
  $('viewSwitch').addEventListener('click', (e) => {
    const b = e.target.closest('[data-view]');
    if (b) setView(b.dataset.view);
  });
  $('btnTheme').addEventListener('click', () => {
    toggleDark();
    requestRender();
  });
  $('btnSettings').addEventListener('click', openSettings);
  $('btnHelp').addEventListener('click', openShortcuts);
  $('scrim').addEventListener('click', () => {
    if (ui.assistantOpen && !ui.wide) closeAssistant();
    ui.drawerOpen = false;
    requestRender();
  });
  $('fab').addEventListener('click', newEvent);

  // Mic buttons and "New event" buttons can live anywhere (header, bottom nav, sidebar).
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-mic]') && !e.target.closest('#assistant')) toggleVoice();
    if (e.target.closest('[data-new-event]')) {
      if (!ui.desktop) ui.drawerOpen = false;
      newEvent();
    }
  });

  $('bottomNav').addEventListener('click', (e) => {
    const b = e.target.closest('[data-nav]');
    if (!b) return;
    const nav = b.dataset.nav;
    if (nav === 'assistant') return toggleAssistant();
    if (ui.assistantOpen) closeAssistant();
    if (nav === 'today') goToDate(todayISO(), 'day');
    if (nav === 'month') setView('month');
    if (nav === 'week') setView('week');
    if (nav === 'tasks') {
      ui.tab = 'calendar';
      ui.view = 'day';
      ui.scrollToTasks = true;
      requestRender();
    }
  });
}

// ---------- keyboard ----------
function bindKeys() {
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (modalOpen()) return;
      if (document.body.classList.contains('search-open')) return document.body.classList.remove('search-open');
      if (!ui.desktop && ui.drawerOpen) {
        ui.drawerOpen = false;
        requestRender();
        $('btnSidebar').focus();
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || modalOpen()) return;
    const t = e.target instanceof Element ? e.target : document.body;
    if (t.closest('input, textarea, select, [contenteditable="true"]')) return;
    const inWidget = t.closest('.ev, .ev-card, .m-cell, .mini-grid, [role="tablist"], .swatches, [data-rove], .blip');
    const k = e.key;
    const habits = ui.tab === 'habits';
    const map = {
      n: newEvent,
      t: habits ? () => ((ui.hCursor = todayISO()), requestRender()) : () => goToDate(todayISO()),
      d: habits ? () => setHabitView('day') : () => setView('day'),
      w: habits ? () => setHabitView('week') : () => setView('week'),
      m: habits ? () => setHabitView('month') : () => setView('month'),
      ...(habits && { q: () => setHabitView('quarter'), y: () => setHabitView('year') }),
      h: () => setTab('habits'),
      b: () => toggleChat() || openAssistant(),
      c: () => setTab('calendar'),
      f: () => setTab('focus'),
      g: () => setTab('year'),
      l: () => setTab('bucket'),
      o: () => setTab('todos'),
      a: toggleAssistant,
      v: toggleVoice,
      '/': focusSearch,
      '[': toggleSidebar,
      '?': openShortcuts,
      j: () => step(1),
      k: () => step(-1),
    };
    if ((k === 'ArrowLeft' || k === 'ArrowRight') && !inWidget) {
      e.preventDefault();
      return step(k === 'ArrowLeft' ? -1 : 1);
    }
    const fn = map[k.length === 1 ? k.toLowerCase() : k] || (k === '?' ? map['?'] : null);
    if (fn) {
      e.preventDefault();
      fn();
    }
  });
}

// ---------- touch gestures: swipe to change period ----------
function bindSwipe() {
  const main = $('main');
  let start = null;
  main.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length !== 1 || document.body.classList.contains('is-dragging')) return (start = null);
      if (e.target.closest('.strip-days, .tg-head, .hb-table-wrap, .hb-heat, .hb-cols')) return (start = null);
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
    },
    { passive: true },
  );
  main.addEventListener(
    'touchend',
    (e) => {
      if (!start || document.body.classList.contains('is-dragging')) return;
      const dx = e.changedTouches[0].clientX - start.x;
      const dy = e.changedTouches[0].clientY - start.y;
      if (Math.abs(dx) > 70 && Math.abs(dy) < 45 && Date.now() - start.t < 600) step(dx < 0 ? 1 : -1);
      start = null;
    },
    { passive: true },
  );
}

// ---------- boot ----------
function boot() {
  applyTheme();
  syncMedia(true);
  setRenderer(render);
  store.subscribe((reason) => {
    if (reason === 'settings') applyTheme();
    // The activity log is drawn by the assistant panel itself; the calendar doesn't need a redraw.
    if (reason !== 'activity') requestRender();
  });
  [mqMobile, mqDesktop, mqWide].forEach((mq) =>
    mq.addEventListener('change', () => {
      syncMedia();
      requestRender();
    }),
  );

  initSync();
  initFocus();
  initGoals($('main'));
  initBucket($('main'));
  initTodos($('main'));
  initCalendar($('main'));
  initSidebar($('sidebar'));
  initAssistant($('assistant'));
  initDrag();
  initTasks();
  initFx();
  initSearch();
  initReminders();
  initHabits($('main'));
  initBlip();
  bindHeader();
  bindKeys();
  bindSwipe();
  render();

  setInterval(updateNowLine, 30000);
  // Re-render at midnight and when coming back to the tab, so "today" stays correct.
  let lastDay = todayISO();
  setInterval(() => {
    if (todayISO() !== lastDay) {
      lastDay = todayISO();
      requestRender();
    }
  }, 60000);
  document.addEventListener('visibilitychange', () => !document.hidden && requestRender());
  window.addEventListener('hashchange', () => setTab(tabFromHash(location.hash)));

  window.addEventListener('offline', () => toast("You're offline. Your calendar still works; the assistant switches to on-device mode.", { type: 'info' }));
  window.addEventListener('online', () => toast('Back online.', { type: 'success', timeout: 2500 }));
  if (!store.storageAvailable()) toast("This browser is blocking local storage, so changes won't be saved.", { type: 'error', timeout: 0 });

  const params = new URLSearchParams(location.search);
  if (params.has('assistant')) openAssistant();
  document.documentElement.classList.add('is-ready');
}

boot();
