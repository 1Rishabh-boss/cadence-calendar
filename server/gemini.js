// @ts-check
// Server-side Gemini integration. The API key only ever lives here (process.env).

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export const INTENTS = ['create', 'update', 'move', 'delete', 'query', 'clarify', 'unsupported', 'habit_check', 'habit_create', 'habit_update', 'habit_delete', 'task_create', 'advise'];
// Kept in step with HABIT_ICONS in public/js/store.js.
const HABIT_ICONS = ['sparkles', 'droplet', 'book', 'dumbbell', 'run', 'lotus', 'moon', 'sun', 'brain', 'edit', 'code', 'music', 'pill', 'leaf', 'heart', 'phone-off'];
const HABIT_FREQS = ['daily', 'weekdays', 'days', 'weekly'];
const HABIT_VIEWS = ['day', 'week', 'month', 'quarter', 'year'];
const FREQS = ['none', 'daily', 'weekdays', 'weekly', 'monthly'];
const PRIORITIES = ['low', 'medium', 'high'];
const AUDIO_TYPES = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/aac', 'audio/flac'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export class AssistantError extends Error {
  constructor(code, message, status = 500) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

// ---------- model settings for the fast task-parsing call ----------
// Change TASK_MODEL (or set GEMINI_TASK_MODEL in .env) to try another model, e.g. 'gemini-3.1-flash-lite'.
export const DEFAULT_TASK_MODEL = 'gemini-3.5-flash';
// MINIMAL thinking: task parsing is a simple extraction, and the default (MEDIUM) adds seconds.
export const TASK_THINKING_LEVEL = 'MINIMAL';
// Per-attempt timeout for the task call; short so an overloaded model fails over quickly.
const TASK_TIMEOUT_MS = 8000;
// Week planning (mode "plan") writes 100+ blocks in one answer, so it gets longer and a little more thinking.
export const PLAN_THINKING_LEVEL = 'LOW';
const PLAN_TIMEOUT_MS = 100000;
// Advice and planning questions ("am I overloaded next week?") go to a stronger model with more thinking.
// By default that is the usual model with HIGH thinking (free-tier keys get no Pro quota). With billing on,
// set GEMINI_COACH_MODEL=gemini-pro-latest; the usual model is then the fallback when Pro is busy.
export const DEFAULT_COACH_MODEL = '';
export const COACH_THINKING_LEVEL = 'HIGH';
const COACH_TIMEOUT_MS = 40000;
const COACH_BUDGET_MS = 55000;
const PLAN_BUDGET_MS = 110000;
export const PLAN_MAX_EVENTS = 400;

export function getConfig() {
  return {
    apiKey: (process.env.GEMINI_API_KEY || '').trim(),
    model: (process.env.GEMINI_MODEL || 'gemini-3.5-flash').trim(),
    taskModel: (process.env.GEMINI_TASK_MODEL || DEFAULT_TASK_MODEL).trim(),
    taskThinkingLevel: (process.env.GEMINI_TASK_THINKING_LEVEL || TASK_THINKING_LEVEL).trim().toUpperCase(),
    taskTimeoutMs: Number(process.env.GEMINI_TASK_TIMEOUT_MS) || TASK_TIMEOUT_MS,
    // Tried in order when the main model is overloaded, retired or times out.
    fallbacks: (process.env.GEMINI_FALLBACK_MODELS ?? 'gemini-3.5-flash-lite,gemini-flash-latest')
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean),
    timeoutMs: Number(process.env.GEMINI_TIMEOUT_MS) || 20000,
    planModel: (process.env.GEMINI_PLAN_MODEL || process.env.GEMINI_MODEL || 'gemini-3.5-flash').trim(),
    planThinkingLevel: (process.env.GEMINI_PLAN_THINKING_LEVEL || PLAN_THINKING_LEVEL).trim().toUpperCase(),
    planTimeoutMs: Number(process.env.GEMINI_PLAN_TIMEOUT_MS) || PLAN_TIMEOUT_MS,
    coachModel: (process.env.GEMINI_COACH_MODEL || DEFAULT_COACH_MODEL || process.env.GEMINI_MODEL || 'gemini-3.5-flash').trim(),
    coachThinkingLevel: (process.env.GEMINI_COACH_THINKING_LEVEL || COACH_THINKING_LEVEL).trim().toUpperCase(),
    coachTimeoutMs: Number(process.env.GEMINI_COACH_TIMEOUT_MS) || COACH_TIMEOUT_MS,
  };
}

// ---------- small validators ----------
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const arr = (v) => (Array.isArray(v) ? v : []);
export const isDate = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
export const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const weekdayOf = (iso) => WEEKDAYS[new Date(`${iso}T12:00:00Z`).getUTCDay()];

// ---------- response schema (Gemini structured output) ----------
const S = (description, extra = {}) => ({ type: 'STRING', description, ...extra });
const fieldsSchema = (description) => ({
  type: 'OBJECT',
  description,
  properties: {
    title: S('Short event title, 2 to 6 words'),
    description: S('Optional notes'),
    date: S('YYYY-MM-DD'),
    start: S('Start time HH:MM, 24-hour'),
    end: S('End time HH:MM, 24-hour'),
    category: S('One of the provided category ids'),
    location: S('Location, only if mentioned'),
    invitees: { type: 'ARRAY', items: { type: 'STRING' } },
    priority: S('Priority', { enum: PRIORITIES }),
    reminderMinutes: { type: 'INTEGER', description: 'Minutes before start to remind' },
    recurrence: {
      type: 'OBJECT',
      properties: {
        freq: S('Repeat frequency', { enum: FREQS }),
        interval: { type: 'INTEGER' },
        until: S('Last date YYYY-MM-DD, optional'),
        byWeekday: { type: 'ARRAY', items: { type: 'INTEGER' }, description: '0=Sunday … 6=Saturday, weekly only' },
      },
    },
  },
});

export const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    transcript: S('Verbatim transcript if the request was audio, otherwise empty'),
    intent: S('The calendar action', { enum: INTENTS }),
    reply: S('Plain-text answer for the user: one sentence for actions, a fuller answer for advise'),
    remember: { type: 'ARRAY', items: S('A lasting fact or preference about the user, in the third person, under 20 words'), description: 'Only facts the user states about themselves or asks you to remember' },
    forget: { type: 'ARRAY', items: S('Exact id of a memory note the user wants removed') },
    targets: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: S('Exact id of an existing event from the list'),
          occurrenceDate: S('YYYY-MM-DD of the specific occurrence'),
          scope: S('Whether one occurrence or the whole series', { enum: ['occurrence', 'series'] }),
        },
        required: ['id'],
      },
    },
    event: fieldsSchema('For create: the new event'),
    changes: fieldsSchema('For move/update: only the fields that change'),
    queryRange: { type: 'OBJECT', properties: { from: S('YYYY-MM-DD'), to: S('YYYY-MM-DD') } },
    bulkDelete: {
      type: 'OBJECT',
      description: 'For delete of many events at once, instead of targets',
      properties: {
        scope: S('"range" for a date range, "all" to wipe the whole calendar', { enum: ['range', 'all'] }),
        from: S('First date YYYY-MM-DD, for range'),
        to: S('Last date YYYY-MM-DD inclusive, for range'),
        category: S('Optional category id to limit the delete to'),
      },
      required: ['scope', 'from', 'to'],
    },
    habitTargets: { type: 'ARRAY', items: S('Exact id of an existing habit from the habits list'), description: 'For habit_check, habit_update and habit_delete' },
    habit: {
      type: 'OBJECT',
      description: 'For habit_create: the new habit. For habit_update: only the fields that change',
      properties: {
        name: S('Short habit name, 1 to 4 words, e.g. "Drink water"'),
        icon: S('Icon', { enum: HABIT_ICONS }),
        category: S('One of the provided category ids'),
        frequency: S('How often', { enum: HABIT_FREQS }),
        days: { type: 'ARRAY', items: { type: 'INTEGER' }, description: 'For frequency "days": 0=Sunday … 6=Saturday' },
        perWeek: { type: 'INTEGER', description: 'For frequency "weekly": times per week, 1 to 7' },
        time: S('Time of day HH:MM, 24-hour, if any'),
        duration: { type: 'INTEGER', description: 'Minutes the routine takes on the calendar' },
        reminderMinutes: { type: 'INTEGER', description: 'Minutes before the time to remind, only if asked' },
        calendar: { type: 'BOOLEAN', description: 'Show it on the calendar as a repeating routine event' },
        archived: { type: 'BOOLEAN', description: 'For habit_update: true to archive (pause) the habit' },
      },
    },
    task: {
      type: 'OBJECT',
      description: 'For task_create: an unscheduled to-do (no date or time)',
      properties: {
        title: S('Short task title, e.g. "Buy groceries"'),
        duration: { type: 'INTEGER', description: 'Estimated minutes, default 30' },
        category: S('One of the provided category ids'),
        priority: S('Priority', { enum: PRIORITIES }),
      },
    },
    checkDate: S('For habit_check: YYYY-MM-DD, default today'),
    checkDone: { type: 'BOOLEAN', description: 'For habit_check: true marks done, false un-marks' },
    habitView: {
      type: 'OBJECT',
      description: 'For questions about habits: the tracker view that shows the answer',
      properties: { view: S('Tracker view', { enum: HABIT_VIEWS }), date: S('YYYY-MM-DD inside that period') },
    },
  },
  required: ['intent', 'reply'],
};

