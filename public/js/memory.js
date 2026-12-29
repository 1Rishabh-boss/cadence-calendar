// "What Cadence knows about you": the notes the assistant follows when it plans and advises.
import * as store from './store.js';
import { esc, icon, openModal, toast } from './ui.js';

const row = (m) => `<li class="mem-row" data-mem="${m.id}">
    <input class="input input-sm mem-text" value="${esc(m.text)}" maxlength="300" aria-label="Memory note">
    ${m.source === 'assistant' ? `<span class="badge badge-soft" title="Learned from a conversation">${icon('sparkles')}Learned</span>` : ''}
    <button type="button" class="icon-btn sm" data-mem-del="${m.id}" aria-label="Delete note">${icon('trash')}</button>
  </li>`;

export function openMemory() {
  const m = openModal({
    className: 'modal-md',
    labelledBy: 'memTitle',
    sheet: true,
    html: `<div class="dlg-head"><h2 class="dlg-title" id="memTitle">What Cadence knows about you</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <div class="dlg-body">
      <p class="muted small">The assistant follows these when it picks times and gives advice. Add your routines and preferences, e.g. “I study best in the mornings” or “No meetings after 8 PM”. It also learns new ones when you tell it about yourself, and you can say “forget that” in the chat.</p>
      <form class="mem-add" id="memAdd"><input id="memNew" class="input" maxlength="300" placeholder="Add something about you…" autocomplete="off" aria-label="New note">
        <button type="submit" class="btn btn-primary">${icon('plus')}Add</button></form>
      <ul class="mem-list" id="memList"></ul>
    </div>
    <div class="dlg-foot"><span class="spacer"></span><button type="button" class="btn btn-primary" data-close>Done</button></div>`,
    initialFocus: '#memNew',
  });
  const list = m.el.querySelector('#memList');
  const paint = () => {
    const notes = store.state.memory;
    list.innerHTML = notes.length ? notes.map(row).join('') : '<li class="muted small mem-empty">Nothing yet.</li>';
  };
  paint();
  m.el.querySelector('#memAdd').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = m.el.querySelector('#memNew');
    if (!store.addMemory(input.value, 'user')) return;
    input.value = '';
    paint();
  });
  list.addEventListener('change', (e) => {
    const li = e.target.closest('[data-mem]');
    if (li && e.target.classList.contains('mem-text')) store.updateMemory(li.dataset.mem, e.target.value);
  });
  list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mem-del]');
    if (!b) return;
    const gone = store.removeMemory(b.dataset.memDel);
    paint();
    toast('Note deleted.', { action: { label: 'Undo', fn: () => (store.restoreMemory(gone), paint()) } });
  });
}
