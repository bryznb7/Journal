# Mood Check-in Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an optional one-tap daily mood (1 Rough to 5 Great) per user per day. Users set it from the journal paper (any date) and the dashboard hero (today) without writing an entry. It shows on `/week` rows and as a Mood card on `/year/{year}`, and it is carried in the per-account backup as schema v5.

**Architecture:**
- **Database.** Migration `000010_create_mood_checkins` adds `mood_checkins(user_id, date, mood, updated_at)`, with primary key `(user_id, date)`, `CHECK (mood BETWEEN 1 AND 5)` and its own FK to `users(id) ON DELETE CASCADE`. It has no link to `daily_entries`. New `db/queries/mood.sql` holds `UpsertMood`, `DeleteMood` and `ListMoods`. `db/queries/backup.sql` gains `BackupMoods`, `ClearBackupMoods` and `RestoreMood`.
- **Go domain.** `daily.Mood`, `daily.ErrInvalidMood`, `daily.ErrInvalidDateRange`, `daily.ParseMood` and `daily.MoodRange` (at most 371 inclusive days).
- **Store.** New `internal/postgres/mood.go` has `SetMood`, `DeleteMood` (each in a transaction under `LockBackupUser`) and `ListMoods`. In `postgres/backup.go`, export writes schema v5 with `moods`, restore clears and reinserts moods, and `BackupCounts` gains `Moods`.
- **Backup parse.** `backup.Parse` accepts v1 to v5. The `moods` key is required for v5 and forbidden for v1 to v4.
- **HTTP.** New `httpapi/mood_routes.go` has `GET /api/mood?from=&to=`, `PUT /api/mood/{date}` and `DELETE /api/mood/{date}`. `moodStore` is embedded in `store`.
- **Web.**
  - `components/mood-picker.tsx` exports `createMoodWriter` (ordered, verified, rollback-on-failure writes) and `MoodPicker`.
  - `components/charts.tsx` gains `MoodBars`.
  - `lib/review.ts` gains `MOOD_LABELS`, `moodByWeekday` and `moodByMonth`.
  - The picker goes on the journal paper and the dashboard hero. `/week` row notes and a `/year` Mood card read `GET /api/mood`.
  - The backup preview and `countText` gain moods.
  - The privacy page and `LEGAL_COPY` change.
- **Ops.** `scripts/db-counts.sql` gains a seventh per-user count. The README Rollback names `000010` as an unsafe down.

**Tech Stack:**
- Go 1.27.1, pgx v5.11.0 and sqlc 1.31.1 (Docker only), PostgreSQL 18, and `migrate/migrate` from Compose.
- Next.js 16.3.3 App Router, React 19.3 and TypeScript 5.9.
- node:test via `tsx`, with `react-dom/server` `renderToStaticMarkup` for chart markup. Playwright 1.63 against the Compose stack.
- No new Go module and no new npm package.

**Spec:** `docs/superpowers/specs/2026-11-07-mood-check-in-design.md`

## Global Constraints (from the spec and docs/CODEBASE.md)

- Read `docs/CODEBASE.md`, `apps/web/AGENTS.md` and the spec before starting. Read the relevant Next 16 docs under `apps/web/node_modules/next/dist/docs/` before writing page code. Source and tests win over docs.
- **Migration order (spec prerequisite).** Work on `feature/mood-check-in`, cut from `feature/journal-version-history` (which holds `000009`), or from `main` once that branch has merged. Never land `000010` on a `main` that lacks `000009`. Before merging, `git ls-tree -r --name-only main apps/api/db/migrations` must list `000009_create_journal_versions.up.sql`, or this release must carry both migrations.
- Commit each task once its tests are green. Never push, and never touch live data without asking.
- Go and sqlc run only in Docker, from Git Bash at the repository root:
  - Run `docker info` first. If it fails, report Go and sqlc as blocked, not passed (workflow lesson).
  - Go tests against a disposable PostgreSQL: `PKG=./internal/<pkg>/... bash scripts/test-api.sh [-run TestName]`. The script migrates `up`, `down 1` and `up` again, so the `000010` down is exercised. It runs `go vet ./...` over **every** package, so an interface or struct change must compile everywhere in the same task. It fails if any database test skips.
  - Generate: `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 generate`.
  - Drift check: the same command with `diff` in place of `generate`. It must print nothing.
- Web unit tests: one file is `cd apps/web && npx tsx --test test/<file>.test.ts`; the package is `npm --prefix apps/web test`; everything is `npm test` from the root. Test files are `.ts`, so render components with `createElement` (as `test/legal.test.ts:4-27` does), not JSX.
- **No new dependency.** `git diff main -- apps/api/go.mod apps/api/go.sum apps/web/package.json` stays empty.
- **Tenant scoping.** Every query in `mood.sql`, and every mood query in `backup.sql`, filters on `user_id`. The user id comes only from `auth.UserID(ctx)`, and in restore only from the restoring session, never from the file. Every store method gets a two-user test, and restore gets a three-user test.
- **Locking.** `SetMood`, `DeleteMood` and `RestoreBackup` share `LockBackupUser`, so a tap never interleaves with a restore.
- **Written-day facts do not change.** Streak, days written, `activity`, `HasJournalEntries`, onboarding, reminders, search, memories, On this day, the Markdown export, `GET /api/dashboard` and `GET /api/review/year/{year}` are untouched. A mood-only day creates no `daily_entries` row.
- **Backup.** Export is `schemaVersion` 5 with `moods` (`{date, mood, updatedAt}`, ordered by date, `updatedAt` in `.000Z` form). Parse accepts `1 <= version <= 5`. A v4 file with `moods`, or a v5 file without it, is "Unsupported backup schema.". v1 to v4 files parse with `Moods: []`, and every restore replaces the account's moods.
- **API errors**, in the `{"error":{"code","message"}}` envelope:
  - `invalid_mood` "Mood must be a whole number from 1 to 5."
  - `invalid_date` "Date must be a real YYYY-MM-DD value."
  - `invalid_date_range` "Invalid date range."
  - A rejected request (400, 401, 403) never reaches the store.
- **Copy is verbatim from the spec:**
  - Mood labels "Rough", "Low", "Okay", "Good" and "Great"; the group label "Mood"; the button "Clear".
  - Errors "Couldn't save mood." and "Your account changed. Reload to continue." (the existing `accountChanged` in `lib/autosave.ts:4`).
  - Year card: heading "Mood", "{n} day rated" or "{n} days rated", headings "By weekday" and "By month", figure labels "Average mood by weekday" and "Average mood by month", and the scale note "1 Rough · 5 Great". An empty bar shows "–" (U+2013).
  - Week note: "{label} · {n} words" or "{label} · Not written".
  - `countText`: "{d} daily entries, {t} thought types, {th} thoughts, {w} wishlist items, {m} moods."
  - The four privacy sentences in the spec's Copy section.
