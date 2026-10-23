# Remove Clerk Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Delete the last Clerk-era code: `Store.ResolveUser`, the `users.sql` sqlc queries, the `users.clerk_user_id` column (migration 000007) and the SQLite export/import tooling. Afterwards `bash scripts/test-api.sh` and `sqlc diff` pass with no known-failure exceptions.

**Architecture:** Make no runtime behavior change. One forward migration drops the dead column; its down re-adds the column as nullable with UNIQUE and CHECK. Go store tests create users through a test-only `newTestUser` helper that copies the `auth/routes.go:181-190` insert pair, not through `ResolveUser`. sqlc is regenerated from the migrations (no hand edits). The importer packages, the Node exporter and the root `better-sqlite3` dependency are deleted, and `scripts/test-api.sh` drops its second database. Docs and workflow prompt strings are then updated to match.

**Tech Stack:** Go 1.27.1 with pgx v5 and sqlc 1.31.1 (both run in Docker only), PostgreSQL 18 via `migrate/migrate:v4.20.1`, Node 22 test runner for the root `npm test`, and Next.js (`apps/web`, untouched).

**Spec:** `docs/superpowers/specs/2026-10-23-remove-clerk-design.md`

## Global Constraints (from the spec and docs/CODEBASE.md)

- **Live-database safety first.** Any Compose `up` from this checkout applies the working-tree migrations to the live database. Nobody runs `start.cmd`, `npm start` or `docker compose ... up` until Task 0's backup `OK` line exists. Do not write `000007_*` before Task 0 is done.
- The AC-8 rehearsal targets only its own throwaway container (`daybook-ac8-db`). It never targets `daybook-self-db-1`, the Compose `db` service or the `daybook-self_daybook-postgres` volume, and it always uses `down 1`, never a bare `down`.
- No change to HTTP routes, request/response JSON, status codes, the error envelope, the origin rule, cookie sessions, `apps/api/internal/{httpapi,auth,backup}`, `apps/web`, the JSON backup format (schema version 4) or `scripts/backup-postgres.ps1` (AC-15).
- Tenant scoping is unchanged: every content query keeps filtering by the session's internal `users.id`.
- Test-only user creation: `newTestUser` lives in a `_test.go` file and writes a NULL email, so the session query in `auth/auth.go:94` rejects that user and the helper cannot authenticate over HTTP.
- In test files, change only the user-creation lines and the imports (AC-16). Change no assertion.
- Generated code in `apps/api/internal/postgres/gen` is never hand-edited. Write 000007 and delete `users.sql` before `sqlc generate`.
- Leave alone: ignored `data/`, any `daybook-local` volume, `docs/superpowers/` (except this spec and plan), `docs/SAAS_MIGRATION_PLAN.md`, `000006_create_local_accounts.down.sql`, and `apps/web/app/(authenticated)/account/manage/[[...manage]]/page.tsx`.
- Go and sqlc run only in Docker, from the repo root in Git Bash:
  - Go tests against a disposable PostgreSQL: `PKG=./internal/<pkg>/... bash scripts/test-api.sh [go test flags]`
  - sqlc: `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 generate|diff`
- Do not use gofmt as a gate: the Windows CRLF checkout makes it flag every file.
- Leave changes uncommitted. Every `git grep` check uses `--untracked`.
- Layers with no work: domain packages, httpapi, web lib, web UI and e2e have no task, because the spec changes none of them. AC-15 checks this.

---

### Task 0: Backup precondition and baseline counts (operator, no code)