// ---------- input validation ----------
export function validateInput(body) {
  if (!body || typeof body !== 'object') throw new AssistantError('bad_request', 'Invalid request body.', 400);
  // A written week plan is long; everything else is a one-line command. A goal breakdown sends the goal, not a message.
  const goal = body.mode === 'goal' ? cleanGoalInput(body.goal) : null;
  if (body.mode === 'goal' && !goal) throw new AssistantError('bad_request', 'Send the goal to break down.', 400);
  const message = goal ? goal.title : str(body.message, body.mode === 'plan' ? 8000 : 2000);

  let audio = null;
  if (body.audio) {
    const mt = String(body.audio.mimeType || '').split(';')[0].trim().toLowerCase();
    if (!AUDIO_TYPES.includes(mt)) throw new AssistantError('unsupported_audio', 'That audio format is not supported.', 400);
    const data = String(body.audio.data || '');
    if (!data || data.length > 7_000_000 || !/^[A-Za-z0-9+/]+=*$/.test(data)) {
      throw new AssistantError('bad_audio', 'The voice clip was empty or too long.', 400);
    }
    audio = { mimeType: mt === 'audio/mp3' ? 'audio/mpeg' : mt === 'audio/x-wav' ? 'audio/wav' : mt, data };
  }
  if (!message && !audio) throw new AssistantError('empty', 'Say or type a request first.', 400);

  const c = body.context && typeof body.context === 'object' ? body.context : {};
  const today = isDate(c.today) ? c.today : new Date().toISOString().slice(0, 10);
  const categories = arr(body.categories)
    .slice(0, 30)
    .map((x) => ({ id: str(x?.id, 40), name: str(x?.name, 60) }))
    .filter((x) => x.id);
  const events = arr(body.events)
    .slice(0, 400)
    .map((e) => ({
      id: str(e?.id, 64),
      occurrenceDate: isDate(e?.occurrenceDate) ? e.occurrenceDate : undefined,
      title: str(e?.title, 140),
      date: isDate(e?.date) ? e.date : undefined,
      start: isTime(e?.start) ? e.start : undefined,
      end: isTime(e?.end) ? e.end : undefined,
      category: str(e?.category, 40) || undefined,
      location: str(e?.location, 120) || undefined,
      invitees: arr(e?.invitees).slice(0, 10).map((s) => str(s, 60)).filter(Boolean),
      repeats: str(e?.repeats, 80) || undefined,
    }))
    .filter((e) => e.id && e.date);
  const pct = (v) => (Number.isFinite(v) && v >= 0 && v <= 100 ? Math.round(v) : null);
  const habits = arr(body.habits)
    .slice(0, 50)
    .map((h) => ({
      id: str(h?.id, 64),
      name: str(h?.name, 60),
      frequency: str(h?.frequency, 40) || undefined,
      time: isTime(h?.time) ? h.time : undefined,
      archived: h?.archived === true || undefined,
      doneToday: h?.doneToday === true,
      streak: Number.isInteger(h?.streak) && h.streak >= 0 ? Math.min(h.streak, 9999) : 0,
      weekPct: pct(h?.weekPct),
      monthPct: pct(h?.monthPct),
      quarterPct: pct(h?.quarterPct),
      yearPct: pct(h?.yearPct),
    }))
    .filter((h) => h.id && h.name);
  const history = arr(body.history)
    .slice(-10)
    .map((h) => ({ role: h?.role === 'assistant' ? 'assistant' : 'user', text: str(h?.text, 1500) }))
    .filter((h) => h.text);

  const mode = !audio && ['task', 'plan', 'goal'].includes(body.mode) ? body.mode : 'full';
  // Active goals, so a command can link a task to one ("…for my books goal").
  const goals = arr(body.goals)
    .slice(0, 5)
    .map((g) => ({ id: str(g?.id, 64), title: str(g?.title, 80), unit: str(g?.unit, 20), type: g?.type === 'milestone' ? 'milestone' : 'numeric' }))
    .filter((g) => g.id && g.title);
  const habitNames = arr(body.habitNames).slice(0, 12).map((n) => str(n, 40)).filter(Boolean);
  // The rest of the user's life, for advice and smarter defaults (full mode only).
  const tasks = arr(body.tasks)
    .slice(0, 80)
    .map((t) => ({
      title: str(t?.title, 120),
      due: isDate(t?.due) ? t.due : undefined,
      zone: ['study', 'zones', 'wants'].includes(t?.zone) ? t.zone : undefined,
      goal: str(t?.goal, 80) || undefined,
      priority: PRIORITIES.includes(t?.priority) ? t.priority : undefined,
      duration: Number.isInteger(t?.duration) ? t.duration : undefined,
      done: t?.done === true || undefined,
    }))
    .filter((t) => t.title);
  const goalDetails = arr(body.goalDetails)
    .slice(0, 10)
    .map((g) => ({
      title: str(g?.title, 80),
      why: str(g?.why, 300) || undefined,
      target: str(g?.target, 60) || undefined,
      progress: str(g?.progress, 120) || undefined,
      pace: str(g?.pace, 30) || undefined,
      milestonesLeft: arr(g?.milestonesLeft).slice(0, 12).map((m) => str(m, 100)).filter(Boolean),
    }))
    .filter((g) => g.title);
  const bucket = arr(body.bucket)
    .slice(0, 40)
    .map((b) => ({ title: str(b?.title, 120), done: b?.done === true || undefined, plan: str(b?.plan, 600) || undefined }))
    .filter((b) => b.title);
  const memory = arr(body.memory)
    .slice(0, 60)
    .map((m) => ({ id: str(m?.id, 64), text: str(m?.text, 300) }))
    .filter((m) => m.id && m.text);

  return {
    mode,
    goal,
    goals,
    habitNames,
    message,
    audio,
    today,
    weekday: weekdayOf(today),
    time: isTime(c.time) ? c.time : '09:00',
    timezone: str(c.timezone, 64) || 'Asia/Kolkata',
    visible: isDate(c.visibleFrom) && isDate(c.visibleTo) ? { from: c.visibleFrom, to: c.visibleTo, view: str(c.view, 10) || 'week' } : null,
    categories: categories.length ? categories : [{ id: 'personal', name: 'Personal' }],
    events,
    habits,
    history,
    tasks,
    goalDetails,
    bucket,
    memory,
    deep: mode === 'full' && body.deep === true,
  };
}

