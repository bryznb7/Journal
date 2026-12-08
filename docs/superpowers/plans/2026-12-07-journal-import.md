# Journal import: implementation plan

Supersedes `docs/superpowers/plans/2026-11-07-journal-import.md`.
Spec: `docs/superpowers/specs/2026-12-07-journal-import-design.md`; decision record: ADR 0069.
Base: the reliability work at `853a02d` (migrations to `000017`, the storage counter, version previews).

## Constraints

- No migration, no new table, no new npm or Go dependency; the backup schema stays v4.
- Code carries no comments; `scripts/comments-baseline.json` never goes up.
- Every query filters by the session's user id (ADR 0015); every writer of a counted table takes the user's row lock first (ADR 0067).
- Go tests run against the local PostgreSQL 16 server with `ROOT=$PWD bash /var/tmp/daybook-bin/local-api-test.sh`; sqlc is regenerated with `/var/tmp/daybook-bin/sqlc generate` and `diff` stays clean.
- Web unit tests use `tsx --test`; the e2e spec must type-check and follow ADRs 0046 to 0048; it is not run here.
- Commit each task once its tests pass; never push.

## Task 1: domain package and the per-day bound

Files: `apps/api/internal/daily/daily.go`, `daily_test.go`; new `apps/api/internal/journalimport/journalimport.go` and `journalimport_test.go`.

- Add `daily.MaxDayBytes` (2 MiB less 1 KiB) and `daily.SaveBodyBytes(content)`, the UTF-8 size of the content as a JSON string; table-test it against `json.Marshal` with HTML escaping off.
- Add `journalimport`: `Entry`, `Policy` (`skip`, `merge`, `replace`), `Request`, `ErrInvalidImport`, `Parse(object, today)` with the spec's validation table, `MaxEntries` (5,000).
- Add `Classify(stored map[string]string, entries, policy) Outcome` with the write list, the counts (`Result`) and the growth in counter units; `Preview`, `Plan`, `Conflict` and `Result` carry the JSON tags of the spec.
- Unit tests: every validation message (AC-10), every classification branch, growth arithmetic.

## Task 2: queries and store

Files: `apps/api/db/queries/journal.sql`, regenerated `internal/postgres/gen/`, new `apps/api/internal/postgres/import.go` and `import_test.go`, `storage_counter_test.go`.

- Add `ListDailyEntriesByDates`, `CopyJournalVersionsForDates`, `PruneJournalVersionsForDates`, `ImportDailyEntries`; regenerate; `sqlc diff` clean.
- `Store.PreviewImport` reads the counter and the rows and plans all three policies.
- `Store.ImportDailyEntries` runs in `beginCapped`, copies and prunes versions for replaced and merged days, upserts in one statement, checks the cap with no exemption, commits.
- Tests against the real database: AC-1 to AC-9 (every policy, merge containment both ways, too long, idempotent re-import, blank stored day, `updated_at` clamp, two-tenant isolation, cap refusal writes nothing, preview writes nothing and never under-counts growth, pruning at 20); add the import to the randomized counter test.

## Task 3: route

Files: new `apps/api/internal/httpapi/import_routes.go` and `import_routes_test.go`; `handler.go` (store interface, registration, limiter), `heavy_reads.go` and `heavy_reads_test.go` (the slot message names import), `shapes_test.go` and two new fixtures.

- `POST /api/import`: user, `importLimiter.allow` (30 per 15 minutes, process-local), `heavyReads.acquire`, `heavyReads.acquireRestore`, `readJSONObject(maxRestoreBodyBytes)`, `journalimport.Parse(options.today(request))`, then `PreviewImport` or `ImportDailyEntries`; `invalid_import` for parser errors, `writeStorageError` otherwise.
- Fakes on `fakeSettingsStore`; tests for AC-11, including the limiter before the body, the slot shared with restore, and the largest importable day saved through `PUT /api/journal/{date}`.
- Fixtures `import-preview.json` and `import-result.json` written by `TestResponseShapes`.

## Task 4: web reading

Files: new `apps/web/lib/zip.ts`, `lib/html-to-markdown.ts`, `lib/journal-import.ts`; `lib/dates.ts` (`dayInZone`); `lib/types.ts` (import types); `test/zip.test.ts`, `test/journal-import.test.ts`, `test/html-to-markdown.test.ts`, `test/api-shapes.test.ts`.

- `readZip` with the central directory, zip64, stored and deflate entries through `DecompressionStream("deflate-raw")`, streaming caps and unsafe names (AC-12); test zips are built in the test with `node:zlib`.
- `htmlToMarkdown` (AC-14).
- `parseDayOne`, `parseJourney`, `parseTextFile`, `parseDearoBackup`, `readImportFiles`, `combineDays`, `importBatches`, `saveBodyBytes`, `sumPreviews`, and the copy helpers (AC-13 to AC-17), with real-shaped fixtures.

## Task 5: Settings pane

Files: new `apps/web/features/settings/import-pane.tsx` and `import-pane.module.css`; `settings-model.ts` (`import` key), `settings-frame.tsx` (row and glyph), `settings-page.tsx` (one line rendering the pane).

- States: idle, reading, checking, preview, importing, stopped, done, error; one ink primary; focus moves to the progress status, the result sentence or the stopped alert.
- Study `BackupPane`, `ReminderCard` and the version history dialog first; tokens only; fits 360px, light and dark.

## Task 6: privacy, docs, ADR, e2e

Files: `features/legal/privacy-text.tsx`, `test/legal.test.ts`; `docs/codebase/api.md`, `docs/codebase/web.md`; `docs/adr/0069-journal-import.md` and the index; ADR 0016 (the slot list); new `apps/web/e2e/import.spec.ts`.

- Privacy "Your choices" sentence and its test (AC-18).
- Docs: the route, the limit, the slots, the queries, the pane; one sentence per line.
- ADR 0069: browser-only reading, the zip reader and caps, one planner for preview and commit, set-based writes under the capped lock with no exemption, the per-day bound, tomorrow's slack, the process-local limit.
- The e2e spec (AC-19): restore in `beforeEach`, dates the fixture and the version tests leave alone, a routed 413 for the cap.

## Task 7: verify and commit

- `ROOT=$PWD bash /var/tmp/daybook-bin/local-api-test.sh` (with static checks), `sqlc diff`, `npm test`, `npm --prefix apps/web run build`.
- Compare the diff with `docs/CODEBASE.md` and the area files; commit with the evidence.
