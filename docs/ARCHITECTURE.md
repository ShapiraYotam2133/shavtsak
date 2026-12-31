# Architecture

Shavtsak (שבצ״ק) is a Hebrew, right-to-left scheduler for one unit. It runs in a browser on any screen size. One kind of user operates it, so the app has no login and no logout. The people who are scheduled are the people created in ניהול משתמשים. A schedule run fills the next day from today's schedule, then writes טבלת צדק (the fairness table). That table has one row for every person in ניהול משתמשים. Fairness comes first: job counts stay as close to the mean as possible. When those gaps match, the rest gap closest to eight hours wins. A weight breaks the remaining ties.

This document is the target shape. The running app still follows the previous model until that code changes.

## Planning day

The schedule view and run select a single local calendar day from 05:00 to 05:00 the next morning. New openings start within that interval; a shift crossing its end retains its actual end time and requires attendance for the entire assigned span. Existing assignments remain intact. Attendance from neighboring dates is still used, and work beyond the visible interval is not otherwise generated.

## Stack

| Layer | Choice | Role |
| --- | --- | --- |
| UI | React, Vite, TypeScript, Tailwind | Hebrew UI on any screen size. Contexts hold screen state and loaded data. There is no signed-in user |
| API | Node.js, TypeScript | One payload, saves and requests, next-day scheduling, the fairness table |
| Primary store | MongoDB | People, jobs, assignments, the fairness table |

Shared TypeScript types and the pure eligibility check are imported by the client and the server.

```
shavtsak/
  app/             React + Vite + Tailwind. contexts: ui, interface, error, load
  server/          Node.js HTTP API
  shared/          Types and pure eligibility. No database access
  docs/            Architecture, agent rules, changelog
```

The client talks only to the API. The server is the only process that uses MongoDB.

```
Browser (Hebrew, RTL)
    │  one payload at open, then small writes
    ▼
Node.js API
    └── MongoDB    people, jobs, assignments, fairness table
```

## Weak network

Wi-Fi at the unit may be slow or may drop. The client asks for the unit payload once, when the app opens. Until that payload arrives, the only screen is a loader. There is no partial board.

- The payload is stored on the device. If a later request fails, the last payload stays on screen.
- A failed open stays on the loader with a Hebrew retry.
- A save or a schedule request sends only that change and is safe to retry. The screen shows waiting or failure in Hebrew.
- Hashed static files stay in the browser cache.
- Reads happen at open and when the user retries. The app has no polling and no live socket.
- Choosing a person uses the shared eligibility check on the device.

## Users

The app has one kind of user. There is no login page, no logout, and no type 1, type 2, or type 3. Every management action is available. The people who appear on the schedule and on טבלת צדק are the people created in ניהול משתמשים.

Any screen size opens the app. A wide viewport does not set an error and does not replace the shell. Phone and desktop both show the management shell.

## Domain

### Person

Created and edited in ניהול משתמשים. Each person is scheduled and has one row on טבלת צדק.

- Hebrew name
- `name`, unique
- Rank
- Achieved qualifications
- For each day in the period, a status of home (בית) or miluim (מילואים)

Seed data and Excel samples are fictional. A person has no type.

### Rank

Catalog order, low to high: חייל, מפקד, סמל, מ״מ, רס״פ, מ״פ, סמ״פ, סמג״ד, מג״ד. A job's minimum and maximum use this order. Scheduling compares the catalog rank id, and more than one name can share that id. Screens show the Hebrew name. Each rank stores a color, and ניהול משתמשים paints the rank with that color.

### Job

An individual job counted on טבלת צדק. A mission stores that job's id. Seed names include שמירה and מטבח.

- Hebrew name

### Mission

A mission runs on the selected weekdays between a start date and an end date. A schedule run fills only the next day. Each slot on that day is handled by one person. A shift may finish the next day when the end hour is at or before the start hour.

- Hebrew name
- Job id
- Start date and end date
- Weekdays, any of Sunday through Saturday
- Required number of members that day
- Start hour and end hour, on a quarter hour (00, 15, 30, or 45), the same on each selected day
- Minimum rank and maximum rank
- Required qualifications, if any. Each one is the Hebrew name from the qualifications collection

### Eligibility

All of these are required. The shared function and the server use the same check.

