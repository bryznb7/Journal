# Mood Check-in Design

This spec adds an optional one-tap mood rating (1 to 5) per user per day. It is set from the journal page and the dashboard without writing an entry, shown on the week review and as a Mood card on the year review, and carried in the per-account backup as schema v5. The task plan comes next, in `docs/superpowers/plans/2026-11-07-mood-check-in.md`.

## Goal and boundary

**Problem:** Daybook records only what a user writes. On a day with no time to write there is no trace of how the day felt. Earlier specs ruled mood tracking out as "a separate product decision" (`specs/2026-09-02-journal-web-app-design.md:45`, `specs/2026-09-10-memories-timeline-design.md:18`). This spec is that decision.

**For:** a signed-in journaler who wants a near-zero-effort daily signal, and later a view of it by weekday and across the year.

**Prerequisite (migration order).** Migration `000009_create_journal_versions` exists only on `feature/journal-version-history`. `main`, which production runs, ends at `000008`. golang-migrate skips any migration numbered below the current version, so if `000010` reached production before `000009`, `journal_versions` would never be created and version-writing journal saves would fail. Therefore:
- Build this feature on a branch cut from `feature/journal-version-history`, or from `main` after that branch has merged.
- Merge `feature/journal-version-history` to `main` before this feature, or ship both in one release so `000009` applies before `000010`.
- Never land `000010` on a `main` that lacks `000009`. Before merging and before migrating, `git ls-tree -r --name-only main apps/api/db/migrations` must list `000009_create_journal_versions.up.sql`.

**In scope:**
- **Table.** Migration `000010_create_mood_checkins` adds one row per `(user_id, date)` with `mood` 1 to 5. It has its own FK to `users(id) ON DELETE CASCADE` and no link to `daily_entries`.
- **API.** `GET /api/mood?from=&to=`, `PUT /api/mood/{date}` and `DELETE /api/mood/{date}`.
- **Web.** A `MoodPicker` (five buttons: Rough, Low, Okay, Good, Great, plus a Clear button while a mood is set) at the top of the journal paper for any date and under the dashboard hero actions for today. Each `/week` journal row shows the day's mood. `/year/{year}` gets a Mood card with "By weekday" and "By month" bar charts that show each average as visible text.
- **Backup.** Export becomes schema v5 with a `moods` array. Restore accepts v1 to v5 and always replaces the account's moods.
- **Also covered:** `scripts/db-counts.sql`, README Rollback, the privacy page and `LEGAL_COPY`, `docs/CODEBASE.md` and tests.

**Non-goals:**
- An energy rating, notes on a mood, or more than one check-in per day.
- Mood on the dashboard week strip, On this day, memories, search, the search palette, the sidebar or the Markdown export. The heatmap overlay is an open question (default: not in this change); the GET cap of 371 days lets it be added later with no API change.
- Mood fields on `GET /api/dashboard` or `GET /api/review/year/{year}`. The pinned empty-year JSON (features-1-8 AC-23) stays as it is.
- Changing what counts as written. Streak, days written, `activity`, the "Today's entry" dot, onboarding and reminders stay based on entry text.
- Offline queueing of mood taps, reminders to check in, and new colour tokens.

## Current evidence

