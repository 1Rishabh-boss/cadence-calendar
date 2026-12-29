// Label editor (rename, colour, icon, how its events look) and a one-click "fresh colours" refresh.
// Labels are shared data, so changes sync to every device; both actions can be undone.
import * as store from './store.js';
import { requestRender } from './context.js';
import { catIcon, onColor } from './calendar.js';
import { confirmDialog, esc, icon, openModal, toast } from './ui.js';

export const LABEL_ICONS = [
  'calendar', 'brain', 'users', 'home', 'book', 'cap', 'heart', 'dumbbell', 'run', 'moon', 'utensils', 'star',
  'hourglass', 'target', 'code', 'music', 'lotus', 'leaf', 'sun', 'sparkles', 'pill', 'droplet', 'flame', 'clock',
];
export const STYLE_NAMES = { tint: 'Soft tint', solid: 'Solid', outline: 'Outline', striped: 'Striped' };

/** A small event block drawn in a label's look (editor preview and the style buttons). */
export const sampleBlock = (cat, style, title = cat.name) =>
  `<span class="ev lbl-sample" data-style="${style}" style="--c:${cat.color};--on-c:${onColor(cat.color)}">
    <span class="ev-title">${icon(cat.icon || catIcon(cat), 'ev-ic')}<span>${esc(title)}</span></span><span class="ev-time">9:00 – 10:30 AM</span></span>`;

export function openLabelEditor(id) {
  const cat = store.state.categories.find((c) => c.id === id);
  if (!cat) return;
  const draw = () => {
    const c = store.state.categories.find((x) => x.id === id);
    if (!c) return '';
    const style = c.style || 'tint';
    const cur = c.color.toLowerCase();
    const ic = c.icon || catIcon(c);
    return `<div class="dlg-head"><h2 class="dlg-title" id="lblTitle">Edit label</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <div class="dlg-body settings-form lbl-editor">
      <div class="lbl-preview" aria-hidden="true">${sampleBlock(c, style)}</div>
      <div class="field"><label class="field-label" for="lblName">Name</label>
        <input id="lblName" class="input" maxlength="40" value="${esc(c.name)}" autocomplete="off"></div>
      <fieldset class="field"><legend class="field-label">Colour</legend>
        <div class="lbl-swatches" role="radiogroup" aria-label="Colour">
          ${store.LABEL_COLORS.map((col) => `<button type="button" role="radio" class="swatch" style="--c:${col}" data-lbl-color="${col}" aria-checked="${col === cur}" aria-label="${col}"></button>`).join('')}
          <label class="swatch swatch-custom" title="Any colour" style="--c:${cur}">${icon('plus')}<input type="color" data-lbl-custom value="${cur}" aria-label="Pick any colour"></label>
        </div></fieldset>
      <fieldset class="field"><legend class="field-label">Icon</legend>
        <div class="lbl-icons" role="radiogroup" aria-label="Icon">
          ${LABEL_ICONS.map((n) => `<button type="button" role="radio" class="lbl-icon" data-lbl-icon="${n}" aria-checked="${n === ic}" aria-label="${n}" style="--c:${c.color}">${icon(n)}</button>`).join('')}
        </div></fieldset>
      <fieldset class="field"><legend class="field-label">Event style</legend>
        <div class="lbl-styles" role="radiogroup" aria-label="Event style">
          ${Object.entries(STYLE_NAMES).map(([k, name]) => `<button type="button" role="radio" class="lbl-style" data-lbl-style="${k}" aria-checked="${k === style}">${sampleBlock(c, k, name)}</button>`).join('')}
        </div></fieldset>
    </div>
    <div class="dlg-foot">${c.builtin ? '' : `<button type="button" class="btn btn-ghost btn-sm btn-danger-text" data-lbl-delete>${icon('trash')}Delete label</button>`}
      <span class="spacer"></span><button type="button" class="btn btn-primary" data-close>Done</button></div>`;
  };
  const m = openModal({ className: 'modal-sm', labelledBy: 'lblTitle', sheet: true, html: draw() });
  // Redraw the dialog in place after each change (keeps focus on the same control).
  const redraw = (focusSel) => {
    const scroll = m.el.querySelector('.dlg-body')?.scrollTop || 0;
    m.el.innerHTML = draw();
    const body = m.el.querySelector('.dlg-body');
    if (body) body.scrollTop = scroll;
    if (focusSel) m.el.querySelector(focusSel)?.focus();
  };
  const update = (patch, focusSel) => {
    store.updateCategory(id, patch);
    requestRender();
    redraw(focusSel);
  };
  m.el.addEventListener('click', async (e) => {
    const t = /** @type {HTMLElement} */ (e.target);
    const col = t.closest('[data-lbl-color]');
    if (col) return update({ color: col.dataset.lblColor }, `[data-lbl-color="${col.dataset.lblColor}"]`);
    const ic = t.closest('[data-lbl-icon]');
    if (ic) return update({ icon: ic.dataset.lblIcon }, `[data-lbl-icon="${ic.dataset.lblIcon}"]`);
    const st = t.closest('[data-lbl-style]');
    if (st) return update({ style: st.dataset.lblStyle }, `[data-lbl-style="${st.dataset.lblStyle}"]`);
    if (t.closest('[data-lbl-delete]')) {
      const c = store.state.categories.find((x) => x.id === id);
      const ok = await confirmDialog({ title: `Delete “${c?.name}”?`, message: 'Its events and tasks move to Personal.', confirmLabel: 'Delete label', danger: true });
      if (!ok) return;
      store.removeCategory(id);
      m.close();
      toast(`Removed label “${c?.name}”. Its events moved to Personal.`);
    }
  });
  m.el.addEventListener('change', (e) => {
    const t = /** @type {HTMLInputElement} */ (e.target);
    if (t.matches('[data-lbl-custom]')) return update({ color: t.value }, '[data-lbl-custom]');
    if (t.id === 'lblName') {
      const before = store.state.categories.find((x) => x.id === id)?.name;
      store.updateCategory(id, { name: t.value });
      requestRender();
      const after = store.state.categories.find((x) => x.id === id)?.name;
      if (t.value.trim() && after !== t.value.trim()) toast('Another label already has that name.');
      if (before !== after) redraw();
    }
  });
  m.el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && /** @type {HTMLElement} */ (e.target).id === 'lblName') {
      e.preventDefault();
      /** @type {HTMLInputElement} */ (e.target).blur();
    }
  });
}

