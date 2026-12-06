# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/claude-code) when working with this codebase.

## Project Overview

Ghost is a personal dashboard application with a micro-app architecture. Each feature (morning tracker, exercise tracker, shopping list, tasks, video games, meal prep) is a self-contained module that shares a common database and UI framework.

## Tech Stack

- **SvelteKit 5** with TypeScript - uses runes (`$state`, `$props`, `$derived`) and `{@render}` for snippets
- **Tailwind CSS 4** - utility-first styling via `@tailwindcss/vite` plugin
- **Bun** - JavaScript runtime, package manager, and bundler
- **SQLite** via `bun:sqlite` - Bun's built-in SQLite driver, local database stored at `data/ghost.db`
- **Drizzle ORM** - type-safe database queries and migrations

## Common Commands

```bash
bun run dev          # Start dev server on localhost:5173
bun run check        # Run TypeScript/Svelte type checking
bun run db:generate  # Generate migrations after schema changes
bun run db:migrate   # Apply pending migrations
bun run db:seed      # Seed database with sample data
bun run db:seed-games # Seed video games database
```

## Architecture Patterns

### Micro-App Structure
Each feature lives in its own route directory with:
- `+page.svelte` - UI component
- `+page.server.ts` - Server-side data loading and form actions

For complex features, extract reusable components and services:
- `src/lib/components/{feature}/` - Feature-specific components
- `src/lib/services/{feature}.ts` - Database operations and business logic

### Database Schema
All tables are defined in `src/lib/db/schema.ts` using Drizzle's SQLite schema builder. After changes:
1. Run `bun run db:generate` to create migration
2. Run `bun run db:migrate` to apply it

### Form Handling
Uses SvelteKit's `use:enhance` for progressive enhancement with optimistic updates. Pattern:
```svelte
<form method="POST" action="?/actionName" use:enhance={() => {
  // Optimistic update here
  return async ({ update }) => {
    await update({ reset: false });
  };
}}>
```

### Styling Conventions
- CSS variables defined in `src/app.css` for theming (`--color-bg`, `--color-surface`, `--color-accent`, etc.)
- Dark theme with cyan "ghost in the machine" aesthetic
- Use Tailwind utilities with CSS variables: `class="bg-[var(--color-surface)]"`
- See `DESIGN.md` for full visual design guide (colors, icons, effects)

## Key Files

- `src/lib/db/schema.ts` - Database schema definitions
- `src/lib/db/index.ts` - Database connection
- `src/lib/services/` - Service layer for database operations
- `src/lib/components/` - Reusable UI components
- `src/routes/+layout.svelte` - App shell with navigation
- `src/app.css` - Global styles and CSS variables
- `drizzle.config.ts` - Drizzle ORM configuration

## Adding a New Micro-App

1. Create route directory: `src/routes/{app-name}/`
2. Add `+page.svelte` and `+page.server.ts`
3. Add database tables to `src/lib/db/schema.ts`
4. Run `bun run db:generate && bun run db:migrate`
5. Enable nav link in `src/routes/+layout.svelte` (set `enabled: true`)

## Current Micro-Apps

### Morning Tracker (`/morning`)
Tracks daily metrics and morning habits:
- **Numeric fields**: weight, walkDistance, walkIncline
- **Boolean habits**: breakfast, brush, floss, shower, shake
- **Features**: ±5 day view, streak calculation, copy yesterday's walk data

### Task Tracker (`/tasks`)
Kanban-style task management with three columns (Todo, In Progress, Done):
- **Drag-and-drop**: Uses `svelte-dnd-action` for reordering and moving between columns
- **Labels**: Color-coded tags that can be assigned to tasks
- **Features**: Rapid task entry (Enter to add, stay in form), inline editing, delete confirmation modal
- **Architecture**: Extracted components in `src/lib/components/tasks/`, service layer in `src/lib/services/tasks.ts`

### Exercise Tracker (`/exercise`)
7-day workout rotation with machine-focused exercises for beginners:
- **Workout types**: Upper Push (Mon/Fri), Lower (Tue/Sat), Upper Pull (Wed/Sun), Recovery (Thu)
- **Always-Do Stack**: Daily cardio (walking), core work, and mobility stretches shown in chronological workout order
- **Set logging**: Track reps/weight for each set with optimistic updates
- **Historical comparison**: Shows last workout of same type for progressive overload
- **Beginner-friendly**: Detailed instructions with starter weights for each exercise
- **Glossary system**: Hover tooltips for exercise terminology (muscles, equipment, movements)
- **Architecture**: Exercise definitions in `src/lib/data/exercises.ts`, glossary in `src/lib/data/glossary.ts`, components in `src/lib/components/exercise/`

