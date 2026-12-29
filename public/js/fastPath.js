// @ts-check
// Decides how to handle an assistant request, fastest first:
//   'local' — the on-device parser understood it with confidence: no network call at all.
//   'task'  — a new event, task or habit the parser wasn't sure about: the small, fast Gemini call.
//   'full'  — anything that needs the calendar or habit data (move, delete, questions, check-offs,
//             follow-ups, references to other events): the full Gemini call, as before.
// Pure module (no DOM) so it can be unit-tested in Node.
import { parseRequest } from './parser.js';
import { parseHabitRequest, parseTaskRequest } from './habitParser.js';

const CREATE_INTENTS = new Set(['create', 'task_create', 'habit_create']);
// Wording the local parser may misread: vague times, conditions, ranges.
const VAGUE = /\b(sometime|someday|around|about|maybe|or|either|until|till|between|ish|soon|later|whenever|weekend|fortnight|biweekly|every other|except|unless|if|in \d+|next (?:week|month))\b/i;
const PART_OF_DAY = /\b(morning|afternoon|evening|night|tonight|noon|midnight)\b/i;
// Refers to something else on the calendar or in the conversation: needs the full context.
const REFERENCES = /\b(after|before|instead|same time|it|that|them|this one|again|my (?:meeting|appointment|event|call|class|session|lunch|dinner)|free|slot|gap|between my)\b/i;
// Left-over words in a title mean the parser didn't consume everything it should have.
const LEFTOVER = /\b(at|on|for|from|to|by|in|every|next|this|am|pm|and|then|also|o'?clock)\b|\d/i;
const words = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;

/**
 * @param {string} text
 * @param {any} ctx the same context the on-device parser uses
 * @param {{ followUp?: boolean }} [opts] followUp: there is an earlier exchange this might refer to
 * @returns {{ kind: 'local' | 'task' | 'full' | 'plan', action: any, deep?: boolean }}
 */
export function classifyRequest(text, ctx, { followUp = false } = {}) {
  const raw = String(text || '').trim();
  if (looksLikePlan(raw)) return { kind: 'plan', action: null };
  // Advice, reviews and "remember that I…": the full call, on the stronger model with more thinking.
  if (looksLikeAdvice(raw)) return { kind: 'full', action: null, deep: true };
  // "…for my books goal": a goal-linked task. The small call knows the goal names; the local reading is the fallback.
  if (ctx?.goals?.length && GOAL_PHRASE.test(raw)) return { kind: 'task', action: localGoalTask(raw, ctx) };
  const action = parseTaskRequest(raw, ctx) || parseHabitRequest(raw, ctx) || parseRequest(raw, ctx);
  if (!raw || !action || !CREATE_INTENTS.has(action.intent)) return { kind: 'full', action };
  if (REFERENCES.test(raw) || (followUp && /\b(it|that|instead|too|also)\b/i.test(raw))) return { kind: 'full', action };
  return { kind: isConfident(action, raw) ? 'local' : 'task', action };
}

const GOAL_PHRASE = /\s*\b(?:for|towards?|on)\s+(?:my\s+|the\s+)?([\w' -]{1,40}?)\s+goal\b/i;
const STOP = new Set(['the', 'and', 'for', 'my', 'goal', 'a', 'an', 'to', 'of', 'in', 'per', 'year']);
const stem = (w) => w.toLowerCase().replace(/(ing|es|s)$/, '').replace(/([b-df-hj-np-tv-z])\1$/, '$1'); // running → run
const keywords = (s) => (String(s).toLowerCase().match(/[a-z]{3,}/g) || []).filter((w) => !STOP.has(w)).map(stem);

/** The goal a request refers to: the most title words in common (e.g. "books goal" → "Read 24 books"). */
export function matchGoal(raw, goals = []) {
  const named = raw.match(GOAL_PHRASE)?.[1] || raw;
  const want = new Set(keywords(named));
  let best = null;
  let score = 0;
  for (const g of goals) {
    const s = keywords(`${g.title} ${g.unit || ''}`).filter((w) => want.has(w)).length;
    if (s > score) [best, score] = [g, s];
  }
  return best || (goals.length === 1 ? goals[0] : null);
}

/**
 * On-device reading of a goal-linked task ("add 30 min reading for my books goal tomorrow"):
 * the goal by name, the rest by the normal parser. Null when no goal matches.
 */
export function localGoalTask(raw, ctx) {
  const goal = matchGoal(raw, ctx.goals || []);
  if (!goal) return null;
  const rest = raw.replace(GOAL_PHRASE, '').replace(/\s{2,}/g, ' ').trim();
  const parsed = parseRequest(rest, ctx);
  const ev = parsed?.intent === 'create' ? parsed.event : null;
  const title = (ev?.title || rest.replace(/^(?:please\s+)?(?:add|schedule|put|plan|create|log)\s+(?:a\s+|an\s+)?/i, ''))
    .replace(/\b(?:today|tomorrow|tonight)\b/gi, '')
    .trim();
  /** @type {Record<string, any>} */
  const goalTask = {
    goalId: goal.id,
    title: (title.charAt(0).toUpperCase() + title.slice(1)).slice(0, 120) || 'Goal task',
    date: ev?.date || ctx.today,
    ...(ev && parsed.meta?.time && { start: ev.start, end: ev.end }),
  };
  // An amount in the goal's unit ("30 pages" for a pages goal, "5 km" for a km goal).
  const unit = String(goal.unit || '').toLowerCase();
  if (goal.type !== 'milestone' && unit) {
    const m = raw.match(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*${stem(unit).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i'));
    if (m) goalTask.value = Number(m[1]);
  }
  return { intent: 'goal_task_create', reply: `Add “${goalTask.title}” for your goal “${goal.title}”.`, goalTask };
}

const TIME_RANGE = /\b\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*(?:–|—|-|to)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b/gi;
/**
 * A written schedule with several blocks ("plan my week… 7:00–2:00 Classes…"): handled in one
 * planning call that adds every block at once, instead of one event per message.
 */
export function looksLikePlan(raw) {
  const ranges = (raw.match(TIME_RANGE) || []).length;
  if (ranges >= 4) return true;
  return ranges >= 2 && /\b(plan|schedule|timetable|routine)\b.*\b(week|days|daily|every day|mon(day)?\s*(?:–|-|to)\s*(fri|sun))/i.test(raw);
}

// Questions that want judgement rather than one calendar change.
const ADVICE = new RegExp(
  [
    String.raw`^(?:please\s+)?remember\s+(?:that\s+)?(?:i\b|i'm|my\b|we\b)`,
    String.raw`^(?:please\s+)?forget\s+(?:that|about)\b`,
    String.raw`\b(?:should i|what should|how (?:can|do|should) i|how am i doing|am i\s+(?:on track|behind|over|doing|too)|help me (?:plan|figure|decide|achieve|prioriti[sz]e|balance|focus)|any (?:advice|tips|suggestions)|advice|suggest|recommend|prioriti[sz]e|overload|over-?booked|too busy|burn(?:ing)? out|neglect|achieve|break (?:it|this|that|my [\w ]+) (?:down|into)|step[- ]by[- ]step|review my|how's my|how is my (?:week|month|year|progress)|what(?:'s| is) (?:the best|a good) (?:time|way)|when (?:should|can) i|find (?:me )?time|where can i fit|fit in|motivat)`,
  ].join('|'),
  'i',
);
export const looksLikeAdvice = (raw) => ADVICE.test(String(raw || ''));

/** Only simple, fully understood commands skip Gemini. */
export function isConfident(action, raw) {
  if (words(raw) > 12 || VAGUE.test(raw)) return false;
  if (action.intent === 'task_create') {
    const t = action.task?.title || '';
    return words(t) >= 1 && words(t) <= 8;
  }
  if (action.intent === 'habit_create') {
    const n = action.habit?.name || '';
    return /\b(habit|routine)\b/i.test(raw) && words(n) >= 1 && words(n) <= 4 && !LEFTOVER.test(n);
  }
  if (action.intent === 'create') {
    const e = action.event || {};
    if (!action.meta?.time || !action.meta?.date) return false;
    if (PART_OF_DAY.test(raw) || /\b(habit|routine|task|to-?do)\b/i.test(raw)) return false;
    return words(e.title) >= 1 && words(e.title) <= 5 && !LEFTOVER.test(e.title) && !/^(new event|meeting|focus time)$/i.test(e.title);
  }
  return false;
}