- **Storage pattern.** Per-user tables use `user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE` (`apps/api/db/migrations/000003_create_daily_entries.up.sql`). `journal_versions` instead hangs off `daily_entries` by a composite FK (`000009_create_journal_versions.up.sql:8`, on `feature/journal-version-history` only), which mood must not copy. Account deletion is only `DELETE FROM users WHERE id = $1` (`apps/api/internal/auth/account.go:156`). The cascade test precedent is `journal_test.go:122`.
- **Locking.** `SaveDailyEntry` opens a transaction and calls `LockBackupUser` first (`apps/api/internal/postgres/journal.go`). `RestoreBackup` takes the same lock and runs the `ClearBackup*` list (`postgres/backup.go:140-149`).
- **Routes.** `registerJournalRoutes` (`apps/api/internal/httpapi/journal_routes.go:23-40`) shows the `userID` closure and `handleError` pattern. Routes are registered at `handler.go:82-87`, and the `store` interface is at `handler.go:21-29`. Route stubs live on `fakeSettingsStore` (`handler_test.go:18`, with journal and read-model stubs in `journal_routes_test.go:82-96` and `read_model_routes_test.go:64`). Route tests assert the store is not called on rejected requests (`journal_routes_test.go:218-226`, `backup_routes_test.go:112`). The `invalid_date_range` code ("Invalid date range.") already exists at `wishlist_routes.go:38`. Validators `daily.Date` and `daily.Content` are in `apps/api/internal/daily/daily.go:34-60`. Range queries use named args (`sqlc.arg(...)` in `read_models.sql`).
- **Origin and auth.** `auth.Service.Middleware` checks exact `Origin` on POST/PUT/PATCH/DELETE (`auth.go:124-131`), then resolves the user from the session cookie alone. Everything on the `protected` mux inherits both.
- **Backup.** `backup.Parse` builds `topKeys`, adds `settings` unless legacy v1, and rejects `version > 4` (`apps/api/internal/backup/backup.go:26-35`). It checks item keys with `objectValue` (`:285`), rejects duplicate dates (`:65-78`), and uses `integer` (`:304`) and `timestamp` (`:357`). `ExportBackup` hard-codes `SchemaVersion: 4` (`postgres/backup.go:99`). `BackupCounts` has four fields (`:62-67`). Version pins: `backup_test.go:11,25,43-51,56`; `backup_routes_test.go:54` (`"schemaVersion": 4` download prefix), `:80` (schemaVersion 5 as the "unsupported" case) and `:138` (`minimalBackupJSON`, v4). Web: `backupPreview` (`apps/web/lib/backup.ts:3-15`), `RestoreCounts` (`lib/types.ts:10`), `countText` (`features/settings/settings-page.tsx:18-20`, also used by the "Restored …" status at `:164`), and the e2e pins `apps/web/e2e/daybook.spec.ts:644` (`toBe(4)`) and `:654` (exact preview count string).
- **Web pages.** Journal header and paper are at `features/journal/journal-page.tsx:250-317`, with the `.prompt` at `:297` and the sticky `.paper-foot` at `:312`. The page is not remounted per date. The dashboard hero `.hero-actions` is at `features/dashboard/dashboard-page.tsx:95-99`, and its `today` is recomputed by `localDateString()` on every load, including Retry (`:39-41`). Week rows are built at `features/review/week-page.tsx:28-34,58-60`. The year page (`features/review/year-page.tsx:23-56`) renders either "No entries in {year}." or the summary strip, by ternary. `weekdayName` uses Go's Sunday=0 (`lib/review.ts:25-26`). `WordBars` is the chart pattern (`components/charts.tsx:33-46`, CSS `.bars-figure`/`.bars` at `app/globals.css:289,303`). `heatmapDays` spans 53 weeks back to a Sunday, at most 371 days including today (`lib/activity.ts:19-22`). `--select` and the `.side-item[aria-current]` style are at `globals.css:9,41,71,134`.
- **Client.** `createApiClient` (`apps/web/lib/api.ts:32-47`) throws "Your account changed. Reload to continue." only when the shell's cached user id changes. A stale tab whose cookie now belongs to another user is not caught. Autosave guards queued retries with `verify: () => checkAccount(userId)` (`journal-page.tsx:131`, `lib/autosave.ts:66-69`); `checkAccount` is at `lib/api.ts:49-53`, and the message constant is `accountChanged` (`lib/autosave.ts:4`). Web tests import `.tsx` exports directly (`test/journal.test.ts:4`) and render with `renderToStaticMarkup`.
- **Ops and docs.** `scripts/db-counts.sql` prints `<6 table counts>`. The README Rollback rules are at `README.md:226`. The privacy page is `apps/web/app/privacy/page.tsx:14-48`; line 28 says the operator "could technically read your entries". `LEGAL_UPDATED` is "Last updated 7 November 2026" (`features/legal/legal-page.tsx:5`, `e2e/public-pages.spec.ts:16`). `LEGAL_COPY` is at `test/landing.test.ts:123`. The key-term list is at `test/docs.test.ts:7`.

## Behavior

**Flow 1: set from the journal.**
1. `/journal/{date}` renders `<MoodPicker key={date} date={date} />` as the first row of `article.paper` after the onboarding card and before the prompt. It shows on every date, so past days can be filled in.
2. The picker sends its own `GET /api/mood?from={date}&to={date}` and marks the returned value as pressed. Until that GET returns, all five buttons are enabled and none is pressed.
3. A tap on an unpressed mood button marks it at once and sends `PUT /api/mood/{date}` with `{"mood":n}`. A tap on the already-pressed button does nothing and sends nothing, so a double tap cannot clear a mood. While a mood is pressed, a sixth button, "Clear", follows the five. Tapping it unmarks every button at once, hides itself and sends `DELETE /api/mood/{date}`. There is no save button and no confirm.
4. The editor, autosaver, draft keys, `base`, version history, word count and save status are untouched. No `/api/journal` request is sent.

**Flow 2: set from the dashboard.** The hero renders `<MoodPicker key={today} date={today} />` under `.hero-actions`. `today` is the dashboard's existing `localDateString()` value. It behaves as in Flow 1, and the hero never waits for it. In every placement the picker's state belongs to one date, and a new date always remounts it through `key`, so a Retry after local midnight cannot carry yesterday's pressed or confirmed value into today.

**Flow 3: week review.** `/week` adds `api<MoodCheckin[]>(`/api/mood?from=${addDays(today, -6)}&to=${today}`, { signal }).catch(() => [])` to its `Promise.all`. The row `.note` becomes `"{label} · {n} words"` or `"{label} · Not written"` when that day has a mood, and stays as today otherwise. The strip counts do not change.

