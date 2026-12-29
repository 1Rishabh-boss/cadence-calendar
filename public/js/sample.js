// @ts-check
// Demo schedule, built relative to the current week so it always looks alive.
import { addDays, startOfWeek, weekday } from './date.js';

function nextWeekday(today, wd) {
  const diff = (wd - weekday(today) + 7) % 7 || 7;
  return addDays(today, diff);
}

export function buildSampleData(today) {
  const ws = startOfWeek(today, 1);
  const d = (offset) => addDays(ws, offset);
  let n = 0;
  const ev = (date, start, end, title, category, extra = {}) => ({
    id: `demo_${++n}`,
    title,
    date,
    start,
    end,
    category,
    description: '',
    location: '',
    invitees: [],
    priority: 'medium',
    reminder: 10,
    recurrence: null,
    exdates: [],
    ...extra,
  });

  const events = [
    ev(d(0), '09:00', '11:00', 'Deep work: focus block', 'work', {
      recurrence: { freq: 'weekdays', interval: 1 },
      description: 'No meetings. Notifications off. One hard problem.',
      priority: 'high',
    }),
    ev(d(0), '11:15', '11:30', 'Daily standup', 'meeting', {
      recurrence: { freq: 'weekdays', interval: 1 },
      location: 'Zoom',
      invitees: ['Maya Chen', 'Jordan Lee', 'Priya Nair'],
      reminder: 5,
    }),
    ev(d(0), '07:00', '07:45', 'Morning run', 'health', {
      recurrence: { freq: 'weekly', interval: 1, byDay: [1, 3, 5] },
      location: 'Riverside trail',
      reminder: null,
    }),
    ev(d(0), '13:00', '14:00', 'Sprint planning', 'meeting', {
      location: 'Room Atlas',
      invitees: ['Maya Chen', 'Jordan Lee', 'Priya Nair', 'Sam Ortiz'],
      priority: 'high',
    }),
    ev(d(1), '16:00', '16:45', 'Team sync', 'meeting', {
      recurrence: { freq: 'weekly', interval: 1 },
      location: 'Room Orbit',
      invitees: ['Product team'],
    }),
    ev(d(2), '18:00', '19:00', 'Spanish class', 'study', {
      recurrence: { freq: 'weekly', interval: 1 },
      location: 'Language Lab, 2nd floor',
    }),
    ev(d(3), '15:00', '15:30', '1:1 with Jordan', 'meeting', {
      recurrence: { freq: 'weekly', interval: 1 },
      invitees: ['Jordan Lee'],
      reminder: 5,
    }),
    ev(d(5), '09:30', '10:30', 'Yoga', 'health', {
      recurrence: { freq: 'weekly', interval: 1 },
      location: 'Lotus Studio',
      reminder: 30,
    }),

    // This week
    ev(d(1), '14:00', '15:00', 'Design review with Maya', 'meeting', {
      location: 'Figma + Room Orbit',
      invitees: ['Maya Chen'],
      description: 'Walk through onboarding v2 flows.',
      reminder: 15,
    }),
    ev(d(2), '12:30', '13:30', 'Lunch with Sam', 'personal', { location: 'Green Table', invitees: ['Sam Ortiz'] }),
    ev(d(3), '19:00', '20:30', 'Distributed systems: chapter 5', 'study', { description: 'Replication and consistency models.' }),
    ev(d(4), '14:00', '16:00', 'Write launch blog post', 'work'),
    ev(d(5), '11:00', '11:45', 'Grocery run', 'personal', { reminder: null }),
    ev(d(6), '18:30', '20:00', 'Family dinner', 'personal', { location: "Mom's place", reminder: 60 }),

    // Next week
    ev(d(8), '10:00', '11:30', 'Quarterly roadmap review', 'meeting', {
      location: 'Room Atlas',
      invitees: ['Maya Chen', 'Leadership'],
      priority: 'high',
      reminder: 30,
    }),
    ev(d(8), '18:00', '18:45', 'Physio session', 'health', { location: 'CityCare Clinic', reminder: 60 }),
    ev(d(9), '08:15', '09:00', 'Coffee with Alex', 'personal', { location: 'Blue Door Café', invitees: ['Alex Kim'] }),
    ev(d(10), '19:00', '20:30', 'Distributed systems: chapter 6', 'study'),
    ev(d(11), '13:00', '14:30', 'Customer interviews', 'meeting', { invitees: ['Priya Nair'], location: 'Zoom' }),
    ev(d(12), '17:00', '18:00', 'Call with Mom', 'personal', { reminder: null }),

    // Anchored to today, so the demo always has something upcoming
    ev(nextWeekday(today, 4), '16:30', '17:15', 'Dentist appointment', 'health', {
      location: 'Bright Smile Dental',
      reminder: 60,
      priority: 'high',
    }),
    ev(today, '17:00', '17:30', 'Plan the week', 'personal', { reminder: 15 }),
    ev(today, '20:30', '21:15', 'Read: Thinking in Systems', 'study', { reminder: null, priority: 'low' }),
  ];

  const tasks = [
    { id: 'task_1', title: 'Draft Q1 roadmap outline', duration: 90, category: 'work', priority: 'high', done: false },
    { id: 'task_2', title: 'Review PR #482', duration: 30, category: 'work', priority: 'medium', done: false },
    { id: 'task_3', title: 'Book flights for DevConf', duration: 20, category: 'personal', priority: 'medium', done: false },
    { id: 'task_4', title: 'Read DDIA chapter 6', duration: 60, category: 'study', priority: 'low', done: false },
    { id: 'task_5', title: 'Schedule annual physical', duration: 15, category: 'health', priority: 'medium', done: false },
  ];

  return { events, tasks };
}

