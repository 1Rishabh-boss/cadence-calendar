// Create / edit event dialog, plus the shared delete and duplicate flows.
import * as store from './store.js';
import { ui } from './context.js';
import { addDays, fmtDate, fmtDuration, fmtShortDate, fromMin, isValidISO, isValidTime, nowMinutes, toMin, todayISO, weekday } from './date.js';
import { describeRecurrence, isRecurring } from './recurrence.js';
import { announce, choose, confirmDialog, esc, icon, openModal, toast } from './ui.js';

const DOW_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const REMINDERS = [
  [null, 'No reminder'],
  [0, 'At start time'],
  [5, '5 minutes before'],
  [10, '10 minutes before'],
  [15, '15 minutes before'],
  [30, '30 minutes before'],
  [60, '1 hour before'],
  [1440, '1 day before'],
];

/** Next free slot of `duration` minutes on `date`, between 8:00 and 20:00, after `after` minutes. */
export function findFreeSlot(date, duration, after = 8 * 60) {
  const busy = store
    .occurrences(date, date, { all: true })
    .map((o) => [toMin(o.start), toMin(o.end)])
    .sort((a, b) => a[0] - b[0]);
  let t = Math.max(8 * 60, Math.ceil(after / 15) * 15);
  for (const [s, e] of busy) {
    if (t + duration <= s) break;
    if (e > t) t = Math.ceil(e / 15) * 15;
  }
  return t + duration <= 20 * 60 ? t : null;
}

export function suggestSlot(duration = 60) {
  const today = todayISO();
  const t = findFreeSlot(today, duration, nowMinutes() + 15);
  if (t !== null) return { date: today, start: fromMin(t), end: fromMin(t + duration) };
  const tomorrow = addDays(today, 1);
  const t2 = findFreeSlot(tomorrow, duration) ?? 9 * 60;
  return { date: tomorrow, start: fromMin(t2), end: fromMin(t2 + duration) };
}

/**
 * occ: an occurrence to edit (from store.occurrences), or null for a new event.
 * draft: prefilled fields for a new event.
 * fromTask: task id that is deleted when the event is saved.
 */