// ---------- prompts ----------
export function buildSystemPrompt(input) {
  const cats = input.categories.map((c) => `${c.id} (${c.name})`).join(', ');
  return `You are the scheduling engine inside a calendar app. Turn the user's request into exactly one structured calendar action. The app shows the action to the user for approval before applying it.

Context:
- Today is ${input.weekday}, ${input.today}. Local time is ${input.time} (${input.timezone}).
- Weeks run Monday to Sunday. "Next week" means the Monday–Sunday after the current week.
- ${input.visible ? `The calendar on screen is the ${input.visible.view} view from ${input.visible.from} to ${input.visible.to}. "On screen", "what I'm seeing", "this view" mean that range.` : 'The visible range is unknown; assume the current week.'}
- Category ids: ${cats}. "work" covers deep work, focus time, coding and writing. Pick the best fit.

Rules:
1. intent:
   - "create": add a new event. Fill event.title, date, start, end and category. Default to 60 minutes when no duration is given. Put people named after "with" in invitees, and include them in the title when it would otherwise be generic ("Meeting with Maya").
   - "move": change when an existing event happens. "update": change other details (title, location, invitees, category, description, priority, reminder). Put only the changed fields in changes. If only the day changes, keep the times (omit start and end). If only the start changes, omit end; the app keeps the duration.
   - "delete": remove existing events. To remove one or a few specific events, use targets. To remove many at once ("clear my week", "delete everything on screen", "cancel all meetings tomorrow", "clear every task I'm seeing"), do not list targets: set bulkDelete with scope "range", from and to (inclusive), and category only if the user names one. Use scope "all" only when the user clearly wants the entire calendar wiped ("delete all my events", "clear my whole calendar"). Items the user calls tasks on the calendar are events.
   - "query": the user asks about their schedule. Set queryRange (inclusive) and answer in reply using only the events list.
   - "clarify": the request is ambiguous or essential details are missing. Ask one short question in reply.
   - "unsupported": not about the calendar. Say briefly what you can help with.
2. For move, update and delete, choose targets only from the provided events, using their exact id. Never invent ids. For a recurring event, set occurrenceDate to the occurrence the user means with scope "occurrence", unless they clearly mean all of them ("every", "all", "the series"), then scope "series". If several events match equally well, use "clarify" and name the options.
3. Resolve relative dates against today. A bare weekday ("Friday") means the next upcoming one; today counts only if the time is still ahead. Times without am/pm: 1–7 mean PM, 8–11 mean AM, unless context says otherwise.
4. Recurring requests ("every weekday", "daily", "every Tuesday") set event.recurrence. "Every weekday" is freq "weekdays". The event date is the first occurrence on or after today.
5. Dates are YYYY-MM-DD; times are HH:MM in 24-hour format. Default reminderMinutes to 10 for new events unless the user says otherwise.
6. reply: plain text, no markdown. For create, move, update and delete write one sentence describing exactly what will change, with weekday, date and 12-hour times, e.g. "Create “Meeting with Maya” on Mon, Dec 14, 3:00–4:00 PM." Do not ask for confirmation; the app does that. For query, summarise in at most 6 short lines, using "• " bullets to list events.
7. If the request is audio, first write what was said in "transcript", then interpret it.

Habits are things the user tracks every day or week, separate from events. They are listed with ids and stats (weekPct, monthPct, quarterPct, yearPct are completion percentages for this week, month, quarter and year; null means no data yet; streak is the current run).
8. "habit_check": the user did (or wants to tick off) habits, e.g. "mark my workout and reading habits complete", "I meditated", "done with water". Put every matching habit id in habitTargets. checkDate defaults to today ("yesterday" etc. resolve against today). Set checkDone false only to undo ("uncheck", "I didn't actually").
9. "habit_create": a new habit to track, e.g. "add a daily water habit at 9 AM". A "routine" is a habit on the calendar: "schedule a 30-minute meditation routine every evening" is habit_create with calendar true, a time and duration 30. Whenever a time is given, set calendar true. Morning is 07:00, afternoon 14:00, evening 19:00, night 21:00. Always fill habit.frequency, and habit.time whenever a time or part of the day is mentioned. Give a short capitalised name ("Drink water", "Meditation"), the best icon and category, frequency (default "daily"; "every weekday" is "weekdays"; specific weekdays are "days"; "3 times a week" is "weekly" with perWeek 3), and duration (default 30).
10. "habit_update": change an existing habit (rename, time, frequency, archive). habitTargets plus habit with only the changed fields.
11. "habit_delete": stop tracking habits for good ("delete my water habit"). Use habitTargets.
12. Questions about habits ("show my weakest habit this month", "how are my habits going?") are "query": answer in reply from the habit stats only, naming the habit and its percentage, and set habitView (view and today's date) to the period asked about.
13. A request about a listed calendar event is about events. One that says habit or routine, or names a listed habit with done, complete, mark, did or tick, is about habits. For habit_create, habit_update and habit_delete the reply is one sentence saying what will change; the app asks for confirmation.
14. "task_create": an unscheduled to-do with no date or time ("add a task to buy groceries", "put 'review PR' on my to-do list", "remind me to call the bank" with no time). Fill task.title (short, capitalised, without "add a task to"), task.duration in minutes if given, category and priority if clear. If the user gives a date or time, it is an event ("create"), not a task.

The user's wider life is listed too: unscheduled tasks, yearly goals with progress and pace, their bucket list (with the plan they wrote for each dream), and memory notes about them.
15. "advise": the user wants advice, a review, an opinion or a plan rather than one calendar change, e.g. "am I overloading next week?", "what should I focus on today?", "which goal am I neglecting?", "how can I achieve my northern lights trip?", "find time to study this week". Answer in reply from their real data: name specific events, free slots (with weekday, date and 12-hour times), goals, habits and bucket-list items. Be concrete and honest, and encouraging without flattery. Up to about 12 short lines; use "• " bullets for lists. When you suggest putting things on the calendar, end by offering to add them; the user can then say "yes, add those" and you return a normal action in the next turn.
16. Memory: the notes about the user are lasting facts and preferences ("Studies best in the mornings", "No meetings after 8 PM"). Follow them when choosing times and defaults, and when advising. When the user states a lasting fact or preference about themselves, or asks you to remember something, put it in remember (third person, short, e.g. "Prefers workouts at 6 AM") and acknowledge it in reply; use intent "advise" if there is nothing else to do. Never put one-off plans, events or sensitive details (health, money, passwords) in remember unless the user explicitly asks. When the user asks you to forget something, put the matching note ids in forget.`;
}

export function buildUserPrompt(input) {
  const events = input.events.map((e) => {
    const o = { id: e.id, title: e.title, date: e.occurrenceDate || e.date, start: e.start, end: e.end, category: e.category };
    if (e.location) o.location = e.location;
    if (e.invitees.length) o.invitees = e.invitees;
    if (e.repeats) o.repeats = e.repeats;
    return o;
  });
  const lines = [`Calendar events (one entry per occurrence):\n${JSON.stringify(events)}`];
  lines.push(`Habits:\n${JSON.stringify(input.habits || [])}`);
  if (input.tasks?.length) lines.push(`To-do list (todos with a due date, zone and goal, then unscheduled tasks):\n${JSON.stringify(input.tasks)}`);
  if (input.goalDetails?.length) lines.push(`Yearly goals:\n${JSON.stringify(input.goalDetails)}`);
  if (input.bucket?.length) lines.push(`Bucket list (plan = the user's own plan for it):\n${JSON.stringify(input.bucket)}`);
  lines.push(`Memory notes about the user:\n${JSON.stringify(input.memory || [])}`);
  if (input.history.length) {
    lines.push(`Recent conversation:\n${input.history.map((h) => `${h.role}: ${h.text}`).join('\n')}`);
  }
  lines.push(input.audio ? 'Request: (see the attached audio clip)' : `Request: ${JSON.stringify(input.message)}`);
  return lines.join('\n\n');
}

