// AI assistant panel: chat, voice, confirmations, and the activity log.
import * as store from './store.js';
import { goToDate, openHabits, requestRender, ui } from './context.js';
import { addDays, fmtRange, fmtTime, nowHM, nowMinutes, relDay, relTime, timezoneName, todayISO } from './date.js';
import { describeRecurrence } from './recurrence.js';
import { resolveAction } from './actions.js';
import { parseRequest } from './parser.js';
import { parseHabitRequest, parseTaskRequest } from './habitParser.js';
import { classifyRequest, localGoalTask } from './fastPath.js';
import { habitSummary, openHabitEditor } from './habits.js';
import { openEventDialog, openOccurrenceByKey } from './eventDialog.js';
import { visibleRange } from './calendar.js';
import { SPEECH_ERRORS, blobToBase64, speak, startRecording, startSpeech, voiceSupport } from './voice.js';
import { announce, esc, icon, toast } from './ui.js';
import { goalStats } from './goals.js';
import { openMemory } from './memory.js';

const SUGGESTIONS = [
  'Schedule a meeting with Maya tomorrow at 3 PM for one hour',
  'Move my dentist appointment to Friday',
  'What do I have planned next week?',
  'Block two hours of deep work every weekday at 9 AM',
  'Cancel my 4 PM meeting',
  'Add a daily water habit at 9 AM',
  'Add a task to buy groceries',
  'Show my weakest habit this month',
  'Am I overloading next week?',
  'What should I focus on today for my goals?',
  'Remember that I study best in the mornings',
];

const S = {
  busy: false,
  historyDirty: true, // Activity list needs rebuilding next time it is shown
  health: { checked: false, gemini: false, model: null },
  history: [],
  pending: new Map(),
  offlineNoticeShown: false,
  voice: null,
  lastOpener: null,
  collect: null, // assistant messages added during the current request (mirrored by Blip)
  quiet: false, // the current request came from Blip: don't open the panel
};
let panel;
let $;

// ---------- layout ----------
export function initAssistant(el) {
  panel = el;
  $ = (s) => panel.querySelector(s);
  panel.innerHTML = `
  <div class="as-head">
    <div class="as-title-row">
      <span class="as-logo" aria-hidden="true">${icon('sparkles')}</span>
      <div class="as-title-wrap">
        <h2 class="as-title" id="asTitle">Assistant</h2>
        <span class="as-status" id="asStatus" data-state="checking"><i aria-hidden="true"></i><span>Checking…</span></span>
      </div>
      <button type="button" class="icon-btn" data-as-close aria-label="Close assistant">${icon('x')}</button>
    </div>
    <div class="seg seg-full as-tabs" role="tablist" aria-label="Assistant sections">
      <button type="button" role="tab" id="asTabChat" aria-controls="asChat" aria-selected="true" data-as-tab="chat">${icon('sparkles')}Chat</button>
      <button type="button" role="tab" id="asTabHist" aria-controls="asHistory" aria-selected="false" tabindex="-1" data-as-tab="history">${icon('history')}Activity <span class="count" id="asHistCount"></span></button>
    </div>
  </div>
  <div class="as-body">
    <div class="as-chat" id="asChat" role="tabpanel" aria-labelledby="asTabChat">
      <div class="as-log" id="asLog" role="log" aria-live="polite" aria-relevant="additions"></div>
    </div>
    <div class="as-history" id="asHistory" role="tabpanel" aria-labelledby="asTabHist" hidden></div>
  </div>
  <div class="as-foot">
    <div class="as-suggest" id="asSuggest" aria-label="Example requests">
      ${SUGGESTIONS.map((s) => `<button type="button" class="suggest-chip" data-suggest="${esc(s)}">${esc(s)}</button>`).join('')}
    </div>
    <div class="voice-bar" id="voiceBar" hidden>
      <span class="voice-wave" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>
      <span class="voice-text" id="voiceText" aria-live="polite">Listening…</span>
      <button type="button" class="btn btn-sm btn-soft" data-voice-stop>${icon('stop')}Stop</button>
    </div>
    <form class="as-composer" id="asForm">
      <label class="sr-only" for="asInput">Message the assistant</label>
      <textarea id="asInput" rows="1" maxlength="8000" placeholder="Ask, or tell me what to schedule…" autocomplete="off"></textarea>
      <button type="button" class="mic-btn mic-sm" id="asMic" data-mic aria-label="Speak your request" aria-pressed="false">${icon('mic')}</button>
      <button type="submit" class="icon-btn primary send-btn" id="asSend" aria-label="Send">${icon('send')}</button>
    </form>
    <p class="as-note">Changes are applied only after you confirm. AI can make mistakes.</p>
  </div>`;

  addMessage(
    'assistant',
    `<p>Hi! I can <strong>schedule</strong>, <strong>move</strong>, <strong>cancel</strong> and <strong>look up</strong> events, add <strong>to-do tasks</strong>, and <strong>track habits</strong>: add them, check them off, or tell you how they’re going. Type below, tap a suggestion, or press the mic and just say it.</p>`,
    { record: false },
  );

  const input = $('#asInput');
  input.addEventListener('input', autoGrow);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      $('#asForm').requestSubmit();
    }
  });
  $('#asForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return input.focus();
    input.value = '';
    autoGrow();
    send(text, { source: 'text' });
  });

  panel.addEventListener('click', onPanelClick);
  panel.addEventListener('keydown', (e) => {
    const tab = e.target.closest('[role="tab"]');
    if (tab && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      setTab(tab.dataset.asTab === 'chat' ? 'history' : 'chat', true);
    }
    if (e.key === 'Escape' && !document.body.classList.contains('modal-is-open')) {
      if (S.voice) stopVoice();
      else closeAssistant();
    }
  });

  // Only log changes (or a full reset/sync) affect the Activity tab.
  store.subscribe((reason) => (reason === 'activity' || reason === 'reset' || reason === 'sync') && renderHistory());
  renderHistory();
  checkHealth();
  window.addEventListener('online', checkHealth);
  window.addEventListener('offline', () => setStatus());
}