- **No new colour token.** `test/styles.test.ts` does not change. The pressed state reuses the `.side-item[aria-current]` look (`globals.css:134`). Bars use `var(--sec, var(--text))`.
- **Accessibility and layout.** Use native `<button type="button">` with `aria-pressed` on the five moods, but not on Clear. The group is labelled by its visible "Mood" span. Controls are at least 44 px tall. There is no horizontal scroll at 390 px, and the picker stays out of the sticky `.paper-foot`.
- **UI confirmation (user memory and spec Open question 2).** Before starting Task 9, confirm the labels, the Clear button and the two placements with the user. Without an answer, use the spec defaults.
- **Live stack.** The e2e needs migrations `000009` and `000010` on the local Compose stack. Ask the user before rebuilding `api`/`migrate` there. Follow the user's live-stack e2e procedure: real Gmail SMTP, an empty `.auth`, a throwaway account verified via psql, rebuild web first, and clean up afterwards.

## Review Focus

1. Tenant scoping of the six new queries and three routes, and restore taking `user_id` only from the session (AC-2, AC-5 to AC-7, AC-10).
2. The backup v5 contract: the key set per version, item validation messages, duplicate dates, `updatedAt` round-trip, and v1 to v4 clearing moods (AC-8 to AC-10).
3. `createMoodWriter` ordering: tap order, silent superseded failures, rollback only on the last write, load-after-set dropped, and the account check on queued writes only (AC-12).
4. Independence from entries: a mood-only day changes no written-day fact, and clearing an entry keeps the mood (AC-3).
5. The year page renders the Mood card outside the `daysWritten === 0` ternary, and hides it on a failed or empty GET (AC-16, AC-20).

## Acceptance coverage

Every spec AC (AC-1 to AC-20) has a covering task:

- Task 1: AC-1, AC-4. Task 3: AC-5 (parse half), AC-7 (range half). Task 4: AC-2, AC-3.
- Task 5: AC-8 (store half), AC-10. Task 6: AC-8 (route pin), AC-9. Task 7: AC-5, AC-6, AC-7.
- Task 8: AC-11, AC-13 (`backupPreview`/`countText` half). Task 9: AC-12. Task 10: AC-19.
- Task 12: AC-13 (`LEGAL_COPY` half). Task 13: AC-14, AC-15, AC-16, AC-17, AC-18, AC-20.
- Final Task: AC-13 (`docs.test.ts` half).

---

### Task 1: Migration 000010

**Files:**
- Create: `apps/api/db/migrations/000010_create_mood_checkins.up.sql`
- Create: `apps/api/db/migrations/000010_create_mood_checkins.down.sql`
- Create: `apps/api/internal/postgres/mood_test.go`

**Covers:** AC-1, AC-4

**Difficulty:** hard (migration, a CHECK and an FK cascade)

- [ ] **Write the failing test** `TestMoodCheckinsCheckAndCascade` in `mood_test.go`. Use `journalTx(t)` (`journal_test.go:323`) and raw SQL only, because the queries arrive in Task 2.
  - Inside a nested `tx.Begin(ctx)` (a savepoint), `INSERT INTO mood_checkins (user_id, date, mood) VALUES ($1, '2026-11-08', $2)` with mood 0 fails with a `*pgconn.PgError` whose `Code == "23514"` (check violation). Roll back the savepoint, then do the same with 6.
  - Alice and Bob each insert mood 3 for `2026-11-08`. Those inserts succeed (AC-1).
  - `DELETE FROM users WHERE id = $1` (Alice) leaves `SELECT count(*) FROM mood_checkins WHERE user_id = $1` at 0 for Alice and 1 for Bob (AC-4).
- [ ] **Run it and see it fail:** `PKG=./internal/postgres/... bash scripts/test-api.sh -run TestMoodCheckinsCheckAndCascade`. It fails with `relation "mood_checkins" does not exist`.
- [ ] **Implement:**
  - The up migration is the spec's Data model SQL verbatim. It needs no extra index, because the primary key serves the list, the upsert and the cascade.
  - The down migration is `DROP TABLE mood_checkins;`.
  - `scripts/test-api.sh` already runs `up`, `down 1` and `up`, so it needs no change.
- [ ] **Run it and see it pass:** run the same command. The migrate step prints no error for `down 1` and `up` with `000010`. Then run `PKG=./internal/postgres/... bash scripts/test-api.sh`.

### Task 2: sqlc queries and generated code

**Files:**
- Create: `apps/api/db/queries/mood.sql`
- Modify: `apps/api/db/queries/backup.sql`
- Generated: `apps/api/internal/postgres/gen/mood.sql.go`, `gen/backup.sql.go`, `gen/models.go` (`MoodCheckin`)

**Covers:** none directly. Tasks 4 and 5 exercise every query (AC-2, AC-3, AC-8, AC-10).

**Difficulty:** hard (tenant scoping)

- [ ] **Write the failing check:** add the queries below before generating.
- [ ] **Run it and see it fail:** `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff`. It reports drift.
- [ ] **Implement.** Every statement filters on `user_id`.
  - In `mood.sql`, add the spec's `UpsertMood :one`, `DeleteMood :exec` and `ListMoods :many` verbatim. `ListMoods` uses `sqlc.arg(user_id)`, `sqlc.arg(from_date)` and `sqlc.arg(to_date)`, so the params are `UserID`, `FromDate` and `ToDate`, as in `read_models.sql:26`. If sqlc cannot infer the `BETWEEN` argument types, cast them as `sqlc.arg(from_date)::date`, without changing the meaning.
  - In `backup.sql`, add `BackupMoods :many` (`SELECT date, mood, updated_at … WHERE user_id = $1 ORDER BY date`), `ClearBackupMoods :exec` and `RestoreMood :exec` (`updated_at` comes from `$4`, never `now()`).
  - `mood` is `smallint`, so the generated field is `int16`.
  - Then run `generate`.
- [ ] **Run it and see it pass:** run `diff` again (no output), then `PKG=./internal/postgres/... bash scripts/test-api.sh`. Vet and the build pass.

### Task 3: Domain types and validators in `daily`

**Files:**
- Modify: `apps/api/internal/daily/daily.go`
- Modify: `apps/api/internal/daily/daily_test.go`

**Covers:** AC-5 (the body-parse half), AC-7 (the range half)

**Difficulty:** medium

- [ ] **Write the failing tests** in `daily_test.go`:
  - `TestParseMood` (table-driven, `map[string]json.RawMessage` built with `json.Unmarshal`):
    - `{"mood":1}` gives 1, and `{"mood":5}` gives 5.
    - Each of `{"mood":0}`, `{"mood":6}`, `{"mood":3.5}`, `{"mood":4.0}`, `{"mood":"4"}`, `{"mood":null}`, `{"mood":true}`, `{}` and `{"mood":4,"energy":2}` returns `ErrInvalidMood`, whose message is exactly "Mood must be a whole number from 1 to 5.".
  - `TestMoodRange`:
    - `("2026-11-01","2026-11-07")` and `("2026-11-08","2026-11-08")` give nil.
    - `("2026-01-01","2027-01-06")` (371 inclusive days) gives nil, and `("2026-01-01","2027-01-07")` (372) gives `ErrInvalidDateRange` with message "Invalid date range.".
    - `("2026-11-08","2026-11-07")` gives `ErrInvalidDateRange`.
    - `("","2026-11-07")`, `("2026-02-30","2026-03-01")` and `("2026-11-01","")` give `ErrInvalidDate`.