### Shopping List (`/shopping`)
Kanban-style shopping list with two columns (To Buy, Ordered):
- **Drag-and-drop**: Reorder items within columns
- **Architecture**: Uses shared kanban framework in `src/lib/components/kanban/`

### Video Games (`/games`)
Tier-ranking system for video games with Steam integration:
- **9-tier system**: S, A+, A, A-, B+, B, B-, C+, C rankings
- **Steam integration**: Fetch unranked games from Steam library via API
- **Drag-and-drop**: Reorder games within tiers
- **Features**: Add/edit/delete games, year tracking, Steam appId linking
- **Architecture**: Components in `src/lib/components/games/`, service layer in `src/lib/services/games.ts`

### Meal Prep (`/meal-prep`)
Meal planning guide with nutrition tracking and prep instructions:
- **Meal toggles**: Settings to show/hide specific meals (breakfast, salmon dinners, bean soup, mediterranean bowl)
- **Accordion sections**: Overview, daily meals, grocery lists, batch prep guide, cooking instructions
- **Nutrition focus**: Calorie targets, macro breakdowns, lipid health goals
- **Architecture**: Settings stored in `mealPrepSettings` table, service layer in `src/lib/services/meal-prep-settings.ts`

### Cameras (`/cameras`)
Live view, pan/tilt and last-24h photos from the two Tapo C211 cameras at home:
- **Transport**: Ghost's Fly machine joins the user's tailnet (`deploy/fly-start.sh`, tailscaled state on the
  `/data` volume, node tagged `tag:ghost`) and server routes proxy to **cam-gateway** on kitten
  (source in the private `kitten` repo, `home-cams/kitten/gateway.py`). The browser only ever talks to Ghost.
- **Env**: `CAMERA_GATEWAY_URL`, `CAMERA_GATEWAY_TOKEN` (and `TS_AUTHKEY` for the first Fly boot). Without them the
  page shows a "not configured" note.
- **Live video**: endless fMP4 of the 720p sub stream fed to `<video>` via Media Source Extensions (`mse.ts`;
  a plain `<video src>` stalls in Chrome), kept at the live edge; ~1 fps "Stills" (MJPEG) fallback;
  streams pause while the tab is hidden or after 20 min without activity. Optional audio (one camera at a
  time): the MP4 stream always carries the mic as FLAC (`?audio=1`); mute/unmute only toggles `video.muted`.
- **Photos**: kitten's `snap` job saves a 2K still + 480px thumb per camera every 5 min (72 h retention).
- **PTZ**: ONVIF ContinuousMove + Stop via the gateway; presets come from the cameras (ONVIF GetPresets).
- **Architecture**: shared helpers in `src/lib/cameras.ts`, gateway client in `src/lib/services/cameras.ts`,
  components in `src/lib/components/cameras/`, proxy endpoints under `src/routes/cameras/`.

### Analytics (`/analytics`)
Dashboard for tracking progress across exercise and morning tracker metrics:
- **Exercise progress**: Track weight, reps, volume for all exercises over time
- **Morning metrics**: Walking distance, body weight trends
- **Pixel Watch integration** (Google Health API): Heart rate zones, sleep data, calories burned, steps
- **Workout consistency**: Calendar view showing workout streaks
- **Flexible time periods**: View data for 7, 14, 30, or 90 days
- **Charts**: Interactive Chart.js visualizations with trend analysis
- **Architecture**: Analytics service in `src/lib/services/analytics.ts`, Pixel Watch sync in `src/lib/services/fitbit.ts` (+ pure helpers in `google-health.ts`)

#### Pixel Watch / Fitbit Integration (Google Health API)
The legacy Fitbit Web API and its OAuth endpoints were **shut down on 2026-10-30** (token refresh returns
HTTP 410). Data now comes from the **Google Health API** (`https://health.googleapis.com/v4`, docs at
https://developers.google.com/health, exact schemas in the discovery doc
`https://health.googleapis.com/$discovery/rest?version=v4`). File, route and function names still say
"fitbit" (`/api/fitbit/*`, `fitbit_daily_data`, `syncFitbitDate`…) so the rest of the app didn't move.

