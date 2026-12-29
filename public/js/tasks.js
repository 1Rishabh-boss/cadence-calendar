// Unscheduled tasks: shared list markup (sidebar + mobile agenda) and delegated handlers.
import * as store from './store.js';
import { fmtDuration } from './date.js';
import { scheduleTask } from './eventDialog.js';
import { esc, icon, toast } from './ui.js';

export function taskListHTML(prefix) {
  const tasks = store.state.tasks;
  const open = tasks.filter((t) => !t.done);
  const done = tasks.filter((t) => t.done);
  const item = (t) => {
    const cat = store.getCategory(t.category);
    return `<li class="task-item ${t.done ? 'is-done' : ''}" style="--c:${cat.color}">
      <span class="task-grip" data-task-drag data-task-id="${t.id}" title="Drag onto the calendar" aria-hidden="true">${icon('grip')}</span>
      <input type="checkbox" class="task-check" id="${prefix}-task-${t.id}" data-task-action="toggle" data-task-id="${t.id}" ${t.done ? 'checked' : ''}>
      <label class="task-body" for="${prefix}-task-${t.id}">
        <span class="task-title">${esc(t.title)}</span>
        <span class="task-meta"><span class="cat-dot"></span>${fmtDuration(t.duration)} · ${esc(cat.name)}${t.priority === 'high' ? ` · <span class="prio-high-text">${icon('flag')}High</span>` : ''}</span>
      </label>
      ${t.done ? '' : `<button type="button" class="icon-btn sm" data-task-action="schedule" data-task-id="${t.id}" aria-label="Schedule ${esc(t.title)}" title="Schedule">${icon('calendar-plus')}</button>`}
      <button type="button" class="icon-btn sm" data-task-action="delete" data-task-id="${t.id}" aria-label="Delete task ${esc(t.title)}" title="Delete">${icon('x')}</button>
    </li>`;
  };
  return `
    ${open.length ? `<ul class="task-list">${open.map(item).join('')}</ul>` : '<p class="muted small empty-tasks">All caught up. Nice.</p>'}
    ${done.length ? `<details class="task-done"><summary>Completed (${done.length})</summary><ul class="task-list">${done.map(item).join('')}</ul></details>` : ''}
    <form class="task-form" data-task-form>
      <label class="sr-only" for="${prefix}-task-input">New task</label>
      <input id="${prefix}-task-input" class="input input-sm" name="title" maxlength="120" placeholder="Add a task…" autocomplete="off">
      <label class="sr-only" for="${prefix}-task-dur">Duration</label>
      <select id="${prefix}-task-dur" class="input input-sm" name="duration">
        ${[15, 30, 45, 60, 90, 120].map((m) => `<option value="${m}" ${m === 30 ? 'selected' : ''}>${fmtDuration(m)}</option>`).join('')}
      </select>
      <button type="submit" class="icon-btn sm primary" aria-label="Add task">${icon('plus')}</button>
    </form>
    <p class="hint small">Drag a task by its grip onto the week view, or use ${icon('calendar-plus', 'inline')} to schedule it.</p>`;
}

export function initTasks() {
  document.addEventListener('change', (e) => {
    const chk = e.target.closest('[data-task-action="toggle"]');
    if (!chk) return;
    store.updateTask(chk.dataset.taskId, { done: chk.checked });
    const left = store.state.tasks.filter((t) => !t.done).length;
    document.dispatchEvent(new CustomEvent('cadence:task', { detail: { done: chk.checked, left } }));
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-task-action]');
    if (!b) return;
    const id = b.dataset.taskId;
    if (b.dataset.taskAction === 'schedule') scheduleTask(id);
    if (b.dataset.taskAction === 'delete') {
      const removed = store.deleteTask(id);
      if (removed) toast(`Deleted task “${removed.task.title}”`, { action: { label: 'Undo', fn: () => store.restoreTask(removed.task, removed.index) } });
    }
  });
  document.addEventListener('submit', (e) => {
    const form = e.target.closest('[data-task-form]');
    if (!form) return;
    e.preventDefault();
    const title = form.title.value.trim();
    if (!title) return form.title.focus();
    const lower = title.toLowerCase();
    const category = /\b(read|study|learn|course|chapter|homework)\b/.test(lower)
      ? 'study'
      : /\b(gym|doctor|dentist|run|workout|physio|health)\b/.test(lower)
        ? 'health'
        : /\b(call|meet|sync|1:1)\b/.test(lower)
          ? 'meeting'
          : /\b(buy|book|groceries|clean|pay|family)\b/.test(lower)
            ? 'personal'
            : 'work';
    store.addTask({ title, duration: Number(form.duration.value) || 30, category });
    const id = form.title.id;
    requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(id)?.focus()));
  });
}