- The person is in ניהול משתמשים.
- Their rank is between the job's minimum and maximum, inclusive.
- Every required qualification is one they have achieved. A job with no qualifications skips this check.
- Their status on that day is miluim, except the home day immediately after a miluim day. Any other home day is not assigned. The first day of the period has no previous day, so a home day then is not assigned.
- On the first miluim day after a home day, the job starts at or after the miluim minimum work time. On the home day after a miluim day, the job ends at or before the home maximum work time. Both values are clock times, not dates. A job that crosses either time is refused. With no option saved, the first miluim day has no minimum work time and every home day is refused.
- The job's day is inside the schedule start date and end date.
- They are not already on another job that overlaps that day and time.

### Transition hours

One record for the unit. The algorithm uses it as the schedule window.

- Start date and end date of the schedule.
- Home maximum work time. A clock time, not a date. On a person's home day after a miluim day, the person is not assigned after this time. Slots that end at or before that time may be filled. Later home days stay empty.
- Miluim minimum work time. A clock time, not a date. On a person's first miluim day after a home day, the person is not assigned before this time.

The previous day is the previous day in the period. These times apply to every person.

### Fairness table

טבלת צדק has one row for every person created in ניהול משתמשים, including a person with no assignment. ניהול צדק is the screen for that table.

Each row is one person. Each column is one job. The cell counts assignments whose mission stores that job's id. A person or job with none stays in the table at zero.

## Schedule

A run schedules the next day from today's schedule.

1. Today's assignments stay. They already count on טבלת צדק.
2. Expand each job that falls on the next day into slots, with the required number of members.
3. Keep only people who pass eligibility for that day.
4. Give the slot to the eligible person furthest below the current mean job count.
5. When two people are equally far from the mean, the person whose gap to the neighboring missions is closest to eight hours wins.
6. When that rest gap is also equal, the higher assignment weight wins. That weight is stored on the assignment and defaults to 1.
7. When the assignment weight is also equal, Hebrew name order decides, so the same inputs produce the same schedule.
8. Update the counts and repeat. A later pass fills a seat that is still empty when a person can take it, including by moving a generated assignment when both seats can end filled. A slot nobody can fill stays empty.
9. Store the next day's assignments and refresh טבלת צדק for every person in ניהול משתמשים.

The assignment weight does not pull a person ahead of someone further below the mean.

## MongoDB

| Collection | Contents |
| --- | --- |
| `militaryRanks` | Hebrew name, English name, numeric `rank_id`. MongoDB assigns the id. Several ranks can share one `rank_id` |
| `qualifications` | Hebrew name and English name. MongoDB assigns the id. Both names are unique |
| `users` | Unique name, rank, qualifications, day status |
| `jobs` | Hebrew name. Fairness counts this. Seed includes שמירה and מטבח |
| `missions` | Job id, start date, end date, weekdays, minimum members, maximum members, start hour, end hour, min rank, max rank, qualifications, require break |
| `transitionHours` | Schedule start and end dates, home maximum work time, miluim minimum work time |
| `assignments` | Person, job, day, slot, eligibility snapshot (weight defaults to 1), done |
| `fairness` | One row per person in `users`: job count, mean, weight, gap from the mean |

Indexes: unique military-rank Hebrew name, unique military-rank English name, unique qualification Hebrew name, unique qualification English name, unique user name, unique assignment key of job + day + slot, unique fairness row per person.

`api/db/scripts/run_seed_test.ts` inserts every JSON file in `api/db/seed` into the database named `test`. `api/db/scripts/empty_db_test.ts` deletes the documents in every collection there. `api/db/scripts/init_test.ts` empties that database, then inserts the seeds. All three refuse to run when `NODE_ENV` is production or the URI database is not `test`. They are not part of deployment.

ניהול שיבוצים is a gantt that opens on today and tomorrow. Arrows move the window one day back or forward. Time runs left to right. A mission is a bar stretched across its hours, on a grey lane, with a small gap so neighboring missions stay separate. Overlapping missions stack downward. A mission with an assignee is light green. A mission with none is light red. The clicked mission uses a darker shade of that same color. A shift whose end hour is at or before its start hour continues into the next day. Grey lines mark the hours and sit under the bars. A red line marks the current time, and a black line marks midnight. A panel on the right lists the selected day's missions in those same colors, today until another day or mission is chosen. Choosing a mission opens a compact detail row under the name: hours, minimum and maximum members, rank, qualifications, weekdays, break, and assignees.