**Flow 4: year review.** `/year/{year}` adds the same `.catch(() => [])` call for `{year}-01-01` to `{year}-12-31`. When it returns at least one row, a Mood card renders after the summary branch, outside the `daysWritten === 0` ternary, so it shows both after the strip and after "No entries in {year}.". When the GET fails or returns `[]`, no Mood card renders.

**Write ordering (`createMoodWriter`).** Exported from `components/mood-picker.tsx`:

```ts
createMoodWriter(options: {
  send(mood: number | null): Promise<void>;   // null sends DELETE, otherwise PUT
  verify(): Promise<void>;                     // the picker passes () => checkAccount(userId)
  onValue(mood: number | null): void;          // the value to show as pressed
  onError(message: string): void;              // the picker calls setStatus(message, "error")
}): { load(mood: number | null): void; set(mood: number | null): void }
```

- **Baseline.** The confirmed value starts as `null`. `load(m)` before any `set` makes `m` confirmed and calls `onValue(m)`. A `load` after the first `set` is dropped entirely: it changes neither the shown value nor the confirmed baseline. So if the GET would have returned 3 but a tap came first and failed, the picker rolls back to `null`, which matches what the user last saw.
- **Chaining.** `set(m)` calls `onValue(m)` at once and chains `send(m)` on the previous write, so taps reach the server in tap order and the server ends on the last tap. A success makes `m` the confirmed value.
- **Account check.** A write that had to wait behind another write first awaits `verify()`. If `verify` rejects with the account-changed message, that write and every write queued after it are dropped, nothing more is sent, `onValue(confirmed)` rolls back, and `onError("Your account changed. Reload to continue.")` is reported. There is no retry. This matches autosave's retry guard. The first write of a chain is not verified: a stale tab whose cookie now belongs to another user can still land one tap on that account, which is accepted as parity with first-attempt journal saves.
- **Failure.** A failed `send` (or a `verify` failure other than account change) is reported and rolled back only when it is the last write queued: then `onValue(confirmed)` and `onError("Couldn't save mood.")`. When a later write is queued, the failure is silent, and that later write decides the outcome. So set(3) failing then set(5) succeeding shows 5 and reports nothing.

**Backup restore.** Restore clears the account's moods inside its locked transaction, then inserts the file's moods. A v5 file restores its `moods`, and a v1 to v4 file leaves the account with none. The Settings preview and the "Restored …" status both use `countText`, which becomes `"{dailyEntries} daily entries, {thoughtTypes} thought types, {thoughts} thoughts, {wishlistItems} wishlist items, {moods} moods."`. The user sees "0 moods" before confirming a v1 to v4 restore.

**Edge cases:**
- **Empty.** A day with no row, and a range with no rows, return `[]`. With no moods the year page shows no Mood card, and week rows keep their current text. A chart bar with no ratings renders at height 0, shows "–" as its value, and its title reads "{Monday}: no ratings".
- **Duplicates.** PUT is an idempotent upsert on `(user_id, date)`, so the same value twice gives one row. DELETE of a missing row is 204. A backup with two moods for one date is rejected.
- **Long text.** There is none: the body is one small integer. Bodies keep the 2 MiB `readJSONObject` cap, and GET spans are capped at 371 inclusive days, which covers the heatmap's worst case.
- **Dates and time zones.** The date is always the client's: the URL date on the journal and `localDateString()` on the dashboard and week. The server never infers it. Future dates are accepted, as `PUT /api/journal/{date}` accepts them. The weekday comes from `new Date(`${date}T00:00:00Z`).getUTCDay()` (Sunday = 0) and is shown Monday first.
- **Deleted items.** Account deletion cascades from `users`. Deleting or clearing a journal entry leaves that day's mood in place, because the two are independent (AC-3).
- **Mood-only day.** It creates no `daily_entries` row, so streak, days written, `activity`, month markers, onboarding (`HasJournalEntries`), reminders, search, memories and the Markdown export are unchanged.
- **Concurrent tabs.** The last write to reach the server wins. Another open tab shows its own value until it reloads or changes date. This is accepted.
- **Account change or offline.** `api()` throws on a failed fetch or when the shell's own user id changes, and the picker rolls back as in Write ordering. A cross-tab account switch is caught only for queued writes (Write ordering, Account check). Nothing is queued for offline.

## Data model

`apps/api/db/migrations/000010_create_mood_checkins.up.sql`:
```sql
CREATE TABLE mood_checkins (
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date date NOT NULL,
    mood smallint NOT NULL CHECK (mood BETWEEN 1 AND 5),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, date)
);
```
- **Down.** `.down.sql` is `DROP TABLE mood_checkins;`. It is unsafe for a production rollback, because it drops user-authored data.
- **Indexes.** The primary key serves the range list, the upsert and the cascade. No other index is needed.