function autoGrow() {
  const t = $('#asInput');
  t.style.height = 'auto';
  t.style.height = `${Math.min(t.scrollHeight, 140)}px`;
}

function setTab(tab, focus = false) {
  const chat = tab === 'chat';
  $('#asChat').hidden = !chat;
  $('#asHistory').hidden = chat;
  $('#asTabChat').setAttribute('aria-selected', String(chat));
  $('#asTabHist').setAttribute('aria-selected', String(!chat));
  $('#asTabChat').tabIndex = chat ? 0 : -1;
  $('#asTabHist').tabIndex = chat ? -1 : 0;
  $('.as-foot').classList.toggle('is-hidden', !chat);
  if (!chat && S.historyDirty) renderHistory();
  if (focus) (chat ? $('#asTabChat') : $('#asTabHist')).focus();
}

export function openAssistant({ focusInput = true, tab = 'chat' } = {}) {
  if (!ui.assistantOpen) S.lastOpener = document.activeElement;
  ui.assistantOpen = true;
  panel.hidden = false;
  setTab(tab);
  requestRender();
  if (focusInput) requestAnimationFrame(() => $('#asInput').focus({ preventScroll: true }));
}
export function closeAssistant() {
  if (S.voice) stopVoice();
  ui.assistantOpen = false;
  panel.hidden = true;
  requestRender();
  const back = S.lastOpener && document.contains(S.lastOpener) && S.lastOpener.checkVisibility?.() !== false ? S.lastOpener : document.getElementById('blip');
  back?.focus?.({ preventScroll: true });
}
export const toggleAssistant = () => (ui.assistantOpen ? closeAssistant() : openAssistant());

// ---------- status / health ----------
async function checkHealth() {
  if (!navigator.onLine) return setStatus();
  try {
    const r = await fetch('/api/health', { cache: 'no-store' });
    const j = await r.json();
    S.health = { checked: true, gemini: Boolean(j.gemini), model: j.model || null };
  } catch {
    S.health = { checked: true, gemini: false, model: null, unreachable: true };
  }
  setStatus();
}

function setStatus() {
  const el = $('#asStatus');
  let state;
  let text;
  let title;
  if (!navigator.onLine) {
    [state, text, title] = ['offline', 'Offline · on-device parser', 'No network connection. Common requests still work on this device.'];
  } else if (S.health.gemini) {
    [state, text, title] = ['ok', `Gemini · ${S.health.model}`, 'Requests are interpreted by Gemini on the server.'];
  } else if (S.health.unreachable) {
    [state, text, title] = ['warn', 'Server unreachable · on-device', 'The app server could not be reached. Using the on-device parser.'];
  } else {
    [state, text, title] = ['local', 'On-device parser', 'Gemini is not configured on the server (GEMINI_API_KEY). Using the on-device parser.'];
  }
  el.dataset.state = state;
  el.title = title;
  el.querySelector('span').textContent = text;
}

// ---------- chat log ----------
function addMessage(role, html, { cls = '', meta = '', record = true, text } = {}) {
  const log = $('#asLog');
  const el = document.createElement('div');
  el.className = `msg msg-${role} ${cls}`;
  el.innerHTML = `<div class="msg-bubble">${html}</div>${meta ? `<div class="msg-meta">${meta}</div>` : ''}`;
  log.appendChild(el);
  if (role === 'assistant' && S.collect && !cls.includes('msg-typing')) S.collect.push(el);
  if (record && text) S.history.push({ role, text: text.slice(0, 1500) });
  if (S.history.length > 12) S.history.splice(0, S.history.length - 12);
  $('#asSuggest').hidden = log.querySelectorAll('.msg-user').length > 0;
  scrollLog();
  return el;
}
const scrollLog = () => requestAnimationFrame(() => ($('#asChat').scrollTop = $('#asChat').scrollHeight));

function addTyping(deep = false) {
  const label = deep ? '<span class="typing-label">Thinking it through…</span>' : '';
  return addMessage('assistant', `<span class="typing" aria-label="Thinking"><i></i><i></i><i></i></span>${label}`, { cls: 'msg-typing', record: false });
}

/** Notes the assistant learned ("Prefers workouts at 6 AM") or was asked to forget. Saved at once, with Undo. */
function applyMemory(action) {
  const added = (action.remember || []).map((t) => store.addMemory(t, 'assistant')).filter(Boolean);
  const removed = action.forget?.length ? store.removeMemory(action.forget) : [];
  if (!added.length && !removed.length) return;
  const lines = [...added.map((m) => `${icon('brain')}<span>Remembered: ${esc(m.text)}</span>`), ...removed.map((m) => `${icon('trash')}<span>Forgot: ${esc(m.text)}</span>`)];
  const el = addMessage('assistant', `${lines.map((l) => `<p class="mem-line">${l}</p>`).join('')}<button type="button" class="link-btn" data-mem-undo>${icon('undo')}Undo</button> <button type="button" class="link-btn" data-mem-open>${icon('brain')}See all</button>`, { cls: 'msg-notice', record: false });
  el.querySelector('[data-mem-undo]').addEventListener('click', (e) => {
    store.removeMemory(added.map((m) => m.id));
    store.restoreMemory(removed);
    e.currentTarget.closest('.msg').remove();
  });
  el.querySelector('[data-mem-open]').addEventListener('click', () => openMemory());
}