- [ ] **Run it and see it fail:** `PKG=./internal/daily/... bash scripts/test-api.sh -run 'TestParseMood|TestMoodRange'`. It fails to compile.
- [ ] **Implement** next to `Content` (`daily.go:50`):
  - `ErrInvalidMood = errors.New("Mood must be a whole number from 1 to 5.")` and `ErrInvalidDateRange = errors.New("Invalid date range.")` go in the existing `var` block.
  - `const MaxMoodDays = 371 // the year heatmap's worst case (lib/activity.ts heatmapDays)`.
  - `type Mood struct { Date string `json:"date"`; Mood int `json:"mood"` }`.
  - `ParseMood(object) (int, error)`: return `ErrInvalidMood` when `len(object) != 1`, when the `mood` key is missing, when `json.Unmarshal` into an `int` fails (this rejects strings, fractions and `4.0`), or when the value is outside 1 to 5 (`null` leaves 0, so the range check rejects it).
  - `MoodRange(from, to string) error`: run `Date` on both, which returns `ErrInvalidDate`. Return `ErrInvalidDateRange` when `to.Before(from)` or when `int(to.Sub(from)/(24*time.Hour))+1 > MaxMoodDays`. Both are UTC dates, so there is no DST drift.
- [ ] **Run it and see it pass:** run the same command, then `PKG=./internal/daily/... bash scripts/test-api.sh`.

### Task 4: Mood store

**Files:**
- Create: `apps/api/internal/postgres/mood.go`
- Modify: `apps/api/internal/postgres/mood_test.go`

**Covers:** AC-2, AC-3

**Difficulty:** hard (tenant scoping, the shared user lock)

- [ ] **Write the failing tests** in `mood_test.go`, using `journalTx`:
  - `TestMoodsAreTenantScoped` (AC-2):
    - Alice sets `2026-11-08` to 2. Bob sets `2026-11-08` to 4, `2026-11-01` to 3 and `2026-12-01` to 5.
    - `ListMoods(bob, "2026-11-01", "2026-11-30")` equals `[]daily.Mood{{"2026-11-01",3},{"2026-11-08",4}}`, ordered by date, inclusive of both ends, and without Alice's row or December.
    - `ListMoods(bob, "2026-10-01", "2026-10-31")` is non-nil with length 0, and `json.Marshal` of it is `[]`.
    - `DeleteMood(bob, "2026-11-08")` leaves Alice's row (her list for November is `[{2026-11-08 2}]`). Deleting a date with no row returns nil.
    - `SetMood(bob, "2026-11-08", 0)` returns `daily.ErrInvalidMood`, and `SetMood(bob, "2026-02-30", 3)` returns `daily.ErrInvalidDate`.
  - `TestMoodIsIndependentOfEntries` (AC-3):
    - `SetMood(alice, "2026-11-08", 2)` then `SetMood(alice, "2026-11-08", 5)` returns `{2026-11-08 5}`, and there is exactly 1 raw row holding 5.
    - For a user with no entries, `SELECT count(*) FROM daily_entries WHERE user_id = $1` is 0, `HasJournalEntries` is false, and `GetStreak(…, "2026-11-08")` has `Count == 0`.
    - `SaveDailyEntry(alice, "2026-11-08", "text", nil, false, t0)`, then `SaveDailyEntry(…, "", nil, false, t0+1m)`: `ListMoods(alice, "2026-11-08", "2026-11-08")` still returns mood 5.
- [ ] **Run it and see it fail:** `PKG=./internal/postgres/... bash scripts/test-api.sh -run 'TestMoodsAreTenantScoped|TestMoodIsIndependentOfEntries'`. It fails to compile: the methods do not exist.
- [ ] **Implement** `mood.go`:
  - `SetMood(ctx, userID int64, value string, mood int) (daily.Mood, error)`:
    1. Validate with `daily.Date`, and return `daily.ErrInvalidMood` outside 1 to 5.
    2. Open the `DeleteJournalVersions` transaction shape (`journal.go:131-153`): `s.db.(transactionStarter)`, `Begin`, a deferred `Rollback`, then `LockBackupUser`.
    3. Run `UpsertMood`, then `Commit`.
    4. Return `daily.Mood{Date: row.Date.Time.Format(time.DateOnly), Mood: int(row.Mood)}`.
  - `DeleteMood(ctx, userID int64, value string) error`: the same shape around `DeleteMood`.
  - Both may share one small unexported `s.underUserLock(ctx, userID, func(*gen.Queries) error) error` helper in `mood.go`. Do not refactor the existing journal and backup callers.
  - `ListMoods(ctx, userID int64, from, to string) ([]daily.Mood, error)`: validate both dates with `daily.Date` (the handler already checked the span), query, and build `make([]daily.Mood, len(rows))`, so it is never nil.
- [ ] **Run it and see it pass:** run the same command, then `PKG=./internal/postgres/... bash scripts/test-api.sh`.

### Task 5: Backup export and restore carry moods (schema v5)

**Files:**
- Modify: `apps/api/internal/postgres/backup.go` (`BackupDocument` `:16-24`, `BackupCounts` `:62-67`, `ExportBackup` `:73-127`, `RestoreBackup` clear list `:143-145` and counts `:243-246`)
- Modify: `apps/api/internal/postgres/backup_test.go` (`:56` pin and a new test)
- Modify: `apps/api/internal/postgres/reminders_test.go:369` (`SchemaVersion != 4` becomes `!= 5`)
- Modify: `apps/api/internal/httpapi/backup_routes_test.go:50,63` (the restore body now carries `moods`)

**Covers:** AC-8 (the store half), AC-10

**Difficulty:** hard (backup format, tenant scoping)

- [ ] **Write the failing tests:**
  - `TestBackupMoodsRoundTripAndStayTenantScoped` in `backup_test.go`, using `journalTx`:
    - Create `source`, `target`, `other` and `empty`. `source` sets `2026-11-09` to 4, then `2026-11-08` to 2. `target` sets `2026-01-01` to 5. `other` sets `2026-11-08` to 3.
    - `ExportBackup(source, fixedNow)` has `SchemaVersion == 5`. Its `Moods` dates are `["2026-11-08","2026-11-09"]` with moods `[2,4]`, and each `UpdatedAt` matches `^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$`.
    - `ExportBackup(empty, …)` has non-nil `Moods` of length 0, and its `json.Marshal` contains `"moods":[]`.
    - `RestoreBackup(target, document)` returns `counts.Moods == 2`. `ExportBackup(target)` `Moods` deep-equals `document.Moods`, `updatedAt` included, so export, restore, then export gives identical moods. Target's `2026-01-01` is gone.
    - A v4 copy (`SchemaVersion: 4`, `Moods: []BackupMood{}`), restored to `target`, gives `counts.Moods == 0` and an empty `ListMoods(target, "2026-01-01", "2026-12-31")`.
    - `ListMoods(other, "2026-11-08", "2026-11-08")` still returns `[{2026-11-08 3}]` after both restores.
  - Change the pins: `backup_test.go:56` and `reminders_test.go:369` expect `SchemaVersion` 5.
  - In `backup_routes_test.go`, the fake counts at `:50` add `Moods: 5`, and the `:63` body becomes `{"dailyEntries":1,"thoughtTypes":2,"thoughts":3,"wishlistItems":4,"moods":5}`.