// ---------- output sanitising ----------
function cleanFields(f, catSet) {
  if (!f || typeof f !== 'object') return {};
  const out = {};
  const title = str(f.title, 140);
  if (title) out.title = title;
  const description = str(f.description, 2000);
  if (description) out.description = description;
  if (isDate(f.date)) out.date = f.date;
  if (isTime(f.start)) out.start = f.start;
  if (isTime(f.end)) out.end = f.end;
  if (catSet.has(f.category)) out.category = f.category;
  const location = str(f.location, 160);
  if (location) out.location = location;
  const invitees = arr(f.invitees).map((s) => str(s, 80)).filter(Boolean).slice(0, 20);
  if (invitees.length) out.invitees = invitees;
  if (PRIORITIES.includes(f.priority)) out.priority = f.priority;
  if (Number.isInteger(f.reminderMinutes) && f.reminderMinutes >= 0 && f.reminderMinutes <= 10080) {
    out.reminderMinutes = f.reminderMinutes;
  }
  if (f.recurrence && FREQS.includes(f.recurrence.freq) && f.recurrence.freq !== 'none') {
    const r = { freq: f.recurrence.freq };
    const n = Number(f.recurrence.interval);
    if (Number.isInteger(n) && n > 1 && n <= 30) r.interval = n;
    if (isDate(f.recurrence.until)) r.until = f.recurrence.until;
    const days = arr(f.recurrence.byWeekday).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
    if (r.freq === 'weekly' && days.length) r.byWeekday = [...new Set(days)];
    out.recurrence = r;
  } else if (f.recurrence && f.recurrence.freq === 'none') {
    out.recurrence = { freq: 'none' };
  }
  return out;
}

const DEFAULT_REPLY = {
  create: 'Here is the event I can create.',
  move: 'Here is the change I can make.',
  update: 'Here is the change I can make.',
  delete: 'Here is what I can remove.',
  query: 'Here is what I found.',
  habit_check: 'Checking off those habits.',
  habit_create: 'Here is the habit I can add.',
  habit_update: 'Here is the change I can make to that habit.',
  habit_delete: 'Here is the habit I can remove.',
  task_create: 'Here is the task I can add.',
  advise: 'Here is what I think.',
  clarify: 'Could you give me a bit more detail?',
  unsupported: 'I can create, move, update, cancel and look up calendar events.',
};

export function sanitizeAction(raw, input) {
  const ids = new Set(input.events.map((e) => e.id));
  const cats = new Set(input.categories.map((c) => c.id));
  const intent = INTENTS.includes(raw?.intent) ? raw.intent : 'clarify';
  const out = { intent, reply: str(raw?.reply, intent === 'advise' ? 4000 : 1200) };
  const transcript = str(raw?.transcript, 1000);
  if (transcript) out.transcript = transcript;
  const remember = [...new Set(arr(raw?.remember).map((t) => str(t, 200)).filter((t) => t.length >= 3))].slice(0, 3);
  if (remember.length) out.remember = remember;
  const memIds = new Set((input.memory || []).map((m) => m.id));
  const forget = [...new Set(arr(raw?.forget).filter((id) => memIds.has(id)))].slice(0, 10);
  if (forget.length) out.forget = forget;

  const bulk = intent === 'delete' ? cleanBulk(raw?.bulkDelete, cats, input.visible) : null;
  if (bulk) out.bulkDelete = bulk;
  else if (['update', 'move', 'delete'].includes(intent)) {
    const targets = arr(raw.targets)
      .filter((t) => t && ids.has(t.id))
      .slice(0, 10)
      .map((t) => ({
        id: t.id,
        occurrenceDate: isDate(t.occurrenceDate) ? t.occurrenceDate : undefined,
        scope: t.scope === 'series' ? 'series' : 'occurrence',
      }));
    if (!targets.length) {
      out.intent = 'clarify';
      out.reply = out.reply.endsWith('?') ? out.reply : "I couldn't find a matching event on your calendar. Which event do you mean?";
    } else {
      out.targets = targets;
      if (intent !== 'delete') out.changes = cleanFields(raw.changes, cats);
    }
  }
  if (intent === 'create') out.event = cleanFields(raw.event, cats);
  if (intent.startsWith('habit_')) {
    const habitIds = new Set((input.habits || []).map((h) => h.id));
    if (intent !== 'habit_create') {
      const t = [...new Set(arr(raw?.habitTargets).filter((id) => habitIds.has(id)))].slice(0, 20);
      if (!t.length) {
        out.intent = 'clarify';
        out.reply = out.reply.endsWith('?') ? out.reply : "I couldn't find that habit. Which habit do you mean?";
      } else out.habitTargets = t;
    }
    if (out.intent === 'habit_create' || out.intent === 'habit_update') out.habit = cleanHabit(raw?.habit, cats);
    if (out.intent === 'habit_check') {
      out.checkDate = isDate(raw?.checkDate) && raw.checkDate <= input.today ? raw.checkDate : input.today;
      out.checkDone = raw?.checkDone !== false;
    }
  }
  if (intent === 'task_create') {
    const t = raw?.task && typeof raw.task === 'object' ? raw.task : {};
    out.task = {};
    const title = str(t.title, 160);
    if (title) out.task.title = title;
    if (Number.isInteger(t.duration) && t.duration >= 5 && t.duration <= 480) out.task.duration = t.duration;
    if (cats.has(t.category)) out.task.category = t.category;
    if (PRIORITIES.includes(t.priority)) out.task.priority = t.priority;
  }
  if (intent === 'query' && raw?.habitView && HABIT_VIEWS.includes(raw.habitView.view)) {
    out.habitView = { view: raw.habitView.view, date: isDate(raw.habitView.date) ? raw.habitView.date : input.today };
  }
  if (intent === 'query' && raw.queryRange && isDate(raw.queryRange.from) && isDate(raw.queryRange.to)) {
    const { from, to } = raw.queryRange;
    out.queryRange = from <= to ? { from, to } : { from: to, to: from };
  }
  if (!out.reply) out.reply = DEFAULT_REPLY[out.intent];
  return out;
}

function cleanHabit(h, catSet) {
  if (!h || typeof h !== 'object') return {};
  const out = {};
  const name = str(h.name, 80);
  if (name) out.name = name;
  if (HABIT_ICONS.includes(h.icon)) out.icon = h.icon;
  if (catSet.has(h.category)) out.category = h.category;
  if (HABIT_FREQS.includes(h.frequency)) out.frequency = h.frequency;
  const days = [...new Set(arr(h.days).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))];
  if (days.length) out.days = days;
  if (Number.isInteger(h.perWeek) && h.perWeek >= 1 && h.perWeek <= 7) out.perWeek = h.perWeek;
  if (isTime(h.time)) out.time = h.time;
  if (Number.isInteger(h.duration) && h.duration >= 5 && h.duration <= 240) out.duration = h.duration;
  if (Number.isInteger(h.reminderMinutes) && h.reminderMinutes >= 0 && h.reminderMinutes <= 1440) out.reminderMinutes = h.reminderMinutes;
  if (typeof h.calendar === 'boolean') out.calendar = h.calendar;
  if (typeof h.archived === 'boolean') out.archived = h.archived;
  return out;
}

function cleanBulk(b, cats, visible) {
  if (!b || typeof b !== 'object') return null;
  const category = cats.has(b.category) ? b.category : undefined;
  if (b.scope === 'all') return { scope: 'all', ...(category && { category }) };
  if (b.scope !== 'range') return null;
  // Models sometimes drop one end of the range: fill it from the visible range, else make it a single day.
  const inView = (d) => visible && d >= visible.from && d <= visible.to;
  let from = isDate(b.from) ? b.from : null;
  let to = isDate(b.to) ? b.to : null;
  if (!from && !to) {
    if (!visible) return null;
    [from, to] = [visible.from, visible.to];
  } else if (!from) from = inView(to) ? visible.from : to;
  else if (!to) to = inView(from) ? visible.to : from;
  if (from > to) [from, to] = [to, from];
  return { scope: 'range', from, to, ...(category && { category }) };
}

