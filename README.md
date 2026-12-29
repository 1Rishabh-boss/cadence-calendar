# Cadence — responsive calendar with a Gemini voice assistant

A calendar app for desktop, tablet and phone. It has no runtime dependencies: just Node 22+ and the browser.

## Run it

```bash
cp .env.example .env      # then set GEMINI_API_KEY (optional)
npm start                 # http://127.0.0.1:3000
npm test                  # unit tests (parser, dates, Gemini fallback, asset list)
npm run typecheck         # TypeScript check of the JS sources (dev dependency only)
npm run check             # both
```

The app itself still needs nothing but Node: `typescript` is a dev dependency used only for checking.

### Keep it running on Windows

- **Starts at login:** `Cadence calendar` in the Windows Startup folder runs `scripts\start-hidden.vbs`, which
  starts the server in the background with no window, and restarts it within 5 seconds if it stops.
- **Open it:** the **Cadence** shortcut on the desktop (or `Start Cadence.bat`) starts the server if needed and opens
  http://127.0.0.1:3000.
- **Stop it:** run `Stop Cadence.bat`. To turn off auto-start, delete the shortcut from the Startup folder
  (press Win+R, type `shell:startup`) or turn it off under Settings → Apps → Startup.
- **Logs:** server output goes to `logs\server.log`.

To try it on an iPad or phone on the same Wi‑Fi, set `HOST=0.0.0.0` in `.env` and open `http://<your-PC-IP>:3000`.
Browsers only allow the microphone on `localhost` or over HTTPS, so on a LAN IP voice input falls back to typing.
Serve the app over HTTPS (for example behind a reverse proxy or tunnel) to use voice from other devices.

## Gemini and security

- The browser only ever calls `POST /api/assistant` on its own server. `server/gemini.js` calls Gemini with the key from
  `GEMINI_API_KEY`, sent as a request header. The key never reaches the page.
- The endpoint accepts same-origin JSON only, caps body size, rate-limits by IP (20/min), validates and trims input, and
  constrains Gemini to a JSON schema of calendar actions. Upstream errors are returned as generic messages.
- Gemini only *interprets* a request. Create, edit, move and delete actions come back as a confirmation card and are
  applied in the browser only after you press **Confirm**. Every request is recorded in **Assistant → Activity**,
  with what changed, when, by voice or typed, and an Undo.
- Models: `GEMINI_MODEL` (default `gemini-3.5-flash`) is tried first. If it is overloaded, retired, times out or
  returns an incomplete answer (for example a new event without a date or time), the server tries each model in
  `GEMINI_FALLBACK_MODELS` (default `gemini-3.5-flash-lite,gemini-flash-latest`), all within about 26 seconds.
- Fallbacks: with no key, a network failure, Gemini errors, or offline, requests are handled by the on-device parser
  (`public/js/parser.js`). Voice uses the browser's speech recognition when available, otherwise it records a clip for Gemini.
  If the microphone is blocked or unsupported, the app says so and you can type instead.

## Features

- **Views:** Week time grid (desktop/tablet), Day, Month, and a mobile agenda with a date strip, event cards, free-time
  gaps, a current-time marker and unscheduled tasks.
- **Events:** create, edit, duplicate, reschedule, delete. Each event has a title, description, date, start/end time,
  recurrence (daily, weekdays, weekly, monthly; "this event" or "all events" edits), reminder, invitees,
  location, priority and category.
- **Bulk delete:** ask the assistant to "clear everything on screen", "clear my week", "cancel all meetings tomorrow"
  or "delete all my events". The confirmation card shows the count and the events, and one Undo restores them all.
  For a date range, repeating events lose only the dates in that range. **Settings → Clear all events & tasks**
  empties the calendar, also with Undo.
- **Day hours:** the day and week grids run from 5 AM to 4 AM the next morning by default (**Settings → Day starts
  at / Day ends at**). After-midnight events show at the bottom of the evening before; an event can't be dragged
  across midnight (it snaps to whichever side most of it is on). Anything in the gap between the end and start hour
  is pinned to the top of its day with a dashed edge. In a week view, events between midnight and 4 AM on the
  week's first day appear in the previous week's last column; the month view and the phone agenda list every event
  by its real date.
- **Categories:** Work/Deep Work, Meetings, Personal, Study, Health, plus custom labels with colors; sidebar filters.
- **Rescheduling:** mouse drag to move or resize (15-minute snap); on touch, long-press to drag or use the "⋯" quick
  sheet; on the keyboard, Alt + arrow keys (Alt + Shift + ↑/↓ resizes). Unscheduled tasks can be dragged onto the week.
- **Also:** search (`/`), keyboard shortcuts (N, T, D/W/M, A for assistant, V for voice — full list under the keyboard icon), dark mode, high-contrast mode, in-app and desktop reminders,
  storage in `localStorage` with a demo schedule, JSON export.

## Habits

The **Habits** tab (next to Calendar in the header; key `H`, back with `C`, or open `/#habits`) is a habit tracker
in a flat, Nothing-style look: dot-matrix figures, mono labels, hairline borders.

- **Habits:** create, edit, reorder (drag the grip or use the arrows in **Manage**), archive (history kept) and
  delete (with Undo). Each has a name, icon, colour, category, frequency (daily, weekdays, chosen days, or N times a
  week), optional time and duration, and an optional reminder.
