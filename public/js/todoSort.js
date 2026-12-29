// @ts-check
// Todos: the sorting rules, kept pure (no DOM) so they can be unit-tested in Node.
//   parseTodo   — plain words → { title, due, goalId, zone } (goal and zone matched automatically)
//   horizonOf   — which view a todo shows in: overdue, today, tomorrow, week, month, quarter, year, later, nodate
//   weeklyReview — the Sunday roll-forward and per-goal progress lines
import { Text, parseDate } from './parser.js';
import { addDays, addMonths, startOfWeek, weekday } from './date.js';

export const ZONES = ['study', 'zones', 'wants'];
export const ZONE_INFO = {
  study: { label: 'Study', hint: 'learning, reading, courses, practice, research' },
  zones: { label: 'Zones', hint: 'focus blocks, routines, health, deep work, admin' },
  wants: { label: 'Wants', hint: 'hobbies, fun, personal wishes, nice-to-haves' },
};
const ZONE_WORDS = {
  study: /\b(learn\w*|read\w*|book|books|novel|course\w*|class(?:es)?|lecture\w*|lesson\w*|chapter\w*|stud(?:y|ying|ies)|practi[cs]e\w*|research\w*|tutorial\w*|exam\w*|test prep|homework|assignment\w*|revis\w*|notes?|syllabus|language|vocab\w*|duolingo|leetcode|paper|thesis|kaggle|certificat\w*)\b/i,
  zones: /\b(focus|deep work|routine\w*|habit\w*|gym|workout\w*|exercis\w*|run|running|walk|yoga|meditat\w*|sleep|health\w*|doctor|dentist|physio|therapy|checkup|medic\w*|diet|meal prep|admin|email\w*|inbox|pay|bill\w*|tax(?:es)?|invoice\w*|bank|renew\w*|passport|insurance|budget\w*|clean\w*|laundry|groceries|errand\w*|appointment\w*|plan(?:ning)?|review|organi[sz]e\w*|declutter\w*|fix|repair)\b/i,
  wants: /\b(hobb\w*|fun|flight\w*|movie\w*|film\w*|series|netflix|game\w*|gaming|play\w*|trip|travel\w*|vacation|holiday|concert\w*|party|parties|friends?|hang ?out|date night|photo\w*|paint\w*|draw\w*|guitar|piano|music|sing\w*|danc\w*|cook\w*|bake|baking|garden\w*|wish\w*|want|treat|shopping|buy|craft\w*|camping|hike|hiking|museum|festival)\b/i,
};

/** Pick the zone with the most keyword hits; no hit → "zones", flagged as a guess so the app shows the choice. */
export function guessZone(text) {
  const s = verbBook(text);
  let best = null;
  let score = 0;
  for (const z of ZONES) {
    const n = (s.match(new RegExp(ZONE_WORDS[z].source, 'gi')) || []).length;
    if (n > score) [best, score] = [z, n];
  }
  return best ? { zone: best, guessed: false } : { zone: 'zones', guessed: true };
}

