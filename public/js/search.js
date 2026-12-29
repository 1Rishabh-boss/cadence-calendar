// Header search: combobox with keyboard navigation over upcoming and recent events.
import * as store from './store.js';
import { goToDate, ui } from './context.js';
import { addDays, fmtRange, fmtShortDate, todayISO } from './date.js';
import { nextOccurrence } from './recurrence.js';
import { openOccurrenceByKey } from './eventDialog.js';
import { esc, icon } from './ui.js';

let active = -1;
let results = [];

const DEBOUNCE_MS = 120;

// Searchable text and the date each event is shown on, rebuilt only when the data or the day changes.
let index = { key: '', rows: [] };
function getIndex() {
  const today = todayISO();
  const key = `${store.getRevision()}|${today}`;
  if (index.key === key) return index.rows;
  const since = addDays(today, -60);
  const rows = [];
  for (const ev of store.state.events) {
    // Upcoming occurrence if there is one, otherwise the latest one in the last 60 days.
    const first = nextOccurrence(ev, since);
    if (!first) continue;
    const date = first >= today ? first : nextOccurrence(ev, today) || first;
    const hay = `${ev.title} ${ev.description} ${ev.location} ${ev.invitees.join(' ')} ${store.getCategory(ev.category).name}`.toLowerCase();
    rows.push({ ev, date, hay, title: ev.title.toLowerCase() });
  }
  index = { key, rows };
  return rows;
}

function find(q) {
  const s = q.trim().toLowerCase();
  if (!s) return [];
  const today = todayISO();
  const out = [];
  for (const { ev, date, hay, title } of getIndex()) {
    if (!hay.includes(s)) continue;
    out.push({ ev, date, score: (title.startsWith(s) ? 0 : title.includes(s) ? 1 : 2) + (date < today ? 1 : 0) });
  }
  return out.sort((a, b) => a.score - b.score || a.date.localeCompare(b.date)).slice(0, 8);
}

const highlight = (text, q) => {
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0 || !q) return esc(text);
  return `${esc(text.slice(0, i))}<mark>${esc(text.slice(i, i + q.length))}</mark>${esc(text.slice(i + q.length))}`;
};

export function initSearch() {
  const input = document.getElementById('searchInput');
  const box = document.getElementById('searchResults');
  const wrap = document.getElementById('search');

  const close = () => {
    box.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  };
  let timer = 0;
  /** Recompute results for the current text, then draw them. */
  const search = () => {
    clearTimeout(timer);
    timer = 0;
    results = find(input.value);
    active = results.length ? 0 : -1;
    render();
  };
  /** Draw the current results (no searching). */
  const render = () => {
    const q = input.value;
    if (!q.trim()) return close();
    box.innerHTML = results.length
      ? results
          .map(({ ev, date }, i) => {
            const c = store.getCategory(ev.category).color;
            return `<div role="option" id="sr-${i}" class="sr-item ${i === active ? 'is-active' : ''}" aria-selected="${i === active}" data-i="${i}" style="--c:${c}">
              <span class="sr-dot"></span>
              <span class="sr-main"><span class="sr-title">${highlight(ev.title, q.trim())}</span>
              <span class="sr-meta">${esc(fmtShortDate(date))} · ${fmtRange(ev.start, ev.end)}${ev.location ? ` · ${esc(ev.location)}` : ''}</span></span>
              ${ev.recurrence ? icon('repeat', 'sr-rec') : ''}
            </div>`;
          })
          .join('')
      : `<div class="sr-empty">No events match “${esc(q.trim())}”.</div>`;
    box.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    if (active >= 0) input.setAttribute('aria-activedescendant', `sr-${active}`);
    else input.removeAttribute('aria-activedescendant');
  };
  const pick = (i) => {
    const r = results[i];
    if (!r) return;
    close();
    input.value = '';
    goToDate(r.date);
    document.body.classList.remove('search-open');
    setTimeout(() => openOccurrenceByKey(`${r.ev.id}@${r.date}`), 60);
  };

  input.addEventListener('input', () => {
    clearTimeout(timer);
    if (!input.value.trim()) {
      results = [];
      return close();
    }
    timer = setTimeout(search, DEBOUNCE_MS);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!results.length) return;
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : results.length - 1)) % results.length;
      render();
      box.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (timer) search(); // typed faster than the debounce: use what's in the box now
      pick(active >= 0 ? active : 0);
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      if (input.value) {
        input.value = '';
        close();
      } else {
        input.blur();
        document.body.classList.remove('search-open');
      }
    }
  });
  box.addEventListener('pointerdown', (e) => {
    const item = e.target.closest('[data-i]');
    if (item) {
      e.preventDefault();
      pick(Number(item.dataset.i));
    }
  });
  input.addEventListener('blur', () => setTimeout(close, 120));
  input.addEventListener('focus', () => input.value && search());

  document.getElementById('btnSearchMobile').addEventListener('click', () => {
    document.body.classList.add('search-open');
    input.focus();
  });
  wrap.querySelector('[data-search-close]')?.addEventListener('click', () => {
    input.value = '';
    close();
    document.body.classList.remove('search-open');
  });
}

export function focusSearch() {
  // Below 900px the field is collapsed behind an icon; open the overlay bar first.
  if (ui.mobile || window.matchMedia('(max-width: 1099px)').matches) document.body.classList.add('search-open');
  document.getElementById('searchInput').focus();
}
