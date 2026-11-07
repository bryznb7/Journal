# Journal Version History Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep the last 20 earlier versions of each daily journal entry. Users can view, copy and restore them, and erase one day's history. When two devices edit the same day, the later save still wins, but the replaced text is kept and the device that replaced it is told and can load it back in one click.

**Architecture:**
- **Database.** Migration `000009_create_journal_versions` adds `journal_versions(id, user_id, date, content, saved_at, created_at)`. A composite FK to `daily_entries(user_id, date)` with `ON DELETE CASCADE` means backup restore and account deletion clear history with no application code. Five new queries go in `db/queries/journal.sql`, each keyed on `user_id = $1 AND date = $2`.
- **Go domain.** `daily.SaveOptions` parses the optional `base`/`snapshot` keys. `daily.JournalVersion` is the list item. `DailyEntry` gains `OtherDevice bool` with `omitempty`.
- **Store.** `Store.SaveDailyEntry` gains `base *string, snapshot bool` and becomes one transaction under `LockBackupUser`. It clamps `now`, applies copy rules (a) to (e), inserts and prunes, then upserts. `ListJournalVersions` and `DeleteJournalVersions` are new; the delete also takes the user lock.
- **HTTP.** `PUT /api/journal/{date}` passes `base`/`snapshot` through and returns `otherDevice`. `GET /api/journal/versions/{date}` returns a bare array, and `DELETE /api/journal/versions/{date}` returns 204.
- **Web.** `journal-page.tsx` exports `putJournalEntry`, `countWords` and `resumeJournalDraft`, and keeps a `forceSnapshot` ref. Restore goes through the normal autosaver. The new `features/journal/version-history-dialog.tsx` holds the dialog. The page also gets the other-device note, an extra line in `DraftConflict`, and updated Settings, privacy and legal copy.
- **Ops.** `scripts/test-api.sh` runs `down 1` then `up` after the first `up`. `scripts/db-counts.sql` gains a sixth per-user count. README runbook edits.

**Tech Stack:**
- Go 1.27.1, pgx v5.11.0 and sqlc 1.31.1 (Docker only); stdlib `strings`/`unicode`.
- PostgreSQL 18, `migrate/migrate` from Compose.
- Next.js 16.3.3 App Router, React 19.3, TypeScript 5.9; `navigator.clipboard`, `<dialog>`.
- node:test via `tsx`; Playwright 1.63 against the Compose stack.
- No new Go module and no new npm package.

**Spec:** `docs/superpowers/specs/2026-11-07-journal-version-history-design.md`

## Global Constraints (from the spec and docs/CODEBASE.md)

- Read `docs/CODEBASE.md`, `apps/web/AGENTS.md` and the spec before starting. Source and tests win over docs.
- Work on a `feature/journal-version-history` branch off `main`. Commit each task once its tests are green. Never push, and never touch live data without asking.
- Go and sqlc run only in Docker, from Git Bash at the repository root:
  - Go tests against a disposable PostgreSQL: `PKG=./internal/<pkg>/... bash scripts/test-api.sh [-run TestName]`. The script fails if any database test skips. It always runs `go vet ./...` over **every** package, so a signature change must compile everywhere in the same task.
  - Generate: `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 generate`.
  - Drift check: the same command with `diff` in place of `generate`; it must print nothing.
  - Run `docker info` first. If it fails, report Go and sqlc as blocked, not passed (workflow lesson).
- Web unit tests: one file is `cd apps/web && npx tsx --test test/<file>.test.ts`; the package is `npm --prefix apps/web test`; everything is `npm test` from the root.
- **No new dependency.** `git diff main -- apps/api/go.mod apps/api/go.sum apps/web/package.json` stays empty.
- **Tenant scoping.** Every new query filters by `user_id = $1 AND date = $2`. The user id comes only from `auth.UserID`. Version ids never leave the store. Every store method gets a two-user test.
- **Never reject a save.** There is no 409 and no conditional PUT. A missing or `null` `base` skips rule (a). A missing or `null` `snapshot` means `false`.
- **Constants** live in `apps/api/internal/postgres/journal.go`: `maxJournalVersions = 20` and `journalVersionInterval = 10 * time.Minute`. The shrink rule compares **byte** lengths of `trimEntry` output.
- **Blank** means `trimEntry(s) == ""`, where `trimEntry` is `strings.TrimFunc(s, func(r rune) bool { return unicode.IsSpace(r) || r == '﻿' })`. Copy it into `postgres/journal.go` as `backup/backup.go:400` and `thoughts/thoughts.go:54` do. Never use `strings.TrimSpace`, because it keeps U+FEFF.
- **Backup.** `schemaVersion` stays 4. `backup.go`, `backup/backup.go`, `account.go` and the web backup code do not change. Export omits versions. Restore clears them through the FK cascade.
- **Routes.** Use `/api/journal/versions/{date}`, never `/api/journal/{date}/versions`: that pattern conflicts with `/api/journal/month/{month}` and `ServeMux` panics at registration.
- **Autosave.** Restore and "Load the other text" go through `saver.input` + `saver.flush()` only, never a separate request. `putJournalEntry` reads `forceSnapshot.current` when it builds the body, and clears it only `if (snap)` after a successful save.
- **Copy is verbatim from the spec:**
  - Dialog: "Version history"; "Done"; "Loading versions…"; "No earlier versions yet."; "Unable to load versions."; "Retry"; "Copy"; "Restore"; "Copied."; "Copy failed."; "Restore is available once this day's text is saved."; "Delete history for this day"; "Unable to delete history."
  - Confirms: "Replace this day's text with this version? The current text is kept in version history." (`confirmLabel="Restore"`) and "Delete all earlier versions of this day? This cannot be undone. The current text stays." (`confirmLabel="Delete history"`), both titled "Please confirm".
  - Note: "This day was also edited on another device or tab. The text it replaced is in Version history." with "Load the other text", "View" and "Dismiss".
  - `DraftConflict`: "The saved version will stay in Version history."
  - Settings and privacy: the exact sentences in the spec's UI section. The date becomes "Last updated 7 November 2026".