// ---------- goal matching ----------
const STOP = new Set(['the', 'and', 'for', 'with', 'my', 'your', 'goal', 'goals', 'a', 'an', 'to', 'of', 'in', 'on', 'at', 'by', 'per', 'year', 'this', 'that', 'get', 'more', 'less', 'some', 'finish', 'start', 'do', 'make', 'go', 'have', 'need', 'want', 'every', 'day', 'week', 'month', 'times']);
const stem = (w) => w.toLowerCase().replace(/(ing|es|s)$/, '').replace(/([b-df-hj-np-tv-z])\1$/, '$1');
// Words that mean the same goal even when the todo doesn't repeat the goal's words.
const SYNONYMS = [
  ['fit', 'fitness', 'gym', 'workout', 'exercise', 'run', 'marathon', 'weight', 'health', 'healthy', 'strength', 'cardio', 'yoga', 'swim'],
  ['read', 'book', 'novel', 'reading', 'chapter', 'library', 'kindle'],
  ['learn', 'study', 'course', 'class', 'lesson', 'skill', 'practice', 'tutorial', 'lecture', 'exam'],
  ['money', 'save', 'saving', 'budget', 'invest', 'investing', 'finance', 'debt', 'income', 'salary', 'tax'],
  ['code', 'coding', 'program', 'programming', 'python', 'javascript', 'developer', 'software', 'app', 'leetcode'],
  ['career', 'job', 'work', 'promotion', 'resume', 'interview', 'portfolio', 'linkedin'],
  ['travel', 'trip', 'vacation', 'visit', 'abroad', 'flight'],
  ['mind', 'meditate', 'meditation', 'calm', 'stress', 'journal', 'therapy', 'sleep'],
  ['language', 'spanish', 'french', 'german', 'japanese', 'english', 'hindi', 'vocab', 'duolingo'],
  ['music', 'guitar', 'piano', 'song', 'sing', 'instrument'],
  ['write', 'writing', 'blog', 'article', 'essay', 'post'],
  ['family', 'friend', 'friends', 'relationship', 'parents', 'kids'],
];
const SYN = new Map();
SYNONYMS.forEach((group, i) => group.forEach((w) => SYN.set(stem(w), i)));
// "Book flights", "book a table": book as a verb is about reserving, not reading.
const verbBook = (s) => String(s || '').replace(/^\s*book\b|\b(?:to|and|then)\s+book\b/gi, ' reserve');
function terms(s) {
  const out = new Set();
  for (const w of verbBook(s).toLowerCase().match(/[a-z]{3,}/g) || []) {
    if (STOP.has(w)) continue;
    const st = stem(w);
    out.add(st);
    if (SYN.has(st)) out.add(`#${SYN.get(st)}`);
  }
  return out;
}

/**
 * The goal a todo belongs to: the most words (or synonym groups) in common with the goal's title,
 * reason and unit. Null when nothing matches: the todo is "unaligned".
 * @param {string} text
 * @param {{id: string, title: string, description?: string, unit?: string}[]} goals
 */
export function matchGoal(text, goals) {
  const want = terms(text);
  let best = null;
  let score = 0;
  for (const g of goals) {
    const titleHits = [...terms(`${g.title} ${g.unit || ''}`)].filter((w) => want.has(w)).length;
    const descHits = [...terms(g.description || '')].filter((w) => want.has(w)).length;
    const s = titleHits * 2 + descHits; // the goal's own name counts more than its "why"
    if (s > score) [best, score] = [g, s];
  }
  return best;
}

// ---------- plain words → todo ----------
const LEAD = /^\s*(?:(?:please\s+)?(?:add|create|put|new)\s+(?:a\s+|an\s+)?(?:todo|to-do|task)\s*(?::|to|-)?\s*|todo\s*:\s*|(?:i\s+)?(?:need|have|want)\s+to\s+|remind me to\s+|(?:i\s+)?should\s+)/i;

/** "By Friday", "end of month", "this year": a due date from the words, consumed from t. */
function dueFrom(t, today) {
  if (t.take(/\b(?:by\s+|before\s+)?(?:the\s+)?end of (?:the\s+)?week\b/i)) return addDays(startOfWeek(today, 1), 6);
  if (t.take(/\b(?:by\s+|before\s+)?(?:the\s+)?end of (?:the\s+|this\s+)?month\b|\bthis month\b/i)) return addDays(addMonths(today.slice(0, 8) + '01', 1), -1);
  if (t.take(/\b(?:by\s+|before\s+)?(?:the\s+)?end of (?:the\s+|this\s+)?quarter\b|\bthis quarter\b/i)) {
    const m = Number(today.slice(5, 7));
    const q = Math.ceil(m / 3) * 3;
    return addDays(addMonths(`${today.slice(0, 5)}${String(q).padStart(2, '0')}-01`, 1), -1);
  }
  if (t.take(/\b(?:by\s+|before\s+)?(?:the\s+)?end of (?:the\s+|this\s+)?year\b|\bthis year\b/i)) return `${today.slice(0, 4)}-12-31`;
  const m = t.take(/\bin\s+(\d+|a|an|one|two|three|four|five|six)\s+months?\b/i);
  if (m) {
    const n = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 }[m[1].toLowerCase()] ?? Number(m[1]);
    return addMonths(today, n);
  }
  const d = parseDate(t, today);
  // "next week" / "this weekend" give a range: the todo is due by its last day.
  if (d.range) return d.range[1];
  return d.date || null;
}