// ---------- the call ----------
export async function interpret(input, { fetchImpl = fetch } = {}) {
  const cfg = getConfig();
  if (!cfg.apiKey) throw new AssistantError('not_configured', 'Gemini is not configured on the server.', 503);
  if (input.mode === 'task') return interpretTask(input, cfg, fetchImpl);
  if (input.mode === 'plan') return interpretPlan(input, cfg, fetchImpl);
  if (input.mode === 'goal') return interpretGoal(input, cfg, fetchImpl);

  const parts = [];
  if (input.audio) parts.push({ inlineData: { mimeType: input.audio.mimeType, data: input.audio.data } });
  parts.push({ text: buildUserPrompt(input) });

  const deep = input.deep === true;
  const models = [...new Set([...(deep ? [cfg.coachModel] : []), cfg.model, ...cfg.fallbacks])];
  // The browser gives up after 30s (60s for advice), so all attempts together must finish well before that.
  const deadline = Date.now() + (deep ? COACH_BUDGET_MS : TOTAL_BUDGET_MS);
  let lastErr;
  for (const model of models) {
    const left = deadline - Date.now();
    if (left < 3000) break;
    const t0 = performance.now();
    // Only the coach model gets the higher thinking level; the usual model keeps its own default.
    const thinking = deep && model === cfg.coachModel ? cfg.coachThinkingLevel : null;
    const timeoutMs = Math.min(thinking ? cfg.coachTimeoutMs : deep ? Math.max(cfg.timeoutMs, 25000) : cfg.timeoutMs, left);
    try {
      const data = await callModel(model, parts, input, { ...cfg, timeoutMs, thinking }, fetchImpl);
      const action = parseAnswer(data, input);
      logTiming({ model, phase: 'done', t0, extra: `intent=${action.intent}` });
      return { action, model };
    } catch (err) {
      logTiming({ model, phase: 'failed', t0, extra: `code=${err?.code || err?.name}` });
      lastErr = err;
      // Only move on to the next model for problems another model could avoid.
      if (!(err instanceof AssistantError) || !RETRYABLE.has(err.code)) throw err;
    }
  }
  throw lastErr;
}

const TOTAL_BUDGET_MS = 26000;
const RETRYABLE = new Set(['model_not_found', 'upstream_error', 'timeout', 'rate_limited', 'bad_response', 'empty_response']);

async function callModel(model, parts, input, cfg, fetchImpl) {
  const generationConfig = { responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA };
  // Gemini 3+ is tuned for the default temperature; low values can garble output.
  if (/^gemini-(1|2)\./.test(model)) generationConfig.temperature = 0.1;
  if (cfg.thinking) generationConfig.thinkingConfig = { thinkingLevel: cfg.thinking };
  const body = {
    systemInstruction: { parts: [{ text: buildSystemPrompt(input) }] },
    contents: [{ role: 'user', parts }],
    generationConfig,
  };
  try {
    return await client.generate(model, body, { ...cfg, fetchImpl });
  } catch (err) {
    if (err?.code !== 'thinking_unsupported' || !generationConfig.thinkingConfig) throw err;
    delete generationConfig.thinkingConfig; // retry once with the model's own default
    return client.generate(model, body, { ...cfg, fetchImpl });
  }
}

