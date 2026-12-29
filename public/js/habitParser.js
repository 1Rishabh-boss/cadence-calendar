// @ts-check
// On-device understanding of habit requests: used offline, or when Gemini is unavailable.
// Returns an action in the same shape the server sends, or null if the request isn't about habits.
import { Text, guessCategory, parseDuration, parseTimes } from './parser.js';
import { addDays, fmtTime, fromMin } from './date.js';
import { guessHabitIcon } from './habitStats.js';

/**
 * @typedef {{ id: string, name: string, archived?: boolean, doneToday?: boolean, streak?: number,
 *   weekPct?: number|null, monthPct?: number|null, quarterPct?: number|null, yearPct?: number|null }} HabitInfo
 */

// Words that mean the same habit ("worked out" ticks off "Morning workout").
const SYNONYMS = [
  ['workout', 'exercise', 'gym', 'training', 'train', 'lift'],
  ['read', 'book', 'page'],
  ['water', 'drink', 'drank', 'hydrate'],
  ['meditate', 'meditation', 'mindful', 'mindfulness', 'breathe'],
  ['run', 'ran', 'jog', 'jogging'],
  ['walk', 'step'],
  ['study', 'studi', 'learn', 'session'],
  ['journal', 'diary', 'write'],
  ['sleep', 'slept', 'bed'],
  ['stretch', 'yoga'],
  ['phone', 'screen'],
];
const STOP = new Set(['the', 'and', 'for', 'after', 'before', 'with', 'min', 'mins', 'minute', 'minutes', 'daily', 'morning', 'evening', 'night', 'day', 'habit', 'habits', 'routine', 'my', 'no', 'pm', 'am']);
const NUMS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, once: 1, twice: 2 };
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

const stem = (w) => (w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w);
const words = (s) => s.toLowerCase().replace(/\bwork(ed|ing)? out\b/g, 'workout').match(/[a-z]+/g) || [];
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function keysFor(name) {
  const keys = new Set(words(name).filter((w) => w.length >= 3 && !STOP.has(w)).map(stem));
  for (const group of SYNONYMS) if (group.some((g) => keys.has(stem(g)))) group.forEach((g) => keys.add(stem(g)));
  return keys;
}
/** @param {string} text @param {HabitInfo[]} habits */
export function matchHabits(text, habits) {
  const said = new Set(words(text).map(stem));
  return habits.filter((h) => [...keysFor(h.name)].some((k) => said.has(k)));
}

function periodOf(lower) {
  if (/\btoday\b/.test(lower)) return 'day';
  if (/\bweek\b/.test(lower)) return 'week';
  if (/\bquarter\b/.test(lower)) return 'quarter';
  if (/\byear\b/.test(lower)) return 'year';
  return 'month';
}
const PERIOD_TEXT = { day: 'today', week: 'this week', month: 'this month', quarter: 'this quarter', year: 'this year' };

/**
 * @param {string} input
 * @param {{ today: string, habits?: HabitInfo[], categories?: {id: string, name: string}[] }} ctx
 */