- [ ] **Run it and see it fail:** `PKG=./internal/postgres/... bash scripts/test-api.sh -run 'TestBackupMoods|TestBackupRestoreIsTenantScoped|TestReminder'`. It fails to compile on `Moods`.
- [ ] **Implement** in `postgres/backup.go`:
  - `BackupDocument` gains `Moods []BackupMood `json:"moods"`` as its last field. Add `type BackupMood struct { Date string `json:"date"`; Mood int `json:"mood"`; UpdatedAt string `json:"updatedAt"` }`.
  - `BackupCounts` gains `Moods int `json:"moods"``.
  - `ExportBackup` calls `queries.BackupMoods`, writes `SchemaVersion: 5`, and fills `Moods: make([]BackupMood, len(moodRows))` with `UpdatedAt: *timestampString(row.UpdatedAt)`.
  - `RestoreBackup` appends `queries.ClearBackupMoods` to the clear list at `:144`. After the wishlist loop, it runs `daily.Date` and `backupTimestamp` on each item, then `queries.RestoreMood` with the session's `userID`. It returns `Moods: len(document.Moods)`. A nil `Moods` restores none.
- [ ] **Run it and see it pass:** run the same command, then `PKG=./internal/postgres/... bash scripts/test-api.sh` and `PKG=./internal/httpapi/... bash scripts/test-api.sh`.

### Task 6: `backup.Parse` accepts v5 and pins the route contract

**Files:**
- Modify: `apps/api/internal/backup/backup.go` (`Parse` `:26-64`)
- Modify: `apps/api/internal/backup/backup_test.go` (`:11`, `:25`, `:43-51`, `:56`, and new cases)
- Modify: `apps/api/internal/httpapi/backup_routes_test.go` (`:47`, `:54`, `:80`, `:138` and a v5 sibling)

**Covers:** AC-9, AC-8 (the download-prefix pin)

**Difficulty:** hard (backup format)

- [ ] **Write the failing tests:**
  - In `backup_test.go`, define `validBackupV5`. Replace `"schemaVersion":4` in `validBackup` with 5, and `"wishlistItems":[` with `"moods":[{"date":"2026-09-02","mood":4,"updatedAt":"2026-09-02T09:00:00.000Z"}],"wishlistItems":[`. `validBackup` stays v4.
  - Extend `TestParseAcceptsCurrentAndLegacyBackups`:
    - `validBackupV5` parses with `SchemaVersion == 5` and `Moods == [{2026-09-02 4 2026-09-02T09:00:00.000Z}]`.
    - `validBackup` (v4), `v1`, and the v2 and v3 loop cases each give `Moods != nil && len(Moods) == 0`.
  - `TestParseRejectsMalformedBackupsBeforeStorage`: the "unsupported" case at `:56` becomes `"schemaVersion":6`.
  - New `TestParseMoodErrors`. Each case asserts `errors.Is(err, ErrInvalidBackup)` and the exact `err.Error()`:
    - "Unsupported backup schema.": v4 with `"moods":[]` added, `validBackupV5` with its `moods` key removed, and v6.
    - "Backup contains an invalid mood.": an item with an extra `"note":"x"`, mood 0, mood 6, mood `3.5`, mood `"4"`, date `2026-02-30`, and `updatedAt` `2026-09-02T09:00:00Z`.
    - "Backup contains duplicate moods.": two items for `2026-09-02`.
  - In `backup_routes_test.go`:
    - The fake document at `:47` is `SchemaVersion: 5` with `Moods: []postgres.BackupMood{}`, and the `:54` prefix is `"{\n  \"schemaVersion\": 5,"`.
    - The "unsupported" case at `:80` uses `"schemaVersion":6`.
    - `minimalBackupJSON` (`:138`) stays v4 as the old-file case: its restore still asserts `store.restored.SchemaVersion == 4` and also `len(store.restored.Moods) == 0`.
    - Add `minimalBackupV5JSON` (the same, with `"schemaVersion":5` and `"moods":[]`). POSTing it gives 200 with `store.restored.SchemaVersion == 5`.
- [ ] **Run it and see it fail:** `PKG=./internal/backup/... bash scripts/test-api.sh -run 'TestParse'` and `PKG=./internal/httpapi/... bash scripts/test-api.sh -run 'TestBackup'`.
- [ ] **Implement** in `Parse`:
  - After the `settings` append, `if version >= 5 { topKeys = append(topKeys, "moods") }`. The guard becomes `version < 1 || version > 5`. `exactKeys` then rejects v4 with `moods` and v5 without it.
  - Set `document.Moods = make([]postgres.BackupMood, 0)`. When `version >= 5`, run `array(object["moods"])`, then for each item `objectValue(raw, "Backup contains an invalid mood.", "date", "mood", "updatedAt")`.
  - Then call `date`, `integer` and `timestamp`. Map any of their errors, or a mood outside 1 to 5, to `invalid("Backup contains an invalid mood.")`, because `date`/`timestamp` return their own generic messages (`backup.go:346-367`).
  - Track a `moodDates` map. A repeat gives `invalid("Backup contains duplicate moods.")`.
- [ ] **Run it and see it pass:** run both commands, then `PKG=./internal/backup/... bash scripts/test-api.sh` and `PKG=./internal/httpapi/... bash scripts/test-api.sh`.

### Task 7: Mood HTTP routes

**Files:**
- Create: `apps/api/internal/httpapi/mood_routes.go`
- Create: `apps/api/internal/httpapi/mood_routes_test.go`
- Modify: `apps/api/internal/httpapi/handler.go` (the `store` interface `:21-29`, and registration after `registerJournalRoutes` at `:82`)

**Covers:** AC-5, AC-6, AC-7

**Difficulty:** medium (it reuses the auth middleware and origin check; there is no new auth logic)