- **Accessibility and layout.** Use real buttons with unique names (the `aria-label`s carry position and time). The dialog is labelled by its `h2`. The note is `role="status"` and errors are `role="alert"`. Controls are 44 px. There is no horizontal scroll at 390 px. Reuse `.types-dialog`, `.note`, `.journal-load-error` and `.list`; the only new CSS is `.version-list pre`.
- **Database tests.** Follow `internal/postgres/store_test.go`: a `pool.Begin` transaction rolled back in `t.Cleanup`, `NewStore(tx)` and `newTestUser`. Inside a `pgx.Tx`, `Begin` opens a savepoint, so the store's own transaction works there. AC-6 alone commits, following the existing `TestConcurrentDailySavesCreateOneRow`.
- **Live stack.** The e2e needs migration 000009 applied to the local Compose stack. Ask the user before rebuilding `api`/`migrate` there. Follow the user's live-stack e2e procedure: real Gmail SMTP, an empty `.auth`, a throwaway account verified via psql, rebuild web first, and clean up afterwards.

## Review Focus

1. Save rule: the lock, the `now` clamp, rules (a) to (e) with the blank and equal-text guards, and prune to 20 (AC-2 to AC-6).
2. Tenant scoping of all five queries and three routes; the composite FK (AC-1, AC-8, AC-17).
3. Cascade on restore and account deletion; export stays byte-identical (AC-6, AC-7).
4. `forceSnapshot` lifetime: read when the body is built, cleared only after a save that carried it, reset on date change, forced on a resumed draft (AC-10, AC-18).
5. Restore gating and focus: no restore while a save is pending (AC-13, AC-16).

## Acceptance coverage

Every spec AC (AC-1 to AC-20) has a covering task:

- Task 1: AC-6 (cascade half), AC-20. Task 3: AC-9 (parse half). Task 4: AC-2, AC-3, AC-4, AC-5, AC-6.
- Task 5: AC-1, AC-7, AC-17 (store half). Task 6: AC-8, AC-9 (route half), AC-17 (route half).
- Task 7: AC-10, AC-18. Task 9: AC-11 (`LEGAL_COPY` half). Task 10: AC-12, AC-13, AC-14, AC-15, AC-16, AC-19.
- Final Task: AC-11 (`docs.test.ts` half).

---

### Task 1: Migration 000009 and the down/up check

**Files:**
- Create: `apps/api/db/migrations/000009_create_journal_versions.up.sql`
- Create: `apps/api/db/migrations/000009_create_journal_versions.down.sql`
- Modify: `scripts/test-api.sh` (after the `up` at `:35-36`)
- Modify: `apps/api/internal/postgres/journal_test.go`

**Covers:** AC-20, AC-6 (the cascade half; the save half is in Task 4)

**Difficulty:** hard (migration with an FK onto existing rows)

- [x] **Write the failing test** `TestJournalVersionsFollowTheirDay` in `journal_test.go`, using the rollback pattern and raw SQL only (the queries arrive in Task 2):
  - Alice and Bob each `SaveDailyEntry` 2026-09-01. Insert two raw `journal_versions` rows for Alice's day and one for Bob's (`INSERT INTO journal_versions (user_id, date, content, saved_at, created_at) VALUES ($1, '2026-09-01', 'v', now(), now())`).
  - Inside a nested `tx.Begin(ctx)` (a savepoint), inserting a version for Bob on `2026-09-02`, where Bob has no row, fails with a `*pgconn.PgError` whose `Code == "23503"` (FK violation).
  - `DELETE FROM daily_entries WHERE user_id = alice AND date = '2026-09-01'` leaves Alice with 0 versions and Bob with 1.
  - `DELETE FROM users WHERE id = bob` leaves 0 versions with `user_id = bob` (AC-6, deletion half).
- [x] **Run it and see it fail:** `PKG=./internal/postgres/... bash scripts/test-api.sh -run TestJournalVersionsFollowTheirDay`. It fails with `relation "journal_versions" does not exist`.
- [x] **Implement:**
  - The up migration is the spec's Data model SQL verbatim: the table, the composite FK with `ON DELETE CASCADE`, and `journal_versions_user_date_id ON journal_versions (user_id, date, id DESC)`.
  - The down migration is `DROP TABLE journal_versions;`.
  - In `test-api.sh`, after the first `up`, run `down 1` and then `up` with the same `docker run … "$migrate_image" -path=/migrations -database "$(url daybook_test)"` call and the same `out=$(…) || { printf '%s\n' "$out" >&2; exit 1; }` guard. A loop such as `for step in "down 1" up; do … $step …; done` (unquoted `$step`) is enough. Never use a bare `down`, which prompts.
- [x] **Run it and see it pass:** run the same command. Then check AC-20's failure path once: temporarily change the down file to `SELECT 1/0;`, run `PKG=./internal/daily/... bash scripts/test-api.sh` and see it exit 1 with the migrate error, then restore the down file and run it again green.

### Task 2: sqlc queries and generated code

**Files:**
- Modify: `apps/api/db/queries/journal.sql`
- Generated: `apps/api/internal/postgres/gen/journal.sql.go`, `gen/models.go` (`JournalVersion`)