New `apps/api/db/queries/mood.sql`:
- `UpsertMood :one`: `INSERT INTO mood_checkins (user_id, date, mood) VALUES ($1, $2, $3) ON CONFLICT (user_id, date) DO UPDATE SET mood = EXCLUDED.mood, updated_at = now() RETURNING date, mood`.
- `DeleteMood :exec`: `DELETE FROM mood_checkins WHERE user_id = $1 AND date = $2`.
- `ListMoods :many`: `SELECT date, mood FROM mood_checkins WHERE user_id = sqlc.arg(user_id) AND date BETWEEN sqlc.arg(from_date) AND sqlc.arg(to_date) ORDER BY date`, so the generated params are `UserID`, `FromDate` and `ToDate`.

`apps/api/db/queries/backup.sql` gains these, then regenerate `internal/postgres/gen`:
- `BackupMoods :many`: `SELECT date, mood, updated_at FROM mood_checkins WHERE user_id = $1 ORDER BY date`.
- `ClearBackupMoods :exec`: `DELETE FROM mood_checkins WHERE user_id = $1`.
- `RestoreMood :exec`: `INSERT INTO mood_checkins (user_id, date, mood, updated_at) VALUES ($1, $2, $3, $4)`. `updated_at` is the file's `updatedAt`, not `now()`, so export, restore, export round-trips.

Every query in `mood.sql` and every mood query in `backup.sql` filters on `user_id`. In restore, `user_id` comes only from the restoring session's user, never from the file.

**Store** (new `apps/api/internal/postgres/mood.go`):
- `SetMood(ctx, userID int64, date string, mood int) (daily.Mood, error)` and `DeleteMood(ctx, userID int64, date string) error` each begin a transaction and call `LockBackupUser` first, so a tap cannot land inside a restore.
- `ListMoods(ctx, userID int64, from, to string) ([]daily.Mood, error)` returns a non-nil slice.

**Tenant scoping.** The user id comes only from `auth.UserID(ctx)`. Every query filters on it, and the FK stops a row from outliving its user.

**Backup format (schema v5).**
- **Shape.** `BackupDocument` gains `Moods []BackupMood `json:"moods"``, where `BackupMood{Date string `json:"date"`; Mood int `json:"mood"`; UpdatedAt string `json:"updatedAt"`}`. Example: `"moods":[{"date":"2026-11-08","mood":4,"updatedAt":"2026-11-08T21:14:03.120Z"}]`.
- **Export.** `ExportBackup` writes `SchemaVersion: 5`, with moods ordered by date and `updatedAt` from `timestampString`.
- **Parse.** `backup.Parse` appends `"moods"` to `topKeys` when `version >= 5` and accepts `1 <= version <= 5`. A v4 file with `moods`, or a v5 file without it, is "Unsupported backup schema.". Each item goes through `objectValue(raw, "Backup contains an invalid mood.", "date", "mood", "updatedAt")`, `date`, `integer` (1 to 5) and `timestamp`. Every invalid mood item, including an extra key, a bad date, a bad `updatedAt` and a mood outside 1 to 5, fails with "Backup contains an invalid mood.". A repeated date gives "Backup contains duplicate moods.". v1 to v4 files parse with `Moods: []`.
- **Restore.** `RestoreBackup` adds `queries.ClearBackupMoods` to the clear list (`postgres/backup.go:143-145`), inserts each mood with `RestoreMood`, and sets `BackupCounts.Moods` (`json:"moods"`).

**Ops.** `scripts/db-counts.sql` gains `(SELECT count(*) FROM mood_checkins x WHERE x.user_id = u.id)` and its header becomes `<7 table counts>`. Full `pg_dump` backups include the table. A pre-000010 dump is checked from a checkout whose migrations match it, as the README already requires. If `000009` and `000010` ship in one release, the README Rollback step counts N=2 migrations for that release, and both downs are unsafe because each drops user data.

## API contract

All three routes are registered by a new `registerMoodRoutes(protected, options)` in `apps/api/internal/httpapi/mood_routes.go`, called after `registerJournalRoutes`. Auth comes from Middleware, and errors use the `{"error":{"code","message"}}` envelope. A rejected request (400, 401, 403) never reaches the store.

**`GET /api/mood?from=YYYY-MM-DD&to=YYYY-MM-DD`** (authenticated; GET is exempt from the origin check)
- **200:** `[{"date":"2026-11-08","mood":4}]`, oldest first and inclusive of both ends, or `[]`.
- **400** `{"error":{"code":"invalid_date","message":"Date must be a real YYYY-MM-DD value."}}` when `from` or `to` is missing or invalid.
- **400** `{"error":{"code":"invalid_date_range","message":"Invalid date range."}}` when `from > to` or the inclusive span is over 371 days.
- **Other errors:** 401 `UNAUTHENTICATED`, 500 `storage_error`.

**`PUT /api/mood/{date}`** (origin-checked, authenticated)
- **Request:** exactly `{"mood": 1..5}`, as a JSON integer.
- **200:** `{"date":"2026-11-08","mood":4}`.
- **400** `{"error":{"code":"invalid_mood","message":"Mood must be a whole number from 1 to 5."}}` for a missing or extra key, `null`, a non-integer, a string or a value out of range. `daily.ParseMood(object) (int, error)` sits next to `daily.Content` and returns `ErrInvalidMood`.
- **Other errors:** 400 `invalid_date`, 400 `invalid_content_type`/`invalid_json`, 413 `request_too_large`, 401 `UNAUTHENTICATED`, 403 `FORBIDDEN_ORIGIN`, 500 `storage_error`.