- [ ] **Write the failing tests** in `mood_routes_test.go`:
  - `fakeMoodStore` embeds `fakeSettingsStore`, as `fakeJournalStore` does (`journal_routes_test.go:16`). It has `calls`, `userID`, `from`, `to`, `date`, `mood`, `moods []daily.Mood` and `err`, and each method records its arguments and increments `calls`.
  - Add no-op `ListMoods` (returning `[]daily.Mood{}`), `SetMood` and `DeleteMood` on `*fakeSettingsStore`, so every other fake still satisfies `store`.
  - `TestMoodPut` (AC-5), with `testAuth`, which 403s a PUT without `https://daybook.test`:
    - `PUT /api/mood/2026-11-08` `{"mood":4}` with the origin gives 200, body exactly `{"date":"2026-11-08","mood":4}\n`, `store.userID == 7` and `store.mood == 4`. Run `assertHeaders`.
    - On a fresh store, each of `{"mood":0}`, `{"mood":6}`, `{"mood":3.5}`, `{"mood":"4"}`, `{"mood":null}`, `{}` and `{"mood":4,"energy":2}` gives 400 with exactly `{"error":{"code":"invalid_mood","message":"Mood must be a whole number from 1 to 5."}}\n`. `serve` (`handler_test.go:177`) skips `Content-Type` for a `{}` body, so build that request with `httptest.NewRequest` and set `Content-Type: application/json` and the origin by hand.
    - `/api/mood/2026-02-30` with `{"mood":4}` gives the exact `invalid_date` body.
    - No origin gives 403 `FORBIDDEN_ORIGIN`.
    - A handler whose `Authenticate` writes 401 `UNAUTHENTICATED` without calling `next` (as `journal_routes_test.go:122-131`) gives 401.
    - The rejection store's `calls == 0`.
  - `TestMoodDelete` (AC-6), with an `Authenticate` that 403s a DELETE without the origin and then defers to `testAuth` (the `journal_routes_test.go:135-146` pattern, since `testAuth` checks only PUT):
    - A DELETE with the origin gives 204, an empty body, `userID == 7` and `date == "2026-11-08"`.
    - A bad date gives 400 `invalid_date`, no origin gives 403, and the 401 handler gives 401. `calls == 0` for those.
  - `TestMoodList` (AC-7):
    - With `store.moods = [{2026-11-08 4}]`, `GET /api/mood?from=2026-11-01&to=2026-11-07` gives 200, body exactly `[{"date":"2026-11-08","mood":4}]\n`, `userID == 7`, `from == "2026-11-01"` and `to == "2026-11-07"`. Run `assertHeaders`.
    - An empty store gives `[]\n`.
    - On a fresh store: a missing `from`, `from=2026-02-30` and a missing `to` give `invalid_date`. `from=2026-11-08&to=2026-11-07` and `from=2026-01-01&to=2027-01-07` give exactly `{"error":{"code":"invalid_date_range","message":"Invalid date range."}}\n`. The 401 handler gives 401. `calls == 0`.
    - `from=2026-01-01&to=2027-01-06` gives 200.
- [ ] **Run it and see it fail:** `PKG=./internal/httpapi/... bash scripts/test-api.sh -run 'TestMood'`. It fails to compile.
- [ ] **Implement:**
  - `type moodStore interface { ListMoods(context.Context, int64, string, string) ([]daily.Mood, error); SetMood(context.Context, int64, string, int) (daily.Mood, error); DeleteMood(context.Context, int64, string) error }`, embedded in `store`.
  - `registerMoodRoutes(mux, options)` copies the `userID` closure and `handleError` from `registerJournalRoutes` (`journal_routes.go:23-40`), adding `daily.ErrInvalidMood` (`invalid_mood`) and `daily.ErrInvalidDateRange` (`invalid_date_range`).
  - `GET /api/mood`: `userID`, then `daily.MoodRange(q.Get("from"), q.Get("to"))`, then `ListMoods`, then `writeJSON(200)`.
  - `PUT /api/mood/{date}`: `userID`, then `daily.Date(path)`, then `readJSONObject(request, maxBodyBytes)` (which keeps the 2 MiB cap), then `daily.ParseMood`, then `SetMood`, then `writeJSON(200)`.
  - `DELETE /api/mood/{date}`: `userID`, then `daily.Date`, then `DeleteMood`, then `response.WriteHeader(http.StatusNoContent)`.
  - In `handler.go`, call `registerMoodRoutes(protected, options)` right after `registerJournalRoutes`.
- [ ] **Run it and see it pass:** run the same command, then `PKG=./internal/httpapi/... bash scripts/test-api.sh`, then the full `bash scripts/test-api.sh` once, so `cmd/api` (`*postgres.Store` as `store`) compiles.

### Task 8: Web types, review helpers, backup preview and `countText`

**Files:**
- Modify: `apps/web/lib/types.ts` (`RestoreCounts` `:10-15`, and a new `MoodCheckin`)
- Modify: `apps/web/lib/review.ts`
- Modify: `apps/web/lib/backup.ts`
- Modify: `apps/web/features/settings/settings-page.tsx` (`countText` `:18-20`, exported)
- Modify: `apps/web/test/review.test.ts`, `apps/web/test/backup.test.ts`

**Covers:** AC-11, AC-13 (the `backupPreview` and `countText` half)

**Difficulty:** hard (dates: the weekday must not shift with the local time zone)

- [ ] **Write the failing tests:**
  - `review.test.ts` (AC-11):
    - `moodByWeekday([{date:"2026-11-08",mood:2},{date:"2026-11-09",mood:4}])` has 7 items. Item 0 is `{name:"Monday", short:"Mon", average:4, days:1}`, item 6 is `{name:"Sunday", short:"Sun", average:2, days:1}`, and items 1 to 5 have `average: null, days: 0`.
    - `moodByMonth` of three November rows with moods 3, 4 and 4 gives item 10 `{name:"November", short:"Nov", average:3.7, days:3}`, and item 0 is named "January".
    - `moodByWeekday([])` and `moodByMonth([])` are all `average: null`.
    - `MOOD_LABELS` deep-equals `["Rough","Low","Okay","Good","Great"]`.
    - Run this file once with `TZ=America/Los_Angeles` set in Git Bash, so a local-zone `getDay()` would fail it.
  - `backup.test.ts` (AC-13):
    - `backupPreview({...four arrays, moods:[{},{}]})` returns `moods: 2`. Without `moods` it returns `moods: 0`. The existing four-array throws still hold. Update the existing `deepEqual` to include `moods: 0`.
    - Import `countText` from `../features/settings/settings-page`. `countText({dailyEntries:1, thoughtTypes:1, thoughts:2, wishlistItems:3, moods:0})` equals "1 daily entries, 1 thought types, 2 thoughts, 3 wishlist items, 0 moods.".
- [ ] **Run it and see it fail:** `cd apps/web && npx tsx --test test/review.test.ts test/backup.test.ts`.
- [ ] **Implement:**
  - In `types.ts`, add `export type MoodCheckin = { date: string; mood: number }` and `moods: number` on `RestoreCounts`.
  - In `review.ts`:
    - `export const MOOD_LABELS = ["Rough", "Low", "Okay", "Good", "Great"]`.
    - One private `moodAverages(rows, count, indexOf)` that sums and counts per bucket and returns `average: days ? Math.round(sum / days * 10) / 10 : null`.
    - `moodByWeekday` buckets by `new Date(`${date}T00:00:00Z`).getUTCDay()`, maps the order `[1,2,3,4,5,6,0]`, and takes names from `weekdayName` and `short` from `name.slice(0, 3)`.
    - `moodByMonth` buckets by `Number(date.slice(5, 7)) - 1` and uses a fixed English month array, like `weekdayName`, so output does not depend on locale.
  - In `backup.ts`, add `moods: Array.isArray(backup.moods) ? backup.moods.length : 0`. The four-array requirement and its message stay unchanged.
  - `export function countText(counts: RestoreCounts)` appends `, ${counts.moods} moods.`. It feeds both the preview and the "Restored …" status (`:164`).