An assignment is done when a person has it and the current time is at or after its end. The operator can add assignments from a job until the day reaches that mission’s maximum. A schedule run fills empty seats up to the minimum and leaves anyone above the minimum in place. שינוי and מחיקה are available once a mission is selected. יצירת שיבוץ runs on the first click. הוספה and שינוי list the people for the job, with the maximum and the selected count at the top. A person who cannot be selected is red and disabled. Rest does not make someone unselectable in הוספה or שינוי. The scheduler is the only place that requires rest. A click selects a person who can be selected, and a click on a selected person unselects them. Selection stops at the maximum, and the remaining people who could be selected turn grey. הוספה stays inactive until at least one person is selected and the day would not pass the maximum. Changing assignees leaves the job and day in place. Changing hours stores them on that assignment and checks eligibility against the new range. Hours equal to the mission are not stored. Empty seats and assignments with no hours of their own keep the mission clock. Empty seats are shown in blue.

## API

JSON over HTTP. Paths stay English. User-facing text is Hebrew. Errors return a stable code and a Hebrew message.

- Open the app and receive the unit payload: people, jobs, today's schedule, the next day's assignments, and טבלת צדק
- People, Excel import, day status, jobs, the transition-hours option
- Missions: `POST /api/missions` creates one, `PUT /api/missions/:id` updates one, and `DELETE /api/missions/:id` deletes one and its assignments. ניהול משימות uses these for הוספה, עדכון, and מחיקה
- Schedule run for the next day, which refreshes טבלת צדק

Excel import reads `import_users.xlsx`. The header starts with חייל and תפקיד. Every later header cell is one job from the jobs catalog. A cell with `v` or `V` means that person holds that job, and those names are stored as their qualifications. Empty job cells are skipped. A new name becomes a person in ניהול משתמשים. A repeated name updates that person's rank and jobs, and leaves day status as it is. An empty rank cell stores no rank. A named rank and every job column must already exist. A missing column, an unknown person, a repeated name, an unknown rank, or an unknown job rejects the sheet. ייצוא writes the same חייל and תפקיד headers to משתמשים.xlsx.

## App

The app is a Hebrew interface on any screen size. Direction is `rtl`, language is `he`. There is no login page and no logout. `App` is the shell: the section name on top, the main section and action bar in the middle, and the navigation bar below. The route sets the name and the component in the main section. That component supplies the action bar when it defines actions. The navigation bar has four sections:

| Section | Role |
| --- | --- |
| ניהול שיבוצים | The schedule. Today's assignments are the baseline. The next day is what the last run filled |
| ניהול משימות | Jobs the next day is filled from. Cards stay one size. A click selects one mission and shows its days, dates, and staffing in that card. בחירה selects several. עדכון needs one selection, and מחיקה needs any selection, the same rules and order as ניהול משתמשים |
| ניהול משתמשים | The people who are scheduled. הוספה and עדכון edit name, rank, and qualifications. An empty rank is stored, and that person is not scheduled. מחיקה removes the person and their assignments. ייצוא sits beside the search and downloads every person to משתמשים.xlsx. דוח 1 sits beside it. It is green while the newest status timestamp is still before 16:00 on the next calendar day, and red after that. Choosing it reads a דוח 1 sheet and updates status for people who already exist, then stores that server time. Each card shows today on the left of the header, and tomorrow and the day after to the left of the id. Only today's status has a faint background. Under the search, a small line shows when those statuses were last updated, as day/month hour:minute. Creating a person here adds their row on טבלת צדק |
| ניהול צדק | טבלת צדק, one row for every person in ניהול משתמשים |

ראשי and השיבוץ שלי are not in the bar. יציאה is not in the bar. The shell opens on ניהול צדק.

Four React contexts own the app state. `uiContext` and `interfaceContext` load from one stub payload until open calls the API.

| Context | Holds |
| --- | --- |
| `uiContext` | The loader flag and which action modal is open |
| `interfaceContext` | The unit payload: people, jobs, today's schedule, the next day's assignments, and טבלת צדק |
| `errorContext` | The current error message. When it is set, `ErrorPage` is the only screen |
| `loadContext` | The open load. `LoadingPage` is the only screen while the stub payload is on the way, and after a failed open it keeps the loader with a Hebrew retry |

There is no signed-in user, so nothing gates the shell on a session. Choosing a section shows it on the page. A later action that fails leaves the last payload on screen. Waiting and failure are Hebrew.

