// Reusable UI primitives: escaping, icons, toasts, live announcements, modals.

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
export const icon = (name, cls = '') =>
  `<svg class="icon ${cls}" aria-hidden="true" focusable="false"><use href="#i-${name}"></use></svg>`;

const lastHTML = new WeakMap();
/**
 * Replace an element's markup only if it differs from what this function last wrote.
 * Skipping identical updates keeps focus, scroll, open <details> and typed text, and saves a DOM rebuild.
 * @returns {boolean} true if the DOM was replaced
 */
export function setHTML(el, html) {
  if (lastHTML.get(el) === html) return false;
  el.innerHTML = html;
  lastHTML.set(el, html);
  return true;
}

export function announce(msg) {
  const el = document.getElementById('sr-live');
  if (!el) return;
  el.textContent = '';
  setTimeout(() => (el.textContent = msg), 40);
}

export function toast(message, { type = 'info', action, timeout = 5000 } = {}) {
  const root = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  const ic = type === 'error' ? 'alert' : type === 'success' ? 'check' : type === 'reminder' ? 'bell' : 'info';
  el.innerHTML = `${icon(ic, 'toast-icon')}<span class="toast-msg">${esc(message)}</span>${
    action ? `<button type="button" class="toast-action">${esc(action.label)}</button>` : ''
  }<button type="button" class="toast-close" aria-label="Dismiss">${icon('x')}</button>`;
  const close = () => {
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 200);
  };
  el.querySelector('.toast-close').onclick = close;
  if (action) {
    el.querySelector('.toast-action').onclick = () => {
      action.fn();
      close();
    };
  }
  root.appendChild(el);
  while (root.children.length > 4) root.firstElementChild.remove();
  if (timeout) {
    let t = setTimeout(close, timeout);
    el.addEventListener('pointerenter', () => clearTimeout(t));
    el.addEventListener('pointerleave', () => (t = setTimeout(close, 2500)));
  }
  return close;
}

// ---------- modals ----------
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const stack = [];

export const modalOpen = () => stack.length > 0;

export function openModal({ html, className = '', labelledBy, onClose, initialFocus, sheet = false }) {
  const root = document.getElementById('modalRoot');
  const previous = document.activeElement;
  const backdrop = document.createElement('div');
  backdrop.className = `modal-backdrop ${sheet ? 'is-sheet' : ''}`;
  const dlg = document.createElement('div');
  dlg.className = `modal ${className}`;
  dlg.setAttribute('role', 'dialog');
  dlg.setAttribute('aria-modal', 'true');
  if (labelledBy) dlg.setAttribute('aria-labelledby', labelledBy);
  dlg.innerHTML = html;
  backdrop.appendChild(dlg);
  root.appendChild(backdrop);
  document.body.classList.add('modal-is-open');

  let closed = false;
  const entry = {
    el: dlg,
    close(result) {
      if (closed) return;
      closed = true;
      stack.splice(stack.indexOf(entry), 1);
      backdrop.classList.add('is-leaving');
      setTimeout(() => backdrop.remove(), 160);
      if (!stack.length) document.body.classList.remove('modal-is-open');
      onClose?.(result);
      if (previous && document.contains(previous)) previous.focus({ preventScroll: true });
    },
  };
  stack.push(entry);

  backdrop.addEventListener('pointerdown', (e) => {
    if (e.target === backdrop) entry.close();
  });
  dlg.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) entry.close();
  });
  dlg.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && stack.at(-1) === entry) {
      e.stopPropagation();
      entry.close();
    } else if (e.key === 'Tab') {
      const items = [...dlg.querySelectorAll(FOCUSABLE)].filter((x) => x.offsetParent !== null);
      if (!items.length) return;
      const first = items[0];
      const last = items.at(-1);
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });
  requestAnimationFrame(() => {
    const target = (initialFocus && dlg.querySelector(initialFocus)) || dlg.querySelector(FOCUSABLE) || dlg;
    target.focus({ preventScroll: true });
  });
  return entry;
}

/** Ask the user to pick one of several options. Resolves to the option value, or null if dismissed. */
/** `html` is extra markup under the message: callers must build it from escaped values. */
export function choose({ title, message = '', html = '', options, cancelLabel = 'Cancel' }) {
  return new Promise((resolve) => {
    let value = null;
    const id = `dlg-${Math.random().toString(36).slice(2, 7)}`;
    const m = openModal({
      className: 'modal-sm',
      labelledBy: id,
      html: `<div class="dlg-body"><h2 class="dlg-title" id="${id}">${esc(title)}</h2>${message ? `<p class="dlg-msg">${esc(message)}</p>` : ''}${html}</div>
        <div class="dlg-foot dlg-foot-stack">
          ${options.map((o, i) => `<button type="button" class="btn ${o.variant === 'danger' ? 'btn-danger' : i === 0 ? 'btn-primary' : 'btn-soft'}" data-value="${i}">${esc(o.label)}</button>`).join('')}
          <button type="button" class="btn btn-ghost" data-close>${esc(cancelLabel)}</button>
        </div>`,
      initialFocus: '[data-value="0"]',
      onClose: () => resolve(value),
    });
    m.el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-value]');
      if (!b) return;
      value = options[Number(b.dataset.value)].value;
      m.close();
    });
  });
}

export async function confirmDialog({ title, message, html = '', confirmLabel = 'Confirm', danger = false }) {
  const v = await choose({ title, message, html, options: [{ label: confirmLabel, value: true, variant: danger ? 'danger' : 'primary' }] });
  return v === true;
}