// ---------- one shared Gemini client ----------
// Created once per server process and reused for every request. Node's fetch keeps the HTTPS
// connection to Google alive between requests, so repeat calls skip the TCP/TLS handshake.
function createClient() {
  return {
    async generate(model, body, cfg) {
      const fetchImpl = cfg.fetchImpl || fetch;
      const t0 = performance.now();
      const promptChars = JSON.stringify(body.systemInstruction).length + JSON.stringify(body.contents).length;
      const thinking = body.generationConfig.thinkingConfig?.thinkingLevel || 'default';
      console.log(`[gemini] → request start model=${model} thinking=${thinking} promptChars=${promptChars}`);
      let res;
      try {
        res = await fetchImpl(`${API_BASE}/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': cfg.apiKey },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(cfg.timeoutMs),
        });
      } catch (err) {
        console.log(`[gemini] ← no response model=${model} after ${Math.round(performance.now() - t0)}ms (${err?.name})`);
        if (err?.name === 'TimeoutError') throw new AssistantError('timeout', 'Gemini took too long to respond.', 504);
        throw new AssistantError('upstream_unreachable', 'Could not reach Gemini.', 502);
      }

      const tHeaders = performance.now();
      if (!res.ok) {
        console.log(`[gemini] ← response received model=${model} status=${res.status} after ${Math.round(tHeaders - t0)}ms`);
        const detail = await res.text().catch(() => '');
        // Log status and a trimmed error only; never the user's request.
        console.warn(`[gemini] ${model} HTTP ${res.status}: ${detail.slice(0, 300).replace(/\s+/g, ' ')}`);
        if (res.status === 401 || res.status === 403) throw new AssistantError('auth', 'Gemini rejected the server credentials.', 502);
        if (res.status === 404) throw new AssistantError('model_not_found', `The model "${model}" is not available.`, 502);
        if (res.status === 429) throw new AssistantError('rate_limited', 'Gemini rate limit reached. Try again shortly.', 429);
        if (res.status === 400) {
          const e = new AssistantError('upstream_rejected', 'Gemini could not process this request.', 502);
          // Some models (e.g. gemini-flash-latest) reject a thinking level they don't support.
          if (/thinking level/i.test(detail)) e.code = 'thinking_unsupported';
          throw e;
        }
        throw new AssistantError('upstream_error', 'Gemini is having trouble right now.', 502);
      }
      const data = await res.json().catch(() => null);
      const u = data?.usageMetadata || {};
      console.log(
        `[gemini] ← response received model=${model} status=${res.status} headers=${Math.round(tHeaders - t0)}ms body=${Math.round(performance.now() - t0)}ms ` +
          `tokens(prompt=${u.promptTokenCount ?? '?'} thoughts=${u.thoughtsTokenCount ?? 0} output=${u.candidatesTokenCount ?? '?'})`,
      );
      return data;
    },
  };
}
const client = createClient();

/** One line per attempt, without the user's words: model, outcome and total time including parsing. */
function logTiming({ model, phase, t0, extra = '' }) {
  console.log(`[gemini] ✓ total ${phase} model=${model} total=${Math.round(performance.now() - t0)}ms ${extra}`.trim());
}

/** Structured output: the answer is JSON text that follows the schema. Thought parts are skipped. */
function readJSON(data) {
  if (data?.promptFeedback?.blockReason) throw new AssistantError('blocked', 'Gemini declined this request.', 422);
  const text = (data?.candidates?.[0]?.content?.parts || [])
    .filter((p) => !p.thought)
    .map((p) => p.text || '')
    .join('')
    .trim();
  if (!text) throw new AssistantError('empty_response', 'Gemini returned an empty answer.', 502);
  try {
    return JSON.parse(text);
  } catch {
    throw new AssistantError('bad_response', 'Gemini returned an answer the app could not read.', 502);
  }
}

function parseAnswer(data, input) {
  const action = sanitizeAction(readJSON(data), input);
  assertComplete(action);
  return action;
}

// Reject answers that are well-formed JSON but unusable, so the next model or the
// on-device parser handles the request instead of showing a broken confirmation.
function assertComplete(a) {
  const bad = () => {
    throw new AssistantError('bad_response', 'Gemini returned an incomplete answer.', 502);
  };
  if (a.intent === 'create') {
    const e = a.event || {};
    if (!e.title || e.title.length > 80 || !e.date || !e.start) bad();
  }
  if ((a.intent === 'move' || a.intent === 'update') && a.targets?.length && !Object.keys(a.changes || {}).length) bad();
  if (a.intent === 'habit_create') {
    const h = a.habit || {};
    if (!h.name || h.name.length > 60 || (h.calendar && !h.time)) bad();
  }
  if (a.intent === 'habit_update' && !Object.keys(a.habit || {}).length) bad();
  if (a.intent === 'task_create' && (!a.task?.title || a.task.title.length > 120)) bad();
}

// =====================================================================
// Fast task-parsing call (mode "task"): new events, tasks and habits only.
// Small prompt (the command, today, timezone, label ids, a few habit names; never the calendar),
// a small response schema, and MINIMAL thinking. Mapped onto the same action shapes as above.
// =====================================================================
const TASK_TYPES = ['event', 'task', 'habit', 'unclear'];

/** @param {{ categories: {id: string}[], goals?: {id: string}[] }} input */
export function taskSchema(input) {
  return {
    type: 'OBJECT',
    properties: {
      type: S('event: has a date or time. task: a to-do with no date or time. habit: something to repeat and track. unclear: cannot tell', { enum: TASK_TYPES }),
      title: S('Short capitalised title, 1 to 6 words, e.g. "Gym", "Lunch with Sam"'),
      date: S('YYYY-MM-DD, for events (first occurrence if repeating)'),
      startTime: S('HH:MM 24-hour, if a time or part of day is given'),
      duration: { type: 'INTEGER', description: 'Minutes, if given or obvious' },
      category: S('Best label id', { enum: input.categories.map((c) => c.id) }),
      recurrence: {
        type: 'OBJECT',
        description: 'Only if it repeats',
        properties: {
          freq: S('How often', { enum: ['daily', 'weekdays', 'weekly', 'monthly'] }),
          byWeekday: { type: 'ARRAY', items: { type: 'INTEGER' }, description: '0=Sunday … 6=Saturday' },
          perWeek: { type: 'INTEGER', description: 'Habits: times per week, e.g. "3 times a week"' },
        },
      },
      question: S('For unclear: one short question to ask'),
      ...(input.goals?.length && {
        goal: S('Only if the person links this to one of their goals (e.g. "for my books goal"): that goal\'s id', { enum: input.goals.map((g) => g.id) }),
        amount: { type: 'NUMBER', description: "With goal: how much it adds to the goal, in the goal's unit, only if stated or clearly implied" },
      }),
    },
    required: ['type', 'title'],
  };
}

export function buildTaskPrompt(input) {
  const habits = (input.habitNames.length ? `\nExisting habits: ${input.habitNames.join(', ')}.` : '') +
    (input.goals?.length ? `\nGoals (id: title, unit): ${input.goals.map((g) => `${g.id}: ${g.title}${g.unit ? `, ${g.unit}` : ''}`).join('; ')}. A task "for" a goal is type task or event with goal set.` : '');
  return {
    system: `Extract one item to add to a planner. Today is ${input.weekday}, ${input.today}, ${input.time} (${input.timezone}). Resolve relative dates against today; a bare weekday is the next one. Times without am/pm: 1–7 are PM, 8–11 AM. Morning 07:00, afternoon 14:00, evening 19:00, night 21:00. Label ids: ${input.categories.map((c) => c.id).join(', ')}.${habits}`,
    user: input.message,
  };
}

const pad = (n) => String(n).padStart(2, '0');
const addMin = (hhmm, m) => {
  const t = Math.min(23 * 60 + 59, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)) + m);
  return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
};
const nextDay = (iso, n = 1) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const fmtDay = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const fmt12 = (hhmm) => {
  const h = Number(hhmm.slice(0, 2));
  return `${h % 12 || 12}:${hhmm.slice(3)} ${h < 12 ? 'AM' : 'PM'}`;
};
const REPEAT_WORDS = { daily: 'every day', weekdays: 'every weekday', weekly: 'every week', monthly: 'every month' };

/** Turn the small task answer into the app's action shape (create / task_create / habit_create / clarify). */
export function taskToAction(raw, input) {
  const cats = new Set(input.categories.map((c) => c.id));
  const type = TASK_TYPES.includes(raw?.type) ? raw.type : 'unclear';
  const title = str(raw?.title, 80);
  const category = cats.has(raw?.category) ? raw.category : undefined;
  const duration = Number.isInteger(raw?.duration) && raw.duration >= 5 && raw.duration <= 600 ? raw.duration : undefined;
  const start = isTime(raw?.startTime) ? raw.startTime : undefined;
  const rec = raw?.recurrence && ['daily', 'weekdays', 'weekly', 'monthly'].includes(raw.recurrence.freq) ? raw.recurrence : null;
  const days = [...new Set(arr(rec?.byWeekday).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))];

  if (type === 'unclear' || !title) return { intent: 'clarify', reply: str(raw?.question, 300) || DEFAULT_REPLY.clarify };

  // Linked to one of the person's goals: a goal day task (with a calendar slot when it has a time).
  const goal = (input.goals || []).find((g) => g.id === raw?.goal);
  if (goal && type !== 'habit') {
    let date = isDate(raw?.date) ? raw.date : input.today;
    if (!isDate(raw?.date) && start && start <= input.time) date = nextDay(input.today);
    const value = goal.type === 'numeric' && Number.isFinite(raw?.amount) && raw.amount > 0 ? Math.round(raw.amount * 100) / 100 : undefined;
    const goalTask = { goalId: goal.id, title, date, ...(start && { start, end: addMin(start, duration || 30) }), ...(value && { value }) };
    const when = `${fmtDay(date)}${start ? `, ${fmt12(start)}–${fmt12(goalTask.end)}` : ''}`;
    return { intent: 'goal_task_create', reply: `Add “${title}” for your goal “${goal.title}” on ${when}${value ? ` (+${value}${goal.unit ? ` ${goal.unit}` : ''})` : ''}.`, goalTask };
  }

  if (type === 'task') {
    const task = { title, ...(duration && { duration }), ...(category && { category }) };
    return { intent: 'task_create', reply: `Add the task “${title}”${duration ? ` (${duration} min)` : ''}.`, task };
  }

  if (type === 'habit') {
    /** @type {Record<string, any>} */
    const habit = { name: title.slice(0, 60), frequency: 'daily', duration: duration || 30, calendar: Boolean(start), ...(category && { category }) };
    if (start) habit.time = start;
    if (rec?.freq === 'weekdays') habit.frequency = 'weekdays';
    else if (rec?.freq === 'weekly' && days.length) Object.assign(habit, { frequency: 'days', days });
    else if (rec?.freq === 'weekly' || (Number.isInteger(rec?.perWeek) && rec.perWeek < 7)) {
      Object.assign(habit, { frequency: 'weekly', perWeek: Math.min(7, Math.max(1, Number(rec?.perWeek) || 1)) });
    }
    const when = habit.frequency === 'daily' ? 'every day' : habit.frequency === 'weekdays' ? 'every weekday' : habit.frequency === 'days' ? `on ${days.map((d) => WEEKDAYS[d].slice(0, 3)).join(', ')}` : `${habit.perWeek}× a week`;
    return { intent: 'habit_create', reply: `Track “${habit.name}” ${when}${start ? ` at ${fmt12(start)}` : ''}.`, habit };
  }

  // event
  if (!start) return { intent: 'clarify', reply: `What time should “${title}” be?` };
  let date = isDate(raw?.date) ? raw.date : input.today;
  if (!isDate(raw?.date) && start <= input.time) date = nextDay(input.today);
  const end = addMin(start, duration || 60);
  const event = { title, date, start, end, category: category || 'personal', reminderMinutes: 10 };
  if (rec) {
    event.recurrence = { freq: rec.freq };
    if (rec.freq === 'weekly' && days.length) event.recurrence.byWeekday = days;
  }
  if (!cats.has(event.category)) event.category = input.categories[0].id;
  return {
    intent: 'create',
    reply: `Create “${title}” on ${fmtDay(date)}, ${fmt12(start)}–${fmt12(end)}${rec ? `, repeating ${REPEAT_WORDS[rec.freq]}` : ''}.`,
    event,
  };
}

async function interpretTask(input, cfg, fetchImpl) {
  const { system, user } = buildTaskPrompt(input);
  const models = [...new Set([cfg.taskModel, ...cfg.fallbacks])];
  const deadline = Date.now() + TOTAL_BUDGET_MS;
  let lastErr;
  for (const model of models) {
    const left = deadline - Date.now();
    if (left < 2000) break;
    const generationConfig = { responseMimeType: 'application/json', responseSchema: taskSchema(input) };
    // thinkingLevel is a Gemini 3+ setting (the older numeric thinkingBudget is not used).
    if (!/^gemini-(1|2)\./.test(model)) generationConfig.thinkingConfig = { thinkingLevel: cfg.taskThinkingLevel };
    const body = { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig };
    const t0 = performance.now();
    try {
      let data;
      try {
        data = await client.generate(model, body, { ...cfg, fetchImpl, timeoutMs: Math.min(cfg.taskTimeoutMs, left) });
      } catch (err) {
        if (err?.code !== 'thinking_unsupported') throw err;
        delete body.generationConfig.thinkingConfig; // retry once with the model's own default
        data = await client.generate(model, body, { ...cfg, fetchImpl, timeoutMs: Math.min(cfg.taskTimeoutMs, deadline - Date.now()) });
      }
      const action = taskToAction(readJSON(data), input);
      assertComplete(action);
      logTiming({ model, phase: 'done (task)', t0, extra: `intent=${action.intent}` });
      return { action, model };
    } catch (err) {
      lastErr = err;
      logTiming({ model, phase: 'failed (task)', t0, extra: `code=${err?.code || err?.name}` });
      if (!(err instanceof AssistantError) || !RETRYABLE.has(err.code)) throw err;
    }
  }
  throw lastErr;
}

// =====================================================================
// Week planning (mode "plan"): one written schedule -> many calendar blocks at once.
// The prompt carries only the user's text, today's date, the timezone and the label names
// (never the calendar). Keys are short because a week can be 100+ blocks of output.
// =====================================================================
export const PLAN_COLORS = {
  grey: '#6b7280', gray: '#6b7280', blue: '#3b82f6', purple: '#8b5cf6', green: '#16a34a', yellow: '#eab308',
  orange: '#f97316', red: '#ef4444', pink: '#ec4899', teal: '#0d9488', cyan: '#0891b2', brown: '#92400e', none: '#9ca3af',
};
const PLAN_COLOR_NAMES = Object.keys(PLAN_COLORS);

export function planSchema() {
  return {
    type: 'OBJECT',
    properties: {
      reply: S('1-3 short sentences: what was planned (block count, date range) and any block you had to shorten or shift so nothing overlaps'),
      question: S('Only if the request cannot be planned at all: one short question'),
      labels: {
        type: 'ARRAY',
        description: 'New labels the plan uses that are not in the existing label list',
        items: { type: 'OBJECT', properties: { name: S('Label name as the user wrote it'), color: S('Colour the user asked for; none if no colour', { enum: PLAN_COLOR_NAMES }) }, required: ['name', 'color'] },
      },
      events: {
        type: 'ARRAY',
        description: 'Every block, one item per block per date, in time order',
        items: {
          type: 'OBJECT',
          properties: {
            d: S('YYYY-MM-DD: the calendar date on which the block starts'),
            s: S('Start, HH:MM 24-hour'),
            e: S('End, HH:MM 24-hour. Earlier than s when the block runs past midnight; 00:00 = midnight'),
            t: S('Short title, max 6 words, without the label name, e.g. "Mixed practice", "Lunch + travel"'),
            l: S('Label: an existing label name or one from labels'),
            n: S('Optional note: targets or details, e.g. "Target: 24 questions"'),
          },
          required: ['d', 's', 'e', 't', 'l'],
        },
      },
      habits: {
        type: 'ARRAY',
        description: 'Only habits or targets the user explicitly asks to track',
        items: {
          type: 'OBJECT',
          properties: { name: S('Habit name, max 5 words'), frequency: S('How often', { enum: ['daily', 'weekdays', 'weekly'] }), note: S('Target, e.g. "42 on coaching days, 60 on Mon/Fri"') },
          required: ['name', 'frequency'],
        },
      },
    },
    required: ['reply', 'events'],
  };
}

export function buildPlanPrompt(input) {
  const labels = input.categories.map((c) => c.name || c.id).join(', ');
  return {
    system: [
      `You turn a person's written schedule into calendar blocks. Today is ${input.weekday}, ${input.today}; timezone ${input.timezone}.`,
      'Expand everything: "every day", day ranges and per-day lists become one block per date. Use the dates the person gives; if none, plan the next 7 days from today.',
      'd is the calendar date on which a block starts. A block that starts after midnight (e.g. 12:30 AM on Monday night) belongs to the next calendar date. A block that starts before midnight and ends after it keeps its start date and has e earlier than s.',
      'Blocks must never overlap. If two instructions collide, keep the more specific one and shorten or move the other as little as possible, and say so in reply.',
      'Follow the person\'s own rules about order and placement. Only add what they asked for; no extra blocks, no gaps filled in.',
      `Existing labels: ${labels}. Reuse one when the name matches (case-insensitive); otherwise add it to labels with the colour they asked for.`,
      'Put targets and details (question counts, topics) in n, not in the title.',
    ].join('\n'),
    user: input.message,
  };
}

const toMinutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** Validate the plan answer and turn it into an action. Blocks crossing midnight are split in two. */
export function planToAction(raw, input) {
  const existing = new Map(input.categories.flatMap((c) => [[c.id.toLowerCase(), c.id], [(c.name || '').toLowerCase(), c.id]]));
  const labels = new Map();
  for (const l of arr(raw?.labels)) {
    const name = str(l?.name, 40);
    if (name && !existing.has(name.toLowerCase())) labels.set(name.toLowerCase(), { name, color: PLAN_COLORS[l?.color] || PLAN_COLORS.none });
  }
  const labelOf = (v) => {
    const name = str(v, 40);
    const key = name.toLowerCase();
    if (existing.has(key)) return { category: existing.get(key) };
    if (!name) return { category: input.categories[0].id };
    if (!labels.has(key)) labels.set(key, { name, color: PLAN_COLORS.none });
    return { label: labels.get(key).name };
  };
  const events = [];
  const add = (e) => events.length < PLAN_MAX_EVENTS && events.push(e);
  for (const x of arr(raw?.events)) {
    if (!isDate(x?.d) || !isTime(x?.s) || !isTime(x?.e) || x.s === x.e) continue;
    const title = str(x?.t, 80);
    if (!title) continue;
    const base = { title, ...labelOf(x?.l), ...(str(x?.n, 300) && { note: str(x.n, 300) }) };
    if (toMinutes(x.e) > toMinutes(x.s)) add({ ...base, date: x.d, start: x.s, end: x.e });
    else {
      // Runs past midnight: the app's events stay within one date, so it becomes two back-to-back blocks.
      add({ ...base, date: x.d, start: x.s, end: '23:59' });
      if (x.e !== '00:00') add({ ...base, date: nextDay(x.d), start: '00:00', end: x.e, continued: true });
    }
  }
  events.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  const habits = arr(raw?.habits)
    .map((h) => ({ name: str(h?.name, 60), frequency: ['daily', 'weekdays', 'weekly'].includes(h?.frequency) ? h.frequency : 'daily', note: str(h?.note, 200) || undefined }))
    .filter((h) => h.name)
    .slice(0, 10);
  if (!events.length) return { intent: 'clarify', reply: str(raw?.question, 300) || str(raw?.reply, 300) || 'I could not find any blocks with a date and time in that plan.' };
  const used = new Set(events.filter((e) => e.label).map((e) => e.label.toLowerCase()));
  return {
    intent: 'plan',
    reply: str(raw?.reply, 600) || `Add ${events.length} blocks.`,
    labels: [...labels.values()].filter((l) => used.has(l.name.toLowerCase())),
    events,
    habits,
  };
}

async function interpretPlan(input, cfg, fetchImpl) {
  const { system, user } = buildPlanPrompt(input);
  const models = [...new Set([cfg.planModel, ...cfg.fallbacks])];
  const deadline = Date.now() + PLAN_BUDGET_MS;
  let lastErr;
  for (const model of models) {
    const left = deadline - Date.now();
    if (left < 5000) break;
    const generationConfig = { responseMimeType: 'application/json', responseSchema: planSchema(), maxOutputTokens: 32768 };
    if (!/^gemini-(1|2)\./.test(model)) generationConfig.thinkingConfig = { thinkingLevel: cfg.planThinkingLevel };
    const body = { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig };
    const t0 = performance.now();
    try {
      let data;
      try {
        data = await client.generate(model, body, { ...cfg, fetchImpl, timeoutMs: Math.min(cfg.planTimeoutMs, left) });
      } catch (err) {
        if (err?.code !== 'thinking_unsupported') throw err;
        delete body.generationConfig.thinkingConfig;
        data = await client.generate(model, body, { ...cfg, fetchImpl, timeoutMs: Math.min(cfg.planTimeoutMs, deadline - Date.now()) });
      }
      if (data?.candidates?.[0]?.finishReason === 'MAX_TOKENS') throw new AssistantError('bad_response', 'The plan was too long for one answer.', 502);
      const action = planToAction(readJSON(data), input);
      logTiming({ model, phase: 'done (plan)', t0, extra: `intent=${action.intent} blocks=${action.events?.length ?? 0}` });
      return { action, model };
    } catch (err) {
      lastErr = err;
      logTiming({ model, phase: 'failed (plan)', t0, extra: `code=${err?.code || err?.name}` });
      if (!(err instanceof AssistantError) || !RETRYABLE.has(err.code)) throw err;
    }
  }
  throw lastErr;
}

// =====================================================================
// Goal breakdown (mode "goal"): suggested quarterly targets for a yearly goal, and monthly ones
// for the current quarter. Only the goal and its progress so far are sent (never the calendar).
// The answer is a draft; the app shows it for editing and saves nothing until confirmed.
// =====================================================================
function cleanGoalInput(g) {
  if (!g || typeof g !== 'object') return null;
  const title = str(g.title, 80);
  const year = Number(g.year);
  if (!title || !Number.isInteger(year) || year < 2000 || year > 2100) return null;
  const type = g.type === 'milestone' ? 'milestone' : 'numeric';
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v) * 100) / 100 : 0);
  return {
    title,
    description: str(g.description, 600),
    year,
    type,
    target: type === 'numeric' ? num(g.target) : arr(g.milestones).length,
    unit: type === 'numeric' ? str(g.unit, 20) : 'milestones',
    milestones: arr(g.milestones).slice(0, 30).map((m) => str(m, 100)).filter(Boolean),
    // Progress so far per quarter (Q1..Q4), so past quarters can be shown as they actually went.
    done: [0, 1, 2, 3].map((i) => num(arr(g.done)[i])),
  };
}

