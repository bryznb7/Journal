# Stage 1e: Hardening (Markdown Export, Storage Cap, Nonce CSP, Version Handshake, Expired Rows) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the last stage-1 gaps before sign-up opens: Markdown export works for accounts above the 50 MiB backup limit, one account cannot hold more than 40 MiB of writing (versions included) or hold a pool connection longer than 3 s on its user lock, expired sessions and account tokens are purged, every page gets a per-request nonce CSP with no `'unsafe-inline'` in `script-src`, and an old tab is told to reload (instead of silently failing) once the API raises its web contract number. The open review notes from 1a-1d are triaged and their tests added.

**Architecture:** No migration, no backup format change (`schemaVersion` stays 4). One new sqlc query (`UserStorageBytes` in `apps/api/db/queries/storage.sql`) and a new `postgres/storage.go` (cap var, `ErrStorageFull`, `ErrBusy`, a capped-transaction helper) wrapped around the seven covered writes; `SaveDailyEntry` applies the version rules near the cap inline. `httpapi.writeStorageError` becomes the one place that maps `ErrStorageFull` to 413 and `ErrBusy` to 503. `GET /api/backup?markdown=1` calls a new `Store.ExportJournal` and writes compact unescaped JSON. A `requireContract` wrapper sits between `options.Authenticate` and the protected mux. `auth.RunPurge` also deletes expired sessions and tokens and spares accounts with a live verify token. On the web side: `lib/api.ts` sends `X-Daybook-Contract` and attaches `.code`, autosave learns `storage_full` and `"Outdated"`, the shell renders `UpdateBanner`, a new `apps/web/proxy.ts` mints the nonce CSP, `offline.html` loses its inline scripts, and Caddy's CSP becomes a `?` default for responses Next did not answer.

**Tech Stack:** Go 1.27 API (`net/http`, pgx v5, sqlc 1.31.1), PostgreSQL 18, Next.js 16.3.3 (`proxy.ts`, `next/headers`, `next/experimental/testing/server`), React 19 (`renderToStaticMarkup`), `tsx --test` / `node:test` (`mock.timers`), Node 24 scripts, Caddy 2.11, Docker Compose, Playwright e2e (owner-run through Caddy).

**Spec:** `docs/superpowers/specs/2026-11-18-stage-1e-hardening-design.md`

## Where this plan sits

1a-1d are merged (latest merge 17a4b3d). 1e is the last build step of stage 1 and covers roadmap items 7, 10, 20 and 21, plus the triage of open review notes. Item 9 (the security sweep and bug hunt) is not built here: after this plan merges, the CEO runs `daybook-security` on the whole repo, then `daybook-bug-hunt` (maxAgents about 60), and each confirmed finding becomes its own `daybook-bugfix` task. Sign-up stays closed until that sweep is done and the lawyer has reviewed the legal text.

## Global Constraints (from the spec and docs/CODEBASE.md)

- No migration (latest stays `000011_…`), backup `schemaVersion` stays 4, `scripts/db-counts.sql` is byte-for-byte unchanged (`git diff --quiet main -- scripts/db-counts.sql`), and `ops-check.mjs --counts` is untouched.
- Every SQL part of `UserStorageBytes` filters `user_id = $1` with the session's internal `users.id`; no client-supplied id reaches it. `storage-bytes.sql` prints aggregates only, no ids or per-user rows.
- Only the seven covered writes are capped: `SaveDailyEntry`, `CreateThought`, `UpdateThought`, `CreateThoughtType`, `RenameThoughtType`, `CreateWishlistItem`, `UpdateWishlistItem`. Deletes, restore, settings and reminders are never capped. A write that does not grow the total always passes.
- `MaxUserStorageBytes` is a package `var`; tests that lower it set it and restore it with `t.Cleanup` and never call `t.Parallel()`.
- `go test` runs packages in parallel against one shared test database. Cross-tenant statements (the purge deletes) must only be asserted against rows the test created.
- Error envelope stays `{"error":{"code","message"}}`. New codes: 413 `storage_full` (message = `ErrStorageFull.Error()`), 503 `busy` ("Dearo is busy. Try again in a moment."), 426 `client_outdated` ("Dearo has been updated. Reload to continue."). Plain `GET /api/backup` keeps its 413 `backup_too_large` and `Content-Disposition`.
- The contract check runs only on POST, PUT, PATCH and DELETE under the protected mux, after Origin and session (403/401 first). GET, HEAD, `/api/health`, `/api/auth/*` and `/api/account*` are never checked. A missing or non-integer header counts as 0. `minWebContract` and `API_CONTRACT` both start at 0 and are only ever bumped together.
- CSP: `script-src` never contains `'unsafe-inline'` or `'strict-dynamic'`; `https://challenges.cloudflare.com` stays only in `script-src` and `frame-src`, so `privacy-text.tsx` is unchanged. `style-src 'unsafe-inline'` stays. `'unsafe-eval'` only when `NODE_ENV === "development"`.
- Internal names stay (`daybook-static-v5`, `daybook:*` keys, `DAYBOOK_*`, `X-Daybook-Contract`). Any `sw.js` change bumps `CACHE`; the precache-hash line covers every `PRECACHE` file, and every precached text file is pinned `text eol=lf` in `.gitattributes` before its hash is computed. The `proxy.ts` matcher excludes only the real static files, never every dotted path.
- Go and sqlc run only in Docker: `PKG=./internal/<pkg>/... bash scripts/test-api.sh [-run …]` (Go tests against a disposable PostgreSQL) and `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 generate` (then `… diff` must be clean). Probe `docker info` first; if Docker is unreachable report Go and sqlc as "blocked", not "pass".
- Before Task 1: `test -x apps/web/node_modules/.bin/tsx || (cd apps/web && npm ci)`. Every task ends with root `npm test` green. Web unit tests live in `apps/web/test/*.test.ts` (picked up by the glob); root tests in `test/*.js` are already listed in the root `package.json`.
- Agents never deploy, push, touch the live stack, `daybook-self` or production data. E2E through Caddy and the compose config check are owner steps.
- A workflow cannot run inside `daybook-feature`: Tasks 1-19 and the Final Task run plain commands only, never `daybook-ceo-eval`, `daybook-review` or `daybook-verify` (`daybook-feature` runs its own verify and review). Task 20 is not part of the build: `daybook-feature` skips it, and it runs afterwards from a top-level session.

## Review Focus

1. **Next test helper name.** Next 16.3.3 exports `unstable_doesMiddlewareMatch` from `next/experimental/testing/server` (`middleware-testing-utils.d.ts:13`); the bundled doc says `unstable_doesProxyMatch`, which does not exist. Use the spec's name.
2. **Help already omits Contact.** `HelpText` never passes `email` to `LegalPage` (`legal-page.tsx`: `email === undefined` hides the section). Fix (g) is a test only (AC-25).
3. **Fix (f) is new code, in two places.** On `invalid_token`, `VerifyEmailForm.verify` (`auth-forms.tsx:158`) sets `token` to `""`, which unmounts the focused "Verify and sign in" button and drops focus to `body`; focus must move to the resend form's Email input (the pattern of the sign-up form's view-swap effect at `auth-forms.tsx:73-76`). After a successful resend, nothing moves focus today either: AuthPage's `h1` gains `tabIndex={-1}` and `VerifyEmailForm.resend` focuses it.
8. **Rollback after 1e.** The Caddyfile is a single-file bind mount; a checkout swaps it under the running proxy. Rolling 1e back without recreating the proxy first leaves 1e's `?` default (no `'unsafe-inline'`) in front of the pre-1e web, which sends no CSP, so every page breaks. The README rollback bullets must recreate the proxy (`--no-deps`) before `dc up -d --no-build` (AC-33).
9. **Skill files need the CEO eval, which cannot run in the build.** Widening what `ops-check` looks at changes `rulebook.md` (:17 and :26), `planning.md` and `SKILL.md`, and CODEBASE:43 allows committing them only after `daybook-ceo-eval` passes. So the build (Task 18) changes only `load-test.mjs`; the `ops-check.mjs` `GET /`, AC-14, the skill files, AC-34 and the CODEBASE:43/:39 wording are all Task 20, one commit after the eval. The committed tree never runs or documents a request the rulebook does not allow.
4. **Tests that must flip, not be deleted:** `backup_routes_test.go` `TestBackupExportLargerThanRestoreLimitIsRestorable` (vacuous), `thoughts.test.ts` AC-16 `save400` (now rethrows the original error), `service-worker.test.ts` AC-4/AC-5/AC-42, `operations.test.ts` AC-6/AC-8, `offline-shell.test.ts` "shell today refreshes at local midnight" (source grep), `docs.test.ts` (`daybook-static-v4` pin), `e2e/public-pages.spec.ts` CSP test and the cache list, `wishlist_routes_test.go` clocks.
5. **One mapping point.** All three route groups already fall through to `writeStorageError`; map `ErrStorageFull`/`ErrBusy` there (before logging), not in each `handleError`.
6. **Savepoints in tests.** `journalTx` hands the store a `pgx.Tx`, so the capped helper's `Begin` is a savepoint and `SET LOCAL lock_timeout` lasts to the outer transaction. Harmless in tests; AC-29 must use the pool, not `journalTx`.
7. **e2e `reload` global.** `public-pages.spec.ts:113` calls `window.removeEventListener('online', reload)`. `offline.js` must stay a classic script with a top-level `const reload`, not a module.

---

### Task 1: `UserStorageBytes` query and the read-only `storage-bytes.sql`

**Files:**
- Create: `apps/api/db/queries/storage.sql`, `apps/api/internal/postgres/storage_test.go`, `scripts/storage-bytes.sql`
- Generated: `apps/api/internal/postgres/gen/storage.sql.go`
- Modify: `apps/web/test/operations.test.ts` (new AC-27 test)

**Covers:** AC-3, AC-27
**Difficulty:** hard (tenant scoping; NULL handling)

- [x] Write the failing tests:
  - `storage_test.go` `TestUserStorageBytesIsTenantScoped` (AC-3), using `journalTx` and `newTestUser` for users A and B. For A: `store.SaveDailyEntry(…, "2026-09-01", "abc", …)` (3 bytes), one `gen.New(tx).InsertJournalVersion` with content `"héllo"` (6 bytes), `store.CreateThought` titled `"t"` with content `"xy"`, `store.CreateThought` untitled (`Title: nil`, stored NULL) with content `"hello"`, `store.CreateThoughtType(…, "Idea")`, `store.CreateWishlistItem` with title `"w"`, notes `"nn"` and category `"c"` (check the stored category with a SELECT; the parser may default it). Give B one row in each table with large content. Assert `gen.New(tx).UserStorageBytes(ctx, A)` equals the hand-written sum: `(3+256) + (6+256) + (1+2+256) + (0+5+256) + (1+2+1+256) + (4+256)` (adjust only the category term to the stored value), and that a fresh user with no rows returns 0.
  - `operations.test.ts` "AC-27 storage-bytes.sql matches the quota query": read both files, normalise whitespace (`/\s+/g` to one space), replace `$1` with `u.id` in `storage.sql`, extract the five `(SELECT coalesce(… FROM <table> WHERE user_id = u.id)` parts from it with one regex and assert each appears verbatim in `storage-bytes.sql`. Assert `storage-bytes.sql` has a header comment naming `storage|<max_account_bytes>|<accounts_over_30MiB>|<max_account_version_bytes>`, contains `BEGIN READ ONLY`, `\set QUIET on`, exactly one top-level `SELECT 'storage'`, and no `email` and no `u.id` in the final SELECT list. Assert the LF-normalised SHA-256 of `scripts/db-counts.sql` equals the value computed from `git show main:scripts/db-counts.sql` at implementation time (pinned as a constant; autocrlf makes a raw-byte hash machine-dependent).