**`DELETE /api/mood/{date}`** (origin-checked, authenticated)
- **204** with no body, also when there is no row.
- **Errors:** 400 `invalid_date`, 401, 403, 500.

**Go and TypeScript shapes.**
- Go: `daily.Mood{Date string `json:"date"`; Mood int `json:"mood"`}`.
- A `moodStore` interface (`ListMoods`, `SetMood`, `DeleteMood`) is embedded in `store`, with stubs on `fakeSettingsStore` that record calls and user ids.
- TypeScript (`apps/web/lib/types.ts`): `MoodCheckin = { date: string; mood: number }` and `RestoreCounts.moods: number`.

## UI

**`MoodPicker`** (`apps/web/components/mood-picker.tsx`, props `{ date: string }`, using `useDaybook()` `api`, `userId` and `setStatus`, and `createMoodWriter`):
- **Markup.** `<div className="mood" role="group" aria-labelledby={id}><span className="label" id={id}>Mood</span>` followed by five `<button type="button" aria-pressed>` elements, in order Rough (1), Low (2), Okay (3), Good (4) and Great (5). The visible word is the accessible name. While a mood is pressed, a sixth plain `<button type="button" className="mood-clear">Clear</button>` (no `aria-pressed`) follows. `MOOD_LABELS` lives in `lib/review.ts`.
- **CSS.** `.mood` is a wrapping flex row. `.mood button` has a 44 px minimum height. `.mood button[aria-pressed="true"]` uses `color: var(--text); background: var(--select); font-weight: 600`, the `.side-item[aria-current]` look. `.mood-clear` reuses the ghost-button look. There is no new colour token, so `test/styles.test.ts` is unchanged.
- **States.**
  - Loading: unpressed and usable.
  - Load failure: quietly unpressed.
  - Write failure: rollback plus the global error status (Write ordering).
  - Date change: remount through `key` in both placements, which aborts the old GET and drops the old writer state.
- **Keyboard and focus.** These are native buttons: Tab moves between them, and Enter or Space activates. Focus stays on the tapped mood button. After Clear, the Clear button unmounts, so focus moves to the previously pressed mood button. The pressed state is announced through `aria-pressed`.
- **Phone width.** Five words plus Clear fit in one row at 390 px, and the row wraps if they do not. The picker stays out of the sticky `.paper-foot`.

**Week page.** Only the row note text changes (Flow 3), so the rows stay one `Link.row-link` with no extra controls.

**Year page Mood card.**
- **Card.** `<section className="card"><div className="card-head"><h2 className="card-title">Mood</h2><span className="note">{n} {n === 1 ? "day" : "days"} rated</span></div>` holds two `MoodBars` figures: `label="Average mood by weekday"` with visible heading "By weekday", and `label="Average mood by month"` with visible heading "By month". Each heading is a `<span className="label">` above its figure.
- **`MoodBars`** (`components/charts.tsx`, props `{ label: string; items: { name: string; short: string; average: number | null; days: number }[] }`):
  - It reuses `.bars-figure` and `.bars`, with neutral bars in `var(--sec, var(--text))`.
  - Each bar has `style={{ height: `${(average ?? 0) / 5 * 100}%` }}`, so full height means Great (5). Its `title` is "{name}: average {a} ({MOOD_LABELS[Math.round(average) - 1]}) over {days} days", or "{name}: no ratings".
  - Every number is printed with `average.toFixed(1)`, so 4 prints as "4.0".
  - The `role="img"` element has `aria-label` "{label}: Monday 3.4, Tuesday no ratings, …", items joined by ", ".
  - A visible `figcaption` row (one new `.bars-labels` grid rule) shows, under each bar, its `short` name and its value: "Mon" over "3.4", or "Mon" over "–" when there are no ratings. A small "1 Rough · 5 Great" note after the row gives the scale. This is what a phone user reads, since `title` needs hover.
- **Helpers** in `lib/review.ts`:
  - `moodByWeekday(rows)` returns 7 items, Monday first (weekdays 1 to 6, then 0), with `name` "Monday" and `short` "Mon".
  - `moodByMonth(rows)` returns 12 items, January first, with `name` "January" and `short` "Jan".
  - Each item has `average` rounded to one decimal and `days`. `average` is null when `days` is 0.

**Copy.**
- Privacy "What we collect" adds: "Your daily mood ratings, if you set them."
- Privacy "Where it is stored" line 28 becomes: "It is not end-to-end encrypted, so the operator, with access to the server, could technically read your entries and mood ratings."
- Privacy "Your choices" first item becomes: "Export a JSON backup, which includes your mood ratings, or Markdown. Exports do not include version history."
- Privacy "Your choices" adds: "Clear a day's mood with the Clear button next to it."
- `LEGAL_COPY` gets all four sentences. The Settings restore confirmation stays as it is, because "Current data will be replaced" already covers moods.