export function openEventDialog({ occ = null, draft = {}, fromTask = null } = {}) {
  const isNew = !occ;
  const series = occ ? store.getEvent(occ.id) : null;
  if (occ && !series) return toast('That event no longer exists.', { type: 'error' });

  const base = isNew
    ? {
        title: '',
        date: ui.cursor,
        start: '09:00',
        end: '10:00',
        category: 'work',
        location: '',
        invitees: [],
        description: '',
        priority: 'medium',
        reminder: 10,
        recurrence: null,
        ...draft,
      }
    : { ...series, date: occ.date };
  let invitees = [...(base.invitees || [])];
  const origRec = base.recurrence;
  const cats = store.state.categories;

  const recOptions = (date) => {
    const wd = DOW_LONG[weekday(date)];
    const dom = Number(date.slice(8));
    const opts = [
      ['none', 'Does not repeat'],
      ['daily', 'Daily'],
      ['weekdays', 'Every weekday (Mon–Fri)'],
      ['weekly', `Weekly on ${wd}`],
      ['monthly', `Monthly on day ${dom}`],
    ];
    if (origRec?.byDay?.length > 1 || (origRec?.interval || 1) > 1) opts.splice(1, 0, ['keep', describeRecurrence(origRec, base.date)]);
    return opts;
  };
  const initialRec = origRec ? (origRec.byDay?.length > 1 || (origRec.interval || 1) > 1 ? 'keep' : origRec.freq) : 'none';

  const html = `
  <div class="dlg-head">
    <h2 class="dlg-title" id="evDlgTitle">${isNew ? (fromTask ? 'Schedule task' : 'New event') : 'Edit event'}</h2>
    ${!isNew && isRecurring(series) ? `<span class="badge badge-soft">${icon('repeat')} ${esc(describeRecurrence(series.recurrence, series.date))}</span>` : ''}
    <button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button>
  </div>
  <form id="evForm" class="dlg-body ev-form" novalidate>
    <div class="field">
      <label for="f-title" class="sr-only">Title</label>
      <input id="f-title" name="title" class="input input-title" placeholder="Add a title" maxlength="140" autocomplete="off" value="${esc(base.title)}" aria-describedby="err-title">
      <p class="field-err" id="err-title" role="alert" hidden></p>
    </div>

    <fieldset class="field">
      <legend class="field-label">Category</legend>
      <div class="cat-pills">
        ${cats.map((c) => `<label class="cat-pill" style="--c:${c.color}"><input type="radio" name="category" value="${c.id}" ${c.id === base.category ? 'checked' : ''}><span class="cat-dot"></span><span>${esc(c.name)}</span></label>`).join('')}
      </div>
    </fieldset>

    <div class="field-row three">
      <div class="field"><label for="f-date" class="field-label">Date</label><input type="date" id="f-date" name="date" class="input" value="${base.date}" required></div>
      <div class="field"><label for="f-start" class="field-label">Start</label><input type="time" id="f-start" name="start" class="input" step="300" value="${base.start}" required></div>
      <div class="field"><label for="f-end" class="field-label">End</label><input type="time" id="f-end" name="end" class="input" step="300" value="${base.end}" required aria-describedby="err-time"></div>
    </div>
    <div class="dur-row">
      <span class="dur-label">${icon('clock')} <span id="f-duration"></span></span>
      <div class="quick-chips" role="group" aria-label="Quick reschedule">
        <button type="button" class="chip-btn" data-shift="-1d">−1 day</button>
        <button type="button" class="chip-btn" data-shift="+1d">+1 day</button>
        <button type="button" class="chip-btn" data-shift="+7d">Next week</button>
        <button type="button" class="chip-btn" data-shift="-30m">−30 min</button>
        <button type="button" class="chip-btn" data-shift="+30m">+30 min</button>
      </div>
    </div>
    <p class="field-err" id="err-time" role="alert" hidden></p>

    <div class="field-row two">
      <div class="field">
        <label for="f-rec" class="field-label">${icon('repeat')} Repeat</label>
        <select id="f-rec" name="rec" class="input">${recOptions(base.date).map(([v, l]) => `<option value="${v}" ${v === initialRec ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      </div>
      <div class="field" id="f-until-wrap">
        <label for="f-until" class="field-label">Ends on <span class="muted">(optional)</span></label>
        <input type="date" id="f-until" name="until" class="input" value="${origRec?.until || ''}">
      </div>
    </div>

    <div class="field-row two">
      <div class="field">
        <label for="f-rem" class="field-label">${icon('bell')} Reminder</label>
        <select id="f-rem" name="reminder" class="input">${REMINDERS.map(([v, l]) => `<option value="${v ?? ''}" ${v === base.reminder ? 'selected' : ''}>${l}</option>`).join('')}</select>
      </div>
      <fieldset class="field">
        <legend class="field-label">${icon('flag')} Priority</legend>
        <div class="seg seg-sm seg-full">
          ${['low', 'medium', 'high'].map((p) => `<label class="seg-opt"><input type="radio" name="priority" value="${p}" ${p === base.priority ? 'checked' : ''}><span>${p[0].toUpperCase() + p.slice(1)}</span></label>`).join('')}
        </div>
      </fieldset>
    </div>

    <div class="field">
      <label for="f-loc" class="field-label">${icon('pin')} Location</label>
      <input id="f-loc" name="location" class="input" maxlength="160" autocomplete="off" placeholder="Room, address or link" value="${esc(base.location)}">
    </div>
    <div class="field">
      <label for="f-inv" class="field-label">${icon('users')} Invitees</label>
      <div class="chips-input" id="f-inv-wrap">
        <ul class="chips" id="f-inv-list" aria-label="Invitees"></ul>
        <input id="f-inv" class="chips-field" autocomplete="off" placeholder="Add a name or email, then Enter">
      </div>
    </div>
    <div class="field">
      <label for="f-desc" class="field-label">Description</label>
      <textarea id="f-desc" name="description" class="input" rows="3" maxlength="4000" placeholder="Notes, agenda, links">${esc(base.description)}</textarea>
    </div>
  </form>
  <div class="dlg-foot">
    ${!isNew ? `<button type="button" class="btn btn-ghost btn-danger-text" data-act="delete">${icon('trash')}<span>Delete</span></button>
    <button type="button" class="btn btn-ghost" data-act="duplicate">${icon('copy')}<span>Duplicate</span></button>` : ''}
    <span class="spacer"></span>
    <button type="button" class="btn btn-ghost" data-close>Cancel</button>
    <button type="submit" form="evForm" class="btn btn-primary">${icon('check')}<span>Save</span></button>
  </div>`;

  const modal = openModal({ html, className: 'modal-event', labelledBy: 'evDlgTitle', initialFocus: isNew ? '#f-title' : '#f-title', sheet: true });
  const el = modal.el;
  const form = el.querySelector('#evForm');
  const $ = (s) => el.querySelector(s);

  const renderInvitees = () => {
    $('#f-inv-list').innerHTML = invitees
      .map((p, i) => `<li class="chip">${esc(p)}<button type="button" class="chip-x" data-inv="${i}" aria-label="Remove ${esc(p)}">${icon('x')}</button></li>`)
      .join('');
  };
  const addInvitee = () => {
    const v = $('#f-inv').value.replace(/,$/, '').trim();
    if (v && !invitees.includes(v)) invitees.push(v.slice(0, 80));
    $('#f-inv').value = '';
    renderInvitees();
  };
  const updateDuration = () => {
    const s = form.start.value;
    const e = form.end.value;
    $('#f-duration').textContent = isValidTime(s) && isValidTime(e) && toMin(e) > toMin(s) ? fmtDuration(toMin(e) - toMin(s)) : '—';
  };
  const updateRecUI = () => {
    $('#f-until-wrap').hidden = form.rec.value === 'none';
  };
  const refreshRecLabels = () => {
    if (!isValidISO(form.date.value)) return;
    const cur = form.rec.value;
    form.rec.innerHTML = recOptions(form.date.value).map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('');
  };
  renderInvitees();
  updateDuration();
  updateRecUI();

  // Keep the duration when the start time moves.
  let lastStart = form.start.value;
  form.start.addEventListener('change', () => {
    if (isValidTime(lastStart) && isValidTime(form.start.value) && isValidTime(form.end.value)) {
      const dur = toMin(form.end.value) - toMin(lastStart);
      if (dur > 0) form.end.value = fromMin(Math.min(toMin(form.start.value) + dur, 1439));
    }
    lastStart = form.start.value;
    updateDuration();
  });
  form.end.addEventListener('change', updateDuration);
  form.date.addEventListener('change', refreshRecLabels);
  form.rec.addEventListener('change', updateRecUI);

  $('#f-inv').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addInvitee();
    } else if (e.key === 'Backspace' && !e.target.value && invitees.length) {
      invitees.pop();
      renderInvitees();
    }
  });
  $('#f-inv').addEventListener('blur', addInvitee);
  $('#f-inv-wrap').addEventListener('click', (e) => {
    const x = e.target.closest('[data-inv]');
    if (x) {
      invitees.splice(Number(x.dataset.inv), 1);
      renderInvitees();
      $('#f-inv').focus();
    }
  });

  el.querySelector('.quick-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-shift]');
    if (!b) return;
    const m = b.dataset.shift.match(/^([+-])(\d+)([dm])$/);
    const n = Number(m[2]) * (m[1] === '-' ? -1 : 1);
    if (m[3] === 'd' && isValidISO(form.date.value)) {
      form.date.value = addDays(form.date.value, n);
      refreshRecLabels();
      announce(`Date ${fmtShortDate(form.date.value)}`);
    } else if (m[3] === 'm' && isValidTime(form.start.value) && isValidTime(form.end.value)) {
      const s = toMin(form.start.value) + n;
      const e2 = toMin(form.end.value) + n;
      if (s >= 0 && e2 <= 1439) {
        form.start.value = fromMin(s);
        form.end.value = fromMin(e2);
        lastStart = form.start.value;
        announce(`Starts ${form.start.value}`);
      }
    }
    updateDuration();
  });

  const showErr = (id, msg) => {
    const p = $(id);
    p.textContent = msg || '';
    p.hidden = !msg;
  };

  const collect = () => {
    addInvitee();
    const title = form.title.value.trim();
    const { date } = form;
    showErr('#err-title', title ? '' : 'Give the event a title.');
    let timeErr = '';
    if (!isValidISO(date.value)) timeErr = 'Pick a valid date.';
    else if (!isValidTime(form.start.value) || !isValidTime(form.end.value)) timeErr = 'Enter a start and end time.';
    else if (toMin(form.end.value) <= toMin(form.start.value)) timeErr = 'End time must be after the start time.';
    showErr('#err-time', timeErr);
    form.title.setAttribute('aria-invalid', String(!title));
    if (!title) {
      form.title.focus();
      return null;
    }
    if (timeErr) {
      form.end.focus();
      return null;
    }
    const recVal = form.rec.value;
    let recurrence = null;
    if (recVal === 'keep') recurrence = { ...origRec, until: form.until.value || undefined };
    else if (recVal !== 'none') {
      recurrence = { freq: recVal, interval: 1, until: form.until.value || undefined };
      if (recVal === 'weekly') recurrence.byDay = [weekday(date.value)];
    }
    if (recurrence?.until && recurrence.until < date.value) {
      showErr('#err-time', 'The repeat end date is before the event date.');
      return null;
    }
    const rem = form.reminder.value;
    return {
      title,
      date: date.value,
      start: form.start.value,
      end: form.end.value,
      category: form.querySelector('input[name="category"]:checked')?.value || 'personal',
      priority: form.querySelector('input[name="priority"]:checked')?.value || 'medium',
      reminder: rem === '' ? null : Number(rem),
      recurrence,
      location: form.location.value.trim(),
      invitees,
      description: form.description.value.trim(),
    };
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = collect();
    if (!data) return;
    if (isNew) {
      const ev = store.createEvent(data);
      if (fromTask) store.deleteTask(fromTask);
      modal.close();
      ui.focusKey = `${ev.id}@${ev.date}`;
      toast(`Created “${ev.title}” · ${fmtShortDate(ev.date)}`, { type: 'success', action: { label: 'Undo', fn: () => store.deleteEvent(ev.id) } });
      return;
    }
    if (isRecurring(series)) {
      const scope = await choose({
        title: 'Save recurring event',
        message: `“${series.title}” repeats. Apply your changes to:`,
        options: [
          { label: 'Only this event', value: 'one' },
          { label: 'All events in the series', value: 'all' },
        ],
      });
      if (!scope) return;
      const { changes } = store.transact(() => {
        if (scope === 'one') store.detachOccurrence(series.id, occ.date, { ...data, recurrence: null });
        else store.updateSeries(series.id, data, occ.date);
      });
      modal.close();
      toast(scope === 'one' ? 'Updated this occurrence' : 'Updated all events in the series', { type: 'success', action: { label: 'Undo', fn: () => store.revertChanges(changes) } });
    } else {
      const { changes } = store.transact(() => store.updateEvent(series.id, data));
      modal.close();
      ui.focusKey = `${series.id}@${data.date}`;
      toast(`Saved “${data.title}”`, { type: 'success', action: { label: 'Undo', fn: () => store.revertChanges(changes) } });
    }
  });

  form.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      form.requestSubmit();
    }
  });

  el.querySelector('.dlg-foot').addEventListener('click', async (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'delete') {
      if (await deleteOccurrenceFlow(occ)) modal.close();
    } else if (act === 'duplicate') {
      modal.close();
      duplicateFlow(occ, { reopen: true });
    }
  });
  return modal;
}

export async function deleteOccurrenceFlow(occ) {
  const ev = store.getEvent(occ.id);
  if (!ev) return false;
  let scope = 'single';
  if (isRecurring(ev)) {
    scope = await choose({
      title: `Delete “${ev.title}”?`,
      message: 'This is a recurring event.',
      options: [
        { label: `Only ${fmtDate(occ.date, { weekday: 'short', month: 'short', day: 'numeric' })}`, value: 'one', variant: 'danger' },
        { label: 'All events in the series', value: 'all', variant: 'danger' },
      ],
    });
    if (!scope) return false;
  } else if (!(await confirmDialog({ title: `Delete “${ev.title}”?`, message: `${fmtShortDate(occ.date)} · this can be undone from the notification.`, confirmLabel: 'Delete', danger: true }))) {
    return false;
  }
  const { changes } = store.transact(() => {
    if (scope === 'one') store.deleteOccurrence(ev.id, occ.date);
    else store.deleteEvent(ev.id);
  });
  toast(`Deleted “${ev.title}”`, { action: { label: 'Undo', fn: () => store.revertChanges(changes) } });
  announce(`Deleted ${ev.title}`);
  return true;
}

export function duplicateFlow(occ, { reopen = false } = {}) {
  const copy = store.duplicateEvent(occ.id, occ.date);
  if (!copy) return;
  toast(`Duplicated “${copy.title}”`, { type: 'success', action: { label: 'Undo', fn: () => store.deleteEvent(copy.id) } });
  if (reopen) {
    const o = store.occurrences(copy.date, copy.date, { all: true }).find((x) => x.id === copy.id);
    if (o) setTimeout(() => openEventDialog({ occ: o }), 180);
  }
}

export function openOccurrenceByKey(key) {
  const [id, date] = key.split('@');
  const occ = store.occurrences(date, date, { all: true }).find((o) => o.id === id);
  if (occ) openEventDialog({ occ });
}

export function scheduleTask(taskId) {
  const t = store.state.tasks.find((x) => x.id === taskId);
  if (!t) return;
  const slot = suggestSlot(t.duration);
  openEventDialog({ draft: { title: t.title, category: t.category, priority: t.priority, ...slot }, fromTask: t.id });
}