// ---------- fresh colours ----------
// Matched by name; the first rule that fits wins. Sleep reads best as an outline, Buffer as stripes.
const LOOKS = [
  [/\b(sleep|rest|nap|bed)/, '#6366f1', 'outline', 'moon'],
  [/\b(buffer|free|slack|spare)/, '#94a3b8', 'striped', 'hourglass'],
  [/\b(meet|call|sync|1:1)/, '#3b82f6'],
  [/\b(coach|tuition|tutor)/, '#f97316'],
  [/\b(class|lecture|school|college|lesson)/, '#06b6d4'],
  [/\b(study|learn|homework|revision|exam)/, '#8b5cf6'],
  [/\b(health|gym|fitness|workout|run|sport)/, '#f43f5e'],
  [/\b(meal|lunch|dinner|breakfast|food|eat)/, '#eab308'],
  [/\b(want|fun|hobby|leisure|game|chess)/, '#84cc16'],
  [/\b(work|deep|job|office|project)/, '#22a06b'],
  [/\b(personal|home|family|errand|chore)/, '#ec4899'],
];
/** A clearly distinct look for every label: name matches first, then unused palette colours. */
export function freshLooks(cats = store.state.categories) {
  const used = new Set();
  const out = cats.map((c) => {
    const name = c.name.toLowerCase();
    const hit = LOOKS.find(([re, col]) => re.test(name) && !used.has(col));
    if (!hit) return { id: c.id, color: null, style: c.style, icon: c.icon };
    used.add(hit[1]);
    return { id: c.id, color: hit[1], style: hit[2] || 'tint', icon: c.icon || hit[3] };
  });
  const spare = store.LABEL_COLORS.filter((col) => !used.has(col));
  out.forEach((l) => {
    if (!l.color) l.color = spare.shift() || cats.find((c) => c.id === l.id)?.color;
  });
  return out;
}
export async function refreshLabelColors() {
  const cats = store.state.categories;
  const next = freshLooks(cats);
  const preview = next.map((l) => {
    const c = cats.find((x) => x.id === l.id);
    return `<li style="--c:${l.color}"><span class="lbl-dot" data-style="${l.style || 'tint'}"></span><span class="lbl-fresh-name">${esc(c?.name || '')}</span><span class="muted small">${STYLE_NAMES[l.style || 'tint']}</span></li>`;
  }).join('');
  const ok = await confirmDialog({
    title: 'Give every label a fresh colour?',
    message: 'Each label gets its own clearly different colour (Sleep as an outline, Buffer striped). You can undo this, and change any label later.',
    html: `<ul class="lbl-fresh">${preview}</ul>`,
    confirmLabel: 'Apply colours',
  });
  if (!ok) return;
  const before = cats.map((c) => ({ id: c.id, color: c.color, style: c.style, icon: c.icon }));
  store.setCategoryLooks(next);
  requestRender();
  toast('Fresh colours applied to every label.', { type: 'success', timeout: 8000, action: { label: 'Undo', fn: () => store.setCategoryLooks(before) } });
}