**Files:** none (writes only `data/backups/backup.log` via the existing script, outside version control)
**Covers:** prerequisite for AC-1 (N_before, P_migration, P_resolve) and AC-8 (the dump)
**Difficulty:** hard (live database; this dump is the only full rollback because 000006's down is broken)

Done by the operator on 2026-10-23; implementers skip this task.

- [x] In PowerShell from the repo root: `& .\scripts\backup-postgres.ps1 -Destination <existing folder outside the repo>`. Confirm the output `Backup copied and verified: <path>`, and confirm a new `<timestamp> OK <name> <sha256>` line in `data/backups/backup.log`. Record the dump path for Task 1.
  - Dump: `C:/Users/USER/OneDrive/DaybookBackups/daybook-20261023-121036405.dump` (214 KB). Log: `2026-10-23T20:10:37 OK daybook-20261023-121036405.dump CD0FFAD6FCA667D77147489A54E5872676A8D7F64DDFBA25EAD6362DF1EB0440`.
- [x] Do not continue until that `OK` line exists. Until then, run no `start.cmd`, `npm start` or `docker compose ... up`.
- [x] Record baselines for the PR description (Git Bash, repo root):
  - `bash scripts/test-api.sh` → `go tests: N_before passed` (it exits non-zero today because of the `TestImport*` failures; that is expected) → **N_before = 201**
  - `PKG=./internal/migration/... bash scripts/test-api.sh` → `P_migration` → **52** (6 `TestImport*` fail, as expected)
  - `PKG=./internal/postgres/... bash scripts/test-api.sh -run ResolveUser` → `P_resolve` (expect 2) → **2**
  - Expected AC-1 count: `N_before - P_migration - P_resolve` → **147**.
- [x] Record the current `HEAD` (`git rev-parse --short HEAD`, `016bb9e` at spec time). This is the last commit that still contains the SQLite tooling, for the PR hand-off. → **`e443935`**

### Task 1: Migration `000007_drop_clerk_user_id`

**Files:**
- Create: `apps/api/db/migrations/000007_drop_clerk_user_id.up.sql`
- Create: `apps/api/db/migrations/000007_drop_clerk_user_id.down.sql`

**Covers:** AC-8
**Difficulty:** hard (migration on existing rows, live data)

- [x] **Write the failing test.** The test is the spec's "Migration rehearsal" script, copied verbatim to a scratchpad file (for example `<scratchpad>/ac8.sh`), with `dump=` set to the Task 0 dump path (forward-slash Windows path). It asserts:
  - before: `6|f`, then `1|364|3|14|3` (or the dump's counts)
  - after `up`: `7|f`, the same counts, no `clerk_user_id` column (`$K` empty) and no `users_clerk%` constraints (`$X` empty)
  - after `down 1`: `6|f`, `YES`, `users_clerk_user_id_check|CHECK ((btrim(clerk_user_id) <> ''::text))` and `users_clerk_user_id_key|UNIQUE (clerk_user_id)`
  - after `up` again: `7|f`, the same counts, `$K` empty
- [x] **Run it and see it fail.** From the repo root in Git Bash: `bash <scratchpad>/ac8.sh`. With no 000007 file, `m up` reports `no change`, and the post-`up` `$V` prints `6|f`, not `7|f`.
- [x] **Implement.**
  - `000007_drop_clerk_user_id.up.sql`: `ALTER TABLE users DROP COLUMN clerk_user_id;` This also drops `users_clerk_user_id_key` and `users_clerk_user_id_check`.
  - `000007_drop_clerk_user_id.down.sql`: `ALTER TABLE users ADD COLUMN clerk_user_id text UNIQUE CHECK (btrim(clerk_user_id) <> '');` The column comes back nullable, and Postgres gives the constraints their default names.
  - The rehearsal `-database` URL must name `daybook-ac8-db` only. The script ends with `docker rm -f $n-db; docker network rm $n`.
- [x] **Run it and see it pass.** Run `bash <scratchpad>/ac8.sh` again. Every printed row matches the expected rows above. Save the full output for the PR description (AC-8).
  - Output saved at `C:/Users/USER/AppData/Local/Temp/claude/C--Users-USER-Documents-Bryan-Coding-Journal/bfdb5681-f3a3-4133-b969-55a677dc6081/scratchpad/ac8-output.txt`: `6|f`, `1|364|3|14|3`; up `7|f`, same counts, `$K`/`$X` empty; down 1 `6|f`, `YES`, both constraints; up `7|f`, same counts, `$K` empty.
- [x] Note: from here until Task 2 is done, the store tests that call `ResolveUser` fail at runtime, because `scripts/test-api.sh` now migrates to version 7. Task 2's failing test depends on this.

### Task 2: Store tests create users through `newTestUser`

**Files:**
- Modify: `apps/api/internal/postgres/store_test.go`
  - delete `TestResolveUserIsIdempotentAndCreatesDefaults` (:14-43), `TestConcurrentResolveUserCreatesOneAccount` (:45-100) and `testClerkID` (:167-170)
  - add `newTestUser`
  - imports: drop `fmt` and `sync`; add `daybook/api/internal/postgres/gen`
- Modify: `apps/api/internal/postgres/backup_test.go` (:23,27,31,96,119)
- Modify: `apps/api/internal/postgres/journal_test.go` (:20,24; :74-75 pool, dropping `clerkID := testClerkID(t)`)
- Modify: `apps/api/internal/postgres/read_models_test.go` (:24,83,87,130,134)
- Modify: `apps/api/internal/postgres/thoughts_test.go` (:23,27,133; :85 pool)
- Modify: `apps/api/internal/postgres/wishlist_test.go` (:22,26,124; :67,71 pool)

**Covers:** AC-5, AC-6, AC-16
**Difficulty:** hard (tenant scoping: every tenant-isolation test depends on this helper)

- [x] **Write the failing test.** `TestSettingsAreTenantScoped` creates Alice and Bob with `newTestUser(t, tx)`. It keeps its existing assertion that Bob's settings equal `Settings{AppearanceMode: "system", AccentColor: "green"}`, which proves the helper creates the `app_settings` row (AC-5). Every other `store.ResolveUser(ctx, testClerkID(t), time.Now().UTC())` becomes `newTestUser(t, tx)`. Every `NewStore(pool).ResolveUser(...)` becomes `newTestUser(t, pool)`. Remove the `if err != nil { t.Fatal(err) }` right after each replaced call. Delete the two ResolveUser tests and `testClerkID`.
- [x] **Run it and see it fail.** Run `PKG=./internal/postgres/... bash scripts/test-api.sh`. Before the helper exists, vet/build fails with `undefined: newTestUser`. Unmodified, the suite fails at runtime with `column "clerk_user_id" ... does not exist` (the schema is at version 7 after Task 1).
- [x] **Implement.** Add the spec's helper to `store_test.go`, after `testPool`:
  ```go
  func newTestUser(t *testing.T, db gen.DBTX) int64 {
  	t.Helper()
  	ctx := context.Background()
  	var id int64
  	if err := db.QueryRow(ctx, "INSERT INTO users (created_at) VALUES ($1) RETURNING id", time.Now().UTC()).Scan(&id); err != nil {
  		t.Fatal(err)
  	}
  	if _, err := db.Exec(ctx, "INSERT INTO app_settings (user_id) VALUES ($1)", id); err != nil {
  		t.Fatal(err)
  	}
  	return id
  }
  ```
  - It copies the two inserts at `auth/routes.go:181-190` and leaves email NULL so it cannot collide on `users_local_email`.
  - `pgx.Tx` and `*pgxpool.Pool` both satisfy `gen.DBTX`.
  - Remove any import that becomes unused (`time` stays wherever other code uses it; `fmt`/`sync` stay in files that still use them, such as `journal_test.go` and `thoughts_test.go`). Change no assertion.
- [x] **Run it and see it pass.** Run `PKG=./internal/postgres/... bash scripts/test-api.sh`. Expect `ok daybook/api/internal/postgres` and `0 skipped`.
- [x] Check AC-6: `git grep --untracked -h -o '^func Test[A-Za-z0-9_]*' -- apps/api/internal/postgres | sort` prints exactly the 15 names listed in the spec's AC-6.
- [x] Check AC-16 by reading `git diff -- apps/api/internal/postgres/*_test.go`: the only changes are the call replacements, the removed err checks, the deletions above and the import changes.

### Task 3: sqlc queries and `Store.ResolveUser` removed, generated code regenerated

**Files:**
- Delete: `apps/api/db/queries/users.sql`
- Modify: `apps/api/internal/postgres/store.go` (delete `ResolveUser`, :32-37; keep the `time` and `pgtype` imports, which `dateFromString`/`stringFromDate` use)
- Regenerate (no hand edits):
  - `apps/api/internal/postgres/gen/models.go`: `User` becomes `{ID, CreatedAt, Email, DisplayName, PasswordHash, EmailVerifiedAt}`, and `Session` and `AccountToken` appear
  - `apps/api/internal/postgres/gen/users.sql.go`: deleted by sqlc

**Covers:** AC-3, AC-4, AC-7
**Difficulty:** medium (deletion plus regeneration in one layer)

- [x] **Write the failing test.** The tests are the AC-3/AC-4/AC-7 checks:
  - `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff` must exit 0
  - `test ! -e apps/api/internal/postgres/gen/users.sql.go` must exit 0
  - `git grep --untracked -n ClerkUserID apps/api` must print nothing
  - `git grep --untracked -n -e ResolveUser -e testClerkID -e GetUserByClerkID -e clerk_user_id -- apps/api` must match only `db/migrations/000001_*`, `000006_*` and `000007_*`
- [x] **Run it and see it fail.** Run the four commands. `sqlc diff` exits non-zero (stale since 000006, and 000007 makes it worse), `gen/users.sql.go` exists, and the greps hit `gen/`, `queries/users.sql` and `store.go`.
- [x] **Implement.**
  - Delete `apps/api/db/queries/users.sql`, then delete `Store.ResolveUser` from `store.go`.
  - Run `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 generate`.
  - Accept the regenerated `Session`/`AccountToken` structs (spec open question, default yes).
  - Confirm that `apps/api/internal/migration` is the only Go code outside `gen/` that referenced `gen.User`/`ClerkUserID` (`git grep --untracked -n "gen\.User\b\|ClerkUserID" apps/api`). If it is, Task 4 deletes that code.
- [x] **Run it and see it pass.** Re-run the four checks; all pass, but the `ClerkUserID` grep may still hit `apps/api/internal/migration/` until Task 4. Run `PKG=./internal/postgres/... bash scripts/test-api.sh` and `PKG=./internal/auth/... bash scripts/test-api.sh`; both print `ok` with 0 skipped. Re-check the AC-4/AC-7 greps after Task 4.

### Task 4: Delete the Go SQLite importer and simplify `scripts/test-api.sh`

**Files:**
- Delete: `apps/api/internal/migration/` (`document.go`, `document_test.go`, `import.go`, `import_test.go`)
- Delete: `apps/api/cmd/import-daybook/` (`main.go`)
- Modify: `scripts/test-api.sh`
  - delete :33 (`CREATE DATABASE daybook_migration_test`)
  - replace the :36-39 loop with one `migrate up` against `$(url daybook_test)`
  - drop `-e DAYBOOK_MIGRATION_TEST_DATABASE_URL=...` from :48
  - make the wording singular: :2 "against a disposable database"; :3 "The database lives"; :63 "with a database provided"; :65 "although a test database was provided"

**Covers:** AC-1, AC-2, AC-9 (Go half), AC-12, AC-13 (`scripts/test-api.sh` half)
**Difficulty:** easy (deletion following the existing script pattern)

- [x] **Write the failing test.** The tests are these checks:
  - `test ! -e apps/api/internal/migration && test ! -e apps/api/cmd/import-daybook`
  - `git grep --untracked -n -e daybook_migration_test -e DAYBOOK_MIGRATION_TEST_DATABASE_URL | grep -v -e '^docs/superpowers/' -e '^docs/SAAS_MIGRATION_PLAN.md'` must print nothing
  - `bash scripts/test-api.sh` must print no `ok`/`FAIL` line for `daybook/api/internal/migration` or `daybook/api/cmd/import-daybook`, and must end with `0 skipped (exit 0)`
- [x] **Run it and see it fail.** Run the checks. The directories exist, the grep hits `scripts/test-api.sh:33,36,48` and `import_test.go:237`, and `bash scripts/test-api.sh` prints `FAIL daybook/api/internal/migration` (the `TestImport*` schema-version failures).
- [x] **Implement.** Delete the two directories and edit `scripts/test-api.sh` as listed. Keep the rest of the script: `set -euo pipefail`, the readiness loop, the error output on migrate failure (`|| { printf '%s\n' "$out" >&2; exit 1; }`), the skip guard and cleanup. The migrate step becomes:
  ```bash
  out=$(docker run --rm --network "$name" -v "$root/apps/api/db/migrations:/migrations:ro" "$migrate_image" \
    -path=/migrations -database "$(url daybook_test)" up 2>&1) || { printf '%s\n' "$out" >&2; exit 1; }
  ```
  Then run `go mod tidy` through the Go image and expect no change to `go.mod`/`go.sum`: the importer used only `pgx`/`pgxpool` and the standard library.
  ```bash
  MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -v daybook-gomod:/go/pkg/mod -w /src golang:1.27.1-alpine go mod tidy && git diff --exit-code -- apps/api/go.mod apps/api/go.sum
  ```
  Use the exact image tag from `apps/api/Dockerfile`.
- [x] **Run it and see it pass.** Run `bash scripts/test-api.sh`. Expect exit 0, `go tests: N passed, 0 skipped (exit 0)` with N equal to Task 0's expected AC-1 count, and `ok` lines for `daybook/api/internal/auth` and `daybook/api/internal/httpapi`. Re-run the AC-4/AC-7 greps from Task 3; they are now clean.

### Task 5: Delete the root Node exporter and `better-sqlite3`

**Files:**
- Delete: `scripts/export-sqlite-migration.mjs`, `test/migration.test.js`
- Modify: `package.json` (test script becomes `node --test test/workflows.test.js && npm --prefix apps/web test`; remove the whole `dependencies` key)
- Regenerate: `package-lock.json` (with `npm install` at the root; no hand edits; keep the file, per the spec's open-question default)

**Covers:** AC-9 (Node half), AC-10, AC-11
**Difficulty:** easy

- [x] **Write the failing test.** The tests are these checks:
  - `test ! -e scripts/export-sqlite-migration.mjs && test ! -e test/migration.test.js`
  - `node -e "const p=require('./package.json'); if (p.dependencies || p.scripts.test !== 'node --test test/workflows.test.js && npm --prefix apps/web test') process.exit(1)"`
  - `git grep --untracked -n -e better-sqlite3 -e node-addon-api -- package.json package-lock.json` must print nothing
- [x] **Run it and see it fail.** Run the checks. The files exist, the `node -e` check exits 1, and the grep hits `package.json:13` and `package-lock.json:9,15,21,27`.
- [x] **Implement.** Delete the two files, edit `package.json`, then run `npm install` at the root to regenerate `package-lock.json`.
- [x] **Run it and see it pass.** Re-run the checks, then run `npm ci` (exit 0) and `npm test` (exit 0; it runs `test/workflows.test.js` and the web unit tests).

### Task 6: Workflow prompt strings

**Files:**
- Modify: `.claude/workflows/daybook-verify.js:56` ("against disposable databases" → "against a disposable database")
- Modify: `.claude/workflows/daybook-verify.js:106` (delete the whole `` `Known pre-existing failures: ...` `` string, plus the `+` that joins it to the previous string, so the template expression stays valid)
- Modify: `.claude/workflows/daybook-bugfix.js:79` (delete `   Root exporter tests: node --test test/migration.test.js`, keeping the closing backtick)

**Covers:** AC-13 (`.claude/workflows` half), AC-14
**Difficulty:** easy (prompt text outside the helper blocks that `test/workflows.test.js` compares)

- [x] **Write the failing test.** The tests are these checks:
  - `! grep -q 'Known pre-existing failures' .claude/workflows/daybook-verify.js`
  - `! grep -q 'test/migration.test.js' .claude/workflows/daybook-bugfix.js`
  - `! grep -q 'disposable databases' .claude/workflows/daybook-verify.js`
  - `node --test test/workflows.test.js` must pass (this includes "the helper blocks copied into each workflow stay identical")
- [x] **Run it and see it fail.** Run the checks. The three greps match.
- [x] **Implement.** Make the three text edits. Do not touch the tier or lessons/retro helper blocks.
- [x] **Run it and see it pass.** Re-run the checks; `node --test test/workflows.test.js` passes.

### Final Task: verification and documentation

**Files:**
- Modify: `docs/CODEBASE.md` (:19, :31, :37; :3, :9 and :15 stay)
- Modify: `README.md` (:3, :24, :38, :111, :117, :119)

**Covers:** AC-1, AC-3, AC-4, AC-6, AC-7, AC-13, AC-15, AC-17 (and a re-run of every other AC)
**Difficulty:** medium (docs must match the code exactly; the operator step touches the live database)

- [x] **Write the failing test.** The test is AC-13: `git grep --untracked -n -i -e clerk_user_id -e export-sqlite -e import-daybook -e TestImport -e better-sqlite3 -e "Clerk is no longer" -e "retained SQLite" -e "retained for rollback" -e "disposable databases" -- docs/CODEBASE.md README.md .claude/workflows scripts/test-api.sh` must print nothing.
- [x] **Run it and see it fail.** It hits `docs/CODEBASE.md:19,31,37` and `README.md:3,38,117,119`.
- [x] **Implement the `docs/CODEBASE.md` facts** (rewrite each to the current state; do not keep history):
  - `:19`: users are local accounts only. Migration 000006 added the account columns and tables, and `000007_drop_clerk_user_id` dropped the old `clerk_user_id` column. Registration creates the `app_settings` row. Remove the "prior migration artifacts" and "prior Clerk users" sentences.
  - `:31`: remove the `apps/api/internal/migration/` and `scripts/export-sqlite-migration.mjs` sentences. Replace the old-data sentence with: "Old data is kept as read-only archives under ignored `data/` (and in the separate `daybook-local` volume where one still exists); the app does not use them."
  - `:37`:
    - drop the root `npm install` step
    - root tests cover the `.claude/workflows/` scripts and the web unit tests
    - `scripts/test-api.sh` creates one database, migrated with Compose's migrate image, for `DAYBOOK_TEST_DATABASE_URL`
    - delete the "six `internal/migration` `TestImport*` tests currently fail" sentence
- [x] **Implement the `README.md` changes:**
  - `:3`: delete "Clerk is no longer needed."
  - `:24`: delete "Existing Clerk accounts and imported journal data are not linked to new accounts, as requested." Keep the volume/`data/` note and "New accounts begin with an empty journal."
  - `:38`: replace the second sentence with "The ignored `data/` files (and a separate `daybook-local` volume, where one still exists) are kept as read-only archives; the app does not use them."
  - `:111`: delete the root `npm install` line.
  - `:117`: change the `npm test` sentence to "`npm test` runs the workflow script tests and the Next.js unit tests."
  - `:119`: delete the exporter sentences. Keep the sentence about the historical plans in `docs/superpowers/` and `docs/SAAS_MIGRATION_PLAN.md`.
- [x] **Run it and see it pass.** The AC-13 grep prints nothing.
- [x] **Run `daybook-verify`** (`{fix: false}`). Every check must pass with no known-failure note: (Run as the three commands directly, not through the workflow runner.)
  - `bash scripts/test-api.sh`: AC-1 and AC-2. Exit 0, `N passed, 0 skipped (exit 0)` with N = N_before − P_migration − P_resolve, `ok` lines for `internal/auth` and `internal/httpapi`, and no line for `internal/migration` or `cmd/import-daybook`.
  - `sqlc diff`: AC-3, exit 0.
  - `npm test`: AC-10 and AC-14.
- [x] **Run the repo checks once:**
  - AC-4: `test ! -e apps/api/internal/postgres/gen/users.sql.go` and `git grep --untracked -n ClerkUserID apps/api` (empty)
  - AC-6: the sorted `func Test` list equals the 15 names
  - AC-7: the `ResolveUser|testClerkID|GetUserByClerkID|clerk_user_id` grep matches only migrations 000001, 000006 and 000007
  - AC-9: the four `test ! -e` checks
  - AC-11: there is no `dependencies` key, the grep is empty, and `npm ci` exits 0
  - AC-12: the grep is empty outside `docs/superpowers/` and `docs/SAAS_MIGRATION_PLAN.md`
  - AC-15: `git diff --stat main -- apps/api/internal/httpapi apps/api/internal/auth apps/api/internal/backup apps/web` and `git status --short -- <same paths>` both print nothing
  - AC-16: review the diff of the six `_test.go` files
- [x] **Docs-drift check (AGENTS.md completion criterion).** Compare the final diff with `docs/CODEBASE.md`. Every changed fact must be documented, and every documented fact must still match the code: one database in `test-api.sh`, no importer, root tests, `users` columns, migrations through 000007.
- [ ] **Write the PR hand-off** (into the PR description, not into the docs):
  - the Task 0 backup line and the baseline counts
  - the AC-8 rehearsal output
  - the backup-before-`start.cmd` instruction
  - the rollback procedure (`docker compose -p daybook-self -f deploy/compose.yaml run --rm migrate -path=/migrations -database "postgres://daybook:<POSTGRES_PASSWORD>@db:5432/daybook?sslmode=disable" down 1`, exactly `down 1`, before checking out older code)
  - the archive-versus-live counts (336/3/14/3 under user 1 against 364/3/14/3 live)
  - the last commit that still contains the SQLite tooling (Task 0's `HEAD`)
- [ ] **AC-17 (operator, after the backup and `start.cmd`).** Use read-only queries only, through `docker exec daybook-self-db-1 psql -U daybook -d daybook -At -c "<query>"`:
  - `$V` returns `7|f`
  - `$C` returns `1|364|3|14|3` (or the Task 0 dump's counts)
  - `$K` returns nothing
  - the owner signs in and sees the journal

  Paste the output into the PR description.