**Covers:** none directly. Tasks 4 and 5 exercise every query (AC-1 to AC-7, AC-17).

**Difficulty:** hard (tenant scoping)

- [x] **Write the failing check:** add the queries below before generating.
- [x] **Run it and see it fail:** `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff`. It reports drift.
- [x] **Implement.** Each query starts with `user_id = $1 AND date = $2`:
  - `InsertJournalVersion :exec`: `INSERT INTO journal_versions (user_id, date, content, saved_at, created_at) VALUES ($1, $2, $3, $4, $5);`
  - `LatestJournalVersionCreatedAt :one`: `SELECT created_at FROM journal_versions WHERE user_id = $1 AND date = $2 ORDER BY id DESC LIMIT 1;`
  - `PruneJournalVersions :exec`: `DELETE FROM journal_versions WHERE user_id = $1 AND date = $2 AND id NOT IN (SELECT id FROM journal_versions WHERE user_id = $1 AND date = $2 ORDER BY id DESC LIMIT $3);` sqlc 1.31.1 rejects this unaliased form ("column reference \"user_id\" is ambiguous"), so the query aliases the outer table `pruned` and the subquery `kept`; the semantics are unchanged.
  - `ListJournalVersions :many`: `SELECT content, saved_at FROM journal_versions WHERE user_id = $1 AND date = $2 ORDER BY id DESC LIMIT $3;`
  - `DeleteJournalVersions :exec`: `DELETE FROM journal_versions WHERE user_id = $1 AND date = $2;`
  - Then run `generate`.
- [x] **Run it and see it pass:** run `diff` again (no output), then `PKG=./internal/postgres/... bash scripts/test-api.sh`. Vet and the build pass.

### Task 3: Domain types and `daily.SaveOptions`

**Files:**
- Modify: `apps/api/internal/daily/daily.go`
- Modify: `apps/api/internal/daily/daily_test.go`

**Covers:** AC-9 (the parse half)

**Difficulty:** medium

- [x] **Write the failing test** `TestSaveOptions` (table-driven) in `daily_test.go`, using `map[string]json.RawMessage` objects:
  - `{}` gives `nil, false, nil`.
  - `{"base":null,"snapshot":null}` gives `nil, false, nil`.
  - `{"base":"","snapshot":true}` gives `&"", true, nil`.
  - `{"base":"2026-11-07T09:15:02.123Z"}` gives that pointer.
  - `{"base":5}`, `{"base":true}`, `{"snapshot":"yes"}` and `{"snapshot":1}` each return `ErrInvalidEntry`.
  - Also add `TestDailyEntryOmitsOtherDevice`: `json.Marshal(DailyEntry{Date: "2026-09-02"})` has no `otherDevice` key, and with `OtherDevice: true` it ends in `,"otherDevice":true}`.
- [x] **Run it and see it fail:** `PKG=./internal/daily/... bash scripts/test-api.sh -run 'TestSaveOptions|TestDailyEntryOmitsOtherDevice'`. It fails to compile.
- [x] **Implement:**
  - `DailyEntry` gains `OtherDevice bool `json:"otherDevice,omitempty"`` as its last field, so GET and search rows (`readmodels.go:73`) are unchanged.
  - `type JournalVersion struct { Content string `json:"content"`; SavedAt string `json:"savedAt"` }`.
  - `SaveOptions(object map[string]json.RawMessage) (*string, bool, error)`, next to `Content`. For each key, a missing value or `null` (after `bytes.TrimSpace`) means absent. Otherwise `json.Unmarshal` into a `string` or `bool`, and any error returns `ErrInvalidEntry`.
- [x] **Run it and see it pass:** run the same command, then `PKG=./internal/daily/... bash scripts/test-api.sh`.

### Task 4: The save rule in `Store.SaveDailyEntry`