## Security and privacy

- **Tenant isolation.** The handlers pass only `auth.UserID(ctx)` to the store, and every query, including the backup ones, filters on `user_id`. Rows have no ids and no other user's data can be named. Store and route tests use two users.
- **Auth and origin.** All routes are on the protected mux. PUT and DELETE need the exact `Origin`, and GET changes nothing. Rejected requests never call the store. Responses are `no-store`, and the service worker never caches `/api/`.
- **Stale tab.** Queued writes re-check the account with `checkAccount`. A first write from a tab whose cookie now belongs to another user can still land on that account, as first-attempt journal saves can.
- **Locking.** `SetMood`, `DeleteMood` and `RestoreBackup` share `LockBackupUser`, so a restore never interleaves with a tap.
- **What could leak.** Mood is wellbeing data and may count as health data in some jurisdictions. It is stored unencrypted like entries, so the operator can read it, and operator dumps and restic copies hold it. The privacy page now says so for mood ratings explicitly. It is in JSON exports, which the privacy page states. It is never sent to push services, search, memories, landing mockups or the Markdown export. A user removes a day's rating with Clear, and all ratings by deleting the account, which cascades.

## Acceptance criteria

- **AC-1 (go):** `scripts/test-api.sh` migrates up, `down 1`, then up with 000010. Inserting a `mood_checkins` row with `mood` 0 or 6 fails the CHECK.
- **AC-2 (go):** Alice and Bob each set 2026-11-08. `ListMoods(bob, "2026-11-01", "2026-11-30")` returns only Bob's row, ordered by date, and an empty range returns a non-nil empty slice. `DeleteMood(bob, …)` leaves Alice's row.
- **AC-3 (go):** `SetMood` twice for one day leaves one row holding the second value. After `SetMood` on a user with no entries, `daily_entries` has 0 rows for that user, `HasJournalEntries` is false and `GetStreak` returns count 0. After `SetMood` for 2026-11-08, saving an entry for that date and then clearing it (empty content) leaves the mood row in place.
- **AC-4 (go):** After `DELETE FROM users WHERE id = $1`, 0 `mood_checkins` rows remain for that user.
- **AC-5 (go):** `PUT /api/mood/2026-11-08` with `{"mood":4}` returns 200 `{"date":"2026-11-08","mood":4}` and passes the session user id. These bodies return 400 `invalid_mood`: `{"mood":0}`, `{"mood":6}`, `{"mood":3.5}`, `{"mood":"4"}`, `{"mood":null}`, `{}` and `{"mood":4,"energy":2}`. `/api/mood/2026-02-30` returns 400 `invalid_date`. A PUT without the allowed Origin returns 403 `FORBIDDEN_ORIGIN`, and one without a session returns 401. On every 400, 401 and 403 case the fake store records zero calls (fake-authenticator origin pattern of `journal_routes_test.go:218-226`).
- **AC-6 (go):** `DELETE /api/mood/2026-11-08` returns 204 with an empty body and passes the session user id. A bad date returns 400, a missing Origin returns 403, and no session returns 401, each with zero store calls.
- **AC-7 (go):** `GET /api/mood?from=2026-11-01&to=2026-11-07` returns the store's rows as a JSON array, `[]` when there are none, and passes the session user id and both dates to `ListMoods`. A missing or invalid `from` returns 400 `invalid_date`. `from` after `to` returns 400 `invalid_date_range`. A 372-day inclusive span returns 400 `invalid_date_range`, and a 371-day span returns 200. No session returns 401. Every 400 and 401 case records zero store calls.
- **AC-8 (go):** `ExportBackup` returns `schemaVersion` 5 and `moods` ordered by date as `{date,mood,updatedAt}`, with `updatedAt` in `.000Z` form. A user with no moods gets `"moods":[]`. `backup_routes_test.go:54` expects the `"schemaVersion": 5` prefix.
- **AC-9 (go):** `Parse` accepts v5 with `moods`, and accepts v1 to v4 without it with `Moods` empty. It rejects with "Unsupported backup schema." a v4 file that has `moods`, a v5 file without it, and v6. A mood item with an extra key, mood 0 or 6, a bad date or a bad `updatedAt` is rejected with `ErrInvalidBackup` and "Backup contains an invalid mood.". A duplicate mood date is rejected with "Backup contains duplicate moods.". In `backup_routes_test.go`, the "unsupported" case (`:80`) uses `schemaVersion` 6, and `minimalBackupJSON` (`:138`) stays v4 as the old-file case, with a v5 sibling (`"moods":[]`) added for the current-format case.
- **AC-10 (go):** Restore uses three users (source, target, other). A v5 restore replaces the target's moods with the file's, keeping each file `updatedAt`, and a v4 document clears them. The other user's moods are unchanged, and `BackupCounts.Moods` equals the number restored. Export, restore, then export gives identical `moods`.
- **AC-11 (web-unit):** For rows `2026-11-08` mood 2 (Sunday) and `2026-11-09` mood 4 (Monday), `moodByWeekday` puts Monday `{average: 4, days: 1}` first and Sunday `{average: 2, days: 1}` last, and every other weekday has `{average: null, days: 0}`. `moodByMonth` averages 3, 4 and 4 in one month to 3.7. Empty input gives all nulls.
- **AC-12 (web-unit):** With stub `send`, `verify`, `onValue` and `onError`:
  - set(3) then set(5) sends 3 then 5 in order and ends confirmed at 5.
  - set(3) fails while set(5) is queued, then set(5) succeeds: `onValue` ends at 5, there is no rollback, and `onError` is never called.
  - Only the last write fails: `onValue` rolls back to the prior confirmed value and `onError("Couldn't save mood.")` is called once.
  - set(null) sends a delete.
  - load(3) arrives after set(5), then set(5) fails: `onValue` ends at `null` and nothing shows 3.
  - set(3) in flight, set(5) queued, `verify` rejects with "Your account changed. Reload to continue.": 5 is never sent, `onValue` rolls back to the confirmed value, `onError` gets that message, and `verify` is not called before the first write.