- [ ] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test`.

### Task 9: `createMoodWriter`, `MoodPicker` and picker CSS

**Files:**
- Create: `apps/web/components/mood-picker.tsx`
- Create: `apps/web/test/mood.test.ts`
- Modify: `apps/web/app/globals.css` (the `.mood` rules next to the shared controls)

**Covers:** AC-12

**Difficulty:** hard (ordered optimistic writes with rollback, like autosave)

- [ ] **Confirm with the user** the labels, the Clear button and the placements (Global Constraints). Without an answer, continue with the spec defaults.
- [ ] **Write the failing tests** in `test/mood.test.ts`, importing `createMoodWriter` from `../components/mood-picker`. Use manual deferreds (`let resolve; new Promise(r => resolve = r)`) for `send` and `verify`, and record every `send(m)`, every `onValue(m)`, every `onError(msg)` and the `verify` call count. AC-12:
  - **Order:** `set(3)`, then `set(5)`. Release both in order. `send` saw `[3, 5]`, the last `onValue` is 5, and `onError` was never called.
  - **Superseded failure is silent:** `set(3)`, then `set(5)`. Reject 3, then resolve 5. The last `onValue` is 5, `onValue` never received `null` after the taps, and `onError` was never called.
  - **Last write fails:** `load(2)`, then `set(4)`, rejected. The last `onValue` is 2, and `onError` was called once with "Couldn't save mood.".
  - **Clear:** `set(null)` calls `send(null)`.
  - **Late load dropped:** `set(5)`, then `load(3)`, then reject 5. The last `onValue` is `null`, and `onValue` never received 3.
  - **Account change:** `set(3)` (held), then `set(5)`. `verify` count is 0 while 3 is in flight. Resolve 3; `verify` is called once and rejects with `new Error("Your account changed. Reload to continue.")`. `send` saw only `[3]`, the last `onValue` is 3 (the confirmed value), and `onError` got exactly that message. A later `set(4)` sends nothing.
- [ ] **Run it and see it fail:** `cd apps/web && npx tsx --test test/mood.test.ts`. It fails because the module does not exist.
- [ ] **Implement** `components/mood-picker.tsx` (`"use client"`):
  - `createMoodWriter({ send, verify, onValue, onError })` keeps `confirmed = null`, `touched = false`, `pending = 0`, `stopped = false` and a promise `tail`:
    - `load(m)`: `if (touched) return; confirmed = m; onValue(m)`.
    - `set(m)`:
      1. If `stopped`, call `onError(accountChanged)` and return.
      2. Set `touched = true`, call `onValue(m)`, and take `const queued = pending++ > 0`.
      3. Chain `tail = tail.then(async () => { try { … } finally { pending-- } })`, so a dropped write still decrements. The body:
         - `if (stopped) return`
         - `if (queued) await verify()`: a rejection whose `message === accountChanged` sets `stopped = true`, calls `onValue(confirmed)` and `onError(accountChanged)`, and returns.
         - `await send(m)`, then `confirmed = m`.
         - Any other failure: `if (pending === 1) { onValue(confirmed); onError("Couldn't save mood.") }`.
    - Import `accountChanged` from `../lib/autosave`.
  - `MoodPicker({ date })`:
    - Take `{ api, userId, setStatus }` from `useDaybook()`, with `const [mood, setMood] = useState<number | null>(null)` and `const id = useId()`.
    - `const writer = useMemo(() => createMoodWriter({ … }), [api, date, userId, setStatus])` with:
      - `send: (m) => api(`/api/mood/${date}`, m === null ? { method: "DELETE" } : { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ mood: m }) }).then(() => {})`
      - `verify: () => checkAccount(userId)`
      - `onValue: setMood`
      - `onError: (message) => setStatus(message, "error")`
    - An effect with an `AbortController` runs `api<MoodCheckin[]>(`/api/mood?from=${date}&to=${date}`, { signal })` and then, if not aborted, `writer.load(rows[0]?.mood ?? null)`. Failures are ignored (quietly unpressed). Cleanup aborts.
    - Markup per the spec: `<div className="mood" role="group" aria-labelledby={id}><span className="label" id={id}>Mood</span>`, then the five `MOOD_LABELS` buttons with `aria-pressed={mood === n}`. Each `onClick` does `if (mood !== n) writer.set(n)`, so a repeat tap sends nothing.
    - While `mood !== null`, render `<button type="button" className="mood-clear" onClick={…}>Clear</button>`. Its click stores the pressed index, calls `writer.set(null)`, then focuses that mood button through a `useRef<(HTMLButtonElement | null)[]>` array, because Clear unmounts.
  - CSS, with no new token:
    - `.mood { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }`
    - `.mood button { min-height: 44px; }`
    - `.mood button[aria-pressed="true"] { color: var(--text); background: var(--select); font-weight: 600; }`
    - `.mood-clear` reuses the existing `.ghost` declarations: add the selector to that rule rather than copying it.
- [ ] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test`.

### Task 10: `MoodBars` chart

**Files:**
- Modify: `apps/web/components/charts.tsx`
- Modify: `apps/web/app/globals.css` (one `.bars-labels` rule next to `.bars` at `:303`)
- Modify: `apps/web/test/mood.test.ts`

**Covers:** AC-19

**Difficulty:** easy (follows `WordBars`)

- [ ] **Write the failing test** (AC-19) in `mood.test.ts`. Render `renderToStaticMarkup(createElement(MoodBars, { label: "Average mood by weekday", items: [{ name: "Monday", short: "Mon", average: 4, days: 2 }, { name: "Tuesday", short: "Tue", average: null, days: 0 }] }))`. The HTML contains:
  - `aria-label="Average mood by weekday: Monday 4.0, Tuesday no ratings"`
  - `title="Monday: average 4.0 (Good) over 2 days"` and `title="Tuesday: no ratings"`
  - `height:80%` and `height:0%`
  - the visible text `>4.0<` and `>–<`, and "1 Rough · 5 Great"
- [ ] **Run it and see it fail:** `cd apps/web && npx tsx --test test/mood.test.ts`.
- [ ] **Implement** `MoodBars({ label, items })` from the `WordBars` pattern (`charts.tsx:33-46`):
  - `<figure className="bars-figure">` holds a `<div className="bars" role="img" aria-label=…>` with one `<i>` per item: `title` per the spec, using `MOOD_LABELS[Math.round(average) - 1]` and `average.toFixed(1)`, and `style={{ height: `${(average ?? 0) / 5 * 100}%` }}`.
  - Then `<figcaption className="bars-labels" style={{ gridTemplateColumns: `repeat(${items.length}, 1fr)` }}>` with one `<span>{short}<b>{average === null ? "–" : average.toFixed(1)}</b></span>` per item.
  - Then `<p className="note">1 Rough · 5 Great</p>`.
  - The CSS is `.bars-labels { display: grid; text-align: center; font-size: .75rem; color: var(--text-muted); } .bars-labels b { display: block; color: var(--text); }`.
