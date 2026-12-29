// Theme, contrast, preferences, and the keyboard shortcuts dialog.
import * as store from './store.js';
import { requestRender } from './context.js';
import { confirmDialog, esc, icon, openModal, toast } from './ui.js';
import { syncNow, syncStatus, useThisDevice } from './sync.js';
import { openBannerEditor } from './banner.js';
import { openMemory } from './memory.js';

const SYNC_TEXT = {
  off: 'Sync is off on this page.',
  connecting: 'Connecting to your Cadence server…',
  syncing: 'Syncing…',
  synced: 'Up to date on every device.',
  offline: 'Can’t reach your Cadence server. Changes are kept here and sync when it’s back.',
  waiting: 'Nothing shared yet. Open Cadence on the computer that runs it to share its calendar.',
};
function syncLine() {
  const s = syncStatus();
  const when = s.lastSync ? ` Last synced ${new Date(s.lastSync).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.` : '';
  return `${SYNC_TEXT[s.status] || ''}${s.status === 'synced' || s.status === 'offline' ? when : ''}`;
}

const mqDark = window.matchMedia('(prefers-color-scheme: dark)');

/** Colour themes. `light`/`dark` are the preview swatches: [background, surface, accent]. */
export const PALETTES = [
  { id: 'cadence', name: 'Cadence', desc: 'Clean & green', light: ['#f6f7f8', '#ffffff', '#059669'], dark: ['#0c100f', '#171e1c', '#10b981'] },
  { id: 'slate', name: 'Slate', desc: 'Soft blue glass', light: ['#eef2f7', '#ffffff', '#2f7de1'], dark: ['#222c3a', '#344255', '#4f9dff'] },
  { id: 'terminal', name: 'Terminal', desc: 'Neon code glow', light: ['#eef4f1', '#fbfdfc', '#0f9e70'], dark: ['#060b0b', '#0e1918', '#2ee6a6'] },
  { id: 'mono', name: 'Mono', desc: 'Calm grayscale', light: ['#e4e4e4', '#f2f2f2', '#262626'], dark: ['#121212', '#222222', '#e6e6e6'] },
  { id: 'eink', name: 'E-ink', desc: 'Serif paper & ink', light: ['#ecebe6', '#f6f5f1', '#1f1f1d'], dark: ['#2b2b2a', '#323231', '#e4e2dc'] },
];
export const ACCENTS = ['#2563eb', '#0ea5e9', '#14b8a6', '#22c55e', '#eab308', '#f97316', '#ef4444', '#ec4899', '#8b5cf6'];
const HEX = /^#[0-9a-f]{6}$/i;

/** Pick dark or white text for a solid accent fill, whichever contrasts more. */
function onAccent(hex) {
  const n = parseInt(hex.slice(1), 16);
  const lin = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return L > 0.18 ? '#0b0f0e' : '#ffffff';
}

export function applyTheme() {
  const { theme, contrast, palette, accent } = store.state.settings;
  const root = document.documentElement;
  const dark = theme === 'dark' || (theme === 'system' && mqDark.matches);
  root.dataset.theme = dark ? 'dark' : 'light';
  if (contrast) root.dataset.contrast = 'high';
  else delete root.dataset.contrast;
  if (palette && palette !== 'cadence' && PALETTES.some((p) => p.id === palette)) root.dataset.palette = palette;
  else delete root.dataset.palette;
  if (typeof accent === 'string' && HEX.test(accent)) {
    root.dataset.accent = 'custom';
    root.style.setProperty('--user-accent', accent);
    root.style.setProperty('--user-on-accent', onAccent(accent));
  } else {
    delete root.dataset.accent;
    root.style.removeProperty('--user-accent');
    root.style.removeProperty('--user-on-accent');
  }
  const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg || (dark ? '#0c1210' : '#ffffff'));
}
mqDark.addEventListener('change', () => store.state.settings.theme === 'system' && applyTheme());

export function toggleDark() {
  const dark = document.documentElement.dataset.theme === 'dark';
  store.setSetting('theme', dark ? 'light' : 'dark');
  applyTheme();
}