/** Placeholder for the item being created, from the on-device reading of the words. */
function addDraft(local, text, quiet) {
  let title = text;
  let when = '';
  if (local?.intent === 'create' && local.event) {
    title = local.event.title;
    when = local.meta?.time ? `${relDay(local.event.date)} · ${fmtTime(local.event.start)}` : relDay(local.event.date);
  } else if (local?.intent === 'task_create' && local.task) [title, when] = [local.task.title, 'Task'];
  else if (local?.intent === 'habit_create' && local.habit) [title, when] = [local.habit.name, 'Habit'];
  const el = addMessage(
    'assistant',
    `<div class="draft-card" aria-busy="true"><span class="draft-spin" aria-hidden="true"></span>
      <span class="draft-main"><strong>${esc(title.slice(0, 80))}</strong>${when ? `<span>${esc(when)}</span>` : ''}</span>
      <span class="draft-tag">Adding…</span></div>`,
    { cls: 'msg-typing msg-draft', record: false },
  );
  el.querySelector('.draft-card').setAttribute('aria-label', `Adding ${title}…`);
  document.dispatchEvent(new CustomEvent('cadence:draft', { detail: { quiet, el } }));
  return el;
}
/** Placeholder while a whole schedule is being planned (this takes longer than one event). */
function addPlanning(text, quiet) {
  const n = (text.match(/\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*(?:–|—|-|to)\s*\d/gi) || []).length;
  const el = addMessage(
    'assistant',
    `<div class="draft-card" aria-busy="true" aria-label="Planning your schedule…"><span class="draft-spin" aria-hidden="true"></span>
      <span class="draft-main"><strong>Planning your schedule…</strong><span>${n ? `${n} time blocks to lay out · ` : ''}this can take up to a minute</span></span>
      <span class="draft-tag">Planning…</span></div>`,
    { cls: 'msg-typing msg-draft', record: false },
  );
  document.dispatchEvent(new CustomEvent('cadence:draft', { detail: { quiet, el } }));
  return el;
}
function removeDraft(el) {
  if (el.classList.contains('msg-draft')) document.dispatchEvent(new CustomEvent('cadence:draft', { detail: { remove: true } }));
  el.remove();
}

const engineBadge = (engine) =>
  engine === 'gemini' ? `<span class="badge badge-ok">${icon('sparkles')}Gemini</span>` : `<span class="badge">${icon('cpu')}On-device</span>`;
const sourceBadge = (source) => (source === 'voice' ? `<span class="badge badge-soft">${icon('mic')}Voice</span>` : '');

// ---------- request pipeline ----------
function visibleContext() {
  const [visibleFrom, visibleTo] = visibleRange();
  return { visibleFrom, visibleTo, view: ui.view };
}

/** The rest of the user's life, so the assistant can advise and pick better defaults. */
function lifeContext() {
  const st = goalStats();
  const goalDetails = store.activeGoals().map((g) => {
    const p = st.progress(g);
    const pace = st.pace(g);
    const unit = g.type === 'milestone' ? 'milestones' : g.unit || '';
    const num = (n) => (Number.isInteger(n) ? n : Math.round(n * 10) / 10);
    return {
      title: g.title,
      why: g.description || undefined,
      target: g.type === 'milestone' ? `${(g.milestones || []).length} milestones` : `${num(g.target)} ${unit}`.trim(),
      progress: p.pct == null ? undefined : `${num(p.actual)} of ${num(p.target)} ${unit} (${Math.round(p.pct * 100)}%), ${p.done}/${p.planned} day tasks done`.replace(/\s+/g, ' '),
      pace: pace?.label,
      milestonesLeft: g.type === 'milestone' ? (g.milestones || []).filter((m) => !m.done).map((m) => m.title) : undefined,
    };
  });
  return {
    tasks: [
      ...store.state.todos.filter((t) => !t.done).sort((a, b) => String(a.due || '9').localeCompare(String(b.due || '9'))).slice(0, 50)
        .map((t) => ({ title: t.title, due: t.due || undefined, zone: t.zone, goal: t.goalId ? store.getGoal(t.goalId)?.title : 'unaligned' })),
      ...store.state.tasks.filter((t) => !t.done).slice(0, 30).map((t) => ({ title: t.title, priority: t.priority, duration: t.duration })),
    ],
    goalDetails,
    bucket: store.state.bucket.map((b) => ({ title: b.title, done: b.done || undefined, plan: b.how?.trim() ? b.how.trim().slice(0, 600) : undefined })),
    memory: store.state.memory.map((m) => ({ id: m.id, text: m.text })),
  };
}

function buildPayload(message, audio, { deep = false } = {}) {
  const repeats = new Map();
  const repeatsText = (o) => {
    if (!repeats.has(o.id)) repeats.set(o.id, describeRecurrence(o.recurrence, o.seriesDate));
    return repeats.get(o.id);
  };
  const today = todayISO();
  const occs = store.occurrences(addDays(today, -7), addDays(today, 60), { all: true }).slice(0, 350);
  return {
    message,
    audio,
    context: { today, time: nowHM(), timezone: timezoneName(), ...visibleContext() },
    categories: store.state.categories.map((c) => ({ id: c.id, name: c.name })),
    // One entry per occurrence; `date` is the occurrence date. Empty fields are left out to keep the request small.
    events: occs.map((o) => ({
      id: o.id,
      title: o.title,
      date: o.date,
      start: o.start,
      end: o.end,
      category: o.category,
      location: o.location || undefined,
      invitees: o.invitees.length ? o.invitees : undefined,
      repeats: o.recurring ? repeatsText(o) : undefined,
    })),
    habits: habitSummary(),
    history: S.history.slice(-10),
    ...lifeContext(),
    deep: deep || undefined,
  };
}