## Out of scope

One unit. No login and no second user type. No personal home and no "my assignment" view. No payroll, no attendance, and no real-time updates. No weapons, operational orders, or a native app. No second set of eligibility rules in the UI.

## Assignment timeline (development increment)

New assignments store a `timeline` snapshot containing a deterministic mission/day occurrence key, mission name, fairness category, planned clocks and full start/end instants, and the applicable rest flag. These are planned times, not evidence of actual attendance. The scheduler and schedule reads prefer the snapshot; older rows still resolve their hours and category from the mission. An explicit assignment retime changes the planned snapshot. Local-calendar interpretation follows the server's configured timezone. The separate occurrence collection, historical backfill, actual-work intervals, edit/cancellation history and lock enforcement are subsequent increments; existing delete operations are not yet history-safe.

## Materialized mission occurrences

The `missionOccurrences` collection holds an independent plan per mission/date. The built-in string `_id` is the same occurrence key as the assignment timeline. Automatic and manual creation materialize the occurrence with an idempotent upsert. Later scheduling for that date uses the saved occurrence rather than mutable recurrence settings. Dates without a stored occurrence still use the definition. `GET /api/schedule` includes persisted occurrence records. Legacy assignments remain readable; migrating them, actual-time segments, cancellation/shortening and UI editing are follow-up increments. Existing destructive edits must not be used for historical work until those protections are complete.

Before template updates, saved assignment dates are materialized and missing timeline snapshots are filled using the old definition (not reconstructed actual attendance). Until explicit historical edit operations are available, the mission DELETE route refuses missions with assignments or materialized occurrences, and in-place assignment changes, retime and removal refuse already-started or unresolvable assignments. This is an interim development safeguard, not the finished live editing workflow. Do not deploy this increment by itself where live editing is required.

### Completed-work imports and access protection

The schedule import workflow accepts a structured Excel/TSV table or an image of a
straight, ruled table. Hebrew/English OCR runs in the browser using locally served
Tesseract assets; the original image is never posted to the API. The importer wrapper is included with the initial app bundle, and OCR workers and language data load only during image import. Missing static and OCR assets return HTTP 404 instead of the SPA HTML shell. OCR is approximate:
all detected rows require review and explicit person, existing mission, and occurrence
date selection. Unambiguous full-name or first-name matches populate person fields locally; ambiguous names require review. Ordered lines from a photographed cell map the first name to a paired catalog role named “מפקד” followed by the base task name; subsequent lines map to the base task. This inference applies only to image input and is never a substitute for review. The user's local timezone must match the app calendar timezone.
The API previews and commits the same validation independently, in a transaction,
rejecting overlaps, out-of-range dates, over-capacity rows, and work not yet started. An explicitly confirmed in-progress import records the actual start, locks the planned range, and does not record an actual end.
Exact historic records are idempotent. Confirmed timestamps contribute to fairness;
current ranks and availability are not assumed to describe past work.

Roster import may create marked qualification columns; attendance import can create
unrecognized people with no rank or qualifications. These remain unqualified until
reviewed. Personal numbers are excluded from client import requests. Empty catalogs
return empty arrays; an empty rank catalog initializes from the existing rank seed,
and fairness categories can be explicitly created in the mission editor.

Before using any real data, configure a strong unique APP_ACCESS_PASSWORD and
optionally APP_ACCESS_USERNAME (default operator) in the API service environment.
HTTP Basic authentication then protects both the static application and API; this is
a single shared operator account, not per-user access control. Production import
endpoints reject requests when the password is not configured. The health endpoint
returns only a fixed status. Do not use real sensitive data on an unapproved public
cloud service. No actual roster or schedule files are part of this change.

Limitations: PDF and arbitrary spreadsheet layouts are not supported yet. Structured
Excel/TSV supports the legacy columns משימה, שם, התחלה, סיום with text timestamps YYYY-MM-DD HH:mm, or separate columns תאריך, שעת התחלה, שעת סיום, משימה, שם. The new format accepts ISO/local calendar dates and ordinary Excel date/time serials. The date denotes the actual calendar start; an end clock earlier than or equal to the start is on the following date.
Historical imports require existing mission definitions. Explicit historical reuse allows a recurring template to be materialized on a date before its configured start, respecting its weekday and clock range, without changing the template. Existing occurrence snapshots take precedence, including cancelled occurrences. OCR accuracy depends on
image quality and table borders. Future assignments use the existing live editor.