export function parseHabitRequest(input, ctx) {
  const raw = String(input || '').replace(/[“”"]/g, '').replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '');
  const lower = raw.toLowerCase();
  if (!raw) return null;
  const all = ctx.habits || [];
  const active = all.filter((h) => !h.archived);
  const saysHabit = /\bhabits?\b/.test(lower);
  const saysRoutine = /\broutines?\b/.test(lower);

  // Questions: weakest / strongest / how am I doing
  if (saysHabit && /\b(weakest|worst|lowest|least|struggl\w*|behind|strongest|best|top|most consistent|how|progress|doing|summary|stats|streaks?)\b/.test(lower) && !/\b(add|create|new|delete|remove|mark|tick)\b/.test(lower)) {
    return habitQuery(lower, active, ctx.today);
  }
  // New habit or routine
  if ((saysHabit || saysRoutine) && /\b(add|create|new|start|track|build|set ?up|schedule|make|begin|plan)\b/.test(lower)) {
    return habitCreate(raw, ctx, saysRoutine);
  }
  // Delete or archive
  if (saysHabit && /\b(delete|remove|stop tracking|get rid of|archive|pause)\b/.test(lower)) {
    const t = matchHabits(raw.replace(/\b(delete|remove|archive|pause)\b/gi, ' '), all);
    if (!t.length) return { intent: 'clarify', reply: `Which habit should I ${/archive|pause/.test(lower) ? 'archive' : 'delete'}?` };
    if (/\b(archive|pause)\b/.test(lower)) {
      return { intent: 'habit_update', reply: `Archive ${names(t)}.`, habitTargets: t.map((h) => h.id), habit: { archived: true } };
    }
    return { intent: 'habit_delete', reply: `Delete ${names(t)} and ${t.length > 1 ? 'their' : 'its'} history.`, habitTargets: t.map((h) => h.id) };
  }
  // Check-offs: "mark my workout and reading habits complete", "I meditated", "done with water"
  const undo = /\b(uncheck|unmark|untick|not done|didn'?t|did not|undo)\b/.test(lower);
  const verb = /\b(mark|marked|tick|ticked|check(ed)? off|complete|completed|done|finished|did)\b/.test(lower) || /^i(?: just| have|'ve)? (?:read|ran|walked|meditated|worked out|exercised|drank|studied|journaled|stretched|went)\b/.test(lower);
  if (verb || undo || saysHabit) {
    const t = matchHabits(raw, active);
    if (!t.length) return saysHabit ? { intent: 'clarify', reply: 'Which habit do you mean?' } : null;
    const date = /\byesterday\b/.test(lower) ? addDays(ctx.today, -1) : ctx.today;
    return {
      intent: 'habit_check',
      reply: `${undo ? 'Uncheck' : 'Check off'} ${names(t)}${date === ctx.today ? ' for today' : ' for yesterday'}.`,
      habitTargets: t.map((h) => h.id),
      checkDate: date,
      checkDone: !undo,
    };
  }
  return null;
}

const names = (hs) => hs.map((h) => `“${h.name}”`).join(hs.length > 2 ? ', ' : ' and ');

function habitQuery(lower, active, today) {
  const view = periodOf(lower);
  const key = { day: 'weekPct', week: 'weekPct', month: 'monthPct', quarter: 'quarterPct', year: 'yearPct' }[view];
  const when = PERIOD_TEXT[view === 'day' ? 'week' : view];
  const habitView = { view, date: today };
  if (!active.length) return { intent: 'query', reply: 'You aren’t tracking any habits yet. Try “Add a daily water habit at 9 AM”.' };
  const rated = active.filter((h) => h[key] != null).sort((a, b) => a[key] - b[key]);
  if (/\bstreaks?\b/.test(lower)) {
    const top = [...active].sort((a, b) => (b.streak || 0) - (a.streak || 0));
    return { intent: 'query', reply: `Current streaks:\n${top.slice(0, 6).map((h) => `• ${h.name}: ${h.streak || 0}`).join('\n')}`, habitView };
  }
  if (!rated.length) return { intent: 'query', reply: `There isn’t enough history ${when} yet.`, habitView };
  const lo = rated[0];
  const hi = rated.at(-1);
  if (/\b(weakest|worst|lowest|least|struggl\w*|behind)\b/.test(lower)) {
    return { intent: 'query', reply: `Your weakest habit ${when} is “${lo.name}” at ${lo[key]}%.${rated.length > 1 ? ` Your strongest is “${hi.name}” at ${hi[key]}%.` : ''}`, habitView };
  }
  if (/\b(strongest|best|top|most consistent)\b/.test(lower)) {
    return { intent: 'query', reply: `Your strongest habit ${when} is “${hi.name}” at ${hi[key]}%.`, habitView };
  }
  const done = active.filter((h) => h.doneToday).length;
  return {
    intent: 'query',
    reply: `${done} of ${active.length} habits done today. ${cap(when)}:\n${[...rated].reverse().slice(0, 6).map((h) => `• ${h.name}: ${h[key]}%`).join('\n')}`,
    habitView,
  };
}

function habitCreate(raw, ctx, routine) {
  const t = new Text(raw.replace(/(\d+)\s*-\s*(minute|min|hour|hr)s?\b/gi, '$1 $2'));
  const lower = raw.toLowerCase();
  // Frequency
  let frequency = 'daily';
  let perWeek;
  let days;
  const pw = t.take(/\b(\d|one|two|three|four|five|six|seven|once|twice)\s*(?:x|times)?\s*(?:a|per|each|every)\s+week\b/i);
  if (pw) {
    frequency = 'weekly';
    perWeek = Math.max(1, Math.min(7, Number(pw[1]) || NUMS[pw[1].toLowerCase()] || 3));
  } else if (t.take(/\b(?:every|each|on)?\s*weekdays?\b|\bmonday (?:to|through|-) friday\b/i)) frequency = 'weekdays';
  else {
    const found = DAYS.map((d, i) => (new RegExp(`\\b${d.slice(0, 3)}(${d.slice(3)})?s?\\b`, 'i').test(lower) ? i : -1)).filter((i) => i >= 0);
    if (found.length) {
      frequency = 'days';
      days = found;
      for (const d of DAYS) {
        const re = new RegExp(`\\b(?:every |on |and )?${d.slice(0, 3)}(${d.slice(3)})?s?\\b,?`, 'i');
        while (t.take(re));
      }
    }
  }
  t.take(/\b(?:every|each)\s+day\b|\bdaily\b|\beveryday\b/i);
  // Time: explicit, or a part of the day ("every evening")
  const duration = parseDuration(t);
  const part = t.take(/\b(?:every|each|in the|this)?\s*(morning|afternoon|evening|night|tonight)\b/i);
  const times = parseTimes(t);
  let start = times.start;
  if (start === undefined && part) start = { morning: 7 * 60, afternoon: 14 * 60, evening: 19 * 60, night: 21 * 60, tonight: 21 * 60 }[part[1].toLowerCase()];
  t.take(/\bevery\b/i);
  // Name: what's left after removing the request words
  let name = t.rest
    .replace(/\b(please|can you|could you|for me|to my calendar|on my calendar|in my calendar|on the calendar|to track|i want to|i'd like to|help me)\b/gi, ' ')
    .replace(/\b(add|create|new|start|track(?:ing)?|build|set ?up|schedule|make|begin|plan)\b/gi, ' ')
    .replace(/\b(habits?|routines?|called|named)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:a|an|the|my|some)\s+/i, '')
    .replace(/(?:\s+(?:at|for|on|in|to|of|a|an|the|every|each|and))+$/i, '')
    .replace(/^(?:a|an|the|my|of|for|to)\s+/i, '')
    .trim();
  if (!name) return { intent: 'clarify', reply: 'What habit would you like to track?' };
  if (/^water$/i.test(name)) name = 'Drink water';
  name = cap(name).slice(0, 60);
  const habit = {
    name,
    icon: guessHabitIcon(name),
    category: guessCategory(name, ctx.categories),
    frequency,
    ...(days && { days }),
    ...(perWeek && { perWeek }),
    ...(start !== undefined && { time: fromMin(start), calendar: true }),
    duration: duration || 30,
  };
  const freqText = frequency === 'weekly' ? `${perWeek}× a week` : frequency === 'days' ? `on ${days.map((d) => DAYS[d].slice(0, 3)).join(', ')}` : frequency === 'weekdays' ? 'on weekdays' : 'daily';
  return {
    intent: 'habit_create',
    reply: `Add ${routine ? 'a routine' : 'a habit'} “${name}”, ${freqText}${habit.time ? ` at ${fmtTime(habit.time)}, on your calendar` : ''}.`,
    habit,
  };
}

// ---------- unscheduled tasks ----------
const WHEN_WORDS = /\b(today|tomorrow|tonight|this (?:morning|afternoon|evening)|next (?:week|month)|on (?:mon|tue|wed|thu|fri|sat|sun)\w*|at \d|\d\s*(?:am|pm|a\.m\.|p\.m\.)|noon|midnight)\b/i;

/**
 * "Add a task to buy groceries", "put review PR on my to-do list" become an unscheduled task.
 * Returns null when the request isn't about tasks, or names a date or time (then it is a calendar event).
 * @param {string} input
 * @param {{ categories?: {id: string, name: string}[] }} ctx
 */
export function parseTaskRequest(input, ctx) {
  const raw = String(input || '').replace(/[“”"]/g, '').replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  const lower = raw.toLowerCase();
  if (!/\b(tasks?|to-?dos?)\b/.test(lower)) return null;
  if (!/\b(add|create|new|put|make|jot|note)\b/.test(lower) && !/^(task|to-?do)\s*:/.test(lower)) return null;
  if (/\b(clear|delete|remove|done|complete|habit)\b/.test(lower)) return null;
  const t = new Text(raw);
  const duration = parseDuration(t);
  if (WHEN_WORDS.test(t.rest)) return null;
  const title = t.rest
    .replace(/\b(please|can you|could you|for me)\b/gi, ' ')
    .replace(/\b(?:on|to|in|onto)\s+(?:my\s+|the\s+)?(?:tasks?|to-?dos?)(?:\s+list)?\b/gi, ' ')
    .replace(/^\s*(?:add|create|new|put|make|jot down|jot|note)\b/i, ' ')
    .replace(/\b(?:an?\s+|the\s+|new\s+)*(?:tasks?|to-?dos?)\b\s*(?:called|named|:|to|for)?/i, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:to|for|:|-)\s+/i, '')
    .trim();
  if (!title) return { intent: 'clarify', reply: 'What’s the task?' };
  const name = cap(title).slice(0, 120);
  return {
    intent: 'task_create',
    reply: `Add the task “${name}”${duration ? ` (${duration} min)` : ''}.`,
    task: { title: name, ...(duration && { duration }), category: guessCategory(name, ctx.categories) },
  };
}