export function goalSchema() {
  return {
    type: 'OBJECT',
    properties: {
      note: S('One or two sentences explaining the split (e.g. lighter in busy months, catch-up after a slow start)'),
      quarters: {
        type: 'ARRAY',
        description: 'Exactly four items, Q1 to Q4',
        items: { type: 'OBJECT', properties: { q: { type: 'INTEGER', description: '1-4' }, target: { type: 'NUMBER' }, focus: S('Short focus for the quarter, max 10 words') }, required: ['q', 'target'] },
      },
      months: {
        type: 'ARRAY',
        description: 'The three months of the current quarter only',
        items: { type: 'OBJECT', properties: { month: S('YYYY-MM'), target: { type: 'NUMBER' }, focus: S('Short focus, max 10 words') }, required: ['month', 'target'] },
      },
    },
    required: ['quarters'],
  };
}

const quarterOfDate = (iso) => Math.floor((Number(iso.slice(5, 7)) - 1) / 3) + 1;

export function buildGoalPrompt(input) {
  const g = input.goal;
  const inYear = String(g.year) === input.today.slice(0, 4);
  const curQ = inYear ? quarterOfDate(input.today) : 1;
  const months = [0, 1, 2].map((i) => `${g.year}-${String((curQ - 1) * 3 + 1 + i).padStart(2, '0')}`);
  return {
    curQ,
    months,
    system: [
      `Break a yearly goal into quarterly targets. Today is ${input.today}.`,
      `Goal for ${g.year}: "${g.title}"${g.description ? ` (${g.description})` : ''}. ${g.type === 'numeric' ? `Target: ${g.target} ${g.unit}.` : `Milestones, in order: ${g.milestones.join('; ')}. Targets are counts of milestones.`}`,
      `Done so far by quarter: ${g.done.map((d, i) => `Q${i + 1} ${d}`).join(', ')}.`,
      inYear ? `It is now Q${curQ}. Past quarters: use what was actually done. Spread what is left over the remaining quarters realistically, so the four add up to the target (a small stretch is fine).` : 'The year has not started; spread the target over the four quarters.',
      `Also give targets for the months of Q${curQ}: ${months.join(', ')}; they add up to Q${curQ}'s target (minus what is already done in past months of it).`,
      'Use whole numbers when the unit is countable (books, sessions, milestones).',
    ].join('\n'),
  };
}