### Historical import grid and recurring shift setup

The browser renders historical import drafts as a time-by-category grid. Multiple
people sharing an interval occupy a single cell, and the grid aligns different
durations across rows. Same-category overlapping intervals occupy separate columns.
Selecting a cell exposes names and mission mappings; detailed edits stay available
in list view. The row timing editor accepts an explicit custom interval or copies
the selected occurrence range on request, moves only that draft row, and resets
affected cell approvals and previews. Server-side historical range checks remain
unchanged. Resolved cells can be reviewed in bulk, unresolved cells are flagged, and optional cell approval does not write to the database. The sticky footer previews and confirms the entire import. Empty placeholders are not sent to the import API. Automatic mission
matching requires a unique name/time match, respecting the occurrence date at midnight.
OCR detects rulings using local contrast rather than only absolute darkness, and applies a conservative small-angle deskew when supported by the image. The clock column is retried with a numeric whitelist; one unreadable interior interval can be inferred from adjacent recognized endpoints and is always flagged for manual review. Known catalog labels may identify sections in a free-text column; unfamiliar text stays unresolved instead of creating records automatically.
OCR uses the contiguous clock sequence to locate the table body; an explicit clock
range at the start of a merged cell may override its visual range. Unique first-
or last-name matches are resolved without guessing ambiguous candidates. Source
lines remain visible: explicitly external personnel can be excluded reversibly,
and annotations and mixed-period cells require review. Per-row validation reasons
explain why a cell cannot be approved. Excluded rows are not submitted to the API.
Existing mission definitions can also populate a blank grid for a selected 05:00-to-05:00 planning day, including full intersecting shifts that have started. Exact repeats are deduplicated and in-progress records can later be confirmed as completed. Preview shows distinct new, confirmed, duplicate and error counts.

A mission creator may request a full-day series of equal-duration shifts through
`POST /api/missions/series`. The server expands the chosen shift, validates its catalog
references, refuses duplicate matching definitions in overlapping date ranges, and
inserts the entire series in a transaction. This creates definitions only, not
assignments. Every shift shares the same category, rank range, qualifications, and
rest settings. It is limited to all seven weekdays and whole-day subdivisions
of one to twelve hours; mixed-role requirements and conditional linked work are not
part of this series workflow.

### Open-ended mission definitions and stopping

A mission may use an implicit category (the API finds or creates a fairness job
with its name). Existing explicit category ids remain supported, and edits that
keep the same name retain the old category. A renamed mission creates or resolves
its new category; old assignment snapshots remain in their original categories.

An empty start date defaults to the server calendar's today, and an empty end
date is stored as the open-ended sentinel `9999-12-31`. Recurrence expansion
uses a finite horizon for the sentinel; callers checking specific dates pass
an explicit date range. Dates are still available for planned one-time work and
past imports. The UI shows the open-ended interval as “until further notice.”

Stopping a selected definition stops all active definitions with the same name
and fairness category. This is an explicit transaction. The definition is
retained with a stop timestamp, historical rows are retained, future rows and
occurrences are marked cancelled, and active planned spans are shortened at the
stop timestamp. A stop does not infer actual attendance. Cancelled occurrences
remain materialized keys but cannot generate new work. Stopped definitions are
hidden by default on the mission screen and cannot be reopened by editing.






### External overlaps and one-day additions

A reviewed external import can opt into overlap acceptance independently of the optional
note. Preview and commit use the same flag; overlapping rows retain the warning as an
override reason, including the conflicting assignment's recorded interval. Unknown
people, invalid intervals, capacity errors and incompatible historical records still
block the import. The ordinary live editor, split operation and scheduler retain their
normal overlap and rest checks.

The daily schedule can create a one-off definition with optional locked members. The
mission, category, materialized occurrence and initial assignments are saved in a single
transaction; qualification, presence, overlap and rest checks apply to selected directory
members. Remaining required seats go through ordinary scheduling. An explicitly confirmed
temporary helper on a not-yet-ended occurrence is stored as a locked planned assignment
by name without creating a directory entry. This helper contributes to occurrence
coverage but is not an automatic candidate; when needed only the occurrence maximum,
not its required minimum, increases. The operator confirms eligibility and presence for
the unregistered helper manually. None of these planned records certifies actual work.