- [ ] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test`.

### Task 11: Place the picker and read moods on the week and year pages

**Files:**
- Modify: `apps/web/features/journal/journal-page.tsx` (in `article.paper`, between the onboarding section and the `.prompt` at `:297`)
- Modify: `apps/web/features/dashboard/dashboard-page.tsx` (directly after `.hero-actions` `:95-99`)
- Modify: `apps/web/features/review/week-page.tsx` (`Week` type `:13`, `Promise.all` `:28-34`, row note `:59`)
- Modify: `apps/web/features/review/year-page.tsx` (data type `:14`, `Promise.all` `:23-28`, a Mood card after the ternary `:47-56`)
- Modify: `apps/web/test/mood.test.ts`

**Covers:** the UI for AC-14, AC-15, AC-16, AC-17, AC-18 and AC-20, asserted end to end in Task 13

**Difficulty:** medium

- [ ] **Write the failing test** (source-level, the `test/journal.test.ts` `readFileSync` pattern):
  - `journal-page.tsx` contains `<MoodPicker key={date} date={date} />`, and its index is after `journal-onboarding` and before `className="prompt"`.
  - `dashboard-page.tsx` contains `<MoodPicker key={today} date={today} />` after `hero-actions`.
  - `week-page.tsx` and `year-page.tsx` each contain `/api/mood?from=` and `.catch(() => [])`.
  - In `year-page.tsx`, the Mood card (`>Mood</h2>`) comes after the line holding `No entries in {year}.`.
- [ ] **Run it and see it fail:** `cd apps/web && npx tsx --test test/mood.test.ts`.
- [ ] **Implement:**
  - **Journal:** render `<MoodPicker key={date} date={date} />` on every date. The page is not remounted per date, so `key` drops the old writer and aborts the old GET. Do not touch the editor, saver, drafts or `base`.
  - **Dashboard:** render `<MoodPicker key={today} date={today} />` after the `.hero-actions` div. `today` is already recomputed on every load, including Retry. Nothing in the hero waits for the picker.
  - **Week:** add `api<MoodCheckin[]>(`/api/mood?from=${addDays(today, -6)}&to=${today}`, { signal }).catch(() => [])` as the fourth promise, and store `moods` on `Week`. Build `const moodOf = new Map(week.moods.map((row) => [row.date, row.mood]))`. The note becomes `${label} · ${words}` when the day has a mood, where `label = MOOD_LABELS[m - 1]` and `words` is the existing text (`"{n} words"` or `"Not written"`). It is unchanged otherwise. The strip counts do not change.
  - **Year:** add `api<MoodCheckin[]>(`/api/mood?from=${year}-01-01&to=${year}-12-31`, { signal }).catch(() => [])` and keep `moods` in `data`. After the ternary, render `data.moods.length > 0 &&` the spec's card: `section.card`, then `.card-head` with `h2.card-title` "Mood" and `span.note` "{n} day rated" or "{n} days rated". Then `<span className="label">By weekday</span><MoodBars label="Average mood by weekday" items={moodByWeekday(data.moods)} />`, and the same for "By month" with `moodByMonth`.
- [ ] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test` and `npm --prefix apps/web run build`.

### Task 12: Privacy copy and `LEGAL_COPY`

**Files:**
- Modify: `apps/web/app/privacy/page.tsx` ("What we collect", "Where it is stored" `:28`, "Your choices")
- Modify: `apps/web/test/landing.test.ts` (`LEGAL_COPY` `:123`)

**Covers:** AC-13 (the `LEGAL_COPY` half)

**Difficulty:** easy

- [ ] **Write the failing test:** in `LEGAL_COPY`:
  - Add "Your daily mood ratings, if you set them." and "Clear a day’s mood with the Clear button next to it.". `landing.test.ts` rejects straight apostrophes in legal JSX text, so write "day’s" (U+2019) in both the test and the page.
  - Replace "It is not end-to-end encrypted, so the operator, with access to the server, could technically read your entries." with "…could technically read your entries and mood ratings.".
  - Replace "Export a JSON backup or Markdown. Exports do not include version history." with "Export a JSON backup, which includes your mood ratings, or Markdown. Exports do not include version history.".
