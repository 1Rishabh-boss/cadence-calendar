// Measures how long AI task creation takes, end to end on the server side.
//   node --env-file=.env scripts/bench-assistant.mjs [runs]
// Uses the built-in demo calendar (never your real data). For each command it times the old path
// (the full request with the whole calendar) and the new one (on-device parser, else the small
// task call), alternating so both see the same Gemini load.
// Prints one line per command and a summary; the server's own [gemini] timing lines appear too.
import { interpret, validateInput } from '../server/gemini.js';
import { buildSampleData, buildSampleHabits } from '../public/js/sample.js';
import { expand } from '../public/js/recurrence.js';
import { addDays } from '../public/js/date.js';
import { classifyRequest } from '../public/js/fastPath.js';

const RUNS = Number(process.argv[2]) || 2;
const COMMANDS = [
  'gym tomorrow 7am',
  'lunch with Sam friday at 1pm',
  'dentist appointment next tuesday 4:30pm for 45 minutes',
  'add a daily water habit at 9 AM',
  'add a task to buy groceries',
  'team standup every weekday at 9:15',
  'need to finish the quarterly report sometime thursday afternoon',
  'remind me to call mom on her birthday next sunday evening',
];

const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const sample = buildSampleData(today);
const habits = buildSampleHabits(today).habits;
const categories = [
  { id: 'work', name: 'Work · Deep Work' },
  { id: 'meeting', name: 'Meetings' },
  { id: 'personal', name: 'Personal' },
  { id: 'study', name: 'Study' },
  { id: 'health', name: 'Health' },
];
// The same payload the browser builds today (assistant.js buildPayload).
const events = expand(sample.events, addDays(today, -7), addDays(today, 60))
  .slice(0, 350)
  .map((o) => ({ id: o.id, title: o.title, date: o.date, start: o.start, end: o.end, category: o.category }));
const payload = (message) => ({
  message,
  context: { today, time: '10:00', timezone: 'Asia/Kolkata', visibleFrom: today, visibleTo: addDays(today, 6), view: 'week' },
  categories,
  events,
  habits: habits.map((h) => ({ id: h.id, name: h.name, frequency: 'daily', doneToday: false, streak: 3, weekPct: 70 })),
  history: [],
});

const ctx = { today, nowMin: 600, visible: { from: today, to: addDays(today, 6), view: 'week' }, events: [], categories, habits: [] };
const taskPayload = (message) => ({ mode: 'task', message, context: { today, time: '10:00', timezone: 'Asia/Kolkata' }, categories: categories.map((c) => ({ id: c.id })), habitNames: habits.map((h) => h.name) });

const describe = (a) => (a.event ? `${a.event.title} ${a.event.date} ${a.event.start}` : a.task ? `task ${a.task.title}` : a.habit ? `habit ${a.habit.name} ${a.habit.time || ''}` : a.reply);
async function timed(label, fn) {
  const t0 = performance.now();
  try {
    const { action, how } = await fn();
    const ms = Math.round(performance.now() - t0);
    return { ms, line: `${String(ms).padStart(6)}ms  ${how.padEnd(24)} ${action.intent.padEnd(12)} ${describe(action)}` };
  } catch (err) {
    return { ms: null, line: `  FAIL after ${Math.round(performance.now() - t0)}ms  ${err.code}` };
  }
}
const before = () => interpret(validateInput(payload(CMD))).then((o) => ({ action: o.action, how: o.model }));
const after = () => {
  const r = classifyRequest(CMD, ctx);
  if (r.kind === 'local') return Promise.resolve({ action: r.action, how: 'on-device' });
  const body = r.kind === 'task' ? taskPayload(CMD) : payload(CMD);
  return interpret(validateInput(body)).then((o) => ({ action: o.action, how: `${r.kind}:${o.model}` }));
};
let CMD = '';
const res = { before: [], after: [], fail: { before: 0, after: 0 } };
for (let r = 0; r < RUNS; r++) {
  for (const cmd of COMMANDS) {
    CMD = cmd;
    const order = r % 2 ? ['after', 'before'] : ['before', 'after'];
    for (const which of order) {
      const out = await timed(which, which === 'before' ? before : after);
      if (out.ms == null) res.fail[which]++;
      else res[which].push(out.ms);
      console.log(`BENCH ${which.padEnd(6)} ${cmd.padEnd(62)} ${out.line}`);
    }
  }
}
const stats = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return s.length ? `median=${q(0.5)}ms p90=${q(0.9)}ms min=${s[0]}ms max=${s.at(-1)}ms` : 'no successes';
};
for (const w of ['before', 'after']) console.log(`BENCH summary ${w.padEnd(6)} ok=${res[w].length}/${res[w].length + res.fail[w]} ${stats(res[w])}`);
