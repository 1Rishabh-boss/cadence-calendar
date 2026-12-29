// @ts-check
// On-device natural-language parser: the fallback when Gemini or the network is unavailable.
// Produces the same action shape as the server: { intent, reply, targets, event, changes, queryRange }.
// Pure module (no DOM) so it can be unit-tested in Node.
import { addDays, addMonths, fmtDate, fmtDuration, fmtRange, fmtShortDate, fromMin, startOfWeek, toISO, toMin, weekday } from './date.js';

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WD = '(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tues|tue|weds|wed|thurs|thur|thu|fri|sat)';
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MON = '(january|february|march|april|may|june|july|august|september|sept|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)';
const NUMS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, 'forty-five': 45, ninety: 90 };
const NUM = '(\\d+(?:\\.\\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty-five|ninety)';
const AMPM = '(a\\.?m\\.?|p\\.?m\\.?)';

const wdIndex = (w) => WEEKDAYS.findIndex((d) => d.startsWith(w.slice(0, 3).toLowerCase()));
const num = (w) => {
  const k = String(w).toLowerCase();
  return k in NUMS ? NUMS[k] : parseFloat(k);
};
const WD_EXACT = new RegExp(`^${WD}$`, 'i');
const isWD = (w) => WD_EXACT.test(w);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** A string we progressively "consume" so the leftover can become the event title. */
export class Text {
  constructor(s) {
    this.orig = s;
    this.rest = ` ${s} `;
  }
  take(re) {
    const m = this.rest.match(re);
    if (m) this.rest = this.rest.slice(0, m.index) + ' ' + this.rest.slice(m.index + m[0].length);
    return m;
  }
  peek(re) {
    return this.rest.match(re);
  }
}

// ---------- times ----------
function hm(h, m, ap, { assume = true } = {}) {
  let H = Number(h);
  const M = Number(m || 0);
  if (Number.isNaN(H) || H > 24 || M > 59) return null;
  if (ap) {
    const pm = ap.toLowerCase().startsWith('p');
    if (pm && H < 12) H += 12;
    if (!pm && H === 12) H = 0;
  } else if (assume && H >= 1 && H <= 7) H += 12;
  if (H >= 24) return null;
  return H * 60 + M;
}

export function parseTimes(t) {
  // Ranges: "2-4pm", "from 10 to 11:30 am", "between 1 and 2 pm"
  let m = t.take(new RegExp(`\\b(?:from|between)?\\s*(\\d{1,2})(?::(\\d{2}))?\\s*${AMPM}?\\s*(?:-|–|to|until|till|and)\\s*(\\d{1,2})(?::(\\d{2}))?\\s*${AMPM}`, 'i'));
  if (!m) m = t.take(/\b(?:from|between)\s+(\d{1,2})(?::(\d{2}))?()\s*(?:-|–|to|until|till|and)\s*(\d{1,2})(?::(\d{2}))?()\b/i);
  if (m) {
    const end = hm(m[4], m[5], m[6]);
    let start = hm(m[1], m[2], m[3] || m[6]);
    if (start !== null && end !== null && start >= end && !m[3]) start = hm(m[1], m[2], 'am');
    if (start !== null && end !== null && end > start) return { start, end };
  }
  m = t.take(new RegExp(`\\b(?:at|@|around|by|from|for)?\\s*(\\d{1,2})(?::(\\d{2}))?\\s*${AMPM}(?=\\W)`, 'i'));
  if (m) {
    const v = hm(m[1], m[2], m[3]);
    if (v !== null) return { start: v };
  }
  m = t.take(/\b(?:at|@|around)\s+(\d{1,2})(?::(\d{2}))?\b(?!\s*(?:hours?|hrs?|h\b|minutes?|mins?|days?|weeks?|st\b|nd\b|rd\b|th\b|people|percent))/i);
  if (m) {
    const v = hm(m[1], m[2]);
    if (v !== null) return { start: v };
  }
  m = t.take(/\b(\d{1,2}):(\d{2})\b/);
  if (m) {
    const v = hm(m[1], m[2], null, { assume: Number(m[1]) <= 7 });
    if (v !== null) return { start: v };
  }
  if (t.take(/\b(?:at\s+)?(noon|midday)\b/i)) return { start: 12 * 60 };
  if (t.take(/\b(?:at\s+)?midnight\b/i)) return { start: 0 };
  const soft = t.peek(/\b(this |in the |tomorrow )?(morning|afternoon|evening|tonight|lunch(?:time)?)\b/i);
  if (soft) {
    t.take(/\b(?:this |in the )?(morning|afternoon|evening|lunch(?:time)?)\b/i);
    const map = { morning: 9 * 60, afternoon: 14 * 60, evening: 18 * 60, tonight: 19 * 60, lunch: 12 * 60, lunchtime: 12 * 60 };
    return { start: map[soft[2].toLowerCase()], soft: true };
  }
  return {};
}