export function openSettings() {
  const s = store.state.settings;
  const radio = (name, value, label, ic) =>
    `<label class="seg-opt"><input type="radio" name="${name}" value="${value}" ${String(s[name]) === String(value) ? 'checked' : ''}><span>${ic ? icon(ic) : ''}${label}</span></label>`;
  const m = openModal({
    className: 'modal-sm',
    labelledBy: 'setTitle',
    sheet: true,
    html: `<div class="dlg-head"><h2 class="dlg-title" id="setTitle">Settings</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <form class="dlg-body settings-form" id="setForm">
      <fieldset class="field"><legend class="field-label">Appearance</legend>
        <div class="seg seg-full">${radio('theme', 'light', 'Light', 'sun')}${radio('theme', 'dark', 'Dark', 'moon')}${radio('theme', 'system', 'System', 'monitor')}</div>
      </fieldset>
      <fieldset class="field"><legend class="field-label">Theme</legend>
        <div class="theme-grid">${PALETTES.map((p) => `<label class="theme-opt"><input type="radio" name="palette" value="${p.id}" ${(s.palette || 'cadence') === p.id ? 'checked' : ''}>
          <span class="theme-card"><span class="theme-prev" aria-hidden="true">${['light', 'dark'].map((mode) => `<span class="tp-half" style="--tp-bg:${p[mode][0]};--tp-sf:${p[mode][1]};--tp-ac:${p[mode][2]}"><i class="tp-side"></i><i class="tp-card"><b></b><b></b></i></span>`).join('')}</span>
          <span class="theme-name">${p.name}</span><span class="theme-desc">${p.desc}</span></span></label>`).join('')}</div>
      </fieldset>
      <fieldset class="field"><legend class="field-label">Accent colour</legend>
        <div class="accent-row">
          <label class="accent-opt" title="Theme default"><input type="radio" name="accent" value="" ${!s.accent ? 'checked' : ''}><span class="accent-dot accent-auto"><span class="sr-only">Theme default</span></span></label>
          ${ACCENTS.map((c) => `<label class="accent-opt" title="${c}"><input type="radio" name="accent" value="${c}" ${s.accent === c ? 'checked' : ''}><span class="accent-dot" style="--dot:${c}"><span class="sr-only">Accent ${c}</span></span></label>`).join('')}
          <label class="accent-opt accent-custom" title="Pick any colour"><input type="radio" name="accent" value="custom" ${s.accent && !ACCENTS.includes(s.accent) ? 'checked' : ''}><span class="accent-dot" style="--dot:${s.accent && !ACCENTS.includes(s.accent) ? s.accent : 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)'}"><span class="sr-only">Custom accent</span></span>
            <input type="color" name="accentPick" class="accent-picker" value="${HEX.test(s.accent || '') ? s.accent : '#4f9dff'}" aria-label="Custom accent colour"></label>
        </div>
        <p class="muted small">Themes work in light and dark mode. An accent replaces the theme's highlight colour.</p>
      </fieldset>
      <div class="field"><span class="field-label">Progress banner</span>
        <div class="btn-row"><button type="button" class="btn btn-soft btn-sm" data-banner>${icon('image')}Customize banner</button></div>
        <p class="muted small">The picture and flip clock at the top of the Progress tab.</p></div>
      <label class="switch-row"><span><strong>High contrast</strong><span class="muted small">Stronger text, borders and focus rings</span></span>
        <input type="checkbox" role="switch" name="contrast" class="switch" ${s.contrast ? 'checked' : ''}></label>
      <div class="field"><label class="field-label" for="setDayStart">Day starts at</label>
        <select id="setDayStart" name="dayStart" class="input">${[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((h) => `<option value="${h}" ${Number(s.dayStart) === h ? 'selected' : ''}>${h === 0 ? '12 AM (midnight)' : `${h} AM`}</option>`).join('')}</select>
      </div>
      <div class="field"><label class="field-label" for="setDayEnd">Day ends at</label>
        <select id="setDayEnd" name="dayEnd" class="input">${[0, 1, 2, 3, 4, 5, 6].map((h) => `<option value="${h}" ${Number(s.dayEnd) === h ? 'selected' : ''}>${h === 0 ? 'Midnight' : `${h} AM (next morning)`}</option>`).join('')}</select>
        <p class="muted small">The day and week views run from the start hour to the end hour. After-midnight events show at the bottom of the evening before; anything in the gap is pinned to the top.</p></div>
      <fieldset class="field"><legend class="field-label">Week starts on</legend>
        <div class="seg seg-full">${radio('weekStart', 1, 'Monday')}${radio('weekStart', 0, 'Sunday')}</div>
      </fieldset>
      <div class="field"><span class="field-label">Assistant memory</span>
        <div class="btn-row"><button type="button" class="btn btn-soft btn-sm" data-memory>${icon('brain')}What Cadence knows about you (${store.state.memory.length})</button></div>
        <p class="muted small">Your routines and preferences. The assistant follows them when it plans and gives advice.</p></div>
      <label class="switch-row"><span><strong>Spoken replies</strong><span class="muted small">Read assistant answers aloud after voice requests</span></span>
        <input type="checkbox" role="switch" name="speakReplies" class="switch" ${s.speakReplies ? 'checked' : ''}></label>
      <label class="switch-row"><span><strong>Blip, your buddy</strong><span class="muted small">Click Blip (or press B) to add tasks, habits and events without opening the assistant. It also cheers your check-ins.</span></span>
        <input type="checkbox" role="switch" name="pet" class="switch" ${s.pet !== false ? 'checked' : ''}></label>
      <label class="switch-row"><span><strong>Blip’s seasonal outfits</strong><span class="muted small">Hats and festive touches that change with the date: winter, Christmas, New Year, Holi, summer and Diwali</span></span>
        <input type="checkbox" role="switch" name="blipOutfits" class="switch" ${s.blipOutfits !== false ? 'checked' : ''}></label>
      <div class="field"><span class="field-label">Sync across devices</span>
        <p class="sync-line" id="syncLine" role="status"><span class="sync-dot" data-s="${syncStatus().status}"></span><span>${esc(syncLine())}</span></p>
        <div class="btn-row">
          <button type="button" class="btn btn-soft btn-sm" data-sync-now>${icon('undo')}Sync now</button>
          <button type="button" class="btn btn-ghost btn-sm" data-sync-mine>${icon('arrow-up')}Use this device’s data everywhere</button>
        </div>
        <p class="muted small">Events, tasks, habits, labels and quotes are shared by every device that opens this Cadence server. Theme and other settings stay per device.</p>
      </div>
      <div class="field"><span class="field-label">Data</span>
        <div class="btn-row">
          <button type="button" class="btn btn-soft btn-sm" data-export>${icon('download')}Export JSON</button>
          <button type="button" class="btn btn-ghost btn-sm btn-danger-text" data-clear-all>${icon('trash')}Clear all events & tasks</button>
          <button type="button" class="btn btn-ghost btn-sm btn-danger-text" data-reset>${icon('undo')}Reset demo data</button>
        </div>
        <p class="muted small">“Clear all” keeps your habits and applies to every synced device. A copy is also kept in this browser, so it works offline. ${store.storageAvailable() ? '' : '<strong>Storage is currently unavailable.</strong>'}</p>
      </div>
    </form>
    <div class="dlg-foot"><span class="spacer"></span><button type="button" class="btn btn-primary" data-close>Done</button></div>`,
  });
  const form = m.el.querySelector('#setForm');
  form.addEventListener('change', (e) => {
    const { name } = e.target;
    if (name === 'accent' || name === 'accentPick') {
      const custom = m.el.querySelector('.accent-custom');
      let accent = e.target.value || null;
      if (name === 'accentPick' || accent === 'custom') {
        accent = custom.querySelector('.accent-picker').value;
        custom.querySelector('input[name="accent"]').checked = true;
        custom.querySelector('.accent-dot').style.setProperty('--dot', accent);
      }
      store.setSetting('accent', accent);
      applyTheme();
      requestRender();
      return;
    }
    const value = e.target.type === 'checkbox' ? e.target.checked : name === 'weekStart' || name === 'dayStart' || name === 'dayEnd' ? Number(e.target.value) : e.target.value;
    store.setSetting(name, value);
    applyTheme();
    requestRender();
  });
  const onSync = () => {
    const el = m.el.querySelector('#syncLine');
    if (!el) return document.removeEventListener('cadence:sync', onSync);
    el.innerHTML = `<span class="sync-dot" data-s="${syncStatus().status}"></span><span>${esc(syncLine())}</span>`;
  };
  document.addEventListener('cadence:sync', onSync);
  m.el.querySelector('[data-banner]').addEventListener('click', () => openBannerEditor());
  m.el.querySelector('[data-memory]').addEventListener('click', () => openMemory());
  m.el.querySelector('[data-sync-now]').addEventListener('click', () => syncNow());
  m.el.querySelector('[data-sync-mine]').addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Use this device’s data everywhere?',
      message: 'Every other device will switch to the events, tasks, habits, labels and quotes on this one. Anything only on the other devices is replaced.',
      confirmLabel: 'Replace on all devices',
      danger: true,
    });
    if (!ok) return;
    toast((await useThisDevice()) ? 'Done. Every device now shows this calendar.' : 'Couldn’t reach your Cadence server. Try again when it’s running.', { type: 'success' });
  });
  m.el.querySelector('[data-export]').addEventListener('click', () => {
    const blob = new Blob([store.exportData()], { type: 'application/json' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `cadence-calendar-${new Date().toISOString().slice(0, 10)}.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  m.el.querySelector('[data-clear-all]').addEventListener('click', async () => {
    const n = store.state.events.length;
    const k = store.state.tasks.length;
    if (!n && !k) return toast('Your calendar is already empty.');
    const ok = await confirmDialog({
      title: 'Clear your calendar?',
      message: `This deletes all ${n} event${n === 1 ? '' : 's'} (including every date of repeating ones) and ${k} unscheduled task${k === 1 ? '' : 's'}. Labels and settings are kept.`,
      confirmLabel: 'Delete everything',
      danger: true,
    });
    if (!ok) return;
    const snapshot = structuredClone({ events: store.state.events, tasks: store.state.tasks });
    store.clearAll();
    m.close();
    toast('Calendar cleared.', {
      type: 'success',
      timeout: 10000,
      action: { label: 'Undo', fn: () => store.restoreAll(snapshot) },
    });
  });
  m.el.querySelector('[data-reset]').addEventListener('click', async () => {
    if (!(await confirmDialog({ title: 'Reset demo data?', message: 'This replaces all events, tasks, labels and the activity log with the sample schedule.', confirmLabel: 'Reset', danger: true }))) return;
    store.resetDemo();
    applyTheme();
    m.close();
    toast('Demo data restored.', { type: 'success' });
  });
}

const SHORTCUTS = [
  ['C / H / G / O / F / L', 'Plan, Progress, Year, Todos, Focus or Bucket list tab'],
  ['N', 'New event (a habit, goal or bucket list item on those tabs)'],
  ['T', 'Go to today'],
  ['D / W / M', 'Day, week or month view'],
  ['Q / Y', 'Quarter or year view (Habits)'],
  ['← / →', 'Previous / next period'],
  ['/', 'Search events'],
  ['A', 'Open or close the assistant'],
  ['B', 'Talk to Blip (quick commands)'],
  ['V', 'Start or stop voice input'],
  ['[', 'Toggle sidebar'],
  ['Enter', 'Open the focused event'],
  ['Alt + ↑ / ↓', 'Move focused event 15 minutes'],
  ['Alt + ← / →', 'Move focused event one day'],
  ['Alt + Shift + ↑ / ↓', 'Shorten / lengthen focused event'],
  ['Delete', 'Delete the focused event'],
  ['Arrow keys', 'Move between habit check-offs; Space checks one off'],
  ['Ctrl + Enter', 'Save in the event editor'],
  ['Esc', 'Close dialogs and panels, cancel a drag'],
  ['?', 'Show this list'],
];

export function openShortcuts() {
  openModal({
    className: 'modal-sm',
    labelledBy: 'kbTitle',
    html: `<div class="dlg-head"><h2 class="dlg-title" id="kbTitle">Keyboard shortcuts</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <div class="dlg-body"><dl class="kb-list">${SHORTCUTS.map(([k, d]) => `<div><dt>${k.split(' ').map((p) => (/^[+/]$/.test(p) ? `<span>${esc(p)}</span>` : `<kbd>${esc(p)}</kbd>`)).join(' ')}</dt><dd>${esc(d)}</dd></div>`).join('')}</dl></div>`,
  });
}