**Files:**
- Modify: `apps/api/internal/postgres/journal.go`
- Modify: `apps/api/internal/postgres/journal_test.go`
- Modify (callers, append `nil, false`): `apps/api/internal/postgres/backup_test.go`, `read_models_test.go`, `reminders_test.go`
- Modify: `apps/api/internal/httpapi/journal_routes.go` (the `journalStore` signature at `:15`, and the PUT call at `:118` passing `nil, false` until Task 6)
- Modify: `apps/api/internal/httpapi/journal_routes_test.go` (both fakes' `SaveDailyEntry` signatures at `:39` and `:66`)

**Covers:** AC-2, AC-3, AC-4, AC-5, AC-6

**Difficulty:** hard (a transaction and lock on every save, time clamping, existing rows)

- [x] **Write the failing tests** in `journal_test.go`, using the rollback pattern. Add helpers `versions(t, db, user, date) []string`, which returns raw `content` ordered by `id DESC`, and `strp(s) *string`. Hoist the whitespace literal at `:40` into `const blankText`, and reuse it at `:40`.
  - `TestOtherWriterBaseCopiesAndFlags` (AC-2): save "A" at T0. Then save "B" with base `strp("2000-01-01T00:00:00.000Z")`. The result has `OtherDevice == true`, versions are `["A"]`, and the raw `saved_at` formatted with `timestampString` equals the first save's `UpdatedAt`.
  - `TestIntervalRuleAndClamp` (AC-3). Every save passes the previous result's `UpdatedAt` as base:
    - Save "one" at T0.
    - Save "one two" at T0+9m59s: no copy, `OtherDevice == false`.
    - Save "one two three" at T0+10m: versions `["one two"]`.
    - Save "one two three four" at T0+15m: still 1 version.
    - Save "…five" at T0+20m: 2 versions.
    - Save "…six" passing `now = T0` (older than the stored `updated_at`): the returned `UpdatedAt` is not earlier than T0+20m, and there are still 2 versions.
  - `TestForcedClearingAndShrinkCopies` (AC-4). Each case uses its own date and starts from a fresh first save:
    - `snapshot: true` copies, and `OtherDevice == false`.
    - Saving `blankText` over "text" copies.
    - "abcdefgh" to "abc" (3 < 8/2) copies; "abcdefgh" to "abcd" (4, exactly half) does not; both at T0+1m with a matching base.
    - With old text `blankText`, a forced save copies nothing.
    - A forced save of identical text copies nothing.
    - With old text "x" and new text `"﻿ "`, the save counts as clearing and copies.
  - `TestPruneKeepsNewestTwenty` (AC-5): 25 forced saves of `fmt.Sprintf("text %d", i)` at T0+i·s. `versions` equals `text 23` … `text 4` (20 items), and `GetDailyEntry` returns `text 24`.
  - Extend `TestConcurrentDailySavesCreateOneRow` (AC-6): each worker passes `strp("")`, `false`. After `wait.Wait()`, there is 1 `daily_entries` row and `count(*) FROM journal_versions WHERE user_id = $1` is 7. Then `DELETE FROM users WHERE id = $1` and the version count is 0.
- [x] **Run it and see it fail:** `PKG=./internal/postgres/... bash scripts/test-api.sh -run 'TestOtherWriter|TestIntervalRule|TestForcedClearing|TestPruneKeeps|TestConcurrentDailySaves'`. It fails to compile on the new arguments.
- [x] **Implement** `SaveDailyEntry(ctx, userID, value, content string, base *string, snapshot bool, now time.Time)` with the `SaveReminder` transaction pattern (`reminders.go:30-45`): `s.db.(transactionStarter)`, `Begin`, a deferred `Rollback`, `queries := gen.New(tx)`.
  1. Validate the date and a non-zero `now` as today.
  2. `LockBackupUser(userID)`.
  3. `old, err := queries.GetDailyEntry(…)`. `pgx.ErrNoRows` means no row; any other error returns.
  4. `now = now.UTC()`. If the row exists and `old.UpdatedAt.Time.After(now)`, set `now = old.UpdatedAt.Time`.
  5. When the row exists, `trimEntry(old.Content) != ""` and `old.Content != content`:
     - `other := base != nil && *base != *timestampString(old.UpdatedAt)`.
     - `due := other || snapshot || trimEntry(content) == "" || len(trimEntry(content)) < len(trimEntry(old.Content))/2`.
     - If not `due`, the reference is `LatestJournalVersionCreatedAt` (`pgx.ErrNoRows` falls back to `old.CreatedAt`), and `due = now.Sub(ref) >= journalVersionInterval`.
     - If `due`, run `InsertJournalVersion(content: old.Content, saved_at: old.UpdatedAt, created_at: now)`, then `PruneJournalVersions(limit: maxJournalVersions)`, and set `copied = true`.
  6. Run the existing `SaveDailyEntry` query with `now`, then `Commit`.
  7. Return `journalEntry(…)` with `OtherDevice = copied && other`.
  - Add `trimEntry` and the two constants at the top of the file.
  - Update every other caller to pass `nil, false`. Both httpapi fakes take and ignore the new arguments for now.
- [x] **Run it and see it pass:** run the same command, then `PKG=./internal/postgres/... bash scripts/test-api.sh` and `PKG=./internal/httpapi/... bash scripts/test-api.sh`. The existing journal, backup, read-model and reminder tests stay green.

### Task 5: List, delete, and history across backup restore

**Files:**
- Modify: `apps/api/internal/postgres/journal.go`
- Modify: `apps/api/internal/postgres/journal_test.go`
- Modify: `apps/api/internal/postgres/backup_test.go`

**Covers:** AC-1, AC-7, AC-17 (the store half)

**Difficulty:** hard (tenant scoping, a backup interaction)

- [x] **Write the failing tests:**
  - `TestJournalVersionsAreTenantScoped` (AC-1) in `journal_test.go`. Alice and Bob each make two forced saves on 2026-09-01 with distinct text. `ListJournalVersions(bob, "2026-09-01")` returns only Bob's copy, with `SavedAt` set. `ListJournalVersions(bob, "2026-09-05")` returns a non-nil empty slice, so it encodes as `[]`. `ListJournalVersions(bob, "2026-02-30")` returns `daily.ErrInvalidDate`.
  - `TestDeleteJournalVersionsKeepsEverythingElse` (AC-17 store). Bob has versions on 09-01 and 09-02, and Alice on 09-01. `DeleteJournalVersions(bob, "2026-09-01")` leaves Bob 09-01 with 0 versions while `GetDailyEntry(bob, 09-01)` keeps its content. Bob 09-02 and Alice 09-01 keep their counts. Deleting a date with no row returns nil.
  - `TestBackupRestoreClearsOnlyTargetVersions` (AC-7) in `backup_test.go`:
    - `source`, `target` and `other` each have an entry. `target` and `other` have raw-inserted versions.
    - `ExportBackup(source, fixedNow)`, then `json.Marshal` it. Raw-insert two versions for `source`, then export and marshal again: the bytes are equal (`bytes.Equal`).
    - `RestoreBackup(target, document)` leaves `target` with 0 versions and `other` with its count unchanged.
- [x] **Run it and see it fail:** `PKG=./internal/postgres/... bash scripts/test-api.sh -run 'TestJournalVersionsAreTenantScoped|TestDeleteJournalVersions|TestBackupRestoreClearsOnlyTargetVersions'`. It fails to compile: the methods do not exist.
- [x] **Implement** in `journal.go`:
  - `ListJournalVersions(ctx, userID, value string) ([]daily.JournalVersion, error)`. Validate with `daily.Date`, query with `Limit: maxJournalVersions`, and build `make([]daily.JournalVersion, len(rows))` with `SavedAt: *timestampString(row.SavedAt)`.
  - `DeleteJournalVersions(ctx, userID, value string) error`. Validate the date, then in a transaction run `LockBackupUser` and `DeleteJournalVersions`, then `Commit`.
  - `backup.go` does not change: the cascade does the work.
- [x] **Run it and see it pass:** run the same command, then `PKG=./internal/postgres/... bash scripts/test-api.sh`.

### Task 6: HTTP routes

**Files:**
- Modify: `apps/api/internal/httpapi/journal_routes.go`
- Modify: `apps/api/internal/httpapi/journal_routes_test.go`

**Covers:** AC-8, AC-9 (the route half), AC-17 (the route half)

**Difficulty:** medium (it reuses the auth middleware and origin check; there is no new auth logic)

- [x] **Write the failing tests:**
  - Extend `fakeJournalStore` with `base *string`, `snapshot bool`, `otherDevice bool`, `versions []daily.JournalVersion` and `deletedDate string`. `SaveDailyEntry` records `base`/`snapshot` and sets `entry.OtherDevice = store.otherDevice`. `ListJournalVersions` and `DeleteJournalVersions` record `userID` and the date. Add no-op versions of both on `*fakeSettingsStore`, returning `[]daily.JournalVersion{}`, so every other fake still satisfies `store`.
  - `TestJournalVersionRoutes`:
    - AC-8: `GET /api/journal/versions/2026-02-30` gives 400 with the exact `invalid_date` body. A handler whose `Authenticate` writes 401 `UNAUTHENTICATED` without calling `next` (as `backup_routes_test.go:96-115` wraps auth) gives 401 and `calls == 0`. With `store.versions = [{earlier, 2026-11-07T08:01:44.512Z}]`, the body is exactly `[{"content":"earlier","savedAt":"2026-11-07T08:01:44.512Z"}]\n` and `store.userID == 7`. An empty list gives `[]\n`. Call `assertHeaders` on the 200.
    - AC-17: a handler whose `Authenticate` returns 403 `FORBIDDEN_ORIGIN` for `DELETE` without `https://daybook.test`, then defers to `testAuth`: `DELETE` with no origin gives 403 and `calls == 0`; a bad date gives 400 `invalid_date`; a valid one gives 204 with an empty body, `store.userID == 7` and `deletedDate == "2026-09-02"`.
  - Extend `TestJournalRouteErrorsMatchNode` with `{"base":5,"content":"x"}` and `{"content":"x","snapshot":"yes"}`, each giving 400 `invalid_entry` "Content must be text." (AC-9).
  - `TestJournalPutPassesSaveOptions` (AC-9):
    - `{"content":"x","base":"b","snapshot":true}` gives `*store.base == "b"` and `store.snapshot`.
    - `{"content":"x","base":null,"snapshot":null}` gives `nil` and `false`.
    - With `store.otherDevice = true`, the body contains `"otherDevice":true`.
    - The legacy exact-body assertion at `:96` still passes, which proves the key is omitted when false.
- [x] **Run it and see it fail:** `PKG=./internal/httpapi/... bash scripts/test-api.sh -run 'TestJournal'`.
- [x] **Implement:**
  - `journalStore` gains `SaveDailyEntry(context.Context, int64, string, string, *string, bool, time.Time)`, `ListJournalVersions(context.Context, int64, string) ([]daily.JournalVersion, error)` and `DeleteJournalVersions(context.Context, int64, string) error`.
  - PUT: after `daily.Content`, call `base, snapshot, err := daily.SaveOptions(object)` and send any error to `handleError`. Then pass both to the store.
  - `GET /api/journal/versions/{date}` and `DELETE /api/journal/versions/{date}` copy the `GET /api/journal/{date}` shape: `userID`, then `daily.Date`, then the store call, then `handleError`. GET ends with `writeJSON(response, 200, value)` and DELETE with `response.WriteHeader(http.StatusNoContent)`.
  - Put this comment directly above the GET handler: `// shortcut: inlines up to 20 full texts; HTML escaping can grow one response to ~240 MiB and parallel GETs multiply it; return previews plus per-version GETs before opening sign-up beyond the invite list`.
  - Origin and 401 come from `auth.Service.Middleware` (`validOrigin` covers DELETE), so there is nothing new here.
- [x] **Run it and see it pass:** run the same command, then `PKG=./internal/httpapi/... bash scripts/test-api.sh`.

### Task 7: Web types and the save helpers

**Files:**
- Modify: `apps/web/lib/types.ts`
- Modify: `apps/web/features/journal/journal-page.tsx` (exported helpers and the save callback; no new UI yet)
- Modify: `apps/web/test/journal.test.ts`

**Covers:** AC-10, AC-18

**Difficulty:** hard (autosave)

- [x] **Write the failing tests** in `test/journal.test.ts`, importing `putJournalEntry`, `countWords` and `resumeJournalDraft` from `../features/journal/journal-page`:
  - `putJournalEntry sends base and snapshot and clears the flag only after a save that carried it` (AC-10):
    - With `base = {current: "2026-11-07T09:00:00.000Z"}` and `flag = {current: true}`, a fake `put` records its body `{content: "text", base: "2026-11-07T09:00:00.000Z", snapshot: true}` and returns `updatedAt: "…10:00:00.000Z"`. Afterwards `base.current` is the new value and `flag.current === false`.
    - A `put` that rejects with `Object.assign(new Error("x"), {status: 500})` leaves `flag.current === true` and `base.current` unchanged.
    - With the flag `false`, a held `put` (a manual promise) sends `snapshot: false`. Set `flag.current = true` before releasing it: the flag is still `true` afterwards.
  - `countWords` gives `0` for `""` and for `" \n "`, and `3` for `" a b\nc "`.
  - `a resumed draft forces a snapshot and a date change clears the flag` (AC-18):
    - Use an in-memory storage and `createAutosaver` with `setTimer: () => 0` and `clearTimer() {}`, as `test/autosave.test.ts` does.
    - Saver 1 saves through `putJournalEntry` with a rejecting `put`. Set `flag1.current = true`, `input("restored")`, `await flush()`: the flag stays `true` and the draft `"restored"` is in storage. `cancel()`.
    - Saver 2 is the reloaded tab, with a fresh `flag2 = {current: false}`, the same storage and a recording `put`. `restore()` returns `"restored"`. `await resumeJournalDraft(flag2, saver2)` sends a body with `snapshot: true`.
    - Date-change half: read `journal-page.tsx` source (the existing pattern at `:83-88`). Assert that `forceSnapshot.current = false` appears inside the GET effect before ``api<JournalEntry>(`/api/journal/${date}``. Then, with a flag reset to `false`, `putJournalEntry` sends `snapshot: false`.
- [x] **Run it and see it fail:** `cd apps/web && npx tsx --test test/journal.test.ts`. It fails because the exports do not exist.
- [x] **Implement:**
  - In `types.ts`, add `JournalVersion = { content: string; savedAt: string }` and `otherDevice?: boolean` on `JournalEntry`.
  - In `journal-page.tsx`:
    - `export async function putJournalEntry(put: (body: { content: string; base: string; snapshot: boolean }) => Promise<JournalEntry>, value: string, base: { current: string }, forceSnapshot: { current: boolean }): Promise<JournalEntry>`. It reads `snap` first, awaits `put`, sets `base.current = saved.updatedAt ?? ""`, runs `if (snap) forceSnapshot.current = false`, and returns `saved`.
    - `export const countWords = (text: string) => text.trim() ? text.trim().split(/\s+/).length : 0`. `wordCount` becomes `ready ? countWords(content) : 0`.
    - `export function resumeJournalDraft(forceSnapshot: { current: boolean }, saver: { flush(): Promise<void> }) { forceSnapshot.current = true; return saver.flush(); }`
    - Add `const forceSnapshot = useRef(false)`.
    - The save callback calls `putJournalEntry((body) => api<JournalEntry>(…, { method: "PUT", headers, body: JSON.stringify(body) }), value, base, forceSnapshot)` and keeps its existing follow-ups.
    - The GET effect's first statement is `forceSnapshot.current = false;`. `if (resume) void saver.flush()` becomes `if (resume) void resumeJournalDraft(forceSnapshot, saver)`.
- [x] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test`.

### Task 8: Version history dialog, other-device note and conflict line

**Files:**
- Create: `apps/web/features/journal/version-history-dialog.tsx`
- Modify: `apps/web/features/journal/journal-page.tsx`
- Modify: `apps/web/components/draft-conflict.tsx`
- Modify: `apps/web/app/globals.css` (next to `.thought-draft-error pre` at `:490`)

**Covers:** the UI for AC-12, AC-13, AC-14, AC-15, AC-16 and AC-19, asserted end to end in Task 10

**Difficulty:** hard (autosave, focus management)

- [x] **Write the failing test** (source-level, since behaviour is asserted in Task 10): in `test/journal.test.ts`, assert that `version-history-dialog.tsx` exists and contains `aria-labelledby="version-history-title"`, `/api/journal/versions/`, "No earlier versions yet." and "Restore is available once this day's text is saved.". Assert that `draft-conflict.tsx` contains "The saved version will stay in Version history.".
- [x] **Run it and see it fail:** `cd apps/web && npx tsx --test test/journal.test.ts`.
- [x] **Implement:**
  - `VersionHistoryDialog({ api, date, canRestore, onRestore, onClose, setStatus? })`, following `thought-types-dialog.tsx:103-129`:
    - It is a portal `<dialog className="types-dialog" aria-labelledby="version-history-title">`, shown with `showModal()` on mount. Its head is `.types-dialog-head` with the `h2` and a **Done** ghost button. `onClose` handles Escape and Done.
    - On mount and on Retry, it fetches `api<JournalVersion[]>(`/api/journal/versions/${date}`, { signal })`, aborting in cleanup.
    - Render the spec's loading, empty, error (`journal-load-error` + Retry) and list states.
    - Each `li` holds the `<time dateTime>`, `· {countWords(content)} words`, a `<pre>`, **Copy** and **Restore**, with the spec's positional `aria-label`s. The label is `toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })`.
    - Copy runs `navigator.clipboard.writeText(content)`, and a `<p role="status" className="note">` shows "Copied." or "Copy failed.".
    - When `!canRestore`, Restore is `disabled` and the "Restore is available…" note shows.
    - Restore opens `ConfirmDialog` with the spec text and `confirmLabel="Restore"`. `onConfirm` runs `await onRestore(content)`; the page then closes the dialog and focuses the textarea in `requestAnimationFrame`.
    - A non-empty list shows the `danger` **Delete history for this day** button. It opens `ConfirmDialog` (`confirmLabel="Delete history"`), whose `onConfirm` runs `api<null>(…, { method: "DELETE" })` and then sets the list to `[]`. On failure it shows `<p role="alert">Unable to delete history.</p>` and keeps the list.
  - In `journal-page.tsx`:
    - Add `historyOpen` state and a `historyButton` ref. `.page-actions` gains `<button ref={historyButton} type="button" className="ghost" aria-haspopup="dialog" disabled={!ready} onClick={() => setHistoryOpen(true)}>Version history</button>`. Closing sets the state to false and focuses `historyButton`.
    - `const canRestore = saveStatus === "" || saveStatus === "Saved securely"`.
    - `restoreText(text)`: `forceSnapshot.current = true; setContent(text); saver.input(text); await saver.flush();`. The dialog and the note share it.
    - Other-device state `{ date, text: string | null | false }`. `null` means loading and `false` means the fetch failed. The save callback sets it when `saved.otherDevice`, then fetches the version list once and keeps item 0's `content`.
    - Reset the state in the GET effect, and render it only when `state.date === date`.
    - Under the paper footer, render `<div role="status" className="note">` with the sentence. **Load the other text** (`primary`) is hidden when `text === false`, and disabled while `text === null` or `!canRestore`; it runs `restoreText`, closes the note and focuses the textarea. **View** opens the dialog and **Dismiss** clears the state.
    - `DraftConflict` `onUse`: set `forceSnapshot.current = true` before `saver.flush()`.
  - In `draft-conflict.tsx`, add `<p>The saved version will stay in Version history.</p>` after the first paragraph.
  - In `globals.css`, add `.version-list pre { max-height: 20rem; overflow: auto; padding: .75rem; color: var(--text); background: var(--surface); border: 1px solid var(--border); white-space: pre-wrap; }`.
- [x] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test` and `npm --prefix apps/web run build`.

### Task 9: Settings, privacy and legal copy

**Files:**
- Modify: `apps/web/features/settings/settings-page.tsx:150`
- Modify: `apps/web/app/privacy/page.tsx` ("What we collect" and "Your choices")
- Modify: `apps/web/features/legal/legal-page.tsx:5`
- Modify: `apps/web/test/landing.test.ts` (`LEGAL_COPY`, `:123-146`)
- Modify: `apps/web/test/legal.test.ts:53`
- Modify: `apps/web/e2e/public-pages.spec.ts:16`

**Covers:** AC-11 (the `LEGAL_COPY` half)

**Difficulty:** easy

- [x] **Write the failing test:**
  - In `LEGAL_COPY`, replace "Last updated 6 November 2026" with "Last updated 7 November 2026" and "Export a JSON backup or Markdown." with "Export a JSON backup or Markdown. Exports do not include version history.".
  - Add "Up to 20 earlier versions of each journal day. They have no expiry: they stay until newer versions replace them, you delete that day’s history, the day is restored from a backup, or the account is deleted." (typographic apostrophe) and "Delete the version history of a journal day.".
  - In `legal.test.ts:53`, change the date string.
- [x] **Run it and see it fail:** `cd apps/web && npx tsx --test test/landing.test.ts test/legal.test.ts`. It reports `missing:` for the new copy.
- [x] **Implement:**
  - Add the two privacy `<li>` items and change the export item, each sentence on one JSX line.
  - Set `LEGAL_UPDATED = "Last updated 7 November 2026"`, and the same constant in `public-pages.spec.ts:16`.
  - The Settings `ConfirmDialog` description becomes "Restore this backup? Current data will be replaced, version history is cleared and is not in backups, and unsaved writing on this device will be deleted.".
  - `landing.test.ts` rejects straight apostrophes in legal JSX text, so write "day’s" (U+2019) in `privacy/page.tsx` and in the matching `LEGAL_COPY` entry.
- [x] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test`.

### Task 10: End-to-end checks on the live stack

**Files:**
- Modify: `apps/web/e2e/daybook.spec.ts`

**Covers:** AC-12, AC-13, AC-14, AC-15, AC-16, AC-19

**Difficulty:** hard (live stack, two writers, clipboard permission, routed failures)

- [x] **Write the failing e2e tests.** Add a helper `otherDevice(page, date)`:
  1. `goto(/journal/${date})`, fill "Synthetic first version", and wait for `savedStatus`.
  2. `page.request.put(`/api/journal/${date}`, { headers: { origin: process.env.DAYBOOK_E2E_BASE_URL! }, data: { content: "Synthetic other device", base: "" } })` must be ok.
  3. Fill "Synthetic this device" and expect the note "This day was also edited on another device or tab." to be visible.
  The `beforeEach` restore clears history, and the fixture has no 2026-09-05 to 09-07 rows.
  - `version history lists, restores and reopens` (AC-12, AC-13): `otherDevice(page, "2026-09-05")`.
    - Click **View**. In `getByRole("dialog", { name: "Version history" })`, the `pre` texts are exactly `["Synthetic other device", "Synthetic first version"]`.
    - In the `listitem` filtered on "Synthetic other device", click the button named `/^Restore version/`, then the confirm's `Restore` (exact).
    - The editor has "Synthetic other device", `savedStatus` is visible, the history dialog is hidden and the editor is focused.
    - Reopen with **Version history**: the first `pre` is "Synthetic this device".
  - `load the other text and dismiss` (AC-13):
    - `otherDevice(page, "2026-09-06")`, then click **Load the other text** with no confirm. The editor has "Synthetic other device" and the note is hidden.
    - `otherDevice(page, "2026-09-07")`, then **Dismiss** hides the note.
  - In `stale draft shows a conflict…` (AC-14), after the "Use this device's text" save, `expect(JSON.parse(puts[0]).snapshot).toBe(true)`. Before clicking, `conflict` contains "The saved version will stay in Version history.".
  - `version history fits the phone width` (AC-15): skip unless `mobile`. `otherDevice(page, "2026-09-05")`, then `fits(page, "other-device note")`. Click **View** and run `fits(page, "version history dialog")`.
  - `restore waits for a saved day and load errors offer retry` (AC-16):
    - `otherDevice(page, "2026-09-05")`.
    - `page.route("**/api/journal/2026-09-05", …)` answers PUT with 500 `{error:{code:"x",message:"x"}}` and continues the rest. Fill "Synthetic pending", and "Not saved" shows.
    - **Version history**: every `/^Restore version/` button is disabled, and "Restore is available once this day's text is saved." is visible. Close the dialog.
    - `page.route("**/api/journal/versions/**")` answers 500. Reopen: the alert "Unable to load versions." has a **Retry** button. `unroute`, click Retry, and the list shows.
  - `copy and delete history` (AC-19):
    - `context.grantPermissions(["clipboard-read", "clipboard-write"])`, then `otherDevice(page, "2026-09-05")`.
    - Open the dialog and click `/^Copy version 1 of 2/`. "Copied." shows, and `page.evaluate(() => navigator.clipboard.readText())` is "Synthetic other device".
    - Click **Delete history for this day**, then the confirm's `Delete history`. "No earlier versions yet." shows. Click Done, reopen, and it still shows.
- [ ] **Run them and see them fail:** against the current stack (before rebuilding), `DAYBOOK_E2E_ALLOW_RESTORE=1 DAYBOOK_E2E_BASE_URL=http://127.0.0.1:4318 DAYBOOK_E2E_STORAGE_STATE=<ignored state> npm --prefix apps/web run test:e2e -- -g "version history|other text|stale draft|copy and delete|restore waits"`. They fail because the note and dialog do not exist. Use no trailing slash on the base URL: it is sent as `Origin` and compared exactly.
- [ ] **Implement:** ask the user first, then rebuild the stack so migration 000009 and the new api and web run: `docker compose -p daybook-self -f deploy/compose.yaml up -d --build` (web first, per the user's procedure). Fix only spec deviations that the tests reveal.
- [ ] **Run them and see them pass:** run the same command on both projects. Then run the full `daybook.spec.ts` and `public-pages.spec.ts` as the throwaway user. Clean up the account afterwards.

### Final Task: verification and documentation

**Files:**
- Modify: `apps/web/test/docs.test.ts`
- Modify: `docs/CODEBASE.md`
- Modify: `README.md`
- Modify: `scripts/db-counts.sql`

**Covers:** AC-11 (the `docs.test.ts` half)

**Difficulty:** easy

- [x] **Write the failing test** (AC-11): add `"journal_versions"` and `"/api/journal/versions/"` to the key-term list in `test/docs.test.ts`, and add `assert.ok(!doc.includes("last-write-wins"))`.
- [x] **Run it and see it fail:** `cd apps/web && npx tsx --test test/docs.test.ts`.
- [x] **Update `docs/CODEBASE.md`.** Grep every occurrence of each changed fact first (workflow lesson), and leave historical specs alone.
  - `:11`: replace "Journal saves from two open devices are last-write-wins." with the spec's sentence: the later save wins; the replaced text is kept in Version history (`GET`/`DELETE /api/journal/versions/{date}`, 20 per day, copied on another writer's base, restore, "Load the other text", "Use this device's text", clearing, shrinking below half, or every 10 minutes); the replacing device is told and can load the other text in one click.
  - `:25`: account deletion cascades to journal versions as well.
  - `:31`: the private API includes the journal version history list and per-day delete. The PUT takes optional `base`/`snapshot` and returns `otherDevice`.
  - `:33`: migration `000009` adds `journal_versions` with an FK to `daily_entries` and `ON DELETE CASCADE`. Its down is a safe rollback.
  - `:35`: journal versions are excluded from export and cleared by restore; the schema stays v4. `db-counts.sql` prints 6 per-user counts.
  - Verification paragraph: `test-api.sh` migrates up, then runs `down 1` and `up` again before the Go checks.
  - Remove any statement these changes make false.
- [x] **Other docs and ops:**
  - In `scripts/db-counts.sql`, add `(SELECT count(*) FROM journal_versions x WHERE x.user_id = u.id)` as the sixth per-user count, and change the header to `<6 table counts>`.
  - In `README.md:194`, "the first line must be `migration|8|f`" becomes "the first line must equal the first line of `local-counts.txt`".
  - In "Restore production", swap steps 3 and 4: check out the dump's sha before `--check`.
  - In the monthly drill, a dump older than the checkout's migrations is checked from a checkout at a matching sha (for example `git worktree add`).
  - In "Rollback" › "With migrations", a down that only drops a table added in the same release and holding only derived data is safe, with `000009` (`journal_versions`) as the example.
- [x] **Run it and see it pass:** `cd apps/web && npx tsx --test test/docs.test.ts`.
- [x] **daybook-verify:**
  1. `docker info`. If it fails, report Go and sqlc as blocked.
  2. `npm test`.
  3. `bash scripts/test-api.sh`, with 0 skipped and the `down 1`/`up` step green (AC-20).
  4. `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff`, with no output.
  5. `npm --prefix apps/web run build`.
- [x] **Dependency and scope review:**
  - `git diff main -- apps/api/go.mod apps/api/go.sum apps/web/package.json` prints nothing.
  - `git diff main -- apps/api/internal/postgres/backup.go apps/api/internal/backup apps/api/internal/auth/account.go` prints nothing.
  - `git grep -n "journal_versions" apps/api/db/queries` shows every statement keyed on `user_id = $1 AND date = $2`.