export function parseDuration(t) {
  let m = t.take(new RegExp(`\\b(?:for\\s+)?${NUM}\\s*(?:and a half\\s*)?(?:hours?|hrs?|h)(\\s+and a half)?(?:\\s*(?:and\\s*)?(\\d+)\\s*(?:minutes?|mins?|m))?\\b`, 'i'));
  if (m) {
    const half = /and a half/i.test(m[0]) ? 30 : 0;
    return Math.round(num(m[1]) * 60) + half + Number(m[3] || 0);
  }
  if (t.take(/\b(?:for\s+)?half an hour\b/i)) return 30;
  // (?!a\.?\s*m\b) stops "9 AM" from reading as "a m" (one minute).
  m = t.take(new RegExp(`\\b(?:for\\s+)?(?!a\\.?\\s*m\\b)${NUM}\\s*(?:minutes?|mins?|m)\\b`, 'i'));
  if (m) return Math.round(num(m[1]));
  return null;
}

// ---------- dates ----------
function upcomingWeekday(today, wd, { includeToday = false } = {}) {
  let diff = (wd - weekday(today) + 7) % 7;
  if (diff === 0 && !includeToday) diff = 7;
  return addDays(today, diff);
}

export function parseDate(t, today) {
  let m = t.take(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (m) return { date: m[1] };
  m = t.take(new RegExp(`\\b(?:on\\s+)?(?:${WD},?\\s+)?${MON}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'i'));
  if (m) return { date: monthDay(today, m[2], m[3]) };
  m = t.take(new RegExp(`\\b(?:on\\s+)?(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MON}\\b`, 'i'));
  if (m) return { date: monthDay(today, m[2], m[1]) };
  if (t.take(/\b(?:the\s+)?day after tomorrow\b/i)) return { date: addDays(today, 2) };
  if (t.take(/\btomorrow\b/i)) return { date: addDays(today, 1) };
  if (t.take(/\b(?:today|tonight)\b/i)) return { date: today };
  m = t.take(/\bin\s+(\d+|an?|one|two|three|four|five|six|seven)\s+(days?|weeks?)\b/i);
  if (m) return { date: addDays(today, num(m[1]) * (m[2].startsWith('w') ? 7 : 1)) };
  const ws = startOfWeek(today, 1);
  if (t.take(/\b(?:the\s+)?(?:next|following)\s+week\b/i)) return { date: addDays(ws, 7), range: [addDays(ws, 7), addDays(ws, 13)], label: 'next week' };
  if (t.take(/\b(?:this|the|current)\s+week\b/i)) return { date: today, range: [today, addDays(ws, 6)], label: 'this week' };
  if (t.take(/\b(?:this|the|on the)\s+weekend\b|\bweekend\b/i)) {
    const sat = upcomingWeekday(today, 6, { includeToday: true });
    const start = weekday(today) === 0 ? today : sat;
    return { date: start, range: [start, weekday(today) === 0 ? today : addDays(sat, 1)], label: 'this weekend' };
  }
  if (t.take(/\bnext\s+month\b/i)) {
    const first = addMonths(today.slice(0, 8) + '01', 1);
    return { date: first, range: [first, addDays(addMonths(first, 1), -1)], label: 'next month' };
  }
  m = t.take(new RegExp(`\\b(?:on\\s+|this\\s+|coming\\s+|(next)\\s+)?${WD}\\b`, 'i'));
  if (m) {
    const date = upcomingWeekday(today, wdIndex(m[2]), { includeToday: false });
    return { date, weekdayOnly: true };
  }
  return {};
}

function monthDay(today, monName, day) {
  const mi = MONTHS.indexOf(monName.slice(0, 3).toLowerCase());
  const y = Number(today.slice(0, 4));
  let d = toISO(new Date(y, mi, Number(day)));
  if (d < today) d = toISO(new Date(y + 1, mi, Number(day)));
  return d;
}

// ---------- recurrence ----------
function parseRecurrence(t) {
  if (t.take(/\b(?:every|each)\s+weekdays?\b|\b(?:on\s+)?weekdays\b|\bmonday\s+(?:through|to|-)\s+friday\b/i)) return { freq: 'weekdays', interval: 1 };
  if (t.take(/\b(?:every|each)\s+(?:single\s+)?day\b|\bdaily\b/i)) return { freq: 'daily', interval: 1 };
  let m = t.take(new RegExp(`\\b(?:every|each)\\s+(other\\s+)?(${WD}s?(?:\\s*(?:,|and|&)\\s*${WD}s?)*)\\b`, 'i'));
  if (m) {
    const days = [...m[2].matchAll(new RegExp(WD, 'gi'))].map((x) => wdIndex(x[1]));
    return { freq: 'weekly', interval: m[1] ? 2 : 1, byDay: [...new Set(days)] };
  }
  m = t.take(new RegExp(`\\bon\\s+(${WD})s\\b`, 'i'));
  if (m) return { freq: 'weekly', interval: 1, byDay: [wdIndex(m[1])] };
  if (t.take(/\bevery\s+other\s+week\b|\bbi-?weekly\b|\bfortnightly\b/i)) return { freq: 'weekly', interval: 2 };
  if (t.take(/\b(?:every|each)\s+week\b|\bweekly\b/i)) return { freq: 'weekly', interval: 1 };
  if (t.take(/\b(?:every|each)\s+month\b|\bmonthly\b/i)) return { freq: 'monthly', interval: 1 };
  if (t.take(/\b(?:every|each)\s+(?:morning|evening)\b/i)) return { freq: 'daily', interval: 1 };
  return null;
}

// ---------- people, places, categories ----------
const NOT_NAMES = new Set(['the', 'my', 'a', 'an', 'team', 'everyone', 'me', 'him', 'her', 'them', 'us', 'someone', 'friends', 'family', 'client', 'clients']);
function parseInvitees(t) {
  const m = t.take(/\bwith\s+((?:[A-Z][\w'’.-]*)(?:\s+[A-Z][\w'’.-]*)?(?:\s*(?:,|and|&)\s*[A-Z][\w'’.-]*(?:\s+[A-Z][\w'’.-]*)?)*)/);
  let names = [];
  if (m) {
    names = m[1].split(/\s*(?:,|\band\b|&)\s*/).map((s) => s.trim()).filter(Boolean);
    // Drop trailing words that are dates rather than surnames ("Maya Friday").
    names = names.map((n) => n.split(/\s+/).filter((w) => !isWD(w)).join(' ')).filter(Boolean);
  } else {
    const lm = t.peek(/\bwith\s+(?:the\s+)?([a-z][\w'-]+)(?:\s+(?:and|&)\s+([a-z][\w'-]+))?/i);
    if (lm && !NOT_NAMES.has(lm[1].toLowerCase()) && !isWD(lm[1])) {
      t.take(/\bwith\s+(?:the\s+)?([a-z][\w'-]+)(?:\s+(?:and|&)\s+([a-z][\w'-]+))?/i);
      names = [lm[1], lm[2]].filter(Boolean).map(cap);
    }
  }
  return names;
}
function parseLocation(t) {
  const m = t.peek(/\b(?:at|in)\s+((?:the\s+)?[A-Z][\w'’&-]*(?:\s+(?:[A-Z0-9][\w'’&-]*|of|on|the))*)/);
  if (!m) return '';
  const first = m[1].replace(/^the\s+/, '').split(/\s+/)[0];
  if (/^(AM|PM|Noon|Midnight)$/i.test(first) || isWD(first) || new RegExp(`^${MON}$`, 'i').test(first)) return '';
  t.take(/\b(?:at|in)\s+((?:the\s+)?[A-Z][\w'’&-]*(?:\s+(?:[A-Z0-9][\w'’&-]*|of|on|the))*)/);
  return m[1].replace(/\s+(of|on|the)$/i, '').trim();
}

export function guessCategory(text, categories = []) {
  const s = text.toLowerCase();
  const custom = categories.find((c) => c.id && !['work', 'meeting', 'personal', 'study', 'health'].includes(c.id) && s.includes(c.name.toLowerCase()));
  if (custom) return custom.id;
  if (/\b(dentist|doctor|gym|workout|run|running|yoga|physio|therapy|therapist|meditat\w*|health|checkup|check-up|swim|walk|pilates|clinic)\b/.test(s)) return 'health';
  if (/\b(study|class|lecture|homework|exam|course|learn\w*|reading|read|chapter|revision|tutorial|lesson)\b/.test(s)) return 'study';
  if (/\b(meeting|meet|call|sync|standup|stand-up|1:1|one-on-one|interview|review|catch[- ]?up|demo|presentation|retro|planning|huddle)\b/.test(s)) return 'meeting';
  if (/\b(deep work|focus|coding|code|write|writing|draft|work on|build|design|research|project|deep-work)\b/.test(s)) return 'work';
  return 'personal';
}

// ---------- finding existing events ----------
const STOP = new Set(
  ('a an the my me i to at on in for of with and from by this that next our is am are be it please can could you would will up set ' +
    'move reschedule push shift cancel delete remove change postpone drop clear scrap rename update delay bring forward back later earlier ' +
    'event events appointment appt thing one today tomorrow week day pm am o clock oclock minutes minute hours hour').split(' '),
);
const GENERIC = { meeting: 'meeting', meetings: 'meeting', call: 'meeting', sync: 'meeting', class: 'study', session: null, workout: 'health', lunch: 'personal', dinner: 'personal' };

const tokens = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}:\s'-]/gu, ' ').split(/\s+/).filter(Boolean);

/** @param {string} text @param {any} ctx @param {{ date?: string, start?: number }} [opts] start is minutes after midnight */
export function findTargets(text, ctx, { date, start } = {}) {
  const words = tokens(text).filter((w) => !STOP.has(w) && w.length > 1 && !isWD(w) && !/^\d/.test(w));
  const nowMin = ctx.nowMin ?? 0;
  let cands = ctx.events.filter((o) => o.date > ctx.today || (o.date === ctx.today && toMin(o.end) > nowMin));
  if (date) cands = ctx.events.filter((o) => o.date === date);
  if (start !== undefined) cands = cands.filter((o) => toMin(o.start) === start);

  const scored = cands
    .map((o) => {
      const title = tokens(o.title);
      const extra = tokens(`${o.location || ''} ${(o.invitees || []).join(' ')}`);
      let score = 0;
      for (const w of words) {
        if (GENERIC[w] !== undefined) {
          if (title.includes(w) || title.includes(w.replace(/s$/, ''))) score += 2;
          else if (GENERIC[w] && o.category === GENERIC[w]) score += 1;
          continue;
        }
        if (title.includes(w)) score += 3;
        else if (w.length >= 4 && title.some((x) => x.startsWith(w.slice(0, 4)) || w.startsWith(x) && x.length >= 4)) score += 2;
        else if (extra.includes(w)) score += 2;
      }
      if (!words.length && (date || start !== undefined)) score = 1;
      return { o, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.o.date.localeCompare(b.o.date) || a.o.start.localeCompare(b.o.start));
  if (!scored.length) return { matches: [] };
  const best = scored[0].score;
  const top = scored.filter((x) => x.score === best).map((x) => x.o);
  // Several occurrences of the same series: the soonest one is meant.
  const distinct = [...new Map(top.map((o) => [o.id, o])).values()];
  return { matches: distinct, best: top[0] };
}

const describe = (o) => `“${o.title}” (${fmtShortDate(o.date)}, ${fmtRange(o.start, o.end)})`;

// ---------- main entry ----------
export function parseRequest(input, ctx) {
  const raw = String(input || '').replace(/[“”"]/g, '').replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  const lower = raw.toLowerCase();
  if (!raw) return { intent: 'clarify', reply: 'What would you like to do?' };

  let intent;
  if (/^(what|what's|whats|when|where|show|list|do i|am i|how (busy|many|much)|is there|are there|any|tell me|give me|which|is my)\b/.test(lower) && !/^(what if|when can you) /.test(lower)) intent = 'query';
  else if (/\b(cancel|delete|remove|clear|drop|scrap|call off)\b/.test(lower)) intent = 'delete';
  else if (/\b(move|reschedule|push|shift|postpone|bring forward|delay|change|rename|prepone)\b/.test(lower)) intent = 'move';
  else if (/\b(schedule|add|create|book|block|set up|setup|plan|put|arrange|new|make|remind me|organi[sz]e)\b/.test(lower)) intent = 'create';
  else intent = 'maybe-create';

  if (intent === 'query') return parseQuery(raw, ctx);
  if (intent === 'delete') return parseDelete(raw, ctx);
  if (intent === 'move') return parseMove(raw, ctx);
  return parseCreate(raw, ctx, intent === 'maybe-create');
}

function parseQuery(raw, ctx) {
  const t = new Text(raw);
  const d = parseDate(t, ctx.today);
  let from;
  let to;
  let label;
  if (d.range) [from, to, label] = [...d.range, d.label];
  else if (d.date) [from, to, label] = [d.date, d.date, d.date === ctx.today ? 'today' : d.date === addDays(ctx.today, 1) ? 'tomorrow' : `on ${fmtShortDate(d.date)}`];
  else if (/\bnext\b/i.test(raw)) {
    const nxt = ctx.events.find((o) => o.date > ctx.today || (o.date === ctx.today && toMin(o.start) > (ctx.nowMin ?? 0)));
    if (!nxt) return { intent: 'query', reply: 'Nothing coming up in the next few weeks.' };
    return { intent: 'query', reply: `Next up: ${describe(nxt)}.`, queryRange: { from: nxt.date, to: nxt.date } };
  } else [from, to, label] = [ctx.today, addDays(ctx.today, 6), 'over the next 7 days'];

  const list = ctx.events.filter((o) => o.date >= from && o.date <= to);
  if (!list.length) return { intent: 'query', reply: `You have nothing scheduled ${label}. Enjoy the free time.`, queryRange: { from, to } };
  const mins = list.reduce((a, o) => a + toMin(o.end) - toMin(o.start), 0);
  const perDay = {};
  list.forEach((o) => (perDay[o.date] = (perDay[o.date] || 0) + 1));
  const busiest = Object.entries(perDay).sort((a, b) => b[1] - a[1])[0];
  const multi = from !== to;
  return {
    intent: 'query',
    reply: `You have ${list.length} event${list.length === 1 ? '' : 's'} ${label} (${fmtDuration(mins)} booked)${multi ? `, busiest on ${fmtDate(busiest[0], { weekday: 'long' })}` : ''}.`,
    queryRange: { from, to },
  };
}

// "clear everything on screen", "delete all my events", "cancel all meetings tomorrow", "clear my week"
const BULK_RE = /\b(everything|all (?:of )?(?:my |the |these |those |of my )?(?:events?|tasks?|items?|things|appointments?|meetings|entries|plans|stuff)|every (?:event|task|item|thing|appointment|meeting|entry)|(?:whole|entire) (?:calendar|schedule|week|day)|clear (?:out )?(?:my |the |this )?(?:calendar|schedule|week|day|screen|today|tomorrow))\b/i;
const SCREEN_RE = /\b(on (?:the |my )?screen|i(?:'m| am) seeing|i see|i can see|visible|showing|in (?:this |the )?view|this view)\b/i;
/** @type {Array<[RegExp, string]>} */
const CAT_WORDS = [
  [/\bmeetings?\b/i, 'meeting'],
  [/\b(deep work|focus|work)\b/i, 'work'],
  [/\bpersonal\b/i, 'personal'],
  [/\b(study|studying|classes|lectures?)\b/i, 'study'],
  [/\b(health|workouts?|exercise|gym)\b/i, 'health'],
];

function parseBulkDelete(raw, ctx) {
  const screen = SCREEN_RE.test(raw);
  if (!screen && !BULK_RE.test(raw)) return null;
  const t = new Text(raw);
  const d = parseDate(t, ctx.today);
  const catHit = CAT_WORDS.find(([re]) => re.test(raw));
  const category = catHit && ctx.categories.some((c) => c.id === catHit[1]) ? catHit[1] : undefined;
  const catName = category ? ` ${ctx.categories.find((c) => c.id === category).name}` : '';
  let from;
  let to;
  if (d.range) [from, to] = d.range;
  else if (d.date) [from, to] = [d.date, d.date];
  else if (/\btoday\b/i.test(raw)) [from, to] = [ctx.today, ctx.today];
  else if (screen || /\b(week|day|screen|view)\b/i.test(raw) || !ctx.visible) {
    if (/\bweek\b/i.test(raw) && !screen) {
      from = startOfWeek(ctx.today, 1);
      to = addDays(from, 6);
    } else if (ctx.visible) [from, to] = [ctx.visible.from, ctx.visible.to];
  }
  if (!from) {
    return { intent: 'delete', reply: `Delete every${catName} event on your calendar.`, bulkDelete: { scope: 'all', ...(category && { category }) } };
  }
  const span = from === to ? fmtShortDate(from) : `${fmtShortDate(from)} – ${fmtShortDate(to)}`;
  return { intent: 'delete', reply: `Delete every${catName} event on ${span}.`, bulkDelete: { scope: 'range', from, to, ...(category && { category }) } };
}

function parseDelete(raw, ctx) {
  const bulk = parseBulkDelete(raw, ctx);
  if (bulk) return bulk;
  const t = new Text(raw);
  const d = parseDate(t, ctx.today);
  const tm = parseTimes(t);
  const all = /\b(all|every|series|recurring)\b/i.test(raw);
  const { matches, best } = findTargets(t.rest, ctx, { date: d.date && !d.range ? d.date : undefined, start: tm.soft ? undefined : tm.start });
  if (!matches.length) return { intent: 'clarify', reply: "I couldn't find that event. Which one should I cancel?" };
  if (matches.length > 1 && !sameTitle(matches)) return ambiguous(matches, 'cancel');
  return {
    intent: 'delete',
    reply: `Cancel ${describe(best)}${best.recurring ? (all ? ' and every other occurrence' : ' (this occurrence only)') : ''}.`,
    targets: [{ id: best.id, occurrenceDate: best.date, scope: all ? 'series' : 'occurrence' }],
  };
}

const sameTitle = (list) => new Set(list.map((o) => o.title.toLowerCase())).size === 1;
const ambiguous = (list, verb) => ({
  intent: 'clarify',
  reply: `Which one should I ${verb}: ${list.slice(0, 3).map(describe).join(', or ')}?`,
});

function parseMove(raw, ctx) {
  // Rename: "rename X to Y"
  const rn = raw.match(/\b(?:rename|retitle)\s+(.+?)\s+(?:to|as)\s+(.+)$/i);
  if (rn) {
    const { matches, best } = findTargets(rn[1], ctx);
    if (!matches.length) return { intent: 'clarify', reply: "I couldn't find that event. Which one should I rename?" };
    if (matches.length > 1 && !sameTitle(matches)) return ambiguous(matches, 'rename');
    const title = rn[2].trim();
    return { intent: 'update', reply: `Rename ${describe(best)} to “${title}”.`, targets: [{ id: best.id, occurrenceDate: best.date, scope: 'series' }], changes: { title } };
  }

  // Split into "what" and "where to": the last " to " / " until " starts the destination.
  const split = raw.match(/^(.*)\b(?:to|until|till|for|on)\b\s+(.*)$/i);
  let src = raw;
  let dest = '';
  if (split && /\d|tomorrow|today|tonight|week|month|noon|morning|afternoon|evening|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\b(mon|tue|wed|thu|fri|sat|sun)\b|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec/i.test(split[2])) {
    [src, dest] = [split[1], split[2]];
  }
  const st = new Text(src);
  const sd = parseDate(st, ctx.today);
  const stime = parseTimes(st);
  const all = /\b(all|every|series)\b/i.test(src);

  const { matches, best } = findTargets(st.rest, ctx, { date: sd.date && !sd.range ? sd.date : undefined, start: stime.soft ? undefined : stime.start });
  if (!matches.length) return { intent: 'clarify', reply: "I couldn't find that event. Which one should I move?" };
  if (matches.length > 1 && !sameTitle(matches)) return ambiguous(matches, 'move');

  const changes = {};
  const dur = toMin(best.end) - toMin(best.start);
  // Relative shifts: "push standup 30 minutes later", "postpone dentist by a day"
  const rel = raw.match(new RegExp(`\\b(?:by\\s+)?${NUM}\\s*(minutes?|mins?|hours?|hrs?|days?|weeks?)\\s*(later|earlier|back|forward|ahead)?\\b`, 'i'));
  if (!dest && rel && (rel[3] || /postpone|push|delay|by\s/i.test(raw))) {
    const n = num(rel[1]);
    const sign = /earlier|forward|ahead|bring/i.test(rel[3] || raw) && !/back|later|postpone|delay/i.test(rel[3] || '') ? -1 : 1;
    const unit = rel[2].toLowerCase();
    if (unit.startsWith('d') || unit.startsWith('w')) changes.date = addDays(best.date, sign * n * (unit.startsWith('w') ? 7 : 1));
    else {
      const s = toMin(best.start) + sign * Math.round(n * (unit.startsWith('h') ? 60 : 1));
      if (s < 0 || s + dur > 1439) return { intent: 'clarify', reply: 'That would move it past midnight. What time works instead?' };
      changes.start = fromMin(s);
      changes.end = fromMin(s + dur);
    }
  } else if (dest) {
    const dt = new Text(dest);
    const dd = parseDate(dt, ctx.today);
    const dtime = parseTimes(dt);
    const ddur = parseDuration(dt);
    if (dd.range && dd.label === 'next week') changes.date = addDays(best.date, 7);
    else if (dd.date) changes.date = dd.date;
    if (dtime.start !== undefined) {
      const len = dtime.end !== undefined ? dtime.end - dtime.start : ddur || dur;
      changes.start = fromMin(dtime.start);
      changes.end = fromMin(Math.min(dtime.start + len, 1439));
    }
  }
  if (!changes.date && !changes.start) return { intent: 'clarify', reply: `When should I move ${describe(best)} to?` };

  const nd = changes.date || best.date;
  const ns = changes.start || best.start;
  const ne = changes.end || best.end;
  return {
    intent: 'move',
    reply: `Move ${describe(best)} to ${fmtShortDate(nd)}, ${fmtRange(ns, ne)}.`,
    targets: [{ id: best.id, occurrenceDate: best.date, scope: all ? 'series' : 'occurrence' }],
    changes,
  };
}

function parseCreate(raw, ctx, tentative) {
  const t = new Text(raw);
  const recurrence = parseRecurrence(t);
  const duration = parseDuration(t);
  const times = parseTimes(t);
  const d = parseDate(t, ctx.today);
  const invitees = parseInvitees(t);
  const location = parseLocation(t);

  if (tentative && times.start === undefined && !d.date && !recurrence) {
    return {
      intent: 'clarify',
      reply: 'I can create, move, cancel or look up events. Try “Schedule lunch with Sam tomorrow at noon”.',
    };
  }

  const nowMin = ctx.nowMin ?? 0;
  let start = times.start;
  const len = times.end !== undefined && start !== undefined ? times.end - start : duration || 60;
  let date = d.date;
  if (!date) {
    if (recurrence?.freq === 'weekdays') {
      date = ctx.today;
      while ([0, 6].includes(weekday(date)) || (date === ctx.today && start !== undefined && start <= nowMin)) date = addDays(date, 1);
    } else if (recurrence?.freq === 'weekly' && recurrence.byDay?.length) {
      date = ctx.today;
      for (let i = 0; i < 8 && (!recurrence.byDay.includes(weekday(date)) || (date === ctx.today && start !== undefined && start <= nowMin)); i++) date = addDays(date, 1);
    } else if (start !== undefined && start <= nowMin) date = addDays(ctx.today, 1);
    else date = ctx.today;
  }
  if (start === undefined) start = date === ctx.today ? Math.min(Math.ceil((nowMin + 1) / 60) * 60, 22 * 60) : 9 * 60;
  const end = Math.min(start + len, 1439);

  // Title: what's left after removing everything we understood.
  let title = t.rest
    .replace(/\b(please|can you|could you|would you|for me|on my calendar|to my calendar|in my calendar|on the calendar)\b/gi, ' ')
    .replace(/^\s*(?:schedule|add|create|book|block(?:\s+out)?|set\s*up|setup|plan|put|arrange|make|organi[sz]e|remind me (?:to|about)|new)\b/i, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:a|an|the|my|some|time)\s+/i, '')
    .replace(/^(?:of|for)\s+/i, '')
    .replace(/(?:\s+(?:on|at|for|from|in|with|to|and|of|the|starting|every|next))+$/i, '')
    .replace(/^(?:time\s+)?(?:for|of)\s+/i, '')
    .trim();
  const category = guessCategory(`${title} ${raw}`, ctx.categories);
  if (!title || /^(meeting|call|sync|catch[- ]?up|event|appointment)$/i.test(title)) {
    const base = title ? cap(title.toLowerCase()) : category === 'meeting' ? 'Meeting' : category === 'work' ? 'Focus time' : 'New event';
    title = invitees.length ? `${base} with ${invitees.join(' & ')}` : base;
  } else title = cap(title);

  const event = { title, date, start: fromMin(start), end: fromMin(end), category, reminderMinutes: 10 };
  if (invitees.length) event.invitees = invitees;
  if (location) event.location = location;
  if (recurrence) event.recurrence = recurrence;

  return {
    intent: 'create',
    reply: `Create “${title}” on ${fmtShortDate(date)}, ${fmtRange(event.start, event.end)}${recurrence ? `, repeating ${recurrence.freq === 'weekdays' ? 'every weekday' : recurrence.freq}` : ''}.`,
    event,
    // What was actually understood (vs. defaulted), for the fast path's confidence check.
    meta: { time: times.start !== undefined, date: Boolean(d.date) || Boolean(recurrence) },
  };
}