/** Demo habits with about four months of history, so the habit dashboard has something to show. */
export function buildSampleHabits(today) {
  const start = addDays(today, -130);
  const habits = [
    { id: 'hb_run', name: 'Morning run', icon: 'run', color: '#059669', category: 'health', freq: 'days', days: [1, 3, 5], time: '07:00', duration: 45, start },
    { id: 'hb_read', name: 'Read 20 pages', icon: 'book', color: '#2563eb', category: 'study', freq: 'daily', start },
    { id: 'hb_water', name: 'Drink 2L water', icon: 'droplet', color: '#0891b2', category: 'health', freq: 'daily', start },
    { id: 'hb_meditate', name: 'Meditate', icon: 'lotus', color: '#7c3aed', category: 'personal', freq: 'daily', start },
    { id: 'hb_study', name: 'Study session', icon: 'brain', color: '#ea580c', category: 'study', freq: 'weekly', perWeek: 3, start },
    { id: 'hb_phone', name: 'No phone after 10 PM', icon: 'phone-off', color: '#db2777', category: 'personal', freq: 'weekdays', start },
  ];
  // Deterministic "random" history: same demo every time, a little better on recent weeks.
  let seed = 1234567;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const odds = { hb_run: 0.8, hb_read: 0.72, hb_water: 0.88, hb_meditate: 0.55, hb_study: 0.5, hb_phone: 0.62 };
  const checkins = {};
  for (const h of habits) {
    const m = (checkins[h.id] = {});
    for (let i = 130; i >= 1; i--) {
      const d = addDays(today, -i);
      const wd = weekday(d);
      if (h.freq === 'days' && !h.days.includes(wd)) continue;
      if (h.freq === 'weekdays' && (wd === 0 || wd === 6)) continue;
      if (rand() < odds[h.id] + (i < 30 ? 0.08 : 0)) m[d] = 1;
    }
  }
  checkins.hb_water[today] = 1;
  checkins.hb_read[today] = 1;
  return { habits, checkins, links: { 'Morning run': 'hb_run' } };
}