/** Clean the draft: four quarters, months only from the current quarter, non-negative numbers. */
export function goalToAction(raw, input) {
  const { curQ, months } = buildGoalPrompt(input);
  const n = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v) * 100) / 100 : 0);
  const byQ = new Map(arr(raw?.quarters).map((x) => [Number(x?.q), x]));
  const quarters = [1, 2, 3, 4].map((q) => ({ q, target: n(byQ.get(q)?.target), focus: str(byQ.get(q)?.focus, 120) }));
  const byM = new Map(arr(raw?.months).map((x) => [str(x?.month, 7), x]));
  const monthsOut = months.map((m) => ({ month: m, target: n(byM.get(m)?.target), focus: str(byM.get(m)?.focus, 120) }));
  if (!quarters.some((q) => q.target > 0)) throw new AssistantError('bad_response', 'Gemini returned an empty breakdown.', 502);
  return { intent: 'goal_breakdown', reply: str(raw?.note, 400) || 'Here is a suggested split.', quarter: curQ, quarters, months: monthsOut };
}

async function interpretGoal(input, cfg, fetchImpl) {
  const { system } = buildGoalPrompt(input);
  const models = [...new Set([cfg.taskModel, ...cfg.fallbacks])];
  const deadline = Date.now() + 40000;
  let lastErr;
  for (const model of models) {
    const left = deadline - Date.now();
    if (left < 3000) break;
    const generationConfig = { responseMimeType: 'application/json', responseSchema: goalSchema() };
    if (!/^gemini-(1|2)\./.test(model)) generationConfig.thinkingConfig = { thinkingLevel: 'LOW' };
    const body = { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: 'Suggest the breakdown.' }] }], generationConfig };
    const t0 = performance.now();
    try {
      let data;
      try {
        data = await client.generate(model, body, { ...cfg, fetchImpl, timeoutMs: Math.min(30000, left) });
      } catch (err) {
        if (err?.code !== 'thinking_unsupported') throw err;
        delete body.generationConfig.thinkingConfig;
        data = await client.generate(model, body, { ...cfg, fetchImpl, timeoutMs: Math.min(30000, deadline - Date.now()) });
      }
      const action = goalToAction(readJSON(data), input);
      logTiming({ model, phase: 'done (goal)', t0, extra: `intent=${action.intent}` });
      return { action, model };
    } catch (err) {
      lastErr = err;
      logTiming({ model, phase: 'failed (goal)', t0, extra: `code=${err?.code || err?.name}` });
      if (!(err instanceof AssistantError) || !RETRYABLE.has(err.code)) throw err;
    }
  }
  throw lastErr;
}