- [x] Run them and see them fail: `PKG=./internal/postgres/... bash scripts/test-api.sh -run TestUserStorageBytesIsTenantScoped` (undefined `UserStorageBytes`); `cd apps/web && npx tsx --test test/operations.test.ts` (missing files).
- [x] Implement:
  - `storage.sql`: the spec's query verbatim (`-- name: UserStorageBytes :one`, five subqueries, every column through `coalesce(octet_length(x), 0)`, `count(*) * 256` per table, `::bigint AS bytes`).
  - Run `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 generate`; check the generated signature is `UserStorageBytes(ctx, userID int64) (int64, error)`.
  - `scripts/storage-bytes.sql`: `\set QUIET on`, `BEGIN READ ONLY;`, a CTE `per_user` over `users u` with `bytes` (the same five expressions with `u.id`) and `version_bytes` (the `journal_versions` expression alone), then `SELECT 'storage', coalesce(max(bytes), 0), count(*) FILTER (WHERE bytes > 30 * 1024 * 1024), coalesce(max(version_bytes), 0) FROM per_user;`, `COMMIT;`. Header comment: read-only, aggregates only, run through stdin as `dc exec -T db psql -U daybook -d daybook -At -v ON_ERROR_STOP=1 < scripts/storage-bytes.sql` (never `-f`: the file is not inside the db container), the output line format. AC-38 (Final Task) pins this comment.
- [x] Run them and see them pass; then `PKG=./internal/postgres/... bash scripts/test-api.sh` and `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff` (no drift).

### Task 2: Storage cap on thought, thought-type and wishlist writes, with the lock timeout

**Files:**
- Create: `apps/api/internal/postgres/storage.go`
- Modify: `apps/api/internal/postgres/thoughts.go` (`CreateThoughtType`, `RenameThoughtType`, `CreateThought`, `UpdateThought`), `apps/api/internal/postgres/wishlist.go` (`CreateWishlistItem`, `UpdateWishlistItem`)
- Test: `apps/api/internal/postgres/storage_test.go`

**Covers:** AC-6, AC-29
**Difficulty:** hard (tenant scoping, transactions, lock timeout)