- [ ] **Run it and see it fail:** `cd apps/web && npx tsx --test test/landing.test.ts`. It reports the missing copy.
- [ ] **Implement:** add the "What we collect" `<li>` after the journal-entries item. Change the `:28` paragraph and the first "Your choices" item, and add the Clear item after "Delete the version history of a journal day.". Keep each sentence on one JSX line. "Last updated" stays "7 November 2026" unless the build lands later. If it does, change `features/legal/legal-page.tsx:5`, `LEGAL_COPY` and `e2e/public-pages.spec.ts:16` together.
- [ ] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test`.

### Task 13: End-to-end checks on the live stack

**Files:**
- Modify: `apps/web/e2e/daybook.spec.ts` (new tests, and the backup pins at `:644` and `:654`)

**Covers:** AC-14, AC-15, AC-16, AC-17, AC-18, AC-20

**Difficulty:** hard (live stack, routed failures, the mobile project)

- [ ] **Write the failing e2e tests.** The `beforeEach` restore posts the v4 fixture, which clears moods, and the fixture has only `2026-09-02`. Add these helpers:
  - `const moodGroup = (page: Page) => page.getByRole("group", { name: "Mood" })`
  - `const moodButton = (page, name) => moodGroup(page).getByRole("button", { name, exact: true })`
  - `const putMood = (page, date, mood) => page.request.put(`/api/mood/${date}`, { headers: { origin: process.env.DAYBOOK_E2E_BASE_URL! }, data: { mood } })`, which must be ok.
  - The tests:
    - **`mood is set, kept and cleared from the journal` (AC-14):**
      1. Count `page.on("request")` PUTs whose URL contains `/api/journal/`.
      2. `goto("/journal/2026-09-05")` and read the editor value (`""`).
      3. `const put = page.waitForResponse(r => r.url().endsWith("/api/mood/2026-09-05") && r.request().method() === "PUT")`, then click "Good". After `await put`, its `postDataJSON()` is `{ mood: 4 }`, "Good" has `aria-pressed="true"`, and the journal PUT count is 0.
      4. Reload: "Good" is still pressed and the editor value is unchanged.
      5. Count `/api/mood/` requests, click "Good" again, and `waitForTimeout(500)`: the count is unchanged and "Good" is still pressed.
      6. Click "Clear" and await the DELETE response. Reload: `moodGroup` has no `[aria-pressed="true"]` button, and "Clear" has count 0.
    - **`today's mood shows on the dashboard and week` (AC-15):**
      1. `goto("/week")` and read the "Days written" strong text in `getByRole("region", { name: "This week" })`.
      2. `putMood(page, localDateString(), 4)`.
      3. `goto("/dashboard")`: "Good" is pressed.
      4. `goto("/week")`: `page.locator(`a[href="/journal/${today}"] .note`)` has text matching `/^Good · /`, and "Days written" equals the earlier value.
    - **`year mood card` (AC-16):**
      1. `putMood(page, today, 4)`, then `goto(`/year/${year}`)`.
      2. The card has heading "Mood" and "1 day rated", and the visible "By weekday" and "By month".
      3. `getByRole("img", { name: /^Average mood by weekday/ })` and `/^Average mood by month/` are visible.
      4. In each `figure`, the `.bars-labels span` that contains the day's short weekday (and the short month) has text containing "4.0".
    - **Change the existing backup test** (AC-16):
      - At its start, `putMood(page, "2026-09-03", 4)`.
      - `:644` becomes `expect(exported.schemaVersion).toBe(5)` plus `expect(exported.moods).toContainEqual(expect.objectContaining({ date: "2026-09-03", mood: 4 }))`.
      - `:654` becomes "1 daily entries, 1 thought types, 2 thoughts, 3 wishlist items, 0 moods.".
    - **`mood save failure rolls back` (AC-17):** `page.route("**/api/mood/**", r => r.request().method() === "PUT" ? r.fulfill({ status: 500, json: { error: { code: "x", message: "x" } } }) : r.continue())`. On `/journal/2026-09-05`, click "Great". "Couldn't save mood." is visible, and `moodGroup` has no pressed button.
    - **`mood picker fits the phone width` (AC-18):** skip unless `mobile`.
      1. `goto(`/journal/${today}`)`, click "Good", and await the PUT. "Clear" is visible. Run `fits(page, "journal mood picker")`.
      2. `goto("/dashboard")`: "Good" is pressed and "Clear" is visible. Run `fits(page, "dashboard mood picker")`.
    - **`mood-only year and failed mood load` (AC-20):**
      1. `putMood(page, `${year - 1}-06-01`, 4)`, then `goto(`/year/${year - 1}`)`. Both "No entries in {year-1}." and the Mood card with "1 day rated" are visible.
      2. `page.route("**/api/mood?**", r => r.fulfill({ status: 500, json: { error: { code: "x", message: "x" } } }))`, then reload. "No entries in {year-1}." is visible, and `getByRole("heading", { name: "Mood" })` has count 0.
- [ ] **Run them and see them fail:** against the current stack (before rebuilding), run `DAYBOOK_E2E_ALLOW_RESTORE=1 DAYBOOK_E2E_BASE_URL=http://127.0.0.1:4318 DAYBOOK_E2E_STORAGE_STATE=<ignored state> npm --prefix apps/web run test:e2e -- -g "mood|backup"`. They fail because there is no picker and no route. Use no trailing slash on the base URL: it is sent as `Origin` and compared exactly.
- [ ] **Implement:** ask the user first, then rebuild the stack so migrations `000009` and `000010` and the new api and web run: `docker compose -p daybook-self -f deploy/compose.yaml up -d --build` (web first, per the user's procedure). Fix only spec deviations that the tests reveal.
- [ ] **Run them and see them pass:** run the same command on both projects. Then run the full `daybook.spec.ts` and `public-pages.spec.ts` as the throwaway user, and clean up the account afterwards.

### Final Task: verification and documentation

**Files:**
- Modify: `apps/web/test/docs.test.ts`
- Modify: `docs/CODEBASE.md`
- Modify: `README.md` (Rollback, `:226`)
- Modify: `scripts/db-counts.sql`

**Covers:** AC-13 (the `docs.test.ts` half)

**Difficulty:** easy

- [ ] **Write the failing test** (AC-13): add `"/api/mood"` and `"mood_checkins"` to the key-term list in `test/docs.test.ts`, and add `assert.ok(!doc.includes("the backup schema stays v4"))`.
- [ ] **Run it and see it fail:** `cd apps/web && npx tsx --test test/docs.test.ts`.
- [ ] **Update `docs/CODEBASE.md`.** Grep every occurrence of each changed fact first (workflow lesson), and leave historical specs alone.
  - `:7`: users can also set a one-tap daily mood.
  - `:11`:
    - The journal paper and the dashboard hero carry `MoodPicker` (`components/mood-picker.tsx`).
    - `/week` adds `GET /api/mood?from=&to=` to its sources and shows the mood in each row note.
    - `/year/{year}` adds `GET /api/mood` and a Mood card (by weekday and by month). It is hidden when the GET fails or is empty.
  - `:25`: account deletion cascades to content, including subscriptions, journal versions and moods.
  - `:31`: the private API includes `GET /api/mood?from=&to=` (at most 371 inclusive days, `invalid_date_range` otherwise) and `PUT`/`DELETE /api/mood/{date}`. Mood never changes written-day facts.
  - `:33`: migration `000010` adds `mood_checkins` with a FK to `users` and `ON DELETE CASCADE`. Its down is an unsafe rollback because it drops user data. `000010` requires `000009` to be applied first.
  - `:35`:
    - The export is schema v5 with `moods`, and restore accepts v1 to v5 and always replaces moods. Remove "the backup schema stays v4".
    - `db-counts.sql` prints seven per-user counts, including `journal_versions` and `mood_checkins`.
  - Remove any statement these changes make false.
- [ ] **Other docs and ops:**
  - In `scripts/db-counts.sql`, add `(SELECT count(*) FROM mood_checkins x WHERE x.user_id = u.id)` after the `journal_versions` count, and change the header to `<7 table counts>`.
  - In `README.md` Rollback › "With migrations", name `000010`'s down (it drops `mood_checkins`, which holds user data) as unsafe. Note that N=2 when `000009` and `000010` ship in one release, and that both downs then count as unsafe.
- [ ] **Run it and see it pass:** `cd apps/web && npx tsx --test test/docs.test.ts`.
- [ ] **daybook-verify:**
  1. `docker info`. If it fails, report Go and sqlc as blocked.
  2. `npm test`.
  3. `bash scripts/test-api.sh`, with 0 skipped and the `down 1`/`up` step green over `000010` (AC-1).
  4. `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff`, with no output.
  5. `npm --prefix apps/web run build`.
- [ ] **Dependency and scope review:**
  - `git diff main -- apps/api/go.mod apps/api/go.sum apps/web/package.json` prints nothing.
  - `git diff -- apps/api/internal/readmodels apps/api/db/queries/read_models.sql apps/web/lib/markdown-export.ts apps/web/test/styles.test.ts` prints nothing (no dashboard, year-review or Markdown change, and no new token).
  - `git grep -n "mood_checkins" apps/api/db/queries` shows every statement filtering on `user_id`.
  - `git ls-tree -r --name-only main apps/api/db/migrations` lists `000009_create_journal_versions.up.sql`, or the release notes say both migrations ship together.