- **Tracker:** Day, Week, Month, Quarter and Year views with ◀ ▶ and Today. Week and Month are a grid (rows are dates,
  columns are habits): tap a circle to check a habit off, with an Undo toast. Each day shows a dot bar and a
  percentage; Month adds a weekly summary row; Quarter and Year show completion per week or per month. Arrow keys move
  between circles; Space checks one off.
- **Dashboard:** today's progress, current and longest streak (days where every due habit was done), total check-ins
  and the average for the selected period; a trend chart (daily, weekly, monthly, quarterly; with a table view), a
  per-habit breakdown with its strongest and weakest habit, best weekday (last 12 weeks), and an 18-week heatmap
  whose days open in Day view. A small task list (the same unscheduled tasks as the calendar) has Clear completed and
  Clear all, and a quote card rotates every 20 seconds.
- **How completion is counted:** only days a habit is scheduled count. Today counts once it is done, so an unfinished
  day never lowers your numbers. An N-times-a-week habit counts as behind only once the remaining days can no longer
  fit the sessions.
- **Calendar routines:** give a habit a time and it can become a repeating calendar event (or link it to an existing
  event, such as "Morning run"). That event gets a small check-off button on today's and past days. A routine the
  habit created follows the habit's name, time and days, and is removed with the habit. A linked event of your own
  keeps its title and days, and stays when the habit is deleted. Dragging the event on the calendar moves the
  habit's time too.
- **Assistant:** understands, for example, "Mark my workout and reading habits complete", "Add a daily water habit
  at 9 AM", "Show my weakest habit this month" and "Schedule a 30-minute meditation routine every evening". Creating,
  editing and deleting habits shows a confirmation card first. Checking habits off applies immediately, with Undo in the
  chat, the toast and the Activity tab. All of these also work offline through the on-device parser
  (`public/js/habitParser.js`). If a lighter fallback model leaves out a new habit's time or frequency, the app fills
  in only those gaps from the on-device reading of the same words.
- **Blip:** a small companion on both tabs, and a quick command box. Click Blip (or press **B**) and tell it what
  to do: "add a task to buy groceries", "mark my workout done", "schedule lunch with Sam tomorrow at 1", "add a
  daily water habit at 9 AM". It uses the same assistant (Gemini, or the on-device parser offline), the same
  confirmation cards, Undo and Activity history, and the mic works there too, all without opening the assistant
  panel (the ✦ button in Blip's chat opens it when you want the full view). Its eyes follow the pointer; it cheers
  check-ins, dances when the day is complete, "thinks" while working, and naps after 90 idle seconds. Drag it onto
  the little house to let it rest; double-click it (or press H while it's focused) to wake it. It wanders only on
  the Habits tab, stays still under *reduced motion*, and can be turned off in **Settings → Blip**.
- **Tasks from the assistant:** "add a task to …" or "put … on my to-do list" creates an unscheduled task (no date
  or time). With a date or time it becomes a calendar event instead.

There is no sign-in: like events, habits and check-ins live in this browser's `localStorage` (and in Export JSON).
"Clear all events & tasks" keeps habits.

## Layout by screen size

| Width       | Layout |
|-------------|--------|
| ≥ 1280px    | Sidebar + week grid + docked assistant panel |
| 1100–1279px | Sidebar (collapsible) + week grid; assistant overlays |
| 768–1099px  | Week grid; sidebar becomes a drawer; floating "New event" button; larger touch targets |
| < 768px     | Daily agenda, month with dots, bottom navigation with a central mic button, bottom-sheet dialogs |

The Calendar/Habits tabs show labels from 1500px and icons below that. To make room for them, the search field
becomes an icon below 1100px, the brand name shows from 1400px, and phones use short titles ("Dec 2026"). The Habits
dashboard uses a container query: two columns when it is wider than 940px, one column below that.

## Performance notes

- The server compresses static files with Brotli or gzip once, keeps them in memory, and answers repeat requests with
  `304 Not Modified` via ETags. Files are still revalidated on every load, so edits show up on refresh.
- `index.html` preloads every module so they download in parallel. `test/assets.test.js` fails if that list drifts.
- `store.occurrences()` caches expanded recurring events until the next data change. Date arithmetic uses cached
  integer day numbers, and `test/date.test.js` pins it to the original `Date`-based results across DST changes.
- Views skip DOM replacement when their HTML is unchanged (`setHTML` in `ui.js`). Activity-log changes don't redraw the
  calendar, and the Activity list is built only when that tab is visible.
- Search is debounced (120 ms) over an index rebuilt only when data changes. Interim speech results are drawn at most
  once per frame, and a double-tap on the mic is ignored.
- Habit statistics (`public/js/habitStats.js`, pure and unit-tested) are computed once per data change and memoised;
  a check-off or a view change re-renders in about 15–25 ms, including Year view.
- Type checking: files marked `// @ts-check` (date, recurrence, store, actions, parser, habitStats, habitParser,
  dotmatrix, server) are fully checked.
  The DOM-heavy UI modules are not annotated yet.

## Structure

```
server.js            static files, security headers, /api/health, /api/assistant
server/gemini.js     Gemini call, prompt, response schema, validation
public/index.html    shell and icon sprite
public/css/styles.css
public/js/           app, calendar views, drag, event dialog, assistant, voice, parser, store, recurrence…
public/js/habits.js  Habits tab: tracker, dashboard, editor, manager, check-ins
public/js/habitStats.js, habitParser.js, dotmatrix.js, blip.js
test/                node:test tests (parser, habits, Gemini sanitising, dates, assets)
```