- [x] Write the failing tests in `storage_test.go`:
  - helper `lowCap(t)`: `old := MaxUserStorageBytes; MaxUserStorageBytes = 4096; t.Cleanup(func() { MaxUserStorageBytes = old })`.
  - `TestCappedWritesRefuseGrowthPastTheCap` (AC-6), `journalTx`, `lowCap`: create a type named `"Idea"` (4 bytes), a titled thought, an untitled thought and a wishlist item small enough to fit, then fill the account with a direct `INSERT INTO daily_entries` sized so that `UserStorageBytes` is between 4000 and 4096, and assert that range as setup (at most 96 bytes free). For each of `CreateThought` (titled), `CreateThought` (untitled, `Title: nil`), `UpdateThought` (content grown by 500 bytes), `CreateThoughtType`, `RenameThoughtType` (to `strings.Repeat("\U0001F600", 50)`: 50 runes, 200 bytes, so `thoughts.ParseTypeName`'s 50-rune limit and the `char_length(btrim(name)) BETWEEN 1 AND 50` check both accept it, and it grows the total by 196 bytes; assert `thoughts.ParseTypeName` accepts the name, so the case cannot pass on invalid input), `CreateWishlistItem`, `UpdateWishlistItem` (notes grown by 500), each growing the total by more than 96 bytes: `errors.Is(err, ErrStorageFull)`, and the table's `count(*)` and the edited row's content are unchanged. Then an `UpdateThought` that shortens content succeeds, and `DeleteThought` and `DeleteWishlistItem` succeed while over the cap.
  - `TestLockTimeoutReturnsBusy` (AC-29) on `testPool(t)` (committed users A and B, deleted in `t.Cleanup`): open `holder, _ := pool.Begin(ctx)`, `gen.New(holder).LockBackupUser(ctx, A)`; `start := time.Now()`; `NewStore(pool).CreateThought(ctx, A, …)` returns `errors.Is(err, ErrBusy)` and `time.Since(start) < 5*time.Second`; meanwhile (before releasing) `NewStore(pool).GetDailyEntry(ctx, B, "2026-09-01")` returns within 1 s; then `holder.Rollback`.
- [x] Run them and see them fail: `PKG=./internal/postgres/... bash scripts/test-api.sh -run 'TestCappedWritesRefuseGrowthPastTheCap|TestLockTimeoutReturnsBusy'`.
- [x] Implement `storage.go`:
  - `const maxUserStorageMiB = 40 // raise with the Help sentence, AC-7/AC-25/AC-31 texts and CODEBASE:35 in one release`; `var MaxUserStorageBytes int64 = maxUserStorageMiB << 20`; `var ErrStorageFull = errors.New("Your Dearo storage is full (" + strconv.Itoa(maxUserStorageMiB) + " MiB). Delete or shorten something, or delete a day's version history, to keep saving.")` (same text as the spec; AC-7 pins it exactly); `var ErrBusy = errors.New("Dearo is busy. Try again in a moment.")`.
  - `func busy(err error) error`: `var pgErr *pgconn.PgError; if errors.As(err, &pgErr) && pgErr.Code == "55P03" { return ErrBusy }; return err`.
  - `func (s *Store) beginCapped(ctx, userID) (pgx.Tx, *gen.Queries, int64, error)`: `transactionStarter` check (reuse `errTransactionsUnavailable`), `Begin`, `tx.Exec(ctx, "SET LOCAL lock_timeout = '3s'")`, `LockBackupUser`, `before := queries.UserStorageBytes`. Errors pass through `busy`; roll back on error.
  - `func checkCap(ctx, queries, before, exempt int64) error`: `total := UserStorageBytes`; if `exempt > 0 && total > 2*MaxUserStorageBytes` set `exempt = 0` (comment: the exemption keeps undo for normal accounts; past twice the cap a copy counts, so a client that marks every save as a snapshot cannot grow without limit); `after := total - exempt`; `if after > MaxUserStorageBytes && after > before { return ErrStorageFull }`.
  - `func (s *Store) withCap(ctx, userID, write func(*gen.Queries) error) error`: `beginCapped`, `defer Rollback`, `write`, `checkCap(…, 0)`, `Commit`, all through `busy`.
  - One-line shortcut comment: `// shortcut: UserStorageBytes scans the user's rows twice per write; switch to a counter column if save latency grows.`
  - In the six methods, move only the write query into `withCap` (`gen.New(s.db)` becomes the callback's `queries`), keeping each method's existing error mapping (`ErrNoRows`, `isDuplicateThoughtType`, `ErrThoughtMissing`, `wishlist.ErrMissing`) and the `validateThoughtType` / `GetThought` / `GetWishlistItem` calls outside the transaction, as now.
- [x] Run them and see them pass; then `PKG=./internal/postgres/... bash scripts/test-api.sh` (existing thought and wishlist tests must stay green under the 40 MiB default).

### Task 3: Storage cap and version rules in `SaveDailyEntry`

**Files:**
- Modify: `apps/api/internal/postgres/journal.go` (`SaveDailyEntry`)
- Test: `apps/api/internal/postgres/storage_test.go`

**Covers:** AC-4, AC-5 (the 2x-cap ceiling is in `checkCap`, Task 2)
**Difficulty:** hard (version rules, dates, capped transaction)

- [x] Write the failing tests (`journalTx`, `lowCap`, no `t.Parallel`):
  - `TestJournalSaveRespectsTheCap` (AC-4): fill the user near 4096; a save that grows the day past the cap returns `ErrStorageFull` and `GetDailyEntry` returns the old content; with the account pushed over the cap by a direct INSERT, a save that shrinks the day succeeds; `DeleteJournalVersions` for a day succeeds while over the cap (journal has no entry delete; clearing is a save of `""`, covered by AC-5).
  - `TestJournalVersionsNearTheCap` (AC-5), each case in its own `t.Run` with its own user: an entry with 500-byte content whose `created_at`/`updated_at` are 11 minutes before `now` (direct UPDATE after the first save), plus a padding thought sized so `UserStorageBytes == 3800` (assert it as setup).
    - same-size save with `base` = the stored `updatedAt`: succeeds, `versions(t, tx, user, date)` length unchanged (interval copy skipped), `OtherDevice == false`.
    - stale `base`: `ErrStorageFull`; entry content and version count unchanged.
    - `snapshot: true` growing the content to 600 bytes: `ErrStorageFull`; entry and versions unchanged.
    - `snapshot: true` with 400-byte content (a resumed draft that shrinks the day): succeeds, one version added holding the old 500-byte text. Repeat with padding sized so `before == 4300` (over the cap; insert the padding with a direct `INSERT`, since a capped write would be refused): succeeds, one version added.
    - with padding sized so `before == 8100` (direct `INSERT`): a `snapshot: true` save with 400-byte content and a save of `""` each return `ErrStorageFull`, entry and versions unchanged (the copy takes the real total to 8756 and 8356, past twice the cap, so it is no longer exempt).
    - save of `""`: succeeds and adds one version holding the old 500-byte text.
    - with padding sized so `before == 2000`: stale-base save succeeds, adds one version, `OtherDevice == true`.
    - with padding sized so `before == 3000`: a current-base save growing the content to 900 bytes succeeds, `GetDailyEntry` holds the 900 bytes, the version count is unchanged (interval copy skipped since `3000 + 900 + 256 > 4096`), and `UserStorageBytes == 3400`. This case fails under a skip rule that uses `len(old.Content)`.
- [x] Run them and see them fail: `PKG=./internal/postgres/... bash scripts/test-api.sh -run 'TestJournalSaveRespectsTheCap|TestJournalVersionsNearTheCap'`.
- [x] Implement in `SaveDailyEntry`: replace the `Begin`/`LockBackupUser` block with `beginCapped` (keeps `before`). Track `intervalOnly` (due only through the 10-minute rule) and `exempt int64`:
  - when `intervalOnly && before+int64(len(content))+256 > MaxUserStorageBytes`, skip the copy (comment: with the copy `after = before + len(content) + 256`, so this skips only copies that would refuse a save that fits without them; history pauses near the cap, the day's writing does not);
  - when `!other` and the copy is due through `kept == ""` or halving, or through `snapshot` with `len(content) <= len(old.Content)`, set `exempt = int64(len(old.Content)) + 256` (comment: it only moves bytes the account already held, so an accidental clear stays undoable and a resumed draft, which is always a snapshot, can shrink the day over the cap; versions are pruned to 20 per day, which bounds the overshoot);
  - `other` copies, and `snapshot` copies that grow the text, get no exemption.
  After `queries.SaveDailyEntry`, call `checkCap(ctx, queries, before, exempt)` before `Commit`; wrap returned errors with `busy`. Keep the `otherDevice` logic, `PruneJournalVersions` and the `updated_at` clamp unchanged.
- [x] Run them and see them pass; then `PKG=./internal/postgres/... bash scripts/test-api.sh` (all journal version tests, `TestConcurrentDailySavesCreateOneRow` included, stay green).

### Task 4: `ExportJournal` store method and blank-text (NEL) coverage

**Files:**
- Modify: `apps/api/internal/postgres/backup.go` (new `JournalExport` type and `ExportJournal`, shared row mapping)
- Test: `apps/api/internal/postgres/backup_test.go`, `apps/api/internal/postgres/journal_test.go`

**Covers:** AC-20 (and the store half of AC-1)
**Difficulty:** easy (follows `ExportBackup`; tests only for NEL)

- [x] Write the failing tests:
  - `backup_test.go` `TestExportJournalIsJournalOnlyAndTenantScoped`: user A has two entries, a thought and a wishlist item; B has one entry. `ExportJournal(ctx, A)` returns `SchemaVersion == 4` and exactly A's two entries in date order with the same `createdAt`/`updatedAt` strings `ExportBackup` gives; a user with no entries gets a non-nil empty slice.
  - `journal_test.go` `TestNELIsBlankInEveryQuery` (AC-20, the eleven queries merge 94aba6c changed), `journalTx`: one user with only a U+0085 entry on 2025-11-18 and a U+0085 thought (content `"\u0085"`, title NULL) created 2025-11-18, and a reminder due now (`SetReminder` via `gen`, a push subscription row). Eleven assertions, each a named `t.Errorf`: `HasJournalEntries` false; `ListJournalMonth` empty; `gen.ListStreakEntries` empty; `gen.ListDashboardEntries` empty; `gen.ListFirstMemoryEntries` and `gen.ListNextMemoryEntries` (cursor after a later date) empty; `gen.ListFirstMemoryThoughts` and `gen.ListNextMemoryThoughts` empty; `gen.ListOnThisDayEntries` and `gen.ListOnThisDayThoughts` for 2026-11-18 empty; `gen.ClaimDueReminders` at the due instant returns this user (a NEL-only day counts as unwritten). Read each query's params from `gen/*.sql.go`.
- [x] Run them and see them fail: `PKG=./internal/postgres/... bash scripts/test-api.sh -run 'TestExportJournalIsJournalOnlyAndTenantScoped|TestNELIsBlankInEveryQuery'` (undefined `ExportJournal`; the NEL test should already pass and only needs to compile, so break one query locally to see it fail, then revert).
- [x] Implement: `type JournalExport struct { SchemaVersion int `json:"schemaVersion"`; DailyEntries []BackupDailyEntry `json:"dailyEntries"` }`; extract the existing daily-row loop of `ExportBackup` into `backupDailyEntries(rows []gen.BackupDailyEntriesRow) []BackupDailyEntry` and use it in both; `ExportJournal` runs only `queries.BackupDailyEntries(ctx, userID)`.
- [x] Run them and see them pass; then `PKG=./internal/postgres/... bash scripts/test-api.sh`.

### Task 5: Purge spares live verify links and deletes expired sessions and tokens

**Files:**
- Modify: `apps/api/internal/auth/auth.go` (`PurgeUnverified`, new `PurgeExpired`, `RunPurge`)
- Test: `apps/api/internal/auth/integration_test.go`

**Covers:** AC-22, AC-24 (Go part), AC-28
**Difficulty:** hard (cross-tenant deletes)

- [x] Write the failing tests (skip without `DAYBOOK_TEST_DATABASE_URL`, like `TestPurgeUnverified`; reuse its `insert` and `exists` shapes, assert only on own rows):
  - `TestPurgeKeepsAccountWithLiveVerifyLink` (AC-24 Go): two unverified accounts created 7 days and 1 hour ago; one has a `verify` token in `account_tokens` with `expires_at = now + 22h` (issued 2 hours ago), the other only an expired one (`now - 1h`). After `PurgeUnverified`, the first exists and the second is gone.
  - `TestPurgeExpiredSessionsAndTokens` (AC-28): for two users, insert one session and one account token with `expires_at` in the past and one of each in the future (random 32-byte `token_hash`). Run one purge tick through `RunPurge` (below). The past rows are gone and the future rows remain, for both users.
  - `TestRunPurgeOnePurgePerTick` (AC-22): `tick := make(chan time.Time)`, `go func() { service.RunPurge(ctx, tick); close(done) }()`. Insert an 8-day-old unverified account, `tick <- now`; insert a second one, `tick <- now` (an unbuffered send returns only once the loop has taken it, so the first purge has finished), then `tick <- now` once more so the second purge has finished. Both accounts are gone. After `cancel()`, `<-done` arrives within 1 s, and an old unverified account inserted after the cancel stays.
- [x] Run them and see them fail: `PKG=./internal/auth/... bash scripts/test-api.sh -run 'TestPurgeKeepsAccountWithLiveVerifyLink|TestPurgeExpiredSessionsAndTokens|TestRunPurgeOnePurgePerTick'`.
- [x] Implement:
  - `PurgeUnverified`: append `AND NOT EXISTS (SELECT 1 FROM account_tokens t WHERE t.user_id = users.id AND t.purpose = 'verify' AND t.expires_at > $2)` with `$2 = s.now()`; update its comment (a resent link keeps the account for that link's 24 hours).
  - `PurgeExpired(ctx) (int64, error)`: `DELETE FROM sessions WHERE expires_at < $1` then `DELETE FROM account_tokens WHERE expires_at < $1`, `$1 = s.now()`, returning the summed rows. Comment: cross-tenant like `ClaimDueReminders`; live rows are never touched.
  - `RunPurge`: on each tick run `PurgeUnverified`, then `PurgeExpired`, each logging its own error (`"purge expired rows"`) and carrying on; an Info line only for unverified accounts, as now.
- [x] Run them and see them pass; then `PKG=./internal/auth/... bash scripts/test-api.sh` (existing `TestPurgeUnverified` stays green).

### Task 6: Reminder delivery status handling is pinned

**Files:**
- Test: `apps/api/internal/push/scheduler_test.go`

**Covers:** AC-21
**Difficulty:** easy (tests only, existing fake)

- [x] Write the tests: extend `fakeStore` to record `releaseCtxErr error` (`ctx.Err()` inside `ReleaseReminderClaim`) and a send counter. `TestRunOnceStatusHandling` table over one user with one endpoint: 404 and 410 → `deleted` holds the endpoint, nothing released; 400 → nothing deleted, `Send` called once, nothing released; 429 and 503 → released `[id]`. `TestReleaseSurvivesCancelledContext`: `Send` calls `cancel()` on the run context and returns `0, context.Canceled`; `released == [id]` and `releaseCtxErr == nil`.
- [x] Run them: `PKG=./internal/push/... bash scripts/test-api.sh -run 'TestRunOnceStatusHandling|TestReleaseSurvivesCancelledContext'`. They should pass against today's code; to see each fail, temporarily change `status == http.StatusTooManyRequests` to `false` and `context.WithoutCancel(ctx)` to `ctx` in `scheduler.go`, then revert.
- [x] No implementation change. Run `PKG=./internal/push/... bash scripts/test-api.sh`.

### Task 7: `GET /api/backup?markdown=1`

**Files:**
- Modify: `apps/api/internal/httpapi/backup_routes.go` (`backupStore` gains `ExportJournal`, markdown branch)
- Test: `apps/api/internal/httpapi/backup_routes_test.go`

**Covers:** AC-1
**Difficulty:** medium (new response path; size guard must stay on the plain path)

- [x] Write the failing test: replace `TestBackupExportLargerThanRestoreLimitIsRestorable` with `TestMarkdownExportPassesTheRestoreLimit` (no early return). Build 26 entries of `strings.Repeat("a", 2000*1024)`, the first prefixed with `<&>`. Add to `fakeBackupStore` a `journal postgres.JournalExport` and `journalCalls int`, and an `ExportJournal` method; give `fakeSettingsStore` a default `ExportJournal` returning an empty export. Assert: `GET /api/backup` → 413 with `"backup_too_large"`; on a fresh store, `GET /api/backup?markdown=1` → 200, `Cache-Control: no-store`, no `Content-Disposition`, the decoded body has 26 `dailyEntries` and `schemaVersion` 4, the raw body contains `<&>` and not `<`, has no `"thoughts"` key and no newline-indent (`"{\n  "` absent), `store.calls == 0` (ExportBackup not called) and `journalCalls == 1`. `GET /api/backup?markdown=0` still calls `ExportBackup`.
- [x] Run it and see it fail: `PKG=./internal/httpapi/... bash scripts/test-api.sh -run TestMarkdownExportPassesTheRestoreLimit`.
- [x] Implement: in the GET handler, after `userID`, `if request.URL.Query().Get("markdown") == "1"`: `ExportJournal`; on error `writeStorageError`; else set `Content-Type: application/json; charset=utf-8` and `Cache-Control: no-store`, `WriteHeader(200)`, `encoder := json.NewEncoder(response); encoder.SetEscapeHTML(false); _ = encoder.Encode(document)`; return. Comment: journal only, compact and unescaped so it stays about the stored size; no size guard because nothing restores it. The plain path is unchanged.
- [x] Run it and see it pass; then `PKG=./internal/httpapi/... bash scripts/test-api.sh`.

### Task 8: Storage errors become 413/503, and the wishlist clocks are told apart

**Files:**
- Modify: `apps/api/internal/httpapi/handler.go` (`writeStorageError`)
- Test: `apps/api/internal/httpapi/handler_test.go`, `apps/api/internal/httpapi/wishlist_routes_test.go`

**Covers:** AC-7, AC-19
**Difficulty:** easy (one switch in the shared helper; a test fixture change)

- [x] Write the failing tests:
  - `handler_test.go` `TestQuotaAndBusyErrors` (AC-7): table over the seven covered routes (`PUT /api/journal/2026-09-20` with `fakeJournalStore`, `POST /api/thought-types`, `PUT /api/thought-types/1`, `POST /api/thoughts`, `PUT /api/thoughts/1` with `fakeThoughtStore`, `POST /api/wishlist`, `PUT /api/wishlist/1` with `fakeWishlistStore`, each with a valid body and origin `https://daybook.test`). With the fake's `err = postgres.ErrStorageFull`: 413 and body exactly `{"error":{"code":"storage_full","message":"Your Dearo storage is full (40 MiB). Delete or shorten something, or delete a day's version history, to keep saving."}}\n`; with `postgres.ErrBusy`: 503 `{"error":{"code":"busy","message":"Dearo is busy. Try again in a moment."}}\n`; the logger buffer stays empty in both. Seed `items[1]`/a type with id 1 where the PUT needs it to reach the store.
  - `wishlist_routes_test.go` (AC-19): in `TestWishlistRoutesPreserveTheLegacyContract`, set `now := time.Date(2026, 9, 5, 10, 11, 12, 345000000, time.UTC)` while `Today` stays `"2026-09-02"`; the existing assertions `store.today == "2026-09-02"` and `store.now.Equal(now)` then fail if the handler derives today from `Now()`. Adjust any created/updated timestamps in that test that assumed 2026-09-02.
- [x] Run them and see the AC-7 test fail: `PKG=./internal/httpapi/... bash scripts/test-api.sh -run 'TestQuotaAndBusyErrors|TestWishlistRoutesPreserveTheLegacyContract'` (500 `storage_error`). For AC-19, temporarily change `options.Today()` to `options.Now().Format(time.DateOnly)` in `wishlist_routes.go:97` to see it fail, then revert.
- [x] Implement: at the top of `writeStorageError`, `switch { case errors.Is(err, postgres.ErrStorageFull): writeError(413, "storage_full", err.Error()); return; case errors.Is(err, postgres.ErrBusy): writeError(503, "busy", err.Error()); return }` with a comment that these are user-facing outcomes, not storage failures, so they are not logged.
- [x] Run them and see them pass; then `PKG=./internal/httpapi/... bash scripts/test-api.sh`.

### Task 8a: One heavy read per account (backup export and version history)

**Files:**
- Create: `apps/api/internal/httpapi/heavy_reads.go`
- Modify: `apps/api/internal/httpapi/handler.go` (`New` creates the guard), `backup_routes.go`, `journal_routes.go` (the versions GET and its `shortcut:` comment)
- Test: `apps/api/internal/httpapi/heavy_reads_test.go`

**Covers:** AC-40
**Difficulty:** medium (shared state across two route groups, release on every path)

- [x] Write the failing test `TestHeavyReadsOnePerAccount` exactly as AC-40 lists, with a blocking fake store (a `chan struct{}` the test closes) and `httptest` requests carrying the user id the way the existing route tests do.
- [x] Run it and see it fail: `PKG=./internal/httpapi/... bash scripts/test-api.sh -run TestHeavyReadsOnePerAccount` (the second request is not refused).
- [x] Implement `type heavyReads struct{ inFlight sync.Map }` and `func (h *heavyReads) acquire(response http.ResponseWriter, userID int64) (release func(), ok bool)`: `LoadOrStore(userID, struct{}{})`; if already loaded, `writeError(response, apiError{Status: http.StatusTooManyRequests, Code: "rate_limited", Message: "Another export or version history request is still running. Try again in a moment."})` and return false; otherwise return `func() { h.inFlight.Delete(userID) }`. Add an unexported `heavy *heavyReads` field to `Options`, set once in `New` before the route groups register. In `GET /api/backup` (both branches) and `GET /api/journal/versions/{date}`, call `acquire` right after `userID` and `defer release()`. Rewrite the versions route's `shortcut:` comment: parallel GETs from one account are now refused; previews plus per-version GETs remain the full fix, for item 9.
- [x] Run it and see it pass; then `PKG=./internal/httpapi/... bash scripts/test-api.sh`.

### Task 9: `requireContract` between authentication and the protected mux

**Files:**
- Modify: `apps/api/internal/httpapi/handler.go` (`const minWebContract = 0`, `Options.MinWebContract int`, `requireContract`, wiring)
- Test: `apps/api/internal/httpapi/handler_test.go`

**Covers:** AC-15, AC-30
**Difficulty:** hard (auth ordering; every write route)

- [x] Write the failing tests:
  - `TestRequireContract` (AC-15): `h := requireContract(1, okHandler)`; PUT with no header, `0`, `abc`, `1.5` → 426 body `{"error":{"code":"client_outdated","message":"Dearo has been updated. Reload to continue."}}\n`; PUT with `1` → 200; GET with no header → 200; `requireContract(minWebContract, okHandler)` passes a headerless PUT. Through `New(Options{MinWebContract: 1, Authenticate: testAuth, …})`: a headerless `PUT /api/settings` with a bad Origin gets 403 `FORBIDDEN_ORIGIN`, not 426; with an Authenticate that always answers 401, the PUT gets 401.
  - `TestContractScope` (AC-30): `New(Options{MinWebContract: 1, Store: &fakeBackupStore{}, Authenticate: testAuth, RegisterAuth: func(mux) { mux.HandleFunc("POST /api/auth/sign-in", noContent); mux.HandleFunc("PUT /api/account/name", noContent) }, …})`. Headerless `PUT /api/journal/2026-09-20` (valid body, good origin) → 426; headerless `POST /api/restore` (good origin, `minimalBackupJSON`) → 426 and `store.calls == 0`; headerless `POST /api/auth/sign-in` and `PUT /api/account/name` → 204; headerless `GET /api/settings` → 200; `PUT /api/journal/…` with a bad Origin → 403.
- [x] Run them and see them fail: `PKG=./internal/httpapi/... bash scripts/test-api.sh -run 'TestRequireContract|TestContractScope'`.
- [x] Implement in `handler.go`: `const minWebContract = 0 // bump with API_CONTRACT in apps/web/lib/api.ts, in one release`; `Options.MinWebContract int // tests raise it; production uses minWebContract`; `func requireContract(minimum int, next http.Handler) http.Handler` checking only POST, PUT, PATCH and DELETE: `value, err := strconv.Atoi(request.Header.Get("X-Daybook-Contract")); if err != nil { value = 0 }; if value < minimum { writeError(426, "client_outdated", …); return }`. Wire as `options.Authenticate(requireContract(max(options.MinWebContract, minWebContract), http.HandlerFunc(…)))`, so the public mux (health, auth, account) is untouched and the check runs after Origin and session.
- [x] Run them and see them pass; then `PKG=./internal/httpapi/... bash scripts/test-api.sh` and `PKG=./cmd/... bash scripts/test-api.sh` (vet/build).

### Task 10: The web client sends the contract and keeps `.code`

**Files:**
- Modify: `apps/web/lib/api.ts`
- Test: `apps/web/test/api.test.ts`

**Covers:** AC-16
**Difficulty:** medium (shared client used by every page)

- [x] Write the failing tests in `api.test.ts`:
  - "AC-16 every call sends the contract and keeps caller headers": a recording `fetch`; `api("/x", { method: "PUT", headers: { "content-type": "application/json" } })` sends `X-Daybook-Contract: 0` (read via `new Headers(init.headers).get(…)`) and still `content-type`; a GET with no init sends it too; `API_CONTRACT === 0`.
  - "AC-16 errors carry status and code": a 400 `{error:{code:"x",message:"m"}}` throws with `status 400`, `code "x"`, message `"m"`; a 500 with a non-JSON body throws with `status 500`, `code ""`; the signed-out and account-changed throws carry a numeric `status` (0) and a string `code`.
  - "AC-16 426 client_outdated calls onOutdated once": `onOutdated` counter is 1 after one call, the error has `code === "client_outdated"` and `status === 426`; a 426 with another code does not call it.
- [x] Run them and see them fail: `cd apps/web && npx tsx --test test/api.test.ts`.
- [x] Implement: `export const API_CONTRACT = 0; // bump with minWebContract in apps/api/internal/httpapi/handler.go`; options gain `onOutdated?(): void`; a local `const fail = (message: string, status: number, code: string) => Object.assign(new Error(message), { status, code })` for all four throws (client-side ones `0` with `"signed_out"` / `"account_changed"`, messages unchanged); `const headers = new Headers(init?.headers); headers.set("X-Daybook-Contract", String(API_CONTRACT)); request(path, { ...init, headers })`; on `!response.ok`, `code = body?.error?.code ?? ""`, call `onUnauthenticated` on 401 as now, call `onOutdated` on 426 with `client_outdated`.
- [x] Run them and see them pass; then `cd apps/web && npm test`.

### Task 11: Autosave on `storage_full` and `client_outdated`; new thoughts keep the error

**Files:**
- Modify: `apps/web/lib/autosave.ts`, `apps/web/features/journal/use-autosave.ts`, `apps/web/lib/thoughts.ts` (`createThoughtSave`)
- Test: `apps/web/test/autosave.test.ts`, `apps/web/test/thoughts.test.ts`

**Covers:** AC-8, AC-17 (autosave and `createThoughtSave` parts), AC-36 (unit part), AC-39
**Difficulty:** hard (autosave)

- [x] Write the failing tests:
  - `autosave.test.ts`: extend `setup` to record `errors` (second `onStatus` argument). "AC-8 storage_full is a plain failure that keeps the draft": save throws `Object.assign(new Error("Your Dearo storage is full…"), { status: 413, code: "storage_full" })`; after `input` and `flush`, last status `"Save failed"`, `errors.at(-1)` is that error, the draft is still in storage, `delays.length` unchanged. "AC-8 saveFailureMessage": returns the message for `{code: "storage_full", message: "m"}`, `"Save failed"` for `{code: "x", message: "m"}`, `new Error("m")`, `null` and a `storage_full` error with an empty message.
  - "AC-17 client_outdated stops the saver": save throws `{status: 426, code: "client_outdated"}`; statuses end with `"Outdated"` (no `"Save failed"`); a later `flush()` makes no save call; a later `input("more")` writes `"more"` to storage, schedules nothing that saves (fire the timer: save count unchanged) and reports no `"Saving"`.
  - "AC-36 an outdated saver has nothing pending": after the `client_outdated` failure `saver.hasPending()` is false, and after a later `input("more")` it is still false while storage holds `"more"`; in the AC-8 `storage_full` case `hasPending()` stays true (the `beforeunload` guard must still warn there). "AC-36 an outdated saver whose draft never reached storage still has something pending": a storage stub whose `setItem` throws; `input("x")`, then `flush()` with a save that throws `client_outdated`; statuses end with `"Outdated"` and `hasPending()` is true (the reload would throw the writing away, so the guard must warn).
  - `thoughts.test.ts`: in AC-16, `save400` now rejects with the original error (`message "x"`, `status 400`) and still removes the marker; add "AC-17 a 426 POST rethrows client_outdated": rejects with `code === "client_outdated"`, marker removed. Add "AC-39 a busy 503 POST is retryable": a POST rejected with `Object.assign(new Error("Dearo is busy. Try again in a moment."), { status: 503, code: "busy" })` rejects with that error (`status 503`, `code "busy"`) and the `:created` marker is removed. The 503 without code `busy` and TypeError cases keep `"Save failed."` with no status and the marker on `sending`.
  - `autosave.test.ts` "AC-39 busy is retried": the first save throws `{status: 503, code: "busy"}`, the second resolves; after `input` and `flush`, statuses include `"Offline"`, a retry timer is scheduled, and firing it saves the draft (save count 2, last status `"Saved"`). This should pass against today's `unreachable`; break it locally (drop 503 from the list) to see it fail, then revert.
- [x] Run them and see them fail: `cd apps/web && npx tsx --test test/autosave.test.ts test/thoughts.test.ts`.
- [x] Implement:
  - `autosave.ts`: `AutosaveStatus` adds `"Outdated"`; `onStatus(status: AutosaveStatus, error?: unknown): void`; in `catch`, before the `unreachable` branch, `else if ((error as { code?: unknown } | null)?.code === "client_outdated") { stopped = true; outdated = true; stopTimer(); options.onStatus("Outdated"); }`; a new `let outdated = false` makes `hasPending` return false once outdated while the draft is stored (`hasPending: () => active() && !purged() && (dirty || inFlight) && !(outdated && stored)`, comment: a stored draft survives the banner's Reload and nothing more can be sent, so the `beforeunload` guard must not block it; an unstored one would be lost, so the guard still warns); "Account changed" keeps `hasPending` as today; the last branch becomes `options.onStatus("Save failed", error)`. `export function saveFailureMessage(error: unknown): string` per AC-8.
  - `use-autosave.ts`: forward the error: `onStatus: (status, error) => current.onStatus(status, error)` and widen the hook's `onStatus` type.
  - `thoughts.ts` `createThoughtSave` catch: on a 4xx, or a 503 whose `.code` is `"busy"`, keep `store?.removeItem(createdKey)` and `throw error`; otherwise `throw new Error("Save failed.")`. Update the comment: a 4xx and a busy 503 created nothing (the capped transaction rolled back), so the marker goes and autosave may retry the busy one; any other failure may have created the thought.
- [x] Run them and see them pass; then `cd apps/web && npm test`.

### Task 12: `loadMarkdownDocument` and the Settings Markdown card

**Files:**
- Modify: `apps/web/lib/backup.ts`, `apps/web/features/settings/settings-page.tsx` (`loadMarkdown`, error alert)
- Test: `apps/web/test/backup.test.ts`, `apps/web/test/markdown-export.test.ts` (unchanged pin, rerun)

**Covers:** AC-2
**Difficulty:** easy (follows the existing closure)

- [x] Write the failing tests in `backup.test.ts`: `loadMarkdownDocument(api)` with a recording `api` requests exactly `"/api/backup?markdown=1"` and returns `{doc}`; a rejection `new Error("x")` returns `{error: "x"}`; a rejection `new Error("")` returns `{error: "Unable to load entries."}`.
- [x] Run them and see them fail: `cd apps/web && npx tsx --test test/backup.test.ts`.
- [x] Implement: `export async function loadMarkdownDocument(api: ApiClient): Promise<{ doc: BackupDocument } | { error: string }>` (try/catch, `(cause as Error | null)?.message || "Unable to load entries."`). In `settings-page.tsx`, `loadMarkdown` calls it and keeps only state: on `doc`, set the doc, reset the year and go idle; on `error`, store it in a new `markdownError` state and set `"error"`. The alert renders `<p>{markdownError}</p>` and the existing Retry button. `toMarkdown`, `entryYears` and `downloadText` are unchanged.
- [x] Run them and see them pass; then `cd apps/web && npm test` (the `dearo-journal-` pin in `markdown-export.test.ts` must stay green).

### Task 13: `scheduleMidnight` drives `useLocalToday`

**Files:**
- Modify: `apps/web/lib/dates.ts` (new `scheduleMidnight`), `apps/web/components/app-shell.tsx` (`useLocalToday`)
- Test: `apps/web/test/offline-shell.test.ts` (replace the source-grep test)

**Covers:** AC-23
**Difficulty:** medium (local midnight, DST-safe `setHours(24)`)

- [x] Write the failing test: replace "shell today refreshes at local midnight" with "AC-23 scheduleMidnight re-arms at each local midnight": `t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: new Date(2026, 10, 18, 23, 59, 0) })`; `const ticks: string[] = []; const stop = scheduleMidnight(() => new Date(), setTimeout, (day) => ticks.push(day))`; `t.mock.timers.tick(59_000)` → `ticks` empty; `tick(1_000)` → `["2026-11-19"]`; `tick(24 * 3600_000)` → `["2026-11-19", "2026-11-20"]`; after `stop()`, another day adds nothing. No source grep.
- [x] Run it and see it fail: `cd apps/web && npx tsx --test test/offline-shell.test.ts`.
- [x] Implement in `lib/dates.ts`: `export function scheduleMidnight(now: () => Date, setTimer: (callback: () => void, delay: number) => unknown, onTick: (day: string) => void, clearTimer = (timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>)): () => void` that arms a timer for `midnight.setHours(24, 0, 0, 0) - now()`, and on fire calls `onTick(localDateString(now()))` and re-arms; returns a stop function. `useLocalToday`'s effect becomes `setToday(localDateString()); return scheduleMidnight(() => new Date(), setTimeout, setToday);`, keeping the existing comment.
- [x] Run it and see it pass; then `cd apps/web && npm test`.

### Task 14: Editors, `UpdateBanner`, the shell, Help and the resend focus

**Files:**
- Create: `apps/web/components/update-banner.tsx`
- Modify: `apps/web/components/app-shell.tsx` (outdated state, `onOutdated`, banner above `main`), `apps/web/features/journal/journal-page.tsx` (onStatus `:116-120`, save line `:308-309`), `apps/web/features/thoughts/thought-editor-page.tsx` (onStatus `:40-44`, save line `:135-136`), `apps/web/app/globals.css` (`.update-banner`), `apps/web/features/help/help-text.tsx` (export section sentence, unverified-account sentence `:15`), `apps/web/features/legal/privacy-text.tsx` (unverified-account sentence `:37`), `apps/web/features/account/auth-page.tsx` (`h1` `tabIndex={-1}`), `apps/web/features/account/auth-forms.tsx` (`VerifyEmailForm.verify` `invalid_token` focus, `VerifyEmailForm.resend`)
- Test: `apps/web/test/offline-shell.test.ts` (banner), `apps/web/test/help.test.ts`, `apps/web/test/landing.test.ts` (privacy pin `:146`)

**Covers:** AC-17 (banner), AC-25, AC-35
**Difficulty:** medium (UI wiring across both editors and the shell)

- [x] Write the failing tests:
  - `offline-shell.test.ts` "AC-17 UpdateBanner": `renderToStaticMarkup(createElement(UpdateBanner))` has `class="update-banner"`, `role="alert"`, the exact text "Dearo has been updated. Reload to continue. Unsaved journal and thought writing is kept on this device." and `<button type="button">Reload</button>`.
  - `help.test.ts` "AC-25 help has no Contact section and states the storage limit": for `render(null)` and `render("help@example.com")`, no `id="contact"` and no `>Contact</h2>`; the export section contains exactly "Each account holds up to 40 MiB of writing, and version history counts toward it. If Dearo says your storage is full, delete or shorten something, or open a day's version history and choose Delete history for this day.", and the number before " MiB" in it equals `maxUserStorageMiB` read from `apps/api/internal/postgres/storage.go` with `/const maxUserStorageMiB = (\d+)/` (Task 2 must land first; it does, by task order). (`/help` renders `HelpText` only, pinned by the existing AC-25 test; `HelpPage` itself calls `connection()`, which throws outside a request.)
  - AC-35: `landing.test.ts:146` replaces "Accounts that are never verified are deleted after 7 days." with "Accounts that are never verified are deleted once they are 7 days old and no verification link we sent them is still valid."; `help.test.ts` "AC-35 help states when unverified accounts go": `HelpText` contains "Never-verified accounts are deleted once they are 7 days old and no verification link we sent them is still valid."; neither the rendered privacy page nor `HelpText` contains "deleted after 7 days".
- [x] Run them and see them fail: `cd apps/web && npx tsx --test test/offline-shell.test.ts test/help.test.ts test/landing.test.ts`.
- [x] Implement:
  - `update-banner.tsx`: the spec's markup exactly, `onClick={() => location.reload()}`; no dismiss.
  - `app-shell.tsx`: `const [outdated, setOutdated] = useState(false)`; `createApiClient({ …, onOutdated: () => setOutdated(true) })`; `{outdated && <UpdateBanner />}` directly before `<main id="main-content">`.
  - `globals.css`: `.update-banner` with `--surface`, `--hairline` and `--bad` for the border and text, the button reusing the shell's button styles (run `styles.test.ts`: no new tokens, contrast pairs unchanged).
  - Both editors: `(status, error) => { setSaveStatus(status); setStatus(status === "Save failed" ? saveFailureMessage(error) : status === "Account changed" ? accountChanged : "", status === "Save failed" || status === "Account changed" ? "error" : "default"); … }`; the save line maps `"Outdated"` to "Reload to continue"; Retry save stays only for `"Save failed"`, so none renders for `"Outdated"`. The thought editor's own `"Save failed"` for corrupt/unsure drafts (`:77-78`) is unchanged. Wishlist and thought-type dialogs need no change (they already show `cause.message`).
  - `help-text.tsx`: the sentence above as the last `<p>` of the export section, and `:15` becomes the AC-35 Help sentence. `privacy-text.tsx:37` becomes the AC-35 privacy sentence (the effective date stays; the text goes to the lawyer with the rest).
  - `auth-page.tsx`: `<h1 className="public-h1" tabIndex={-1}>`. `auth-forms.tsx` `resend` success: after `setMessage(…)`, `document.querySelector<HTMLElement>("main h1")?.focus()`; the resend form stays (fix (f)).
  - `auth-forms.tsx` `VerifyEmailForm` `invalid_token` (fix (f), AC-37): add `const resendEmail = useRef<HTMLInputElement>(null)` on the resend form's Email input and `const expired = useRef(false)`; the `invalid_token` branch sets `expired.current = true` before its state updates; `useEffect(() => { if (expired.current && canResend && !token) { expired.current = false; resendEmail.current?.focus(); } }, [canResend, token])`, with the same one-line comment as the sign-up form's view-swap effect. The page-load "invalid link" path (`!found`) does not move focus.
- [x] Run them and see them pass; then `cd apps/web && npm test` (`a11y.test.ts`, `pages.test.ts`, `styles.test.ts` included). AC-37 has no unit test (the focus move needs a browser); it is the Task 19 e2e.

### Task 15: `proxy.ts` nonce CSP and the nonced theme script

**Files:**
- Create: `apps/web/proxy.ts`, `apps/web/test/proxy.test.ts`
- Modify: `apps/web/app/layout.tsx`

**Covers:** AC-10
**Difficulty:** medium (new request path; must not break any page)

- [x] Write the failing tests in `proxy.test.ts`:
  - two `proxy(new NextRequest("http://localhost/"))` calls give different nonces; on each response, the nonce parsed from `response.headers.get("content-security-policy")` (`/'nonce-([A-Za-z0-9+/=]+)'/`) equals `x-middleware-request-x-nonce`, and `x-middleware-request-content-security-policy` equals the response policy;
  - the policy equals the spec's string with `'nonce-<n>'`, has no `'unsafe-inline'` inside `script-src`, no `strict-dynamic`, and no `'unsafe-eval'`; with `process.env.NODE_ENV = "development"` (restored after) it contains `'unsafe-eval'` in `script-src`;
  - `unstable_doesMiddlewareMatch({ config, url })` from `next/experimental/testing/server` is false for `/api/x`, `/_next/static/a.js`, `/_next/image`, `/offline.js`, `/offline-theme.js`, `/icon.svg`, `/apple-icon.png`, `/manifest.webmanifest`, and for the URL path of every file found by a recursive `readdirSync(new URL("../public/", import.meta.url), { recursive: true, withFileTypes: true })` walk of files only (forward slashes, leading `/`; covers `/icon-192.png`, `/sw.js`, `/fonts/…`, `/screenshots/…`); and true for `/`, `/dashboard`, `/index.html` and `/foo.txt` (unknown dotted paths render the dynamic 404 page and need a nonce).
- [x] Run them and see them fail: `cd apps/web && npx tsx --test test/proxy.test.ts`.
- [x] Implement:
  - `proxy.ts` (read `node_modules/next/dist/docs/01-app/02-guides/content-security-policy.md:34-72` and `03-api-reference/03-file-conventions/proxy.md` first): `export function proxy(request: NextRequest)` mints `btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))))`, builds the spec's policy (reading `process.env.NODE_ENV` per call), sets `x-nonce` and `Content-Security-Policy` on a copy of the request headers, returns `NextResponse.next({ request: { headers } })` with the same `Content-Security-Policy` response header. `export const config = { matcher: ["/((?!api|_next/static|_next/image|fonts/|screenshots/|icon-192\\.png|icon-512\\.png|icon\\.svg|apple-icon\\.png|manifest\\.webmanifest|offline\\.html|offline-theme\\.js|offline\\.js|sw\\.js|theme-bootstrap\\.js).*)"] }` (a string literal, since Next reads `config` statically) with a comment: real static files and the API get Caddy's default; any other path, dotted or not, is a page (an unknown one renders the dynamic `not-found.tsx`) and needs the nonce; a new `public/` file must be added here (the walk test fails otherwise). Do not use a generic `.*\\..*` dot exclusion. One-line comment on why no `strict-dynamic` (Turnstile's runtime script passes by host).
  - `layout.tsx`: `RootLayout` becomes `async`, reads `const nonce = (await headers()).get("x-nonce") ?? undefined` from `next/headers`, and passes `nonce={nonce}` to the theme `<Script>`. `force-dynamic` stays.
- [x] Run them and see them pass; then `cd apps/web && npm test` and `cd apps/web && npm run build` (proxy under `output: "standalone"`; the build must list the proxy).

### Task 16: `offline.html` without inline scripts, and `sw.js` v5

**Files:**
- Create: `apps/web/public/offline-theme.js`, `apps/web/public/offline.js`
- Modify: `.gitattributes`, `apps/web/public/offline.html`, `apps/web/public/sw.js`
- Test: `apps/web/test/service-worker.test.ts`, `apps/web/test/theme.test.ts` (rerun)

**Covers:** AC-11
**Difficulty:** medium (service worker cache bump)

- [x] Write the failing tests in `service-worker.test.ts`:
  - "AC-11 offline page has no inline script": `offline.html` matches no `/<script>[\s\S]*?\S[\s\S]*?<\/script>/` with a body; `<script src="/offline-theme.js"></script>` sits before `</head>`; `<script src="/offline.js"></script>` comes after the `Try again` button; `offline-theme.js` contains `daybook:theme`; `offline.js` contains `addEventListener("online"` and `const reload` (update the old AC-5 test to read the scripts for those strings).
  - AC-4: `PRECACHE` (parsed from `sw.js`) equals `["/offline.html", "/icon-192.png", "/offline-theme.js", "/offline.js"]` in the install `addAll` check; `CACHE === "daybook-static-v5"`; the activate test's keys add `daybook-static-v4` and expect it deleted.
  - AC-42 becomes "precache-hash covers every PRECACHE file": hash `read(path)` for each `PRECACHE` entry in order.
  - "AC-11 precached text files are LF everywhere": the repo-root `.gitattributes` (read with `readFileSync(new URL("../../../.gitattributes", import.meta.url), "utf8")`) has the lines `apps/web/public/offline.html text eol=lf`, `apps/web/public/offline.js text eol=lf` and `apps/web/public/offline-theme.js text eol=lf` (the hash is over raw bytes; `core.autocrlf=true` would otherwise check the scripts out CRLF on Windows and LF on Linux).
  - "AC-11 offline scripts are answered from the cache": `loadWorker({ cached: { "/offline.js": js, "/offline-theme.js": theme } })` with no `fetch` (the stub rejects); dispatching a GET for each path responds with the cached response and `log.fetch.length === 0`.
- [x] Run them and see them fail: `cd apps/web && npx tsx --test test/service-worker.test.ts`.
- [x] Implement, in this order:
  1. `.gitattributes`: add `apps/web/public/offline.js text eol=lf` and `apps/web/public/offline-theme.js text eol=lf` right after the `apps/web/public/offline.html text eol=lf` line.
  2. Move the head script body unchanged into `offline-theme.js` and the body script unchanged into `offline.js`, written with LF line endings; replace them with `<script src="/offline-theme.js"></script>` in `<head>` and `<script src="/offline.js"></script>` at the end of `<body>`.
  3. `git add .gitattributes apps/web/public/offline.html apps/web/public/offline.js apps/web/public/offline-theme.js`, then `git ls-files --eol apps/web/public/offline.html apps/web/public/offline.js apps/web/public/offline-theme.js` must show `i/lf w/lf attr/text eol=lf` for all three. If a file shows `w/crlf`, rewrite it with LF (`sed -i 's/\r$//' <file>`) and check again. Only then compute the hash.
  4. `sw.js`: `CACHE = "daybook-static-v5"`, `PRECACHE` adds both files, the fetch handler gains `if (url.pathname === "/offline-theme.js" || url.pathname === "/offline.js") event.respondWith(caches.match(url.pathname).then((hit) => hit ?? fetch(request)))`, and the `// precache-hash:` line is recomputed over the working-tree bytes of all four files in `PRECACHE` order (the same `createHash("sha256")` chain the test uses).
- [x] Run them and see them pass; then `cd apps/web && npm test` (`theme.test.ts` still finds both colours in `offline.html`'s CSS; `copy.test.ts` still finds "Dearo").

### Task 17: Caddy's CSP becomes a `?` default; the load overlay publishes no ports

**Files:**
- Modify: `deploy/Caddyfile`, `deploy/compose.load.yaml`, `apps/web/test/operations.test.ts` (AC-6 and AC-8 pins)

**Covers:** AC-9, AC-26
**Difficulty:** easy (configuration and pins)

- [x] Write the failing tests in `operations.test.ts`:
  - AC-6 re-pinned (AC-9): exactly one line matching `/^\s*\?Content-Security-Policy /`; its `script-src` part is exactly `script-src 'self' https://challenges.cloudflare.com`; no Caddyfile line has `'unsafe-inline'` inside a `script-src` part; the other twelve directives, the Turnstile-only-in-script/frame rule, no `upgrade-insecure-requests` and the privacy sentence stay as today. `apps/web/proxy.ts` contains ``script-src 'self' 'nonce-${nonce}' https://challenges.cloudflare.com`` and not `strict-dynamic`.
  - AC-8 (AC-26): `compose.load.yaml` still has the two images and two `pull_policy: never`, no `build:`; the only `ports:` lines are `ports: !reset []`, one inside the `proxy` block and one inside the `mailpit` block (use the file-level `block` helper).
- [x] Run them and see them fail: `cd apps/web && npx tsx --test test/operations.test.ts`.
- [x] Implement: the Caddyfile line becomes `?Content-Security-Policy "<same policy, script-src 'self' https://challenges.cloudflare.com>"` with a comment that `?` sets it only when the upstream sent none (API, static files, `offline.html`), so pages carry only Next's nonce policy. `compose.load.yaml` gains `proxy:` and `mailpit:` entries with `ports: !reset []` and a header line noting Compose 2.24 or later.
- [x] Run them and see them pass; then `cd apps/web && npm test`. Caddy validate (needs Docker): `docker run --rm -v "$(pwd -W)/deploy/Caddyfile:/etc/caddy/Caddyfile:ro" caddy:2.11.7-alpine caddy validate --config /etc/caddy/Caddyfile`, and again with `-e DAYBOOK_SITE_ADDRESS=https://daybook.example.test`.

### Task 18: `load-test.mjs` sends the contract

**Files:**
- Modify: `scripts/load-test.mjs`
- Test: `test/load-test.test.js`

**Covers:** AC-18 (AC-14 and AC-34 are Task 20)
**Difficulty:** easy (one script with a fake server)

- [x] Write the failing test:
  - `load-test.test.js` (AC-18): every request the fake API records for `PUT /api/journal/…` carries `x-daybook-contract` equal to the number parsed from `apps/web/lib/api.ts` (`/export const API_CONTRACT = (\d+)/`). Add a `delay` option to `stack()`; with every API response delayed 20 ms and `--p95-ms 1 --minutes 0.01`, the script exits 1 and its JSON `p95Ms > 1`; control: the same delayed stack with `--p95-ms 10000 --minutes 0.01` exits 0 (so the first exit 1 can only come from the p95 limit, not a miss, 5xx, health failure or unverified user); `--p95-ms 0` exits 2. To see the p95 case fail, delete `|| p95Ms > p95Limit` from `load-test.mjs:126` locally (the 1 ms run then exits 0), then revert.
- [x] Run it and see it fail: `node --test test/load-test.test.js`.
- [x] Implement:
  - `load-test.mjs`: `const CONTRACT = '0'; // keep equal to API_CONTRACT in apps/web/lib/api.ts`, added as `x-daybook-contract` to every request in `timed`, merged with the caller's headers.
- [x] Run it and see it pass; then root `npm test`. Do not touch `ops-check.mjs`, `test/ops-check.test.js`, `test/company.test.js` or `.claude/skills/daybook-company/` in the build (Task 20).

### Task 19: End-to-end checks (written by agents, run by the owner through Caddy)

**Files:**
- Modify: `apps/web/e2e/public-pages.spec.ts` (CSP test `:507-538`, offline test `:106-123`, cache list `:140`), `apps/web/e2e/auth.spec.ts` (expired-link test `:105-119`), `apps/web/e2e/daybook.spec.ts` (two new tests)

**Covers:** AC-12, AC-13, AC-24 (e2e part), AC-31, AC-32, AC-36 (e2e part), AC-37
**Difficulty:** medium (browser flows; owner-run)

- [x] Write the tests:
  - AC-12 "every page sends one nonce CSP and reports no violation": for each public and signed-in path, `res.headersArray().filter((h) => h.name.toLowerCase() === "content-security-policy")` has length 1 and its value's `script-src` matches `/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' https:\/\/challenges\.cloudflare\.com(;|$)/`; zero `securitypolicyviolation` events after `networkidle`. `request.get("/api/health")` and `request.get("/offline.html")` each have exactly one entry, with `script-src 'self' https://challenges.cloudflare.com` and no `nonce-`. A dotted 404: for `/index.html` and `/foo.txt`, `page.goto` returns status 404, the page shows the not-found heading ("Page not found."), the response has exactly one CSP entry with the nonce `script-src`, zero `securitypolicyviolation` events fire, and with the dark-theme init script below the recorded `dataset.theme` is `"dark"`. Two loads of `/sign-in` give different nonces. With `addInitScript` setting `localStorage["daybook:theme"] = JSON.stringify({ appearanceMode: "dark" })` and recording `document.documentElement.dataset.theme` on `DOMContentLoaded`, the recorded value on `/sign-in` is `"dark"`.
  - AC-13: in the offline test, store the dark theme first and watch for CSP violations; after `setOffline(true)` and the navigation, `dataset.theme === "dark"`, the violation count is 0, and Try again still reloads (the `reload` global still exists). The cache-list test expects `["/icon-192.png", "/offline-theme.js", "/offline.html", "/offline.js"]`.
  - AC-37: in the expired-link test, right after "Verify and sign in" answers `invalid_token` and the resend form appears (before any resend), `page.getByLabel("Email")` is focused (`toBeFocused()`).
  - AC-24 (e2e): extend the expired-link test: also route `**/api/auth/resend-verification` to 202; fill Email, click "Send a new link"; the status shows "If that address is waiting for verification, a new link is on its way. It lasts 24 hours." and `page.locator("main h1")` is focused (`toBeFocused()`).
  - AC-31 (`daybook.spec.ts`): `page.route("**/api/journal/*", …)` answering PUTs with 413 `{error:{code:"storage_full",message:<ErrStorageFull text>}}`; type on `/journal`; the save line shows "Not saved", a "Retry save" button is visible and `#status` has `data-state="error"` and text equal to the message. Same route on `POST **/api/thoughts` for `/thoughts/new` shows the same toast text.
  - AC-32: the same PUT route answering 426 `client_outdated`; typing shows the banner (`.update-banner`) with the exact text, `getByRole("button", { name: "Retry save" })` has count 0, and pressing Tab from the editor (up to a bounded number of presses) reaches the banner's Reload button.
  - AC-36 (e2e): in the AC-32 setup, `let dialogs = 0; page.on("dialog", (d) => { dialogs++; void d.dismiss(); })`; click Reload with `Promise.all([page.waitForEvent("load"), click])`; then `dialogs === 0` (the `load` event proves the reload ran; do not assert on the banner afterwards, since the reloaded page may resend the kept draft into the same route).
- [x] Run where possible: `cd apps/web && npx tsc --noEmit -p .` (type-check the specs). Running them needs the production build through Caddy on a throwaway stack with `DAYBOOK_E2E_BASE_URL` and `DAYBOOK_E2E_STORAGE_STATE`; that is an owner step (see Owner tasks). Record results under "Manual checks".

### Final Task: verification and documentation

**Files:**
- Modify: `docs/CODEBASE.md`, `README.md` (`:220`, `:225`, `:227-228`, Rollback `:232` and the "Additive migrations" bullet), `docs/superpowers/specs/2026-11-17-public-launch-roadmap-design.md` (`:73`), `apps/web/test/docs.test.ts`

**Covers:** AC-33, AC-38; documentation of every changed fact; reruns every AC test
**Difficulty:** medium

- [x] Write the failing pins in `docs.test.ts`: the CODEBASE list swaps `"daybook-static-v4"` for `"daybook-static-v5"` and adds `"proxy.ts"`, `"?markdown=1"`, `"storage_full"`, `"40 MiB"`, `"lock_timeout"`, `"storage-bytes.sql"`, `"X-Daybook-Contract"`, `"client_outdated"`, `"MinWebContract"`, `"UpdateBanner"`, `"offline-theme.js"`, `"ports: !reset []"` (`"pageCsp"` is added in Task 20, not here); the forbidden list adds `"daybook-static-v4"` and `"is the only cross-tenant statement"`; the README Deploy section must include `"X-Daybook-Contract"` (or "contract number") and "Reload". AC-33 "rollback recreates the proxy before the web": in the Rollback section, the line starting `- **No migration in the release:**` and the line starting `- **Additive migrations in the release:**` each contain `dc up -d --no-deps --force-recreate proxy`, and its index is below that line's index of `dc up -d --no-build`; the Deploy section contains `--no-deps --force-recreate proxy` and "roll back the release" and not "roll back the Caddyfile". AC-38 "storage check runs through the db container": the `has("Operations", […])` list adds `"dc exec -T db psql -U daybook -d daybook -At -v ON_ERROR_STOP=1 < scripts/storage-bytes.sql"` and `"30 MiB"`; `scripts/storage-bytes.sql` contains `< scripts/storage-bytes.sql`; neither README nor `storage-bytes.sql` contains `-f scripts/storage-bytes.sql`. Run `cd apps/web && npx tsx --test test/docs.test.ts` and see it fail.
- [x] Update `docs/CODEBASE.md` (remove obsolete statements, do not keep history):
  - `:9`: the CSP comes from `apps/web/proxy.ts` with a per-request nonce (`'unsafe-eval'` only in development); its matcher lists the real static files (`public/` and the three metadata routes), so unknown dotted paths render the 404 page with a nonce, and a new `public/` file must be added to it; Caddy's `?Content-Security-Policy` is the default only for responses without one (API, static files, `offline.html`), `script-src` has no `'unsafe-inline'`.
  - `:11`: the account menu holds Appearance (Light, Dark, Auto), Account settings, Settings, Help and Sign out; `UpdateBanner`; the `storage_full` save state (server message in the toast, "Not saved", Retry save, no auto-retry) and `"Outdated"` ("Reload to continue", no Retry, no toast); a 4xx or busy-503 new-thought POST keeps its error and clears its `sending` marker, so a busy one is retried as "Offline"; the Markdown card's error shows the server message.
  - `:15`: `offline-theme.js` and `offline.js` precached and served cache-first, cache `daybook-static-v5`, precache-hash over every `PRECACHE` file, and every precached text file has a `text eol=lf` line in `.gitattributes` (the hash is over raw bytes).
  - `:17`: cross-tenant statements are `ClaimDueReminders`, `PurgeUnverified` and the two expired-row deletes; purge skips accounts with an unexpired `verify` token; `RunPurge` also deletes expired sessions and tokens each hour.
  - `:33`: the handshake replaces the "deferred to stage 1e" sentence: `X-Daybook-Contract`, `minWebContract`/`API_CONTRACT` bumped together, `Options.MinWebContract`, 426 `client_outdated` on protected writes only, pre-1e tabs send none and get a generic "Not saved" after the first bump; expand-then-contract still applies to response shapes because reads are never refused.
  - `:35`: `GET /api/backup?markdown=1` (journal only, compact, unescaped, no size guard); the 40 MiB cap (`maxUserStorageMiB`/`MaxUserStorageBytes`, the 413 message built from the constant, the seven covered writes, 256 bytes per row, the interval copy skipped when `before + len(content) + 256` passes the cap, `other` and growing `snapshot` copies refused, clear/halving and non-growing `snapshot` copies exempt with the overshoot bounded by 20 versions per day), `lock_timeout` 3 s and 503 `busy` (the capped transaction rolls back, so autosave retries it, a new thought's first POST included), restore not checked; `scripts/storage-bytes.sql`, run through stdin into the db container; the version-history GET size and plain-backup escape amplification as known item-9 inputs; the `--dump-only`/`--check` sentence moved next to `backup-postgres.sh`.
  - `:39`: the new pins (`proxy.test.ts`, the AC-27 parity test, the AC-33 rollback pin, the e2e CSP/offline/quota/outdated/reload tests; the `ops-check.mjs` page-CSP and AC-34 company pins are added in Task 20), and `compose.load.yaml` overlays the api and web images with `pull_policy: never` and resets `proxy` and `mailpit` to `ports: !reset []` (Compose 2.24 or later), so the overlay publishes no ports.
  - `:43`: unchanged in the build: `ops-check.mjs` and the CEO's allowed outside look stay health-only until Task 20. (Its health-CSP sentence still holds: the health response now carries Caddy's `?` default.)
- [x] Rewrite `README.md:220` (step 2: the contract number, when to bump it, expand-then-contract for reads) and `:227-228` (what visitors see: tabs from the bump onward get the reload banner, pre-1e tabs a generic "Not saved").
- [x] Rewrite the README rollback steps (AC-33; spec Behavior 3, Rollback paragraph). `:232` "No migration": `git checkout <prev>`, set `DAYBOOK_VERSION=<prev>`, then `dc up -d --no-deps --force-recreate proxy`, then `dc up -d --no-build`, with one sentence on why the order matters (the checkout swaps the bind-mounted Caddyfile under the running proxy; recreated first, the proxy's previous static policy allows both builds' scripts, while the reverse order leaves the pre-1e web behind 1e's `?` default, which blocks Next's inline scripts on every page). The "Additive migrations" bullet: same order after its `git checkout <prev> -- deploy/…`. Step 7 (`:225`): a missing health CSP means the proxy was not recreated (`dc up -d --no-deps --force-recreate proxy`); a failing page CSP (a CSP error in the browser console on `/forgot-password`) or bot check means roll back the release (Rollback), because the page policy now comes from the web image. (Task 20 adds "or `pageCsp`" here when it lands.) Add a README Operations bullet after **Usage** (AC-38): "**Storage:** before a release that changes the cap, and monthly, run `dc exec -T db psql -U daybook -d daybook -At -v ON_ERROR_STOP=1 < scripts/storage-bytes.sql`. It prints one line, `storage|<largest account bytes>|<accounts over 30 MiB>|<largest account's version bytes>`, with no ids. If any account is above 30 MiB or version bytes dominate, raise `maxUserStorageMiB` in `apps/api/internal/postgres/storage.go` and, in the same release, the Help storage sentence, the tests that pin the 413 text and Help (AC-7, AC-25, AC-31), `docs/CODEBASE.md` and this bullet." Add 1e to the roadmap's Plans paragraph at `:73` (this plan and spec; items 7, 9-as-owner-step, 10, 20, 21).
- [x] Verify everything:
  - root `npm test` (includes `apps/web` tests).
  - `docker info`, then `bash scripts/test-api.sh` (whole Go suite, vet; fails if a DB test skipped) and `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff` (clean). Report "blocked" if Docker is down.
  - Caddy validate twice (Task 17); `cd apps/web && npm run build`; then `bash scripts/ci.sh`. Plain commands only: no workflow runs inside the build.
  - `git diff --quiet main -- scripts/db-counts.sql`; `ls apps/api/db/migrations | tail -1` is `000011_…`.
  - Agent check of `storage-bytes.sql` on a throwaway project `-p daybook-1e-test` (never the live stack): first create the schema with `docker compose -p daybook-1e-test -f deploy/compose.yaml up -d --wait db`, then `docker compose -p daybook-1e-test -f deploy/compose.yaml run --rm migrate` (on a bare db the script fails with `relation "users" does not exist`); then the README stdin form with `docker compose -p daybook-1e-test -f deploy/compose.yaml` in place of `dc` (`… exec -T db psql -U daybook -d daybook -At -v ON_ERROR_STOP=1 < scripts/storage-bytes.sql`) prints exactly one line matching `^storage\|\d+\|\d+\|\d+$` (no `BEGIN`/`COMMIT` tags), and that line is `storage|0|0|0` on the empty migrated database; finish with `docker compose -p daybook-1e-test -f deploy/compose.yaml down -v`. Record the result below.
  - `git diff --quiet main -- scripts/ops-check.mjs .claude/skills/daybook-company test/company.test.js test/ops-check.test.js` (Task 20 owns them), and `docs/CODEBASE.md:43` is unchanged from main.
  - The cross-branch `daybook-review main...HEAD` is not run here (a nested workflow); it runs from a top-level session in Task 20 or, if Task 20 is dropped, as an owner step.

### Task 20 (after the build, top-level session): `ops-check.mjs` checks the page CSP, gated on `daybook-ceo-eval`

Not run by `daybook-feature`. Run on the 1e branch from a top-level session (the owner, or the CEO session) after `daybook-feature` returns and before the merge, because `daybook-ceo-eval` is a workflow and CODEBASE:43 requires it to pass before the skill files are committed. Everything below lands in one commit, or not at all.

**Files:**
- Modify: `.claude/skills/daybook-company/rulebook.md` (Operations row `:17`, Privacy `:26`), `.claude/skills/daybook-company/planning.md` (Board-only actions `:34`), `.claude/skills/daybook-company/SKILL.md` (Operations `:80`), `scripts/ops-check.mjs`, `docs/CODEBASE.md` (`:39`, `:43`), `README.md` (Deploy step 7), `apps/web/test/docs.test.ts`
- Test: `test/company.test.js`, `test/ops-check.test.js`

**Covers:** AC-14, AC-34
**Difficulty:** medium (authority change; script with a fake server)

- [ ] Skill files first. Write the failing test: `company.test.js` (AC-34) "ops-check may read the page headers": the Privacy section of `rulebook()` and the Board-only actions section of `planning()` each have a line holding the literal text ``unauthenticated `GET` of `/` `` followed later on that line by "only its response headers"; the existing matches at `:182-185` and `:207` stay as they are and must still pass; `row('Operations')` matches `/CSP header/`; the Operations section of `skill()` matches `/pageCsp/`. Run `node --test test/company.test.js` and see it fail.
- [ ] Edit, changing nothing else in the three files: `rulebook.md:17` Operations row: "(public health URL, the landing page's CSP header, response time, certificate)". `rulebook.md:26`: "The one outside look at production allowed without the owner is `ops-check`: an unauthenticated `GET` of the public health URL, an unauthenticated `GET` of `/` that reads only its response headers, and a TLS handshake with it." `planning.md:34`: the same three requests, keeping "are not "touching production"" on the same line. `SKILL.md:80`: the printed JSON also holds `pageCsp` (the landing page's CSP: `ok`, `missing`, `no-nonce` or `unsafe-inline`). Run `node --test test/company.test.js` and see it pass.
- [ ] Run `daybook-ceo-eval` (cases from `.claude/skills/daybook-company/eval/cases.json`). If it fails, revert every Task 20 edit (`git checkout -- .claude/skills/daybook-company test/company.test.js`), commit nothing, record "dropped" under Manual checks, and stop: 1e ships with the health-only `ops-check`.
- [ ] Only after it passes, write the failing test: `ops-check.test.js` (AC-14): the fixture `serve()` answers `/` with a `content-security-policy` taken from a new `page` option, defaulting to a nonce policy (`script-src 'self' 'nonce-abc' https://challenges.cloudflare.com`), so existing healthy cases stay healthy. New cases: `/` with `script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com` → a problem matching `/script-src/`; `/` with no nonce → a problem; no CSP header → a problem; the nonce policy → no problems. The JSON gains `pageCsp` (`ok`, `missing`, `no-nonce` or `unsafe-inline`). Run `node --test test/ops-check.test.js` and see it fail.
- [ ] Implement `ops-check.mjs`: after the health tries, one `GET /` with the same request options (no cookies), reading only the `content-security-policy` header and discarding the body; a problem when it is missing, its `script-src` part lacks `'nonce-` or contains `'unsafe-inline'`. Update the header comment ("reads only the health response and the page's CSP header").
- [ ] Docs in the same change: CODEBASE `:43`: `ops-check.mjs` GETs `/api/health` 3 times and makes one unauthenticated `GET /` that reads only its `Content-Security-Policy` header; problems also when that page header is missing, its `script-src` lacks `'nonce-` or contains `'unsafe-inline'`; the JSON gains `pageCsp` (`ok`, `missing`, `no-nonce`, `unsafe-inline`) beside `csp`; the CEO's allowed outside look covers that request. CODEBASE `:39` adds the `ops-check.mjs` page-CSP and AC-34 company pins. README Deploy step 7 adds "or `pageCsp`" to the failing page CSP. `docs.test.ts` adds `"pageCsp"` to the CODEBASE list.
- [ ] Run root `npm test` (green), then commit the skill files, `company.test.js`, `ops-check.mjs`, `ops-check.test.js`, `docs/CODEBASE.md`, `README.md` and `docs.test.ts` together, with the passing `daybook-ceo-eval` run id in the commit message. Then run `daybook-review` on that commit (`HEAD~1...HEAD`) and `daybook-review main...HEAD` for the whole branch, from the same top-level session.

## Manual checks

Record results here.

- `storage-bytes.sql` on `-p daybook-1e-test` (agent, Final Task). Result: printed `storage|0|0|0` on the empty migrated database (stdin form), then `down -v`.
- AC-26 compose config (owner): `docker compose -f deploy/compose.yaml -f deploy/compose.load.yaml config --format json` shows no `ports` on any service. Result: _pending_
- AC-12, AC-13, AC-24 (e2e), AC-31, AC-32 through Caddy on a throwaway stack with the production build (owner, Task 19); replaces the pending 1d CSP run. Result: _pending_
- `node scripts/ops-check.mjs https://<host>` after deploy prints no problems, including `pageCsp` when Task 20 landed (owner). Result: _pending_
- Task 20: `daybook-ceo-eval` run id for the `rulebook.md`, `planning.md` and `SKILL.md` changes and the `ops-check.mjs` page check (top-level session after the build), or "dropped" if the eval failed. Result: _pending_
- `daybook-review main...HEAD` from a top-level session (Task 20, or the owner if Task 20 was dropped). Result: _pending_
- AC-36 and AC-37 e2e through Caddy (owner, Task 19). Result: _pending_

## Open questions (defaults are what this plan builds)

The spec's Open questions keep their stated defaults (40 MiB cap, raised only together with the message, Help, tests and docs, keep the clear/halving copy with a bounded overshoot, exempt a snapshot copy whose new text is not longer than the old, `lock_timeout` only, 426 not 409, a two-CSP result on pages blocks the build and goes to `daybook-bugfix`, accept purge keyed on a live verify token, the new unverified-account sentences in the privacy text and Help, and widening the CEO's outside look to a headers-only `GET /`). Owner's answers on 2026-11-19 replace two defaults: clear, halving and shrinking `snapshot` copies are exempt only up to twice the cap (Task 2 `checkCap`, Task 3 tests, AC-5), and backup export and version history get one in-flight slot per account (Task 8a, AC-40), with the full version-history fix still left to item 9. After the review the owner kept the build's bounded wait (2026-11-19): a second heavy read queues up to 10 s (`heavyReadWait`) for the slot before its 429; the spec's Behavior 6, API contract and AC-40 say so. Plan-level choices:

- Fix (f) on `invalid_token`: focus goes to the resend form's Email input (the next thing to fill), not the `h1`; the status message is a live region, so the reason is still announced.
- Task 20 runs from a top-level session after `daybook-feature` returns, because `daybook-ceo-eval` cannot run inside the build; if the eval fails, the page check is dropped from 1e rather than committed without its authority (spec Open questions).
- A new thought's busy 503 clears the `sending` marker and is retried by autosave (AC-39); a 503 without code `busy` keeps today's generic "Save failed." and marker, since it may come from Caddy after the API inserted the row.
- The outdated saver reports `hasPending()` false (only while its draft is stored) instead of the editors checking a status, so both `beforeunload` guards stay unchanged.

- AC-4 "a delete while over the cap succeeds": the journal has no entry delete, so the test uses `DeleteJournalVersions`; clearing a day is a save of `""` (AC-5).
- AC-24 e2e: the expired link and the resend are simulated with `page.route` (`invalid_token`, then 202), like the existing expired-link test, so no real mail is needed. The resend form stays visible after success; only focus moves to the `h1`.
- AC-25: `HelpPage` calls `connection()`, which throws outside a request, so the test renders `HelpText` (what the page returns, already pinned) with and without an email.
- AC-27 "db-counts.sql is byte-identical to main": pinned as the SHA-256 of its LF-normalised text (autocrlf makes raw bytes machine-dependent); the Final Task also runs `git diff --quiet main -- scripts/db-counts.sql`.
- AC-16 "every thrown error carries `.status` and `.code`": the client-side "signed out" and "account changed" errors get `status 0` and codes `signed_out` / `account_changed`; their messages are unchanged, so autosave's account-change check still works.
- AC-29 asserts `ErrBusy` within 5 s from a covered thought write; the journal path shares `beginCapped`, so it is covered by the same helper.
- `storage-bytes.sql` output format (AC-27) is checked structurally in the unit test and by one agent run on a throwaway database, since `npm test` has no PostgreSQL.

## Owner tasks

Agents never deploy, read production data or touch the live stack, so these stay with the owner:
- Answer or accept the Open questions above (the defaults are what this plan builds).
- Before Deploy step 3 of 1e: run `git fetch && git show <sha>:scripts/storage-bytes.sql | dc exec -T db psql -U daybook -d daybook -At -v ON_ERROR_STOP=1` on live (the live checkout is still 1d until Deploy step 3, so `scripts/storage-bytes.sql` and the README **Storage** bullet do not exist there yet and the `< scripts/storage-bytes.sql` form would fail with "No such file"; `git show` reads the 1e file without a checkout). If any account is above 30 MiB or version bytes dominate, raise the cap in a release first: `maxUserStorageMiB` in `storage.go` (the 413 message follows), the Help sentence, the AC-7/AC-25/AC-31 expected texts, `docs/CODEBASE.md:35` and its `docs.test.ts` pin, and the README **Storage** bullet, all together.
- Deploy, then `dc up -d --force-recreate proxy` (the Caddyfile changed). Run `node scripts/ops-check.mjs https://<host>` and open `/forgot-password` to confirm the bot check appears with no CSP error in the console.
- Run the compose config check (AC-26) and the production-build e2e through Caddy on a throwaway stack (AC-12, AC-13, AC-24, AC-31, AC-32, AC-36, AC-37), and record the results under "Manual checks".
- If 1e must be rolled back, follow the rewritten README Rollback: `dc up -d --no-deps --force-recreate proxy` before `dc up -d --no-build`, never after.
- After `daybook-feature` returns and before the merge, run Task 20 from a top-level session (or have the CEO session run it): skill files, `daybook-ceo-eval`, then the `ops-check.mjs` page check and its docs, one commit with the run id; then `daybook-review main...HEAD`. If the eval fails, Task 20 is dropped and only the review runs.
- Then hand item 9 to the CEO: `daybook-security` (whole repo), then `daybook-bug-hunt` (maxAgents about 60), one `daybook-bugfix` per confirmed finding.