**Setup requirements:**
- Google Cloud project with the **Google Health API** (`health.googleapis.com`) enabled, an OAuth consent
  screen (External; the user is a test user while it's in Testing) and a **Web application** OAuth client
  with redirect URI `https://ghostdash.dev/api/fitbit/callback` (and `http://localhost:5173/api/fitbit/callback` for dev)
- Env vars / Fly secrets: `GOOGLE_HEALTH_CLIENT_ID`, `GOOGLE_HEALTH_CLIENT_SECRET` (`FITBIT_CLIENT_*` are dead; startup warns if still set)
- Scopes: `googlehealth.activity_and_fitness.readonly`, `googlehealth.health_metrics_and_measurements.readonly`,
  `googlehealth.sleep.readonly` (all under `https://www.googleapis.com/auth/`)
- OAuth flow: `/api/fitbit/authorize` → Google (`access_type=offline`, `prompt=consent`, `state` cookie) →
  `/api/fitbit/callback`; tokens in `oauth_tokens` with `provider = 'google_health'` (old `'fitbit'` rows are
  deleted on connect). Access tokens last 1 h and refresh automatically.
- **Refresh tokens expire after 7 days while the consent screen's publishing status is "Testing"**. Switch the consent
  screen to "In production" (an unverified app is capped at 100 users and shows an "unverified app" warning,
  which is fine here) or the daily sync stops a week after each connect. `invalid_grant` in the logs = reconnect in Settings.

**Automatic sync:**
- Daily sync runs at **12:00 PM Eastern Time** via `node-cron` scheduler
- Scheduler initialized in `src/lib/scheduler.ts`, called from `src/hooks.server.ts`
- **Important**: Timezone is hardcoded to `America/New_York` in the cron schedule
- Manual sync and backfill options available in Settings page

**Data synced (per local civil date, 6 API calls per day):**
- Heart rate zones: `time-in-heart-rate-zone` `dailyRollUp`. Google's zones are LIGHT / MODERATE / VIGOROUS / PEAK;
  MODERATE→`zone_fat_burn`, VIGOROUS→`zone_cardio`, PEAK→`zone_peak`, LIGHT→`zone_light`. Google has no
  "out of range" total, so `zone_out_of_range` is only set on pre-2026-10-30 Fitbit rows (the chart hides
  whichever of Out of Range / Light has no data)
- Resting heart rate: `daily-resting-heart-rate` list filtered on `daily_resting_heart_rate.date`
- Sleep: `sleep/dataPoints:reconcile` filtered on `civil_end_time` (sleep counts for the day it ends), main
  sleep's `summary`; efficiency = minutesAsleep / minutesInSleepPeriod
- Calories and steps: `total-calories` (`kcalSum`) and `steps` (`countSum`) `dailyRollUp`
- Limits: 300 requests/user/minute; `total-calories` and zone rollups allow at most 14 days per request

## Testing

```bash
bun run check       # Type check (svelte-check)
bun test            # Run unit tests (Vitest)
bun run test:e2e    # Run E2E tests (Playwright)
```

E2E tests use Page Object Model pattern - see `tests/helpers/` for reusable test utilities.

## Deployment

The app is deployed on **Fly.io** with **Cloudflare Access** for authentication.

- **Production URL**: `https://ghostdash.dev`
- **Fly app**: `ghost-dashboard`
- **Region**: `iad` (Virginia)

### Key deployment files:
- `Dockerfile` - Multi-stage Bun build with `bun:sqlite`
- `fly.toml` - Fly.io configuration
- `src/hooks.server.ts` - Blocks direct access to fly.dev (requires Cloudflare proxy)
- `DEPLOY.md` - Full deployment guide

### Deploy changes:
```bash
fly deploy
```

### Database is on a persistent volume:
- Path in production: `/data/ghost.db`
- Configured via `DATABASE_PATH` env var
- Backup: checkpoint the WAL first, then copy the main file. The DB runs in WAL
  mode, so recent writes (potentially weeks — even whole tables) live in
  `ghost.db-wal` until a checkpoint; copying `ghost.db` alone silently drops them.
  The prod image has no `sqlite3` CLI, so checkpoint via `bun:sqlite`:
  1. `fly ssh console -C "bun -e 'const {Database} = require(\"bun:sqlite\"); new Database(\"/data/ghost.db\").run(\"PRAGMA wal_checkpoint(TRUNCATE)\")'"`
  2. `fly sftp shell` → `get /data/ghost.db ./backup.db`
  (If the checkpoint can't run, fetch `ghost.db-wal` and `ghost.db-shm` alongside
  `ghost.db` instead — SQLite replays the WAL when opening the copy.)

### Migrations run automatically on app startup:
- In production, migrations run when the DB first connects (see `src/lib/db/index.ts`)
- This happens once per deploy when the server boots
- No manual migration step needed - just `fly deploy`

## Future Plans

- Media queue micro-app (nav item exists, currently disabled)