- **AC-13 (web-unit):** `backupPreview` returns `moods` as the array length when present and 0 when absent, and still throws without the four required arrays. `countText` for `{1,1,2,3,0}` returns "1 daily entries, 1 thought types, 2 thoughts, 3 wishlist items, 0 moods.". `test/docs.test.ts` requires `/api/mood` and `mood_checkins`. `LEGAL_COPY` holds the four privacy sentences.
- **AC-14 (e2e):** On `/journal/2026-09-05`, a date with no mood and no entry for the throwaway account, tapping "Good" sends `PUT /api/mood/2026-09-05` with body `{"mood":4}` and sets `aria-pressed="true"`. The test awaits that response with `page.waitForResponse` before asserting that zero `/api/journal/` PUTs were seen. After a reload "Good" is still pressed and the editor text is unchanged. Tapping "Good" again sends no `/api/mood/` request (checked after a short `waitForTimeout`) and it stays pressed. Tapping "Clear" sends a DELETE, and after a reload no button is pressed and Clear is absent.
- **AC-15 (e2e):** Today's mood is set with `page.request.put` and the page's `origin` header. The dashboard picker then shows it pressed. On `/week`, today's row note starts with "Good · ", and "Days written" is the same as before the PUT.
- **AC-16 (e2e):** With a mood set this year, `/year/{current year}` shows the Mood card with two `role="img"` figures whose labels start "Average mood by weekday" and "Average mood by month", the visible headings "By weekday" and "By month", and the set day's weekday and month showing "4.0" as visible text. `GET /api/backup` returns `schemaVersion` 5 (`daybook.spec.ts:644`) with that day in `moods`. The Settings preview assertion (`daybook.spec.ts:654`) becomes "1 daily entries, 1 thought types, 2 thoughts, 3 wishlist items, 0 moods." for the synthetic v4 file, while the account has at least one mood.
- **AC-17 (e2e):** With `PUT /api/mood/*` routed to a 500, tapping "Great" on the AC-14 date with no mood shows "Couldn't save mood." and leaves no button pressed.
- **AC-18 (e2e, mobile):** `/journal/{today}` and `/dashboard` with the picker, with a mood pressed so Clear shows, pass `fits(page, …)` at 390 px.
- **AC-19 (web-unit):** `renderToStaticMarkup(<MoodBars label="Average mood by weekday" items={[{name:"Monday",short:"Mon",average:4,days:2},{name:"Tuesday",short:"Tue",average:null,days:0}]} />)` contains `aria-label="Average mood by weekday: Monday 4.0, Tuesday no ratings"`, the titles "Monday: average 4.0 (Good) over 2 days" and "Tuesday: no ratings", heights `80%` and `0%`, and visible text "4.0" and "–".
- **AC-20 (e2e):** `page.request.put` sets a mood for `{year-1}-06-01`, a date with no entry. `/year/{year-1}` shows both "No entries in {year-1}." and the Mood card with "1 day rated". With `GET /api/mood*` routed to a 500, the same page still shows "No entries in {year-1}." and no Mood card.

## Alternatives considered

