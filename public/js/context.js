// @ts-check
// Shared UI state (not persisted) and the render scheduler.
import { startOfMonth, todayISO } from './date.js';

/** @param {string|undefined} h */
export function tabFromHash(h) {
  return h === '#habits' ? 'habits' : h === '#focus' ? 'focus' : h === '#year' ? 'year' : h === '#bucket' ? 'bucket' : h === '#todos' ? 'todos' : 'calendar';
}

export const ui = {
  view: 'week', // day | week | month
  cursor: todayISO(),
  miniMonth: startOfMonth(todayISO()),
  mobile: false,
  desktop: true,
  wide: true,
  sidebarCollapsed: false,
  drawerOpen: false,
  assistantOpen: false,
  focusKey: null,
  scrollToTasks: false,
  tab: /** @type {'calendar'|'habits'|'focus'|'year'|'bucket'|'todos'} */ (tabFromHash(globalThis.location?.hash)),
  gYear: Number(todayISO().slice(0, 4)), // Year tab: which year is shown
  goalOpen: /** @type {string|null} */ (null), // Year tab: the goal opened for drill-down
  gSel: /** @type {Record<string, string|null>} */ ({}), // Year tab: selected quarter / month / week in the drill-down
  todoView: 'day', // Todos tab: day | week | year | calendar | goals | done
  hView: 'week', // habit tracker: day | week | month | quarter | year
  hCursor: todayISO(),
};

let renderer = () => {};
let queued = false;
export const setRenderer = (fn) => (renderer = fn);
export function requestRender() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    renderer();
  });
}

// Calendar navigation always shows the Calendar tab.
export function goToDate(iso, view) {
  ui.tab = 'calendar';
  ui.cursor = iso;
  if (view) ui.view = view;
  ui.miniMonth = startOfMonth(iso);
  requestRender();
}
export function setView(view) {
  ui.tab = 'calendar';
  ui.view = view;
  requestRender();
}

/** Switch between the Plan, Progress and Focus sections (kept in the URL hash, so a reload stays put). */
export function setTab(tab) {
  ui.tab = ['habits', 'focus', 'year', 'bucket', 'todos'].includes(tab) ? tab : 'calendar';
  try {
    history.replaceState(null, '', ui.tab === 'calendar' ? location.pathname + location.search : `#${ui.tab}`);
  } catch {
    /* sandboxed */
  }
  requestRender();
}
export function openHabits(view, date) {
  if (view) ui.hView = view;
  if (date) ui.hCursor = date;
  setTab('habits');
}
