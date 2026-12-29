// Fires reminders while the app is open: in-app toast, plus a system notification if allowed.
import * as store from './store.js';
import { addDays, fmtRange, fmtTime, fromISO, nowMinutes, todayISO, toMin } from './date.js';
import { openOccurrenceByKey } from './eventDialog.js';
import { toast } from './ui.js';
import { getStats, toggleCheckin } from './habits.js';

/** Habits with a time and a reminder, but no calendar routine (a routine's event reminder covers those). */
function checkHabits(today, now) {
  const st = getStats();
  for (const h of st.active) {
    const time = store.habitTime(h);
    if (!time || h.reminder == null || store.habitEvent(h.id) || !st.dueOn(h, today) || st.isDone(h.id, today)) continue;
    const start = toMin(time);
    if (now < start - h.reminder || now > start + 1) continue;
    const key = `habit|${h.id}|${today}|${time}|${h.reminder}`;
    if (store.state.firedReminders[key]) continue;
    store.markReminderFired(key);
    toast(`Habit: ${h.name} (${fmtTime(time)})`, { type: 'reminder', timeout: 12000, action: { label: 'Mark done', fn: () => toggleCheckin(h.id, today, true) } });
    if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
      try {
        new Notification(h.name, { body: `Habit reminder · ${fmtTime(time)}`, tag: key });
      } catch {
        /* some platforms only allow notifications from a service worker */
      }
    }
  }
}

function check() {
  const today = todayISO();
  const now = nowMinutes();
  checkHabits(today, now);
  for (const o of store.occurrences(today, addDays(today, 1), { all: true })) {
    if (o.reminder == null) continue;
    const start = (fromISO(o.date) - fromISO(today)) / 60000 + toMin(o.start);
    const fireAt = start - o.reminder;
    if (now < fireAt || now > start + 1) continue;
    const key = `${o.key}|${o.start}|${o.reminder}`;
    if (store.state.firedReminders[key]) continue;
    store.markReminderFired(key);
    const when = o.reminder === 0 || now >= start ? 'Starting now' : `In ${Math.max(1, Math.round(start - now))} min`;
    toast(`${when}: ${o.title} (${fmtRange(o.start, o.end)})`, { type: 'reminder', timeout: 12000, action: { label: 'Open', fn: () => openOccurrenceByKey(o.key) } });
    if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
      try {
        const n = new Notification(o.title, { body: `${when} · ${fmtRange(o.start, o.end)}${o.location ? ` · ${o.location}` : ''}`, tag: key });
        n.onclick = () => {
          window.focus();
          openOccurrenceByKey(o.key);
        };
      } catch {
        /* some platforms only allow notifications from a service worker */
      }
    }
  }
}

export function initReminders() {
  setTimeout(check, 1500);
  setInterval(check, 30000);
  document.addEventListener('visibilitychange', () => !document.hidden && check());
}
