# Shavtsak

שבצ״ק is a Hebrew, right-to-left scheduler for one unit. It keeps people, missions, and the fairness table in one place, then fills open seats for the next few days.

There is no login. Everyone who opens the app can manage the unit. The people who get scheduled are the people created in ניהול משתמשים.

## Screens

| Screen | What it is |
| --- | --- |
| ניהול צדק | Fairness table. One row per person, one column per job, each cell a count of assignments |
| ניהול שיבוצים | Schedule. A timeline of today and tomorrow, with arrows to move the window |
| ניהול משימות | Missions the schedule is filled from: dates, hours, headcount, rank, qualifications |
| ניהול משתמשים | People, ranks, qualifications, and home / miluim status. Excel import and export live here |

The app opens on ניהול צדק. A loader covers the first load. If that load fails, the screen stays on a Hebrew retry.

## How a run fills seats

A run looks at each person’s status for today, tomorrow, and the day after. It opens seats only on those days.

A person takes a seat when all of these hold:

- They are in miluim for the whole shift (home, miluim, going, or returning)
- Their rank sits inside the mission’s range
- They hold every qualification the mission requires
- The shift does not overlap another assignment, and rest holds when the mission asks for it

Finished assignments stay and already count. Among people who can take the seat, the one furthest below that job’s average count gets it. Equal gaps go to the person whose rest is closest to eight hours, then to the higher weight, then to Hebrew name order. A seat nobody can take stays empty.

The rules are written out in [`api/scheduler/DESIGN.md`](api/scheduler/DESIGN.md).

## Stack

| Piece | Role |
| --- | --- |
| React, Vite, TypeScript, Tailwind | Hebrew UI |
| Node.js, Express, TypeScript | HTTP API and the scheduler |
| MongoDB | People, missions, jobs, assignments |
| `shared/` | Types and Excel helpers used by the app and the API |

The browser talks only to the API. The API is the only process that uses MongoDB.

```
Browser
  └── /api
        └── Node.js
              └── MongoDB
```

## Layout

```
app/        React client
api/        Express server, MongoDB models, scheduler
shared/     Types and Excel helpers
docs/       Architecture and agent notes
```

## Run locally

Node 22. Two terminals.

**API** — from `api/`:

```bash
npm install
```

Create `api/.env` with a MongoDB connection string:

```
MONGODB_URI=mongodb://localhost:27017/shavtsak
```

```bash
npm run dev
```

The API listens on port `3000`.

**App** — from `app/`:

```bash
npm install
npm run dev
```

Vite proxies `/api` to `http://localhost:3000`. Open the URL Vite prints (usually `http://localhost:5173`).

**One process.** Build the client, then start the API with `NODE_ENV=production`. It serves `app/dist` and the API on the same port:

```bash
npm install --prefix api
npm install --prefix app
npm run build --prefix app
```

```bash
# from api/, with MONGODB_URI set
set NODE_ENV=production
npm start
```

On macOS or Linux, use `NODE_ENV=production npm start` instead of `set`.

## Further reading

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — data, screens, and how the client loads
- [`api/scheduler/DESIGN.md`](api/scheduler/DESIGN.md) — eligibility, fairness, and the fill algorithm


## Live scheduling (development branch)

- Create a one-off mission by setting its start and end dates to the same day and selecting that weekday.
- In ניהול שיבוצים, select a mission and use the edit or add action. The live editor can add a locked manual assignment, record an actual finish, replace a person from an effective time, cancel a future seat, toggle its lock, or change the occurrence end and staffing.
- A run fills missing future intervals only. Existing seats, including locked ones, are retained. Clearing the future schedule leaves locked and started assignments intact.
- An occurrence edit does not edit the recurring template. Shortening retains the processed work; extension checks the continuing members. If reducing staffing, finish/cancel excess seats first.
- Set before/after rest thresholds per mission. Automatic placement respects them; manual overrides are allowed only for explicitly advisory thresholds, require a reason and never bypass overlap, qualification, rank or known presence. Missing data is not proof of actual rest.
- Fairness counts one occurrence per member, sums effective planned hours, and separately displays explicitly confirmed hours. Ranking is a heuristic (50% rest, 30% hours fairness, 20% assignment-count fairness), not a guaranteed mathematical optimum.
- The app is still unauthenticated. Do not expose it publicly or store real personal information in the Git repository.

### Before enabling live scheduling

Use a **test database** with MongoDB configured as a replica set (including a single-node replica set), or another transaction-capable deployment. Standalone MongoDB cannot safely execute the live editor's transactions; the editor rejects changes rather than saving them partially. Back up before migration. With the API stopped, set the test database MONGODB_URI in api/.env, then:

```bash
cd api
npm run migrate:segments
npm run migrate:segments -- --apply
npm run test:timeline
```

The first migration command is read-only; the second initializes cancellation flags and replaces the old unique index with the active segment index. It does not delete assignment rows. Keep the API as a single process; multi-instance write coordination and browser/database integration tests are still required before production. Server calendar defaults to Asia/Jerusalem; use that time zone on client devices too. Do not infer actual attendance for historical rows: confirmed hours require explicit recording.


### Hosted synthetic demo

Set `SHAVTSAK_DEMO_INIT=1` on the test service only, with `MONGODB_URI` explicitly targeting database `test`. On startup, an empty test database receives synthetic users, catalog entries and missions in a transaction, and receives a one-time marker. Existing data is never overwritten. Remove the flag after the first successful initialization. Do not enable on any real or shared data deployment.