/** The small request for the fast task call: the command, today, timezone, label ids and a few habit names. */
function buildTaskPayload(message) {
  return {
    mode: 'task',
    message,
    context: { today: todayISO(), time: nowHM(), timezone: timezoneName() || 'Asia/Kolkata' },
    categories: store.state.categories.map((c) => ({ id: c.id })),
    habitNames: store.state.habits.filter((h) => !h.archived).slice(0, 12).map((h) => h.name),
    goals: goalList(),
  };
}
/** Active yearly goals (id, title, unit), so commands can link a task to one. */
const goalList = () => store.activeGoals().map((g) => ({ id: g.id, title: g.title, unit: g.unit || '', type: g.type }));

/** A written schedule: the text, today, timezone and label names (never the calendar). */
function buildPlanPayload(message) {
  return {
    mode: 'plan',
    message,
    context: { today: todayISO(), time: nowHM(), timezone: timezoneName() || 'Asia/Kolkata' },
    categories: store.state.categories.map((c) => ({ id: c.id, name: c.name })),
  };
}

/** Fastest route for this request (see fastPath.js): on-device, the small task call, or the full call. */
function routeFor(text) {
  if (!text) return { kind: 'full', action: null };
  return classifyRequest(text, localContext(), { followUp: S.history.some((h) => h.role === 'assistant') });
}