- **A `mood` column on `daily_entries`:** A mood-only day would need a blank entry row. That row inflates backup `dailyEntries`, `HasJournalEntries` and `db-counts`, and a text save could clobber the mood.
- **A FK to `daily_entries` (the `journal_versions` pattern):** A mood-only day becomes impossible, and `ClearBackupDailyEntries` would silently delete every mood on restore.
- **Excluding mood from backups and keeping v4:** It is user-authored data, so an export and restore, or a move to a new account, would lose it silently. The derived-data precedent (features-1-8 D4, versions, reminders) does not apply.
- **An optional `moods` key in v4 by relaxing `exactKeys`:** It blurs the version contract, and older servers still reject the file.
- **Energy now (data-first and user-first plans):** It is stored but charted nowhere, and it adds a CHECK on mood or energy plus null handling in every layer and a schema change later anyway.
- **Clearing with `PUT {"mood":null}` returning 204:** One route would have two response shapes. DELETE is the house pattern (`/api/journal/versions/{date}`).
- **Toggle-to-clear (tap the pressed button to clear):** One fewer control, but a phone double tap sends PUT then DELETE and silently clears the day, the likeliest accidental data change in the feature.
- **Mood fields on `/api/dashboard` or `YearReview`:** That changes shared contracts, the pinned AC-23 empty-year JSON and the landing mockups. A range GET keeps the feature optional.
- **Week-strip pips:** They add design surface to approve for a signal the week rows already show.
- **Rejecting dates after `Today()+1`:** It differs from `PUT /api/journal/{date}` and adds an Asia/Taipei server-zone edge case.
- **Routing mood through the autosaver or drafts:** It risks false conflict notices, version copies and sign-out draft prompts.

## Open questions

- **Should an energy rating be added?** **Default:** no. Adding it later means a nullable column, backup v6 and a second picker row.
- **Are the labels Rough/Low/Okay/Good/Great, the Clear button and the placements (top of the journal paper before the prompt, under the dashboard hero actions) right?** **Default:** yes. Per the user's memory note, confirm them with the user before the UI is built.
- **Clear button or toggle-to-clear?** **Default:** a separate Clear button, so a repeated tap on the pressed value sends nothing. Toggle-to-clear is simpler but makes a double tap clear the day.
- **Should the year heatmap show mood (for example a tint or a title suffix per cell)?** **Default:** no, not in this change. The GET cap is 371 days so it can be added later as a web-only change with one extra `GET /api/mood` call.
- **Should restoring a v1 to v4 file keep the account's existing moods?** **Default:** no. Every restore replaces moods, and the preview shows "0 moods".
- **Should future dates be refused?** **Default:** no, matching the journal. The UI only reaches them by typed URL.
- **Should mood appear in the Markdown export or on On this day?** **Default:** no.
- **Should the stale-tab first write be verified too?** **Default:** no, parity with first-attempt journal saves. Verifying every write would add a `/api/auth/me` round trip per tap.
- **Does the jurisdiction review need to treat mood as health data?** **Default:** flag it for the pending legal review; the privacy copy already names mood ratings and how to remove them.
- **Should "Last updated" move?** **Default:** only if the build lands after 7 November 2026. Then set it to the build date in `features/legal/legal-page.tsx`, `test/landing.test.ts` and `e2e/public-pages.spec.ts`.

## Verification and documentation

**Commands:**
- Read the relevant Next 16 docs under `apps/web/node_modules/next/dist/docs/` before writing page code.
- Confirm the migration prerequisite: `git ls-tree -r --name-only main apps/api/db/migrations` lists `000009_create_journal_versions.up.sql` before this merges, or the release carries both.
- Probe `docker info` first. If Docker is unreachable, report the Go and sqlc checks as blocked, not passed.
- `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 generate`, then the same command with `diff`.
- `bash scripts/test-api.sh`: migrations up, `down 1` and up, then `go vet` and all Go tests.
- `npm test` from the repository root, then `npm --prefix apps/web run build`.
- Playwright e2e against the live stack with a throwaway account. Ask the user before rebuilding the stack or running the migration.

**Version pins to update:** `backup_test.go:11,25,43-51,56`; `backup_routes_test.go:54,80,138` (AC-8, AC-9); `daybook.spec.ts:644,654` (AC-16).

**`docs/CODEBASE.md` facts that change.** Grep for every occurrence of each fact before editing.
- **Line 7:** users can also set a one-tap daily mood.
- **Line 11:** the journal paper and the dashboard hero carry `MoodPicker`, `/week` rows show the mood, and `/year/{year}` adds a Mood card from `GET /api/mood`.
- **Line 25:** account deletion cascades to content, including subscriptions, journal versions and moods.
- **Line 31:** the private API includes `GET /api/mood?from=&to=` (at most 371 days) and `PUT`/`DELETE /api/mood/{date}`. Mood never changes written-day facts.
- **Line 33:** migration `000010` adds `mood_checkins` with a FK to `users` and `ON DELETE CASCADE`. Its down is an unsafe rollback because it drops user data. `000010` requires `000009` to be applied first.
- **Line 35:** the export is schema v5 with `moods`. Restore accepts v1 to v5 and replaces moods. `db-counts.sql` prints seven per-user counts, including `journal_versions` and `mood_checkins`. Remove "the backup schema stays v4".

**Other docs.**
- `README.md:226` Rollback: name `000010` (`mood_checkins`) as an unsafe down, and note N=2 when it ships in the same release as `000009`.
- `scripts/db-counts.sql` header.
- `apps/web/app/privacy/page.tsx` and `apps/web/test/landing.test.ts`.
- `apps/web/test/docs.test.ts` key terms.