/**
 * @param {string} raw the user's words
 * @param {{ today: string, goals: {id: string, title: string, description?: string, unit?: string}[] }} ctx
 */
export function parseTodo(raw, { today, goals }) {
  const text = String(raw || '').trim();
  const t = new Text(text.replace(LEAD, ''));
  const due = dueFrom(t, today);
  let title = t.rest
    .replace(/\b(?:by|before|due|on|until|till)\s*$/i, '')
    .replace(/\s+(?:by|before|due|on)\s*(?=[,.;]|$)/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,.;:-]+|[\s,.;:-]+$/g, '')
    .trim();
  if (!title) title = text;
  title = title.charAt(0).toUpperCase() + title.slice(1);
  const goal = matchGoal(title, goals);
  const { zone, guessed } = guessZone(title);
  return { title: title.slice(0, 140), due, goalId: goal?.id || null, zone, zoneGuessed: guessed };
}

// ---------- horizons ----------
export const HORIZONS = ['overdue', 'today', 'tomorrow', 'week', 'month', 'quarter', 'year', 'later', 'nodate'];
/**
 * Where a todo shows: today/tomorrow (and anything overdue) in Day, the rest of this week in Week,
 * and later dates in Year under Month, Quarter, Year or Later.
 */
export function horizonOf(due, today, weekStart = 1) {
  if (!due) return 'nodate';
  if (due < today) return 'overdue';
  if (due === today) return 'today';
  if (due === addDays(today, 1)) return 'tomorrow';
  const weekEnd = addDays(startOfWeek(today, weekStart), 6);
  if (due <= weekEnd) return 'week';
  if (due.slice(0, 7) === today.slice(0, 7)) return 'month';
  const q = (iso) => `${iso.slice(0, 4)}-${Math.ceil(Number(iso.slice(5, 7)) / 3)}`;
  if (q(due) === q(today)) return 'quarter';
  if (due.slice(0, 4) === today.slice(0, 4)) return 'year';
  return 'later';
}

// ---------- the Sunday review ----------
/** The Sunday a review belongs to: today if it is Sunday, else the last Sunday. */
export const reviewSunday = (today) => addDays(today, -weekday(today));

/**
 * Work out the review for the latest Sunday: overdue open todos move to the coming Monday (or today, if
 * the review runs late), and each goal gets an "X of Y done" line. Pure: the caller saves the result.
 * @param {{ todos: any[], goals: {id: string, title: string}[], today: string }} p
 */
export function weeklyReview({ todos, goals, today }) {
  const sunday = reviewSunday(today);
  const newDue = addDays(sunday, 1) > today ? addDays(sunday, 1) : today;
  const rolled = todos
    .filter((t) => !t.done && t.due && t.due < today)
    .map((t) => ({ id: t.id, title: t.title, from: t.due, to: newDue }));
  const progress = goals.map((g) => {
    const mine = todos.filter((t) => t.goalId === g.id && !t.dropped);
    return { goalId: g.id, goal: g.title, done: mine.filter((t) => t.done).length, total: mine.length };
  });
  return { id: `tr_${sunday}`, week: sunday, rolled, progress };
}