export async function postAssistant(payload) {
  const ctrl = new AbortController();
  // Planning a whole week writes 100+ blocks, so it may take up to two minutes; a goal breakdown up to 45 s.
  const timer = setTimeout(() => ctrl.abort(), payload.mode === 'plan' ? 120000 : payload.mode === 'goal' ? 45000 : payload.deep ? 60000 : 30000);
  try {
    const r = await fetch('/api/assistant', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    let j = null;
    try {
      j = await r.json();
    } catch {
      /* non-JSON error page */
    }
    if (!r.ok || !j?.ok) {
      const e = new Error(j?.error?.message || `Server error (${r.status})`);
      e.code = j?.error?.code || `http_${r.status}`;
      throw e;
    }
    return j;
  } catch (err) {
    if (err.name === 'AbortError') throw Object.assign(new Error('The request timed out'), { code: 'timeout' });
    if (err instanceof TypeError) throw Object.assign(new Error('Network error'), { code: 'network' });
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

const localContext = () => {
  const today = todayISO();
  const { visibleFrom, visibleTo, view } = visibleContext();
  return {
    today,
    nowMin: nowMinutes(),
    visible: { from: visibleFrom, to: visibleTo, view },
    events: store.occurrences(addDays(today, -1), addDays(today, 90), { all: true }),
    categories: store.state.categories,
    habits: habitSummary(),
    goals: goalList(),
  };
};
/**
 * Lighter fallback models sometimes leave out details of a new habit (its time or frequency).
 * Fill only the missing ones from the on-device reading of the same words; Gemini's values always win.
 */
function fillHabitGaps(action, text) {
  if (action?.intent !== 'habit_create' || !text) return action;
  const local = parseHabitRequest(text, localContext());
  if (local?.intent !== 'habit_create') return action;
  const habit = { ...action.habit };
  for (const k of ['time', 'frequency', 'days', 'perWeek', 'duration', 'icon', 'calendar']) {
    if (habit[k] == null && local.habit[k] != null) habit[k] = local.habit[k];
  }
  if (!habit.name) habit.name = local.habit.name;
  return { ...action, habit };
}

/** On-device interpretation: habit requests first, then calendar requests. */
const localParse = (text) => {
  const ctx = localContext();
  return (ctx.goals.length && localGoalTask(text, ctx)) || parseTaskRequest(text, ctx) || parseHabitRequest(text, ctx) || parseRequest(text, ctx);
};

async function interpret(text, audio, route = routeFor(text)) {
  // Simple commands the on-device parser fully understood never wait for the network.
  if (!audio && route.kind === 'local') return { action: route.action, engine: 'local' };
  const canGemini = S.health.gemini && navigator.onLine;
  if (canGemini) {
    try {
      const payload = audio ? buildPayload(text, audio) : route.kind === 'plan' ? buildPlanPayload(text) : route.kind === 'task' ? buildTaskPayload(text) : buildPayload(text, audio, { deep: route.deep });
      const res = await postAssistant(payload);
      return { action: fillHabitGaps(res.action, text || res.action.transcript), engine: 'gemini' };
    } catch (err) {
      if (err.code === 'not_configured') {
        S.health.gemini = false;
        setStatus();
      }
      if (audio) throw new Error(`I couldn't process that voice clip (${err.message}). Please type your request instead.`);
      if (route.kind === 'plan') throw new Error(`I couldn't plan that right now (${err.message}). Nothing was added; try again in a minute.`);
      if (route.deep) throw new Error(`I couldn't think that through right now (${err.message}). Try again in a minute.`);
      return { action: localParse(text), engine: 'offline', notice: `Gemini is unavailable right now (${err.message}), so I used the on-device parser.` };
    }
  }
  if (audio) throw new Error('Voice clips need Gemini, which is unavailable right now. Please type your request instead.');
  if (route.kind === 'plan') throw new Error('Planning a whole schedule needs Gemini, which is unavailable right now. Nothing was added.');
  if (route.deep) throw new Error('Advice needs Gemini, which is unavailable right now. Simple commands still work offline.');
  let notice = null;
  if (!S.offlineNoticeShown) {
    S.offlineNoticeShown = true;
    notice = !navigator.onLine
      ? "You're offline, so I'm using the on-device parser. It handles common requests."
      : 'Gemini isn’t configured, so I’m using the on-device parser. It handles common requests like the suggestions above.';
  }
  return { action: localParse(text), engine: 'offline', notice };
}

/**
 * Run one request through Gemini (or the on-device parser) and show the answer.
 * quiet: asked through Blip; the answer is mirrored there and the panel stays closed.
 */
export async function send(text, { source = 'text', audio = null, quiet = false } = {}) {
  if (S.busy) return toast('One moment, still working on the last request.');
  S.busy = true;
  S.quiet = quiet;
  S.collect = [];
  panel.classList.add('is-busy');
  $('#asSend').disabled = true;
  if (!ui.assistantOpen && !quiet) openAssistant({ focusInput: false });
  setTab('chat');

  const userMsg = addMessage('user', audio ? `<em>${icon('mic')} Voice message…</em>` : esc(text), {
    meta: source === 'voice' ? `${icon('mic')}Voice` : '',
    text: text || undefined,
  });
  const route = audio ? { kind: 'full', action: null } : routeFor(text);
  // Optimistic UI: a new item shows up as a draft card at once, then becomes the real card.
  const typing = route.kind === 'plan' ? addPlanning(text, quiet) : route.kind !== 'full' ? addDraft(route.action, text, quiet) : addTyping(route.deep);
  document.dispatchEvent(new CustomEvent('cadence:thinking', { detail: true }));
  let result;
  try {
    result = await interpret(text, audio, route);
  } catch (err) {
    removeDraft(typing);
    addMessage('assistant', `${icon('alert')}<span>${esc(err.message)}</span>`, { cls: 'msg-error', record: false });
    store.addActivity({ request: text || '(voice clip)', source, engine: 'gemini', intent: 'error', status: 'failed', summary: err.message });
    finish();
    return;
  }
  removeDraft(typing);
  const { action, engine, notice } = result;
  const request = text || action.transcript || '(voice clip)';
  if (audio) {
    userMsg.querySelector('.msg-bubble').innerHTML = action.transcript ? esc(action.transcript) : `<em>(couldn't transcribe)</em>`;
    if (action.transcript) S.history.push({ role: 'user', text: action.transcript });
  }
  if (notice) addMessage('assistant', `${icon('info')}<span>${esc(notice)}</span>`, { cls: 'msg-notice', record: false });
  handleAction(action, { request, source, engine });
  finish();
}

function finish() {
  document.dispatchEvent(new CustomEvent('cadence:thinking', { detail: false }));
  document.dispatchEvent(new CustomEvent('cadence:replies', { detail: { quiet: S.quiet, messages: S.collect || [] } }));
  S.collect = null;
  S.quiet = false;
  S.busy = false;
  panel.classList.remove('is-busy');
  $('#asSend').disabled = false;
}

function handleAction(action, meta) {
  const metaHtml = `${engineBadge(meta.engine)}${sourceBadge(meta.source)}`;
  const say = (t) => meta.source === 'voice' && store.state.settings.speakReplies && speak(t);
  applyMemory(action);

  if (action.intent === 'query') {
    const el = addMessage('assistant', formatReply(action.reply), { meta: metaHtml, text: action.reply });
    if (action.queryRange) el.querySelector('.msg-bubble').insertAdjacentHTML('beforeend', queryList(action.queryRange));
    if (action.habitView) {
      const v = action.habitView;
      el.querySelector('.msg-bubble').insertAdjacentHTML('beforeend', `<button type="button" class="link-btn" data-open-habits="${esc(v.view)}|${esc(v.date || todayISO())}">${icon('habit')}Open in Habits</button>`);
    }
    store.addActivity({ ...meta, intent: 'query', status: 'answered', summary: action.reply.split('\n')[0].slice(0, 200) });
    say(action.reply.split('\n')[0]);
    return;
  }
  if (action.intent === 'advise') {
    addMessage('assistant', formatReply(action.reply), { meta: metaHtml, text: action.reply });
    store.addActivity({ ...meta, intent: 'advise', status: 'answered', summary: action.reply.split('\n')[0].slice(0, 200) });
    say(action.reply.split('\n')[0]);
    return;
  }
  if (action.intent === 'clarify' || action.intent === 'unsupported') {
    addMessage('assistant', formatReply(action.reply), { meta: metaHtml, text: action.reply });
    store.addActivity({ ...meta, intent: action.intent, status: 'needs-info', summary: action.reply.slice(0, 200) });
    say(action.reply);
    return;
  }

  const plan = resolveAction(action);
  if (plan.error) {
    addMessage('assistant', `${icon('alert')}<span>${esc(plan.error)}</span>`, { cls: 'msg-error', meta: metaHtml, text: plan.error });
    store.addActivity({ ...meta, intent: action.intent, status: 'failed', summary: plan.error });
    say(plan.error);
    return;
  }
  if (plan.immediate) return applyNow(action, plan, meta, metaHtml, say);
  const pid = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  S.pending.set(pid, { action, meta });
  const el = addMessage('assistant', `<p>${esc(action.reply)}</p>${confirmCard(plan, pid)}`, { meta: metaHtml, text: action.reply });
  if (!S.quiet) requestAnimationFrame(() => el.querySelector('[data-cc="confirm"]')?.focus({ preventScroll: true }));
  say(`${action.reply} Should I go ahead?`);
}

/** Habit check-offs apply at once (with Undo) instead of waiting for a confirmation. */
function applyNow(action, plan, meta, metaHtml, say) {
  const { changes } = store.transact(() => plan.apply());
  const entry = store.addActivity({ ...meta, intent: action.intent, status: 'applied', summary: plan.summary, lines: plan.lines.map((l) => l.value), changes });
  addMessage('assistant', `<p>${icon('check')} ${esc(plan.summary)}.</p><button type="button" class="link-btn" data-undo="${entry.id}">${icon('undo')}Undo</button>`, { meta: metaHtml, text: plan.summary });
  if (plan.blip) document.dispatchEvent(new CustomEvent('cadence:habit', { detail: { ...plan.blip, all: false, left: 1 } }));
  toast(plan.summary, { type: 'success', action: { label: 'Undo', fn: () => undoActivity(entry.id) } });
  announce(plan.summary);
  say(`${plan.summary}.`);
}

function formatReply(text) {
  // Paragraphs and "• " bullets, in the order written; consecutive bullets become one list.
  const BULLET = /^\s*[•\-*]\s+/;
  let html = '';
  let inList = false;
  for (const l of esc(text).split(/\n+/).filter((x) => x.trim())) {
    const isBullet = BULLET.test(l);
    if (isBullet && !inList) html += '<ul class="reply-list">';
    if (!isBullet && inList) html += '</ul>';
    inList = isBullet;
    html += isBullet ? `<li>${l.replace(BULLET, '')}</li>` : `<p>${l}</p>`;
  }
  return inList ? `${html}</ul>` : html;
}

function queryList({ from, to }) {
  const list = store.occurrences(from, to);
  if (!list.length) return '';
  const max = 8;
  return `<ul class="q-list">${list
    .slice(0, max)
    .map((o) => {
      const c = store.getCategory(o.category).color;
      return `<li><button type="button" class="q-item" data-open-key="${o.key}" style="--c:${c}">
        <span class="q-when"><span class="q-day">${esc(relDay(o.date))}</span><span class="q-time">${fmtRange(o.start, o.end)}</span></span>
        <span class="q-title">${esc(o.title)}</span></button></li>`;
    })
    .join('')}</ul>${list.length > max ? `<button type="button" class="link-btn" data-goto-range="${from}">+${list.length - max} more · open in calendar</button>` : `<button type="button" class="link-btn" data-goto-range="${from}">Open in calendar</button>`}`;
}

const KIND_ICON = { plan: 'calendar-plus', 'goal-task': 'target', 'task-create': 'tasks', create: 'calendar-plus', move: 'clock', update: 'edit', delete: 'trash', 'habit-create': 'habit', 'habit-update': 'edit', 'habit-delete': 'trash', 'habit-check': 'check' };
function confirmCard(plan, pid) {
  const rows = plan.lines
    .map((l) =>
      l.heading
        ? `<div class="cc-heading">${esc(l.heading)}</div>`
        : `<div class="cc-row ${l.danger ? 'is-danger' : ''}"><dt>${esc(l.label)}</dt><dd>${l.color ? `<span class="cat-dot" style="--c:${l.color}"></span>` : ''}${
            l.before ? `<s class="cc-before">${esc(l.before)}</s>${icon('arrow-right', 'cc-arrow')}` : ''
          }<span class="cc-after">${esc(l.value)}</span></dd></div>`,
    )
    .join('');
  return `<div class="confirm-card ${plan.danger ? 'is-danger' : ''}" data-pending="${pid}" role="group" aria-label="${esc(plan.title)}. Confirmation required.">
    <div class="cc-head">${icon(KIND_ICON[plan.kind] || 'sparkles')}<strong>${esc(plan.title)}</strong></div>
    <dl class="cc-lines">${rows}</dl>
    ${plan.warnings.map((w) => `<p class="cc-warn">${icon('alert')}${esc(w)}</p>`).join('')}
    <div class="cc-actions">
      <button type="button" class="btn btn-sm ${plan.danger ? 'btn-danger' : 'btn-primary'}" data-cc="confirm">${icon('check')}${plan.danger ? 'Delete' : 'Confirm'}</button>
      ${plan.kind === 'create' || plan.habitDraft ? `<button type="button" class="btn btn-sm btn-ghost" data-cc="edit">${icon('edit')}Edit first</button>` : ''}
      <button type="button" class="btn btn-sm btn-ghost" data-cc="cancel">Cancel</button>
    </div>
  </div>`;
}

/** Settle every copy of a confirmation card (the panel's, and Blip's mirror of it). */
function settleCard(card, html) {
  document.querySelectorAll(`.confirm-card[data-pending="${card.dataset.pending}"]`).forEach((c) => {
    c.querySelector('.cc-actions')?.replaceWith(Object.assign(document.createElement('div'), { className: 'cc-status', innerHTML: html }));
    c.classList.add('is-settled');
  });
}

function onPanelClick(e) {
  const t = e.target;
  if (t.closest('[data-as-close]')) return closeAssistant();
  const tab = t.closest('[data-as-tab]');
  if (tab) return setTab(tab.dataset.asTab);
  const sug = t.closest('[data-suggest]');
  if (sug) return send(sug.dataset.suggest, { source: 'text' });
  if (t.closest('[data-mic]')) return toggleVoice();
  if (t.closest('[data-voice-stop]')) return stopVoice();
  chatAction(t);
}

/** Buttons inside chat messages (confirm, undo, open…). Shared by the panel and Blip's chat. Returns true if handled. */
export function chatAction(t) {
  const leave = () => ui.assistantOpen && !ui.wide && closeAssistant();
  const open = t.closest('[data-open-key]');
  if (open) {
    leave();
    openOccurrenceByKey(open.dataset.openKey);
    return true;
  }
  const hv = t.closest('[data-open-habits]');
  if (hv) {
    const [view, date] = hv.dataset.openHabits.split('|');
    openHabits(view, date);
    leave();
    return true;
  }
  const range = t.closest('[data-goto-range]');
  if (range) {
    goToDate(range.dataset.gotoRange, ui.mobile ? 'day' : 'week');
    leave();
    return true;
  }
  const undo = t.closest('[data-undo]');
  if (undo) {
    undoActivity(undo.dataset.undo);
    return true;
  }
  if (t.closest('[data-clear-history]')) {
    store.clearActivity();
    toast('Activity log cleared.');
    return true;
  }
  const cc = t.closest('[data-cc]');
  if (cc) {
    decide(cc.closest('.confirm-card'), cc.dataset.cc);
    return true;
  }
  return false;
}

function decide(card, choice) {
  const pid = card.dataset.pending;
  const p = S.pending.get(pid);
  if (!p) return;
  S.pending.delete(pid);
  const { action, meta } = p;

  if (choice === 'cancel') {
    settleCard(card, `${icon('x')}Cancelled — nothing changed.`);
    store.addActivity({ ...meta, intent: action.intent, status: 'cancelled', summary: `Declined: ${action.reply}`.slice(0, 220) });
    announce('Cancelled');
    return;
  }
  // Re-resolve against the current calendar, in case it changed while the card was open.
  const plan = resolveAction(action);
  if (plan.error) {
    settleCard(card, `${icon('alert')}${esc(plan.error)}`);
    store.addActivity({ ...meta, intent: action.intent, status: 'failed', summary: plan.error });
    return;
  }
  if (choice === 'edit') {
    settleCard(card, `${icon('edit')}Opened in the ${plan.habitDraft ? 'habit' : 'event'} editor.`);
    store.addActivity({ ...meta, intent: action.intent, status: 'cancelled', summary: `Opened in editor: ${plan.title}` });
    if (plan.habitDraft) openHabitEditor({ draft: plan.habitDraft });
    else openEventDialog({ draft: plan.data });
    return;
  }
  const { changes } = store.transact(() => plan.apply());
  const entry = store.addActivity({
    ...meta,
    intent: action.intent,
    status: 'applied',
    summary: plan.summary,
    lines: plan.lines.filter((l) => !l.heading).map((l) => `${l.label}: ${l.before ? `${l.before} → ` : ''}${l.value}`),
    changes,
  });
  settleCard(card, `${icon('check')}<span>Done.</span><button type="button" class="link-btn" data-undo="${entry.id}">${icon('undo')}Undo</button>`);
  // Jump to the new date of a created or moved event (habit, check-in and task changes have no date to show).
  const firstAfter = changes.find((c) => !c.kind && c.after)?.after;
  if (firstAfter && plan.kind !== 'delete' && !plan.kind.startsWith('habit')) {
    ui.focusKey = null;
    if (!ui.mobile || ui.view === 'day') goToDate(firstAfter.date);
  }
  toast(plan.summary, { type: 'success', action: { label: 'Undo', fn: () => undoActivity(entry.id) } });
  announce(plan.summary);
}

function undoActivity(id) {
  const entry = store.state.activity.find((a) => a.id === id);
  if (!entry || entry.status !== 'applied' || !entry.changes) return;
  store.revertChanges(entry.changes);
  store.updateActivity(id, { status: 'undone', undoneAt: Date.now() });
  document.querySelectorAll(`[data-undo="${id}"]`).forEach((b) => b.replaceWith(Object.assign(document.createElement('span'), { className: 'muted', textContent: 'Undone' })));
  toast('Change undone.');
  announce('Change undone');
}

// ---------- activity log ----------
const STATUS = {
  applied: ['Applied', 'ok'],
  undone: ['Undone', 'muted'],
  cancelled: ['Cancelled', 'muted'],
  failed: ['Failed', 'error'],
  answered: ['Answered', 'info'],
  'needs-info': ['Needed more info', 'info'],
};
const INTENT_ICON = { task_create: 'tasks', create: 'calendar-plus', move: 'clock', update: 'edit', delete: 'trash', query: 'search', advise: 'sparkles', clarify: 'info', unsupported: 'info', error: 'alert', habit_check: 'check', habit_create: 'habit', habit_update: 'edit', habit_delete: 'trash' };

function renderHistory() {
  if (!panel) return;
  const list = store.state.activity;
  const applied = list.filter((a) => a.status === 'applied').length;
  $('#asHistCount').textContent = list.length ? String(list.length) : '';
  // Build the list only while it is on screen; setTab() catches up when it is opened.
  S.historyDirty = panel.hidden || $('#asHistory').hidden;
  if (S.historyDirty) return;
  $('#asHistory').innerHTML = list.length
    ? `<div class="hist-head"><p class="muted small">${list.length} request${list.length === 1 ? '' : 's'} · ${applied} change${applied === 1 ? '' : 's'} applied</p>
        <button type="button" class="btn btn-ghost btn-sm" data-clear-history>Clear</button></div>
      <ol class="hist-list">${list
        .map((a) => {
          const [label, tone] = STATUS[a.status] || [a.status, 'muted'];
          return `<li class="hist-item tone-${tone}">
            <span class="hist-icon">${icon(INTENT_ICON[a.intent] || 'sparkles')}</span>
            <div class="hist-main">
              <p class="hist-summary">${esc(a.summary || '')}</p>
              ${a.request ? `<p class="hist-req">“${esc(a.request)}”</p>` : ''}
              <p class="hist-meta">${a.source === 'voice' ? `<span class="badge badge-soft">${icon('mic')}Voice</span>` : `<span class="badge">${icon('keyboard')}Typed</span>`}
                ${a.engine === 'gemini' ? `<span class="badge badge-ok">Gemini</span>` : '<span class="badge">On-device</span>'}
                <span class="status-pill tone-${tone}">${label}</span>
                <time datetime="${new Date(a.ts).toISOString()}" title="${esc(new Date(a.ts).toLocaleString())}">${relTime(a.ts)}</time></p>
              ${a.lines?.length ? `<details class="hist-details"><summary>What changed</summary><ul>${a.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul></details>` : ''}
            </div>
            ${a.status === 'applied' && a.changes ? `<button type="button" class="btn btn-ghost btn-sm" data-undo="${a.id}" aria-label="Undo: ${esc(a.summary || '')}">${icon('undo')}Undo</button>` : ''}
          </li>`;
        })
        .join('')}</ol>`
    : `<div class="empty">${icon('history', 'empty-icon')}<p><strong>No assistant activity yet.</strong></p><p class="muted">Every request, confirmation and change made by the assistant or by voice is logged here, with undo.</p></div>`;
}

// ---------- voice ----------
function setListening(on, label = 'Listening…') {
  document.dispatchEvent(new CustomEvent('cadence:listening', { detail: { on, label } }));
  document.querySelectorAll('[data-mic], [data-blip-mic]').forEach((b) => {
    b.classList.toggle('is-listening', on);
    b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', on ? 'Stop listening' : 'Speak your request');
  });
  $('#voiceBar').hidden = !on;
  $('#voiceText').textContent = label;
  if (on) announce(label);
}

function voiceError(msg) {
  setListening(false);
  const quiet = Boolean(S.voice?.quiet);
  S.voice = null;
  const el = addMessage('assistant', `${icon('mic-off')}<span>${esc(msg)}</span>`, { cls: 'msg-error', record: false });
  if (quiet) document.dispatchEvent(new CustomEvent('cadence:replies', { detail: { quiet: true, messages: [el] } }));
  store.addActivity({ request: '(voice)', source: 'voice', engine: S.health.gemini ? 'gemini' : 'offline', intent: 'error', status: 'failed', summary: msg });
  if (!quiet) $('#asInput').focus({ preventScroll: true });
}

let lastVoiceToggle = 0;
/** quiet: started from Blip's chat, which shows the conversation instead of the panel. */
export function toggleVoice({ quiet = false } = {}) {
  // A double-tap on the mic would start and immediately stop listening; ignore the second tap.
  const now = Date.now();
  if (now - lastVoiceToggle < 400) return;
  lastVoiceToggle = now;
  if (S.voice) return stopVoice();
  if (S.busy) return toast('One moment, still working on the last request.');
  if (!quiet) openAssistant({ focusInput: false });
  const sup = voiceSupport();
  S.voice = { quiet }; // voiceError below needs to know where to report
  if (!sup.secure) return voiceError('Microphone access needs a secure connection (HTTPS or localhost). You can still type your request.');
  if (sup.speech) return startSpeechFlow(quiet);
  if (sup.recorder && S.health.gemini && navigator.onLine) return startRecorderFlow(quiet);
  voiceError(
    sup.recorder
      ? 'This browser has no built-in speech recognition, and Gemini (which can transcribe clips) is unavailable. Type your request instead.'
      : 'Voice input isn’t supported in this browser. Type your request instead.',
  );
}

function startSpeechFlow(quiet = false) {
  const input = $('#asInput');
  // Interim results can arrive many times a second; draw at most once per frame.
  let pending = null;
  let frame = 0;
  const showInterim = (txt) => {
    pending = txt;
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      if (!S.voice || pending === null) return;
      input.value = pending;
      autoGrow();
      $('#voiceText').textContent = pending || 'Listening…';
      if (quiet) document.dispatchEvent(new CustomEvent('cadence:listening', { detail: { on: true, label: pending || 'Listening…' } }));
    });
  };
  S.voice = { mode: 'speech', quiet };
  setListening(true, 'Listening… speak now');
  try {
    S.voice.handle = startSpeech({
      onInterim: showInterim,
      onFinal: (txt) => {
        cancelAnimationFrame(frame);
        frame = 0;
        setListening(false);
        S.voice = null;
        input.value = '';
        autoGrow();
        if (txt) send(txt, { source: 'voice', quiet });
        else {
          S.voice = { quiet };
          voiceError(SPEECH_ERRORS['no-speech']);
        }
      },
      onError: (code) => {
        setListening(false);
        S.voice = null;
        if (code === 'aborted') return;
        S.voice = { quiet };
        if ((code === 'network' || code === 'service-not-allowed') && voiceSupport().recorder && S.health.gemini && navigator.onLine) {
          addMessage('assistant', `${icon('info')}<span>Browser speech service unavailable — recording a clip for Gemini instead.</span>`, { cls: 'msg-notice', record: false });
          return startRecorderFlow(quiet);
        }
        voiceError(SPEECH_ERRORS[code] || 'Voice input stopped unexpectedly. Try again or type your request.');
      },
    });
  } catch {
    voiceError('Could not start speech recognition. Type your request instead.');
  }
}

async function startRecorderFlow(quiet = false) {
  S.voice = { mode: 'rec', quiet };
  setListening(true, 'Starting microphone…');
  try {
    const handle = await startRecording({ maxMs: 15000 });
    if (!S.voice) return handle.stop();
    S.voice.handle = handle;
    const t0 = Date.now();
    setListening(true, 'Recording… tap Stop when you’re done');
    S.voice.tick = setInterval(() => ($('#voiceText').textContent = `Recording… ${Math.round((Date.now() - t0) / 1000)}s · tap Stop when done`), 1000);
    const blob = await handle.done;
    clearInterval(S.voice?.tick);
    setListening(false);
    S.voice = null;
    if (blob.size < 2000) {
      S.voice = { quiet };
      return voiceError('That clip was too short. Tap the mic and try again.');
    }
    const data = await blobToBase64(blob);
    send('', { source: 'voice', audio: { mimeType: blob.type || 'audio/webm', data }, quiet });
  } catch (err) {
    clearInterval(S.voice?.tick);
    S.voice = { quiet };
    voiceError(err?.name === 'NotAllowedError' ? SPEECH_ERRORS['not-allowed'] : err?.name === 'NotFoundError' ? SPEECH_ERRORS['audio-capture'] : 'Could not start recording. Type your request instead.');
  }
}

export function stopVoice() {
  if (!S.voice) return;
  const v = S.voice;
  if (v.mode === 'speech') v.handle?.stop();
  else if (v.handle) v.handle.stop();
  else {
    S.voice = null;
    setListening(false);
  }
}
