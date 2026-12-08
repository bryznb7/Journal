Superseded by docs/superpowers/plans/2026-12-07-journal-import.md

# Journal Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a signed-in user add past writing (a Day One export, a Daybook JSON backup's `dailyEntries`, or one-file-per-day Markdown/text files) to the days they already have. A dry-run preview comes first, then one locked commit with a skip, merge or replace policy. Replaced and merged text is kept in version history, and the account's backup always stays restorable.

**Architecture:**
- **Database.** There is no migration. One new tenant-scoped query, `ListDailyEntriesByDates`, goes in `db/queries/journal.sql`.
- **Go domain.** `daily` gains `SaveBodyBytes`, `FitsSaveBody` and `MaxDayBytes`, and `backup.utf16Length` moves there as `UTF16Length`. `readmodels.countWords` is exported as `CountWords`. `backup/import.go` adds `ParseImport`, which validates the request body.
- **Store.** In `postgres/journal.go`, `blankRune` is extracted and the body of `SaveDailyEntry` moves into `saveDailyEntryTx`. In `postgres/backup.go`, the body of `ExportBackup` moves into `exportBackup(ctx, q, …)`. The new `postgres/import.go` holds `classifyImport`, `PreviewImport` (read-only) and `ImportDailyEntries`: one transaction under `LockBackupUser` that writes each day through `saveDailyEntryTx(snapshot=true)`, then checks the export size against `MaxBackupExportBytes`.
- **HTTP.** `POST /api/import[?dryRun=1]` is a new route. The required `Options.Limit` is backed by `auth.Service.Limited`. A per-user in-flight guard is shared with `POST /api/restore`.
- **Web.**
  - `lib/zip.ts` is a dependency-free zip reader built on `DecompressionStream("deflate-raw")`.
  - `lib/import.ts` holds the parsers, the date combining, batching, summaries and copy.
  - `features/settings/import-card.tsx` is the new card. `SettingsPage` wiring and `ConfirmDialog`'s `description` change to `ReactNode`.
  - The privacy copy gains one sentence.

**Tech Stack:**
- Go 1.27.1, pgx v5.11.0 and sqlc 1.31.1, run only in Docker.
- PostgreSQL 18.
- Next.js 16.3.3 App Router, React 19.3 and TypeScript 5.9.
- Browser `Blob`/`File`/`DecompressionStream`/`TextDecoder`/`Intl`.
- node:test via `tsx` (Node 24) and Playwright 1.63 against the Compose stack.
- No new Go module and no new npm package.

**Spec:** `docs/superpowers/specs/2026-11-07-journal-import-design.md`

## Global Constraints (from the spec and docs/CODEBASE.md)

**Before you start**
- Read `docs/CODEBASE.md`, `apps/web/AGENTS.md` (Next 16 differs from training data) and the spec. Source and tests win over docs.
- The base is branch `feature/journal-version-history` (commit `0d61275`). It needs `journal_versions`, the `snapshot` rule and `PruneJournalVersions`. Commit each task once its tests are green. Never push, and never touch live data without asking.

**Running checks**
- Go and sqlc run only in Docker, from Git Bash at the repository root:
  - Go tests: `PKG=./internal/<pkg>/... bash scripts/test-api.sh [-run TestName]` runs them against a disposable PostgreSQL. It always runs `go vet ./...` over **every** package, so a signature change must compile everywhere within the same task. It fails if any database test skips.
  - Generate: `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 generate`. For the drift check, run the same command with `diff`; it must print nothing.
  - Run `docker info` first. If it fails, report Go and sqlc as **blocked**, not passed (workflow lesson).
- Web unit tests: for one file, `cd apps/web && npx tsx --test test/<file>.test.ts`; for the package, `npm --prefix apps/web test`; for everything, `npm test` from the root.

**Scope and dependencies**
- **No new dependency.** `git diff 0d61275 -- apps/api/go.mod apps/api/go.sum apps/web/package.json` stays empty. There is no zip library, no migration, no new table, and no backup schema change: the schema stays v4 and `backup.Parse` is untouched.
- **Tenant scoping.** The user id comes only from `auth.UserID`. Every statement filters `user_id = sqlc.arg(user_id)` (or `$1`). The request carries no ids, and every store method gets a two-user test.

**Blank text and the save-body cap**
- **Blank** means `trimEntry(s) == ""`. After Task 4, `trimEntry` and the merge both use `blankRune(r) = unicode.IsSpace(r) || r == 0xFEFF`. Never use `strings.TrimSpace`.
- **Save-body cap.** `daily.MaxDayBytes = 2*1024*1024 - 1024`. `SaveBodyBytes` counts:
  - the UTF-8 bytes, plus 2 for the quotes;
  - plus 1 for each `"`, `\`, `\n`, `\r`, `\t`, `\b` and `\f`;
  - plus 5 for each other rune below U+0020.

  The web `saveBodyBytes` counts identically. It is applied in the browser, in `ParseImport`, and to merged text.

**Limits and checks**
- **Limits.**
  - Requests: at most 5000 entries per request; `maxRestoreBodyBytes` (50 MiB) for the body.
  - Account size: `MaxBackupExportBytes` (49 MiB, a package `var`).
  - Rate limits: previews `import:<id>` 20 and commits `import-commit:<id>` 10 per 15 minutes.
  - Concurrency: one import or restore per user at a time (429 `busy`).
  - Browser caps: 8 MiB per text file, 200 MiB per `.json`, and 200 MiB in total.
- **Order in the handler:** `auth.UserID`, then `Limit` (chosen by the URL `?dryRun=1`, **before** the body is read), then the in-flight guard, then `readJSONObject`, then `ParseImport`, then the store.

**Copy**
- **Copy is verbatim from the spec:** the Validation table messages; `import_too_large`; `busy` "Another import or restore is still running."; the card intro, the states, the counts, the confirm and the done sentences; the Day One, Daybook and front-matter notes; and every `NotImported` reason.

**Dates**
- **Dates.** A day is displayed with `formatDay` (`new Date(`${date}T12:00:00`)`). The server accepts dates up to `options.Today()` + 1. The browser leaves out dates after `localDateString()`.

**Accessibility and layout**
- Native labelled file inputs, `role="status"` / `aria-live="polite"` for counts, `role="alert"` for errors with a named "Retry import", a `<fieldset>` with a `<legend>`, native `<details>`, the existing `.backup-controls` grid, and no horizontal scroll at 390 px. The only new CSS is one `overflow-wrap: anywhere` rule.

**Database tests**
- Follow `internal/postgres/journal_test.go`: `journalTx(t)` (a rolled-back `pool.Begin`, `NewStore(tx)`), `newTestUser`, `versions(t, db, user, date)`, `strp` and `const blankText` (now at `journal_test.go:18`, not `:40` as the spec says).

**Live stack**
- The e2e runs against the rebuilt Compose stack. Ask the user before rebuilding it. Use real Gmail SMTP, an empty `.auth`, a throwaway account verified via psql, and rebuild web first; clean up afterwards.

## Review Focus

1. Tenant scoping of `ListDailyEntriesByDates`, `PreviewImport` and `ImportDailyEntries`, and the session-only user id (AC-1, AC-10).
2. The classification and policy rules, including the blank, identical, contains-either-way and merge-too-large cases (AC-2 to AC-7).
3. That `saveDailyEntryTx` and `exportBackup` change no behaviour (AC-8), and the size check rolls back everything (AC-11).
4. The limit is checked before the body is read, and the guard is shared with restore (AC-10).
5. Zip-bomb and path safety in `lib/zip.ts`, and hidden folders never read (AC-12).
6. Time zones: Day One local dates, `formatDay` west of UTC, and today + 1 on the server (AC-13, AC-15, AC-17).

## Acceptance coverage

Every spec AC (AC-1 to AC-21) has a covering task:

- Task 2: AC-5 (`SaveBodyBytes` table).
- Task 3: AC-9.
- Task 4: AC-8, AC-6 (`blankRune`).
- Task 5: AC-1, AC-2, AC-3, AC-4, AC-5 (store half), AC-6, AC-7, AC-11 (size-check half).
- Task 6: AC-10.
- Task 7: AC-11 (round-trip half, and the under-limit import's export restored through the handler).
- Task 8: AC-12 (zip half).
- Task 9: AC-12 (`readImportFiles` half), AC-13, AC-14, AC-15.
- Task 11: AC-16 (`LEGAL_COPY` half).
- Task 12: AC-17, AC-18, AC-19, AC-20, AC-21.
- Final Task: AC-16 (`docs.test.ts` half).

---

### Task 1: sqlc query `ListDailyEntriesByDates` (no migration)

**Files:**
- Modify: `apps/api/db/queries/journal.sql` (append)
- Generated: `apps/api/internal/postgres/gen/journal.sql.go`

**Covers:** none directly. Task 5 exercises the query (AC-1, AC-7).

**Difficulty:** medium (tenant scoping on a new multi-row read)

The latest migration stays `000009`; there is no migration task.

- [ ] **Write the failing check:** append the spec's query verbatim:
  ```sql
  -- name: ListDailyEntriesByDates :many
  SELECT date, content, created_at, updated_at FROM daily_entries
  WHERE user_id = sqlc.arg(user_id) AND date = ANY(sqlc.arg(dates)::date[]);
  ```
- [ ] **Run it and see it fail:** `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff` reports drift.
- [ ] **Implement:** run `generate`. Expect `ListDailyEntriesByDatesParams{UserID int64; Dates []pgtype.Date}` and a `ListDailyEntriesByDatesRow` whose fields equal `GetDailyEntryRow`, so `gen.GetDailyEntryRow(row)` converts directly in Task 5.
- [ ] **Run it and see it pass:** `diff` prints nothing. Then run `PKG=./internal/postgres/... bash scripts/test-api.sh`; vet and the build pass.

### Task 2: `daily` save-body helpers and `readmodels.CountWords`

**Files:**
- Modify: `apps/api/internal/daily/daily.go`, `apps/api/internal/daily/daily_test.go`
- Modify: `apps/api/internal/readmodels/readmodels.go` (rename at `:524`; callers at `:168`, `:494`, `:532`)
- Modify: `apps/api/internal/backup/backup.go` (`utf16Length` at `:391` moves to `daily.UTF16Length`; caller at `:332`)

**Covers:** AC-5 (the `SaveBodyBytes` table half)

**Difficulty:** easy

- [ ] **Write the failing test** `TestSaveBodyBytesMatchesJSON` (table) in `daily_test.go`:
  - The cases are `"abc"`, `"say \"hi\""`, `"a\\b"`, `"a\nb\r\n"`, `"\t\b\f"`, `"\x01"`, `"日記を書く"` and `""`.
  - For each case, the expected value comes from a `json.NewEncoder(&buf)` with `SetEscapeHTML(false)`, minus the trailing newline. Assert `SaveBodyBytes(s) == len(expected)`.
  - Also assert `FitsSaveBody(strings.Repeat("a", MaxDayBytes-2))` and `!FitsSaveBody(strings.Repeat("a", MaxDayBytes-1))`.
  - Assert `MaxDayBytes == 2*1024*1024-1024`.
  - Assert `UTF16Length("a日😀") == 4` (the emoji is a surrogate pair).
- [ ] **Run it and see it fail:** `PKG=./internal/daily/... bash scripts/test-api.sh -run TestSaveBodyBytesMatchesJSON` fails to compile.
- [ ] **Implement:**
  - `const MaxDayBytes = 2*1024*1024 - 1024`.
  - `func SaveBodyBytes(content string) int`: start from `len(content) + 2`, then make one `for _, r := range content` pass that adds 1 for the seven short escapes and 5 for any other `r < 0x20`.
  - `func FitsSaveBody(content string) bool { return SaveBodyBytes(content) <= MaxDayBytes }`.
  - Rename `readmodels.countWords` to `CountWords` and update its three callers.
  - Move `backup.utf16Length` verbatim to `daily.UTF16Length` (spec Shared helpers) and point `backup.go:332` at it. `backup` already imports `daily`, so no import cycle appears. No postgres step in this plan calls it; it is exported in `daily` so `postgres` can use it without importing `backup`.
- [ ] **Run it and see it pass:** run the same command, then `PKG=./internal/daily/... bash scripts/test-api.sh`, `PKG=./internal/readmodels/... bash scripts/test-api.sh` and `PKG=./internal/backup/... bash scripts/test-api.sh` (the existing restore length tests cover the moved helper).

### Task 3: `backup.ParseImport`

**Files:**
- Create: `apps/api/internal/backup/import.go`, `apps/api/internal/backup/import_test.go`
- Modify: `apps/api/internal/postgres/import.go` (create it with just the `ImportEntry` type, so `backup` can return it; Task 5 fills it in)

**Covers:** AC-9

**Difficulty:** medium (new validation in one layer, dates)

- [ ] **Write the failing test** `TestParseImportMessages` (table) in `import_test.go`:
  - `today = "2026-11-07"`. Build bodies with a helper `body(entries string, policy string, dryRun string) map[string]json.RawMessage`.
  - Each row asserts `err.Error() == message && errors.Is(err, ErrInvalidBackup)`. The rows are exactly the AC-9 list:
    - wrong top-level keys (an extra `"x"`);
    - `"overwrite"`; `1`;
    - `"yes"` for `dryRun`;
    - a URL/body mismatch (`dryRun: true` with the URL flag false);
    - `{}` entries; `[]`; 5001 entries;
    - an entry with an extra key;
    - `date: 20240105`; `content: 5`;
    - `2023-02-30`;
    - `2026-11-09`;
    - a repeated date;
    - `"  ﻿"`;
    - `"a\u0000b"`;
    - `strings.Repeat("a", daily.MaxDayBytes-1)`.
  - `TestParseImportAccepts`:
    - `2026-11-08` (today + 1), and content of `daily.MaxDayBytes-2` ASCII bytes, are accepted.
    - 5000 valid distinct dates (from `2000-01-01` with `AddDate`) are accepted.
    - Assert the returned entries keep order and content byte-equal (leading and trailing spaces kept), and the policy is returned.
- [ ] **Run it and see it fail:** `PKG=./internal/backup/... bash scripts/test-api.sh -run TestParseImport` fails to compile.
- [ ] **Implement** `func ParseImport(object map[string]json.RawMessage, today string, dryRun bool) ([]postgres.ImportEntry, string, error)` (`dryRun` is the URL flag):
  - Use `const maxImportEntries = 5000` and `type ImportEntry struct { Date string `json:"date"`; Content string `json:"content"` }` in `postgres/import.go`.
  - Checks run in the Validation-table order, reusing `exactKeys`, `objectValue(raw, "Import contains an invalid entry.", "date", "content")`, `stringValue`, `trim` and `invalid`:
    - top keys;
    - `policy` in {skip, merge, replace};
    - `dryRun` is a JSON boolean equal to the URL flag;
    - `entries` starts with `[` (do not reuse `array()`, whose message differs), and its length is 1 to 5000;
    - for each entry: the shape and string types, then `daily.Date`, then `> tomorrow` (`daily.Date(today)` + `AddDate(0,0,1)`), then duplicates, then `trim(content) == ""`, then `strings.ContainsRune(content, 0)`, then `!daily.FitsSaveBody`.
- [ ] **Run it and see it pass:** run the same command, then `PKG=./internal/backup/... bash scripts/test-api.sh`.

### Task 4: Store refactor: `blankRune`, `saveDailyEntryTx`, `exportBackup`

**Files:**
- Modify: `apps/api/internal/postgres/journal.go` (`:38-110`, `:155-157`)
- Modify: `apps/api/internal/postgres/backup.go` (`:73-127`)
- Modify: `apps/api/internal/postgres/store.go` (`:37-47`, extract the settings row conversion)
- Modify: `apps/api/internal/postgres/journal_test.go`

**Covers:** AC-8, AC-6 (the shared `blankRune` half)

**Difficulty:** hard (refactor of the autosave write path and the backup export)

- [ ] **Write the failing test** `TestBlankRuneMatchesTrimEntry` in `journal_test.go`. For every rune in `blankText`, `blankRune(r)` is true and `trimEntry(string(r)) == ""`. `blankRune('a')` is false. It fails to compile until `blankRune` exists. AC-8 itself is the existing suite, unchanged.
- [ ] **Run it and see it fail:** `PKG=./internal/postgres/... bash scripts/test-api.sh -run TestBlankRuneMatchesTrimEntry`.
- [ ] **Implement:**
  - `func blankRune(r rune) bool { return unicode.IsSpace(r) || r == 0xFEFF }`, and `trimEntry` becomes `strings.TrimFunc(content, blankRune)`.
  - `func saveDailyEntryTx(ctx context.Context, q *gen.Queries, userID int64, day pgtype.Date, old *gen.GetDailyEntryRow, content string, base *string, snapshot bool, now time.Time) (gen.SaveDailyEntryRow, bool, bool, error)`:
    - Move lines `:65-103` (the clamp, the copy rule, insert and prune, then the upsert) verbatim. `old == nil` replaces `!exists`.
    - Return `row, copied, other, err`.
    - `SaveDailyEntry` keeps validation, `Begin`, `LockBackupUser` and `GetDailyEntry`, then calls it and keeps `entry.OtherDevice = copied && other`.
  - Extract `func settingsFromRow(row gen.GetSettingsRow) Settings` from `store.go:42-46` and use it in `GetSettings`.
  - `func exportBackup(ctx context.Context, q *gen.Queries, userID int64, now time.Time) (BackupDocument, error)`:
    - It holds `ExportBackup`'s body, with `q.GetSettings` + `settingsFromRow` in place of `s.GetSettings`.
    - `ExportBackup` becomes `return exportBackup(ctx, gen.New(s.db), userID, now)`.
- [ ] **Run it and see it pass:** run the same command, then the whole package: `PKG=./internal/postgres/... bash scripts/test-api.sh`. Every existing journal version, export and restore test stays green with no edits (AC-8). Also run `git diff -- apps/api/internal/postgres/*_test.go`; it shows only the new test.

### Task 5: `PreviewImport`, `ImportDailyEntries` and the account-size check

**Files:**
- Modify: `apps/api/internal/postgres/import.go`
- Create: `apps/api/internal/postgres/import_test.go`

**Covers:** AC-1, AC-2, AC-3, AC-4, AC-5 (store half), AC-6, AC-7, AC-11 (the size-check half)

**Difficulty:** hard (tenant scoping, the user lock, existing rows, version history, the backup size)

- [ ] **Write the failing tests** in `import_test.go`. Use `journalTx`, `newTestUser`, `versions`, `blankText` and a fixed `now := time.Date(2026, 11, 7, 12, 0, 0, 0, time.UTC)`. Add a helper `row(t, tx, user, date) (content string, created, updated time.Time)` that runs raw SQL.
  - `TestImportIsTenantScoped` (AC-1):
    - Alice and Bob each `SaveDailyEntry` 2026-09-01 with their own text at T0, then make one forced save so Bob has one version.
    - Record Bob's raw content, `updated_at` and `versions`.
    - Alice runs `ImportDailyEntries([{2026-09-01, "Imported"}], "replace", now)`.
    - Bob's three values are unchanged, and Alice's version count went up by one.
    - `PreviewImport(bob, …)` lists 2026-09-01 as a conflict with `ExistingWords == readmodels.CountWords(bobText)`.
  - `TestImportSkipAndCreate` (AC-2):
    - Existing "Mine" on 09-01. Import `[{09-01, "Other"}, {09-02, "  New \n"}]` with `skip`.
    - The result is `{Created: 1, Skipped: 1, TooLarge: []}`.
    - 09-01 keeps its content and `updated_at`, with 0 versions.
    - 09-02 content is `"  New \n"` byte-equal, `created_at == updated_at == now`, with 0 versions.
  - `TestImportReplaceKeepsVersion` (AC-3):
    - Existing "Old" at T0. Replace with " New".
    - The content is `" New"`, `created_at` equals T0, and `versions == ["Old"]`.
    - The raw `saved_at` formatted with `timestampString` equals the old `UpdatedAt`, and `Replaced == 1`.
  - `TestImportMerge` (AC-4), with one date per case:
    - `"A\n"` + `"B"` stores `"A\n\nB"` with versions `["A\n"]`.
    - Rerunning gives `Identical: 1`, no new version, and `updated_at` unchanged.
    - `"A B C"` + `"B"` gives identical.
    - `"A"` + `"A\n\nB"` stores `"A\n\nB"` with versions `["A"]` and `Merged: 1`; a rerun gives `Identical: 1`.
  - `TestImportMergeTooLarge` (AC-5):
    - The existing text is `strings.Repeat("日", 400000)`, saved via `SaveDailyEntry`, and the imported text is `strings.Repeat("記", 400000)`.
    - Merge returns `TooLarge == ["2026-09-01"]`, and the row and its versions are unchanged.
    - The same pair through `PreviewImport` gives `MergeTooLarge: true, Contained: false`.
  - `TestImportOverBlankDay` (AC-6):
    - Existing `blankText` at T0. Import "Text" with `replace`.
    - It counts as `Created: 1` with 0 versions; `created_at` stays T0 and `updated_at == now`.
    - Existing "Same" with an imported `"﻿Same \n"` gives `Identical: 1`, and the row is untouched.
  - `TestPreviewImportWritesNothing` (AC-7):
    - The user has 3 days: one identical, two conflicting (09-03 before 09-05, sent in reverse order), one contained.
    - The preview returns `Created`, `Identical`, and `Conflicts` sorted by date, with the expected `ExistingWords`, `ImportedWords`, `Contained` and `MergeTooLarge`.
    - `count(*)` of rows, every `updated_at` and the version count are equal before and after.
    - An empty preview encodes `Conflicts` as `[]` (`json.Marshal` contains `"conflicts":[]`).
  - `TestImportRefusesOversizedExport` (AC-11 size half):
    - Export the account, encode it with a two-space-indent `json.Encoder`, and set `MaxBackupExportBytes` to `len + 200`. Restore it in `t.Cleanup`.
    - An import of one 1000-byte day returns `errors.Is(err, ErrImportTooLarge)`, and rows and versions are unchanged.
    - An import of a 10-byte day commits, and the new export size is `<= MaxBackupExportBytes`.
- [ ] **Run them and see them fail:** `PKG=./internal/postgres/... bash scripts/test-api.sh -run 'TestImport|TestPreviewImport'` fails to compile.
- [ ] **Implement** in `import.go`:
  - **Types.** Add the spec's types with camelCase JSON tags: `ImportPreview{Created, Identical int; Conflicts []ImportConflict}`, `ImportConflict{Date string; ExistingWords, ImportedWords int; Contained, MergeTooLarge bool}` and `ImportResult{Created, Identical, Merged, Replaced, Skipped int; TooLarge []string}`. Also add `var ErrImportTooLarge = errors.New("import too large")` and `var MaxBackupExportBytes int64 = 49 << 20`.
  - **`classifyImport(old *gen.GetDailyEntryRow, imported string) importClass`.** It returns `kind` (`created` when `old == nil || trimEntry(old.Content) == ""`; `identical` when the trimmed texts are equal; otherwise `conflict`), `contained` (the existing text contains the imported text), `grows` (the imported text contains the existing text), `merged` (`strings.TrimRightFunc(old, blankRune) + "\n\n" + trimEntry(imported)`), and `mergeTooLarge` (`!contained && !grows && !daily.FitsSaveBody(merged)`). It is one pure function used by both methods.
  - **Shared reader.** `existingByDate(ctx, q, userID, entries) (map[string]*gen.GetDailyEntryRow, error)`:
    - parses each date with `daily.Date`;
    - calls `ListDailyEntriesByDates`;
    - keys the result by `row.Date.Time.Format(time.DateOnly)`;
    - converts each row with `gen.GetDailyEntryRow(row)`.
  - **`PreviewImport`.** It runs on `gen.New(s.db)`, with no transaction and no lock:
    - It counts `created`/`identical` and appends conflicts with `readmodels.CountWords` for both texts.
    - It sorts with `slices.SortFunc` by date, and starts from `make([]ImportConflict, 0)`.
  - **`ImportDailyEntries`.**
    - **Setup.** It uses the `transactionStarter` pattern from `SaveDailyEntry` (returning `errTransactionsUnavailable`), then `LockBackupUser`, then `existingByDate` on `gen.New(tx)`.
    - **Per entry.** The class plus the policy picks the content to write or the counter:
      - `created`: write the entry's content.
      - `identical`: count it.
      - `skip`: count it as skipped.
      - `replace`: write the entry's content and count it as replaced.
      - `merge`, contained: count it as identical.
      - `merge`, grows: write the entry's content and count it as merged.
      - `merge`, too large: append the date to `TooLarge`.
      - `merge`, otherwise: write `merged` and count it as merged.
    - **Writes.** Each write is `saveDailyEntryTx(ctx, q, userID, day, old, content, nil, true, now)`.
    - **Size check.** Then `doc, err := exportBackup(ctx, q, userID, now)`, encoded into a `byteCounter` (`type byteCounter int64` with a `Write` method that adds `len(p)`) through `json.NewEncoder` + `SetIndent("", "  ")`. Keep HTML escaping on, as `writeIndentedJSON` does. If `> MaxBackupExportBytes`, return `ErrImportTooLarge`; the deferred rollback undoes every write.
    - **Commit.** `Commit`. `TooLarge` starts as `[]string{}`.
- [ ] **Run them and see them pass:** run the same command, then `PKG=./internal/postgres/... bash scripts/test-api.sh`.

### Task 6: HTTP route, required `Options.Limit` and the in-flight guard

**Files:**
- Create: `apps/api/internal/httpapi/import_routes.go`, `apps/api/internal/httpapi/import_routes_test.go`
- Modify: `apps/api/internal/httpapi/handler.go` (`Options`, `store`, `New`)
- Modify: `apps/api/internal/httpapi/backup_routes.go` (the restore takes the guard)
- Modify: `apps/api/internal/auth/auth.go` (add `Limited` after `:188`)
- Modify: `apps/api/cmd/api/main.go:69-75`
- Modify (add `Limit: noLimit`), the 11 `New(Options{…})` call sites:
  - `backup_routes_test.go:98`, `:132`
  - `handler_test.go:114`, `:161`
  - `journal_routes_test.go:201`, `:214`, `:255`
  - `push_routes_test.go:61`
  - `read_model_routes_test.go:208`
  - `thought_routes_test.go:262`
  - `wishlist_routes_test.go:175`

**Covers:** AC-10

**Difficulty:** hard (auth ordering, rate limits, cross-request concurrency)

- [ ] **Write the failing tests** in `import_routes_test.go`:
  - **Fake store.** `fakeImportStore` embeds `fakeBackupStore`. It records `userID`, `entries`, `policy`, `previewCalls` and `importCalls`; it returns a set `preview`/`result`/`err`; and its optional `block chan struct{}` (plus `started chan struct{}`) makes the call wait.
  - **`fakeSettingsStore` stubs.** Add `PreviewImport` and `ImportDailyEntries` stubs returning empty values with `[]` slices.
  - **Helpers.** Add `noLimit(string, int) bool { return false }` to `handler_test.go`, and `headerAuth`, which sets the user from `X-Test-User` (default 7) and checks the `Origin` for POST.
  - **Cases** (AC-10):
    - **Auth.** No `Origin` gives 403 `FORBIDDEN_ORIGIN`. The `rejectingAuth` from `handler_test.go` gives 401.
    - **Body.** A body of `maxRestoreBodyBytes+1` gives 413 `request_too_large`.
    - **Parser.** `{"entries":[],"policy":"skip","dryRun":true}` to `?dryRun=1` gives 400 `invalid_import` "Import must have 1 to 5000 entries."
    - **Store error.** When the store returns `postgres.ErrImportTooLarge`, the commit gives 400 `import_too_large` with the spec message.
    - **Rate limit.** With a stub `Limit` that records `(key, max)` and returns true:
      - `?dryRun=1` with `{` and with an oversized body each gives 429 `rate_limited` "Try again later.";
      - the recorded call is `("import:7", 20)`;
      - the store calls are 0;
      - a commit records `("import-commit:7", 10)`.
    - **Dispatch.** `dryRun: true` to `?dryRun=1` calls only `PreviewImport`, with `userID == 7`. `dryRun: false` to `/api/import` calls only `ImportDailyEntries`, with the policy. The empty-result bodies are exactly `{"created":0,"identical":0,"conflicts":[]}\n` and `{"created":0,"identical":0,"merged":0,"replaced":0,"skipped":0,"tooLarge":[]}\n`, and `assertHeaders` passes.
    - **Guard.** With `block` set:
      - Start user 7's import in a goroutine and wait on `started`.
      - A second import for user 7, and a `POST /api/restore` for user 7, each give 429 `busy` "Another import or restore is still running.", with no store call.
      - User 8's import gives 200.
      - Close `block`. A later import for user 7 gives 200, which shows the key was released.
    - **Required limit.** `New(Options{…, Limit: nil})` panics with `"httpapi: Options.Limit is required"`, checked with `defer recover()`.
- [ ] **Run them and see them fail:** `PKG=./internal/httpapi/... bash scripts/test-api.sh -run TestImport` fails to compile.
- [ ] **Implement:**
  - `Options` gains `Limit func(key string, max int) bool`. At the top of `New`, `if options.Limit == nil { panic("httpapi: Options.Limit is required") }`. `store` gains `importStore` (`PreviewImport(context.Context, int64, []postgres.ImportEntry) (postgres.ImportPreview, error)`, `ImportDailyEntries(context.Context, int64, []postgres.ImportEntry, string, time.Time) (postgres.ImportResult, error)`).
  - **The guard.**
    - `type userGuard struct{ m sync.Map }` with `take(id int64) (release func(), ok bool)` via `LoadOrStore`.
    - `New` builds one guard and passes it to `registerBackupRoutes(mux, options, guard)` and `registerImportRoutes(mux, options, guard)`.
    - The restore takes the guard after `userID` and before `readJSONObject`, does `defer release()`, and writes 429 `busy` when the key is taken.
  - **`registerImportRoutes`**, `POST /api/import`:
    1. `dryRun := request.URL.Query().Get("dryRun") == "1"`.
    2. The limit key and max follow from it. 429 `rate_limited` "Try again later." comes before anything else.
    3. The guard.
    4. `readJSONObject(request, maxRestoreBodyBytes)`.
    5. `backup.ParseImport(object, options.Today(), dryRun)`. `ErrInvalidBackup` gives 400 `invalid_import`.
    6. `PreviewImport` or `ImportDailyEntries(..., options.Now())`. `ErrImportTooLarge` gives 400 `import_too_large`; any other error goes to `writeStorageError`.
    7. `writeJSON(200, value)`.
  - **Shortcut comments.** Put the spec's two `// shortcut:` comments verbatim above the handler.
  - **Auth.** `func (s *Service) Limited(key string, max int) bool { return s.limited(key, max) }`.
  - **main.go.** It passes `Limit: accounts.Limited`.
- [ ] **Run them and see them pass:** run the same command, then `PKG=./internal/httpapi/... bash scripts/test-api.sh` and `PKG=./internal/auth/... bash scripts/test-api.sh`. Every existing route test stays green.

### Task 7: Import, export, restore round trip through the handler

**Files:**
- Create: `apps/api/internal/httpapi/import_integration_test.go`

**Covers:** AC-11 (the round-trip half, and the under-limit import's export through `POST /api/restore`)

**Difficulty:** hard (backup format, dates)

This test lives in `httpapi`, not `postgres`, because `backup` imports `postgres`: a `postgres` test that calls `backup.Parse` would be an import cycle.

- [ ] **Write the failing test** `TestImportExportRestoreRoundTrip`:
  - **Setup.**
    - Copy `testPool` (with the same `t.Skip("DAYBOOK_TEST_DATABASE_URL is not set")` text, so `test-api.sh` catches a skip) and `newTestUser` from `postgres/store_test.go`.
    - Take a `pool.Begin` transaction rolled back in `t.Cleanup`. Build the handler with `postgres.NewStore(tx)`, `headerAuth`, `noLimit`, `Today: "2026-11-07"` and a fixed `Now`.
  - **Steps.**
    1. As user A, `POST /api/import` (commit, `skip`) `2026-11-08` "Tomorrow" and `2026-09-01` `strings.Repeat("a", daily.MaxDayBytes-2)`. It gives 200 `created: 2`.
    2. As A, `GET /api/backup` (the real `writeIndentedJSON`).
    3. As a fresh user B, `POST /api/restore` that exact body. It gives 200. This passes `backup.Parse` and the 50 MiB limit.
    4. As B, `GET /api/backup`.
  - **Assert.** Unmarshal both into `struct{ DailyEntries json.RawMessage }`; the two `DailyEntries` are `bytes.Equal`, which includes `createdAt` and `updatedAt`.
- [ ] **Write the failing test** `TestUnderLimitImportExportRestores` (AC-11, the under-limit half), with the same setup:
  1. As user A, `POST /api/import` (commit, `skip`) one day, then `GET /api/backup` and set `postgres.MaxBackupExportBytes` to its body length + 200 (restore the old value in `t.Cleanup`).
  2. As A, `POST /api/import` one 10-byte day. It gives 200 `created: 1`, so this import kept the export under the lowered limit.
  3. As A, `GET /api/backup`; its length is `<= postgres.MaxBackupExportBytes`.
  4. As a fresh user C, `POST /api/restore` that exact body, with `maxRestoreBodyBytes` unchanged at 50 MiB. It gives 200, and C's `GET /api/backup` `DailyEntries` are `bytes.Equal` to A's.
- [ ] **Run it and see it fail:** `PKG=./internal/httpapi/... bash scripts/test-api.sh -run 'TestImportExportRestoreRoundTrip|TestUnderLimitImportExportRestores'`. Write it before Task 6 is merged and it fails on 404, or after and it confirms the round trip. If it is green first time, flip one assertion temporarily (`DailyEntries` of A vs. an empty user) to see a failure, then restore it.
- [ ] **Implement:** nothing new. Fix only what the test exposes.
- [ ] **Run it and see it pass:** run the same command, then `PKG=./internal/httpapi/... bash scripts/test-api.sh`.

### Task 8: Web zip reader `lib/zip.ts`

**Files:**
- Create: `apps/web/lib/zip.ts`, `apps/web/test/zip.test.ts`
- Create: `apps/web/lib/import.ts` with only what `zip.ts` needs: `export type NotImported = { label: string; reason: string }`, `MAX_TEXT_FILE_BYTES = 8 * 1024 * 1024`, `MAX_JSON_FILE_BYTES = 200 * 1024 * 1024` and `isHidden(path)` (a segment that starts with `.` or equals `__MACOSX`). Task 9 fills in the rest.

**Covers:** AC-12 (the `readZip` half)

**Difficulty:** hard (untrusted binary input, zip bombs)

- [ ] **Write the failing test** `test/zip.test.ts`:
  - Add a local `makeZip(entries: { name: string; data?: Uint8Array; method?: 0 | 8; flags?: number; declaredSize?: number }[], opts?: { zip64?: boolean; disk?: number })`. It writes local headers, the central directory and the EOCD with `DataView`, compressing with `deflateRawSync` from `node:zlib`, and returns a `Blob`.
  - The cases are exactly AC-12's zip list:
    - stored and deflated `a.md` / `b.json` give `files` with paths `"x.zip/a.md"`;
    - `../x.md`, `/x.md` and `a.zip` are in `skipped` with "Unsafe path", "Unsafe path" and "Archives inside archives are not read";
    - `__MACOSX/x.md`, `.hidden.md` and `dir/` are absent from both lists;
    - 6000 `p{i}.jpg` entries are absent from both;
    - a deflated `big.md` of 8 MiB + 1 zero bytes (which compress tiny) gives `{label: "x.zip/big.md", reason: "Larger than 8 MiB"}`;
    - a `declaredSize` smaller than the real size throws "This zip is damaged.";
    - the zip64 EOCD throws "Zip64 archives are not supported.";
    - `flags: 1` throws "Encrypted zips are not supported.".
- [ ] **Run it and see it fail:** `cd apps/web && npx tsx --test test/zip.test.ts`. The module is missing.
- [ ] **Implement** first the `lib/import.ts` stub from **Files**, then `export async function readZip(blob: Blob, name: string): Promise<{ files: { path: string; bytes: Uint8Array }[]; skipped: NotImported[] }>`, importing `NotImported` (type-only), `isHidden`, `MAX_TEXT_FILE_BYTES` and `MAX_JSON_FILE_BYTES` from `lib/import.ts`:
  - **Finding the directory.** Find the EOCD signature `0x06054b50` scanning back through `blob.slice(-65557)`. Refuse it on these pick-level checks:
    - zip64: any `0xFFFF`/`0xFFFFFFFF` field, or the locator `0x07064b50` just before;
    - multi-disk: "This zip is split into parts.";
    - a central directory over 16 MiB: "This zip has too many files.";
    - flag bit 0 on any entry: "Encrypted zips are not supported.".
  - **Per entry.** Skip it silently when the name ends with `/` or `isHidden(path)` holds (shared with `lib/import.ts`). Then list as not imported:
    - "Unsafe path" for a `..` segment, a leading `/`, a `\` or `/^[A-Za-z]:/`;
    - "Archives inside archives are not read" for a nested `.zip`.

    Then read only `.json`/`.md`/`.markdown`/`.txt` entries. A method other than 0 or 8 is listed as "Unsupported compression".
  - **Reading.** Read the local header (30 bytes plus the name and extra lengths) to find the data. For method 8, pipe `blob.slice(...).stream()` through `new DecompressionStream("deflate-raw")` and read with a running count:
    - past the declared size: cancel and throw "This zip is damaged.";
    - past the per-file cap (`MAX_TEXT_FILE_BYTES` or `MAX_JSON_FILE_BYTES` from `lib/import.ts`): cancel and list the entry;
    - past the total budget (passed in as `budget: { left: number }` from `readImportFiles`): cancel and throw the total-cap message.

    Method 0 does the same checks on the slice length.
  - Comment the why only: CRCs are not checked, because strict UTF-8 and `JSON.parse` catch corrupt text.
- [ ] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test`.

### Task 9: Web import library `lib/import.ts` and types

**Files:**
- Create: `apps/web/test/import.test.ts`
- Modify: `apps/web/lib/import.ts` (created in Task 8 with `NotImported`, `isHidden` and the two per-file caps)
- Modify: `apps/web/lib/types.ts` (add the spec's `ImportPolicy`, `ImportEntry`, `ImportConflict`, `ImportPreview` and `ImportResult`)

**Covers:** AC-12 (the `readImportFiles` half), AC-13, AC-14, AC-15

**Difficulty:** hard (dates and time zones, untrusted input)

- [ ] **Write the failing tests** in `test/import.test.ts`:
  - **AC-12 (`readImportFiles`).**
    - Build `new File([...], name)` with `Object.defineProperty(file, "webkitRelativePath", { value })`. `vault/.trash/2024-01-05.md` and `vault/.obsidian/app.json` give no items and no skipped entries.
    - A File-like `{ name: "2024-01-05.md", size: 9 * MiB, webkitRelativePath: "", arrayBuffer: () => { throw new Error("read") } }` gives `skipped` "Larger than 8 MiB" without being read.
    - 26 such fakes of `8 * MiB` each make `readImportFiles` reject with "These files hold more than 200 MiB of text. Choose fewer files." before any read. Loose files count by `File.size` before reading; zip entries count by inflated bytes.
  - **AC-13 (Day One and Daybook).**
    - `parseDayOne`:
      - `2024-01-01T02:30:00Z` in `America/New_York` is `2023-12-31`;
      - `2024-06-15T12:00:00Z` with `Mars/Base` is `2024-06-15`;
      - `![](dayone-moment://abc)` is stripped;
      - `\.` becomes `.`;
      - entries with `photos` or `tags` count in `leftOut`;
      - text `"a\u0000"` is listed as `{label: "x.json entry 1", reason: "Contains a NUL character"}`.
    - Two same-day entries out of order join in `creationDate` order with `"\n\n"`, through `combineByDate`.
    - `parseDaybookBackup` on a v4 backup gives items equal to `dailyEntries`, and `leftOut` = thoughts + wishlist items. `{"foo":1}` through `readImportFiles` gives "Not a Day One export or Daybook backup".
  - **AC-14 (text files).** Every `parseTextFile`/`combineByDate` case listed in AC-14, using `today = "2026-11-07"`:
    - a front-matter date;
    - a date in the file name;
    - an unclosed `---`;
    - `title: x` with `extraFrontMatter` true;
    - `2024-02-30.md` and `notes.md` give "No date found";
    - `[0xff]` and the UTF-16LE bytes of "2024" give "Not UTF-8 text";
    - a BOM and CRLF;
    - path order;
    - a blank result is dropped;
    - `2026-11-08` gives label `2026-11-08`, "Dated after today";
    - a day of `MAX_DAY_BYTES - 1` ASCII bytes gives "Too long for one day".
  - **AC-15 (summaries, batches, formatting).**
    - `importSummary` on one preview with conflicts `[plain, contained, mergeTooLarge]` gives exact `ImportResult`s under skip, merge and replace. `canImport` is false for `{created: 0, merged: 0, replaced: 0, …}`.
    - `nextBatch` on 7300 dates (shuffled) returns the oldest 5000 sorted, plus 2300. On 30 entries sharing one 1.9 MiB string, it cuts before the entry that crosses 50 MiB.
    - `saveBodyBytes` equals `new TextEncoder().encode(JSON.stringify(s)).length` for the AC-5 strings.
    - `formatDay("2026-09-02")` contains "2" after `process.env.TZ = "America/Los_Angeles"` (restore it in `after`).
  - **Copy helpers.** These back AC-17 and AC-18:
    - `countsText(summary, policy, more?)` gives "1 new day, 0 identical, 1 already written will be skipped.";
    - `doneText(result)` gives "Imported 1 new day, 1 skipped." and "Imported 312 new days, 9 replaced, 4 identical.", plus the `tooLarge` sentence.
- [ ] **Run them and see them fail:** `cd apps/web && npx tsx --test test/import.test.ts`.
- [ ] **Implement** the spec's Shapes exactly. Keep Task 8's `NotImported`, `isHidden`, `MAX_TEXT_FILE_BYTES` (8 MiB) and `MAX_JSON_FILE_BYTES` (200 MiB) as they are, and add the constants `MAX_DAY_BYTES = 2*1024*1024 - 1024`, `MAX_TOTAL_BYTES = 200 MiB`, `MAX_BATCH_DAYS = 5000` and `MAX_BODY_BYTES = 50 MiB`:
  - **`readImportFiles`.**
    - Sort by extension (case-insensitive), skipping hidden and other files silently.
    - `.zip` goes to `readZip`. `.json` goes through `JSON.parse` (strict UTF-8 first), then `parseDayOne ?? parseDaybookBackup`, else "Not a Day One export or Daybook backup". Text goes to `parseTextFile`.
    - It collects `notes` (the Day One, Daybook and front-matter sentences, shown only when N > 0) and `sources` (path to dates).
  - **`parseDayOne`.**
    - Read the date with `Intl.DateTimeFormat("en-CA", {timeZone, year: "numeric", month: "2-digit", day: "2-digit"}).formatToParts`, catching `RangeError` and using the device zone.
    - Clean the text with `/!\[[^\]]*\]\(dayone-moment:[^)]*\)/g`, then the CommonMark escapes `/\\([!-\/:-@\[-`{-~])/g` to `$1`, then CRLF to LF.
    - Sort items by `creationDate`.
  - **`parseTextFile`.**
    - Decode with `new TextDecoder("utf-8", { fatal: true })`.
    - Front matter only when the text starts with `---\n` **and** a later line is `---` or `...`.
    - The date comes from the front-matter `date:` (first 10 characters through `isValidDate`), else the first `\d{4}-\d{2}-\d{2}` in the basename that passes `isValidDate`.
  - **`combineByDate`.**
    - JSON items first, then text files in path order; join with `"\n\n"`.
    - Drop blank results (same blank set as `blankRune`: `/^[\s﻿]*$/u`).
    - Leave out dates after `today` and days that fail `saveBodyBytes(content) <= MAX_DAY_BYTES`.
    - Return entries sorted by date.
  - **`nextBatch`.** Sort and take while `days < 5000` and the running `JSON.stringify` byte count of `{entries, policy: "replace", dryRun: false}` stays `<= MAX_BODY_BYTES`. Count it incrementally with `saveBodyBytes` per field plus the fixed overhead.
  - **Copy helpers.** `importSummary`, `canImport`, `saveBodyBytes`, `formatDay`, `countsText` and `doneText` follow the spec's UI wording; "day"/"days" follows the count.
- [ ] **Run them and see them pass:** run the same command, then `npm --prefix apps/web test`.

### Task 10: Import card, Settings wiring and `ConfirmDialog` `ReactNode`

**Files:**
- Create: `apps/web/features/settings/import-card.tsx`
- Modify: `apps/web/features/settings/settings-page.tsx` (`:31`, `:120-131`)
- Modify: `apps/web/components/confirm-dialog.tsx:8` (`description: ReactNode`)
- Modify: `apps/web/app/globals.css` (after `.backup-controls p` at `:355`)
- Modify: `apps/web/test/settings.test.ts`

**Covers:** the UI for AC-17 to AC-21, asserted end to end in Task 12

**Difficulty:** medium (a new card following the `ReminderCard` pattern; the batch loop and focus handling live here)

- [ ] **Write the failing test** (source-level, as `settings.test.ts` already reads sources):
  - `import-card.tsx` contains `aria-labelledby="import-heading"`, `id="import-files"`, `id="import-folder"`, `/api/import?dryRun=1`, "Retry import", "Days that already have writing" and `href="/api/backup"`.
  - `settings-page.tsx` contains `<ImportCard` and `importing`, and the restore input's `disabled` includes `importing`.
  - `confirm-dialog.tsx` contains `description: ReactNode`.
- [ ] **Run it and see it fail:** `cd apps/web && npx tsx --test test/settings.test.ts`.
- [ ] **Implement:**
  - **`ConfirmDialog`.** Change `description: string` to `ReactNode`. Callers are unchanged.
  - **`SettingsPage`.**
    - Add `const [importing, setImporting] = useState(false)` and render `<ImportCard disabled={settingsLocked || restoring} onBusy={setImporting} />` right after the "Backup and restore" section.
    - The restore input (`:127`) and button (`:129`) also check `importing`.
  - **`ImportCard({ disabled, onBusy })`.** It follows the spec's UI section exactly: structure, the two inputs (put `webkitdirectory` in as `{...{ webkitdirectory: "" }}`, because the React types omit it), states, counts, `<details>` lists, policy radios and confirm. The state is:
    - `picked` (the result of `readImportFiles` plus the remaining `ImportEntry[]`);
    - `batch`/`rest`;
    - `preview`;
    - `policy`;
    - `phase` (`idle | reading | checking | ready | error`);
    - `error`;
    - `confirming`;
    - `busy`, mirrored to `onBusy`.
  - **Picks.** Each pick bumps a `pickVersion` ref, so stale reads are ignored. It clears the other input's value and resets the preview.
  - **Preview.** `api<ImportPreview>("/api/import?dryRun=1", { method: "POST", headers: { "content-type": "application/json" }, body })`. Keep `body` so Retry re-sends the same body.
  - **Confirm.**
    - The commit POSTs to `/api/import` with `dryRun: false` and the chosen `policy`, then calls `setStatus(doneText(result), "success")`.
    - If the batch holds `localDateString()`, call `setTodayWritten(true)`. Every outcome for that date (created, identical, conflict, too large) means the day has non-blank text.
    - If `rest.length`, show "{r} more days to import." and **Continue import**, and focus that button in `requestAnimationFrame`. Otherwise reset both inputs and focus `#import-files` in `requestAnimationFrame`.
    - A failure throws, so `ConfirmDialog` shows it.
  - **CSS.** `.import-card ul { overflow-wrap: anywhere; }`, with `className="settings-card import-card"` on the section.
- [ ] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test` and `npm --prefix apps/web run build`.

### Task 11: Privacy page and `LEGAL_COPY`

**Files:**
- Modify: `apps/web/app/privacy/page.tsx` (the "Your choices" list, `:41-48`)
- Modify: `apps/web/test/landing.test.ts` (`LEGAL_COPY`, `:143`)

**Covers:** AC-16 (the `LEGAL_COPY` half)

**Difficulty:** easy

- [ ] **Write the failing test:** add "Import entries from Day One, a Daybook backup, Markdown or text files. Files are read in your browser and only the dated text is sent." to `LEGAL_COPY` after "Restore a backup.".
- [ ] **Run it and see it fail:** `cd apps/web && npx tsx --test test/landing.test.ts`. It reports the missing copy.
- [ ] **Implement:** add the same sentence as one `<li>` on one JSX line after "Restore a backup.". `LEGAL_UPDATED` is already "Last updated 7 November 2026". If this ships later, bump it, `LEGAL_COPY`, `legal.test.ts` and `e2e/public-pages.spec.ts:16` together.
- [ ] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test`.

### Task 12: End-to-end checks on the live stack

**Files:**
- Modify: `apps/web/e2e/daybook.spec.ts`

**Covers:** AC-17, AC-18, AC-19, AC-20, AC-21

**Difficulty:** hard (live stack, time zones, routed failures, focus)

- [ ] **Write the failing e2e tests** in a `test.describe("journal import")` with `test.use({ timezoneId: "America/Los_Angeles" })`. The existing `beforeEach` restore leaves only `2026-09-02` ("Synthetic journal search marker.").
  - **Helpers.** `md(name, text) = { name, mimeType: "text/markdown", buffer: Buffer.from(text) }` and `pick(page, files) = page.getByLabel("Choose files").setInputFiles(files)`. Go to `/settings` first.
  - **`import skips written days by default`** (AC-17, AC-20):
    - Pick `2026-09-02.md` "Synthetic imported text" and `2026-09-03.md` "Synthetic imported day".
    - The text "1 new day, 0 identical, 1 already written will be skipped." is visible.
    - Expand "files will be imported": it contains "2026-09-02.md → 2026-09-02".
    - Expand "already have writing": `locator('time[datetime="2026-09-02"]')` has the text "Sep 2, 2026".
    - Click **Import entries**, then the dialog's **Import entries**. Status "Imported 1 new day, 1 skipped." shows.
    - `expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe("import-files")`.
    - Visit `/journal/2026-09-02` ("Synthetic journal search marker.") and `/journal/2026-09-03` ("Synthetic imported day").
    - AC-20: return to `/settings`. Record `page.on("request")` hits whose URL ends `/api/import` without `dryRun=1`. Pick the same two files: "Nothing new to import." shows, **Import entries** is disabled, and the commit-request count stays 0.
  - **`replace keeps the old text in version history`** (AC-18):
    - The same pick, then check "Replace (current text kept in version history)" and click **Import entries**.
    - The dialog has `getByRole("link", { name: "Export backup" })`. Confirm. Status "Imported 1 new day, 1 replaced." shows.
    - `/journal/2026-09-02` shows "Synthetic imported text". **Version history** lists "Synthetic journal search marker.".
  - **`preview errors offer retry and the card fits a phone`** (AC-19):
    - `page.route("**/api/import?dryRun=1", r => r.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ error: { code: "rate_limited", message: "Try again later." } }) }))`, with a hit counter.
    - Pick one file. The alert "Try again later." shows with a **Retry import** button.
    - Click it: the counter is 2.
    - `unroute`, click Retry, and the counts show. When `testInfo.project.name === "mobile"`, run `fits(page, "import preview")`.
  - **`a new pick replaces the old, restore waits, and today is marked written`** (AC-21):
    - Pick both files, then pick only `2026-09-03.md`: "1 new day, 0 identical, 0 already written will be skipped." shows.
    - Route the dry run with a held promise. Pick again; while it is held, `#restore-backup` and the "Restore backup" button are disabled. Release and `unroute`.
    - `const today = await page.evaluate(() => …local YYYY-MM-DD…)`. Reload `/settings`; the primary nav contains ", not written yet".
    - Pick `${today}.md` "Synthetic today" and confirm. The nav no longer contains ", not written yet".
- [ ] **Run them and see them fail:** against the current stack (before rebuilding), run `DAYBOOK_E2E_ALLOW_RESTORE=1 DAYBOOK_E2E_BASE_URL=http://127.0.0.1:4318 DAYBOOK_E2E_STORAGE_STATE=<ignored state> npm --prefix apps/web run test:e2e -- -g "journal import"`. They fail because the card does not exist. Use no trailing slash on the base URL.
- [ ] **Implement:** ask the user first, then rebuild web, then api: `docker compose -p daybook-self -f deploy/compose.yaml up -d --build web api`. Fix only spec deviations that the tests reveal.
- [ ] **Run them and see them pass:** run the same command on both projects. Then run the full `daybook.spec.ts` and `public-pages.spec.ts` as the throwaway user, and clean up the account afterwards.

### Final Task: verification and documentation

**Files:**
- Modify: `apps/web/test/docs.test.ts`
- Modify: `docs/CODEBASE.md`

**Covers:** AC-16 (the `docs.test.ts` half)

**Difficulty:** easy

- [ ] **Write the failing test:** add `"/api/import"` and `"import-card.tsx"` to the key-term list in `test/docs.test.ts:7`.
- [ ] **Run it and see it fail:** `cd apps/web && npx tsx --test test/docs.test.ts`.
- [ ] **Update `docs/CODEBASE.md`.** Grep every occurrence of each fact first (workflow lesson), and leave historical specs alone.
  - **`:11` (web).** Settings has an "Import entries" card (`features/settings/import-card.tsx`, with helpers in `lib/import.ts` and `lib/zip.ts`):
    - Files are parsed in the browser: Day One `.json` or `.zip`, a Daybook backup's `dailyEntries`, and one-file-per-day `.md`/`.markdown`/`.txt` dated by front-matter `date:` or by `YYYY-MM-DD` in the file name. Hidden folders are skipped.
    - The card shows a preview, then imports in batches of up to 5000 days with a skip, merge or replace policy.
    - Drafts are not removed.
    - `ConfirmDialog` takes a `ReactNode` description.
  - **`:25` (limits).** Add "journal import previews 20 and commits 10 per user; one import or restore request per user at a time".
  - **`:31` (private API).** Add `POST /api/import`:
    - A preview with `?dryRun=1`, or a commit without it.
    - At most 5000 days, each fitting a journal save body, with no NUL characters, a 50 MiB body, and dates up to today + 1.
    - One transaction under the user lock. Replaced or merged text is kept in version history.
    - It refuses an import that would push the account's export past 49 MiB.
    - `httpapi.Options.Limit` is required.
  - **`:35` (backup).** An import adds days and is not a restore. Imported days export as ordinary `dailyEntries`, the schema stays v4, and the account's export always stays under the restore cap. `/api/restore` shares the per-user in-flight guard.
  - Remove any statement these changes make false (for example "No product route has a limit", if it is stated anywhere).
- [ ] **Run it and see it pass:** `cd apps/web && npx tsx --test test/docs.test.ts`.
- [ ] **daybook-verify:**
  1. `docker info`. If it fails, report Go and sqlc as blocked.
  2. `npm test`.
  3. `bash scripts/test-api.sh`, with 0 skipped.
  4. `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff`, with no output.
  5. `npm --prefix apps/web run build`.
- [ ] **Search timing** (spec Verification):
  - On a throwaway account on the live stack, import 5000 days of about 2 KB each (generate the `.md` files in the scratchpad, pick them through the card, or POST in one batch).
  - Time `GET /api/search?q=harbour` five times.
  - If the median is over about 200 ms, add the GIN expression indexes named in the `read_models.sql:23` shortcut as migration `000010` and update CODEBASE `:33`. Otherwise record the median in the commit message.
  - Delete the account afterwards.
- [ ] **Dependency and scope review:**
  - `git diff 0d61275 -- apps/api/go.mod apps/api/go.sum apps/web/package.json apps/api/db/migrations apps/api/internal/backup/backup.go` prints nothing (unless the search timing added `000010`).
  - `git grep -n "ListDailyEntriesByDates" apps/api/db/queries` shows `user_id = sqlc.arg(user_id)`.
  - Every `New(Options{` in `apps/api` passes `Limit`.
