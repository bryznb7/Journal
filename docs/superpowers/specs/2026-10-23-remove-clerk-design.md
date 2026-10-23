# Remove Clerk Design

## Goal and boundary

Problem: the owner no longer uses Clerk, but some Clerk code is still in the repo. That code is `Store.ResolveUser`, the `GetUserByClerkID`/`ResolveUser` sqlc queries, the `users.clerk_user_id` column, and the SQLite importer that writes that column. It costs upkeep. The generated code in `apps/api/internal/postgres/gen` is stale (migration 000006 made `clerk_user_id` nullable). The importer's 6 `TestImport*` tests fail because it needs schema version 5 and the migrations are at 6. `daybook-verify` has to carry a "known pre-existing failures" note for both problems.

Who it is for: the single owner/operator. The live database (checked 2026-10-23) has 1 local account with email, 0 rows with non-null `users.clerk_user_id`, and that account owns all content: 364 `daily_entries`, 3 `thoughts`, 14 `wishlist_items` and 3 `thought_types`. It is also for developers, who should see a green `bash scripts/test-api.sh` and a clean `sqlc diff` with no exceptions.

In scope, in order:
0. Take and verify the live backup (see "Live-database safety") before 000007 exists in the working tree.
1. Remove `Store.ResolveUser` and `apps/api/db/queries/users.sql`, regenerate sqlc, and switch the Go tests to a local-account test helper.
2. Add migration `000007_drop_clerk_user_id`. Its up drops the column. Its down re-adds it as nullable, with UNIQUE and the non-blank CHECK.
3. Delete the SQLite import tooling: `apps/api/internal/migration/`, `apps/api/cmd/import-daybook/`, `scripts/export-sqlite-migration.mjs`, `test/migration.test.js` and the root `better-sqlite3` dependency. Update the root `npm test` script and `scripts/test-api.sh`.
4. Update `docs/CODEBASE.md`, `README.md`, the known-failures note in `.claude/workflows/daybook-verify.js:106`, the test-api wording in `daybook-verify.js:56`, and the exporter command string in `.claude/workflows/daybook-bugfix.js:79`.

Non-goals:
- Ignored `data/` archives and the `daybook-local` Docker volume (if it still exists) stay untouched. After this change nothing in the repo can read them: they are kept only as raw files, and importing them again would need the exporter and importer recovered from git history (see the hand-off). A read-only count on 2026-10-23 shows this strands no content: `data/journal.db` and `data/journal-pre-local-migration-20260926.db` each hold 336 `daily_entries`, 3 `thoughts`, 14 `wishlist_items` and 3 `thought_types`, all under user 1, a subset by row count of the live account's 364/3/14/3.
- `docs/superpowers/` (except this spec and its plan) and `docs/SAAS_MIGRATION_PLAN.md` stay as they are, even where they name deleted code.
- No changes to HTTP routes, auth, `apps/web`, the JSON backup format (schema version 4) or `scripts/backup-postgres.ps1`.
- The redirect-only `apps/web/app/(authenticated)/account/manage/[[...manage]]/page.tsx` stays. It has no Clerk code.
- No permanent down/up round-trip step in `scripts/test-api.sh`, and no new migration-test harness.
- Nothing fixes `000006_create_local_accounts.down.sql`. Its `SET NOT NULL` already fails once local accounts exist.

## Current evidence

Code to remove or change:
- `apps/api/internal/postgres/store.go:32-37`: `Store.ResolveUser(ctx, clerkUserID string, createdAt time.Time) (int64, error)`. No runtime caller. `time` and `pgtype` stay imported because `dateFromString`/`stringFromDate` use them.
- `apps/api/db/queries/users.sql`: `GetUserByClerkID` and `ResolveUser`. ResolveUser also inserts the default `app_settings` row.
- Stale generated code: `apps/api/internal/postgres/gen/models.go:42-46` (`User{ID, ClerkUserID string, CreatedAt}`) and `gen/users.sql.go`. `apps/api/db/sqlc.yaml` reads `migrations/` as its schema.
- Migrations: `000001_create_users.up.sql:3` has `clerk_user_id text NOT NULL UNIQUE CHECK (btrim(clerk_user_id) <> '')`. `000006_create_local_accounts.up.sql:1` drops NOT NULL and `000006...down.sql:8` sets it again.
- Go tests use `store.ResolveUser(ctx, testClerkID(t), time.Now().UTC())` to create users:
  - `backup_test.go:23,27,31,96,119`
  - `journal_test.go:20,24,74-75` (pool)
  - `read_models_test.go:24,83,87,130,134`
  - `store_test.go:111,115`
  - `thoughts_test.go:23,27,85` (pool) and `:133`
  - `wishlist_test.go:22,26,67,71` (pool) and `:124`
- `store_test.go` also has `TestResolveUserIsIdempotentAndCreatesDefaults` (:14-43), `TestConcurrentResolveUserCreatesOneAccount` (:45-100, which queries `clerk_user_id` at :51,:90) and `testClerkID` (:167-170).
- SQLite tooling: `apps/api/internal/migration/{document,document_test,import,import_test}.go`, `apps/api/cmd/import-daybook/main.go`, `scripts/export-sqlite-migration.mjs` and `test/migration.test.js`. `package.json:10` (test script) and `:12-14` (`"better-sqlite3": "13.0.3"`, the only dependency). `package-lock.json` lists it together with `node-addon-api`.
- `scripts/test-api.sh` has lines that exist only for the importer:
  - `:33` creates `daybook_migration_test`.
  - `:36-39` migrates both databases.
  - `:48` passes `DAYBOOK_MIGRATION_TEST_DATABASE_URL`.
- The live `daybook-self` stack runs from this checkout: `deploy/compose.yaml` bind-mounts `../apps/api/db/migrations:/migrations:ro` into the `migrate` service, whose `up` targets the live `db` service, and `api` depends on `migrate: service_completed_successfully`.
- Docker volumes on this engine (2026-10-23): `daybook-self_daybook-postgres`, `daybook-self_daybook-mail`, `daybook-gomod`, `daybook-gocache`. There is no `daybook-local` volume. Clerk user IDs are confirmed in `data/daybook-local-migration-20260926.json` and the SQLite `.db` files in `data/`.

Reused as-is:
- `apps/api/internal/auth/routes.go:181-190` is the only runtime user insert: `INSERT INTO users (created_at, email, display_name, password_hash)` and then `INSERT INTO app_settings (user_id) VALUES ($1)`. The test helper copies this pair.
- `testPool` in `store_test.go:154-165` and the `NewStore(tx)` rollback pattern.
- `scripts/test-api.sh` runs the disposable-PostgreSQL harness, so every Go DB test run applies 000007.
- The sqlc command `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 generate|diff`.
- `scripts/backup-postgres.ps1` takes the operator backup (`pg_dump -Fc`). `-Destination` is mandatory; the script throws if the folder is missing or inside the repo.
- `apps/api/internal/backup/backup_test.go:82` (`TestParseUsesSQLiteASCIIOnlyTypeUniqueness`) tests a backup-format rule, not the importer. It stays.

## Live-database safety

These rules hold during implementation, not only after merge, because any Compose `up` from this checkout applies whatever migrations are in the working tree to the live database.

1. Backup precondition (plan step 0, before `000007_*` is written). From the repo root in PowerShell: `& .\scripts\backup-postgres.ps1 -Destination <existing folder outside the repo>`. Confirm the output `Backup copied and verified: <path>` and a new `<timestamp> OK <name> <sha256>` line in `data/backups/backup.log`. With 000006's down broken, this dump is the only full rollback.
2. Until that `OK` line exists, nobody runs `start.cmd`, `npm start` or any `docker compose ... up` from this checkout.
3. The AC-8 rehearsal runs only against its own throwaway container. Its `-database` URL names that container. It never targets `daybook-self-db-1`, the Compose `db` service or the `daybook-self_daybook-postgres` volume, and it always uses `down 1`, never a bare `down` (which runs every down migration and drops all content tables).

## Behavior

Operator upgrade flow:
1. The backup precondition above is met.
2. The operator runs `start.cmd`. The Compose migrate container (`migrate/migrate:v4.20.1 up`) applies `000007_drop_clerk_user_id.up.sql`, and `schema_migrations.version` becomes 7.
3. The API starts. Sign-in, the journal, thoughts, wishlist, settings, search, memories and JSON backup/restore behave as before. AC-17 checks this on the live database.

Developer flow:
1. `bash scripts/test-api.sh` creates one database (`daybook_test`), migrates it to version 7, runs `go vet ./...` and every Go test, and passes with 0 skipped.
2. `sqlc diff` exits 0.
3. `npm test` runs `test/workflows.test.js` and the web unit tests.

Edge cases:
- Empty or fresh database: migrations 000001-000007 run in order, so 000007 drops a column on an empty table.
- Existing rows: `DROP COLUMN` cannot fail on row data, and the live database's values are all NULL, so no data is lost.
- Duplicates: after the down migration every row has a NULL `clerk_user_id`. UNIQUE allows any number of NULLs, and the CHECK passes on NULL. Test users with a NULL email do not collide on `users_local_email`, which is partial on `email IS NOT NULL`.
- Long text, dates and time zones: no text or date fields change. The helper writes `created_at` as `time.Now().UTC()`, the same as `ResolveUser` did.
- Deleted items and account deletion: the `ON DELETE CASCADE` foreign keys do not change. Tests that clean up with `DELETE FROM users WHERE id = $1` / `= ANY($1)` keep working.
- Concurrent tabs or first requests: ResolveUser's single-row-under-concurrency guarantee goes away because nothing creates users from an external ID any more. Registration already relies on `users_local_email`. `TestConcurrentDailySavesCreateOneRow` and the similar tests keep testing content concurrency.
- Rolling back the code: once the live database is at version 7, checking out or reverting to older code makes Compose's `migrate up` fail with no migration file for version 7, and `api` never starts. To roll back, first, from this change's checkout, take a fresh backup and run `migrate down 1` against the live database (hand-off command), or restore the pre-000007 dump into a fresh `daybook-postgres` volume; only then check out the older code. `down 1` brings the column back all NULL, which is lossless because every live value is already NULL, and it keeps content written since the upgrade, which the dump restore does not.
- Restoring an old dump: restored into an empty database (for example a fresh `daybook-postgres` volume or the README's disposable check container), a pre-000007 `pg_dump -Fc` comes back at version 6 with the column, and the next `start.cmd` migrates it to 7. A plain `pg_restore --exit-on-error` into the existing version-7 database collides on existing objects and stops.
- JSON backup restore: format v4 has no user identity, so restore is unaffected.
- Ad-hoc SQL that names `users.clerk_user_id` fails after 000007. The repo has none outside the deleted files.

## Data model

`apps/api/db/migrations/000007_drop_clerk_user_id.up.sql`:
```sql
ALTER TABLE users DROP COLUMN clerk_user_id;
```
This also drops `users_clerk_user_id_key` (UNIQUE) and `users_clerk_user_id_check`.

`apps/api/db/migrations/000007_drop_clerk_user_id.down.sql`:
```sql
ALTER TABLE users ADD COLUMN clerk_user_id text UNIQUE CHECK (btrim(clerk_user_id) <> '');
```
The column comes back nullable, as it was after 000006, and Postgres gives the constraints the same default names. The column becomes the last column instead of the second, which does not matter.

`users` after 000007: `id bigint identity PK`, `created_at timestamptz NOT NULL`, `email text`, `display_name text`, `password_hash text`, `email_verified_at timestamptz`, and the partial unique index `users_local_email ON lower(email) WHERE email IS NOT NULL`. `sessions`, `account_tokens` and every content table are unchanged.

Tenant scoping is unchanged: every content row is keyed by `user_id` → `users.id`.

Backup/restore format: no change. Customer JSON backups stay at schema version 4 and carry no user identity.

After regeneration:
- `gen/users.sql.go` is deleted.
- `gen/models.go` `User` becomes `{ID, CreatedAt, Email, DisplayName, PasswordHash, EmailVerifiedAt}` (sqlc nullable types). `Session` and `AccountToken` structs appear as the 000006 catch-up. No hand edits.

## API contract

No route, request JSON, response JSON, status code or error body changes. `GET /api/auth/me` and `GET /api/account` never exposed a Clerk ID and keep their shapes. The error envelope `{"error":{"code","message"}}`, the origin rule and cookie sessions are untouched. No route reads `users.clerk_user_id`.

## UI

No screens change. `apps/web` has no Clerk code (`git grep -i clerk apps/web` is empty). Loading, empty and error states, labels, focus and keyboard behavior are untouched.

## Security and privacy

- Tenant isolation: unchanged. All queries keep filtering by the session's internal `users.id`.
- Removing `ResolveUser` deletes an unused code path that created users with settings from an unauthenticated external ID. Registration (`auth/routes.go`) becomes the only way users are created.
- Auth and origin rules: unchanged. The test helper creates users with a NULL email and NULL `email_verified_at`. The session query (`auth/auth.go:94`) rejects such users, so the helper cannot be used to authenticate over HTTP. It is test-only (`_test.go`).
- What could leak: nothing new. Pre-000007 dumps (in `data/backups/` and the off-drive destination) hold an all-NULL `clerk_user_id` column. The remaining copies of historical Clerk user IDs are the untouched, git-ignored `data/*.db` SQLite archives and `data/daybook-local-migration-20260926.json`. No `daybook-local` volume exists on this Docker engine (see Open questions).

## Acceptance criteria

Layer `go` = `bash scripts/test-api.sh` or the sqlc docker command. `web-unit` = root `npm test`. `repo` = the exact `git grep`/`test` command given, run once in verification; every `git grep` uses `--untracked` because the change is left uncommitted. `review` = checked by reading the diff. `manual` = a one-off command whose output is pasted into the PR description.

- AC-1 (go): `bash scripts/test-api.sh` exits 0 and prints `go tests: N passed, 0 skipped (exit 0)` with N = N_before − P_migration − P_resolve (recorded in verification step 0). Its output has `ok` lines for `daybook/api/internal/auth` and `daybook/api/internal/httpapi`, so `TestLocalAccountFlow` (registration and sign-in) and the httpapi route tests pass on the version-7 schema.
- AC-2 (go): the output of `bash scripts/test-api.sh` has no `ok` or `FAIL` line for `daybook/api/internal/migration` or `daybook/api/cmd/import-daybook`.
- AC-3 (go): `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff` exits 0.
- AC-4 (repo): after AC-3, `test ! -e apps/api/internal/postgres/gen/users.sql.go` exits 0 and `git grep --untracked -n ClerkUserID apps/api` returns nothing.
- AC-5 (go): `TestSettingsAreTenantScoped` creates both users with `newTestUser`, and passes asserting Bob's settings equal `Settings{AppearanceMode: "system", AccentColor: "green"}`. This proves the helper creates the `app_settings` row.
- AC-6 (repo + go): `git grep --untracked -h -o '^func Test[A-Za-z0-9_]*' -- apps/api/internal/postgres | sort` prints exactly these 15 names, and AC-1 passes (so all of them pass): `TestBackupRestoreIsTenantScopedAndRemapsTypeIDs`, `TestBackupRestoreRollsBackOnSQLFailure`, `TestConcurrentDailySavesCreateOneRow`, `TestConcurrentRestoresCommitOneWholeDocument`, `TestConcurrentThoughtTypeCreationKeepsOneASCIIKey`, `TestConcurrentWishlistUpdateDeleteStaysTenantScoped`, `TestDashboardAggregatesTenantData`, `TestGlobalSearchIsLiteralGroupedCappedAndTenantScoped`, `TestJournalEntriesAreTenantScopedAndDerived`, `TestMemoriesPaginateByTenantAndTimeZone`, `TestSettingsAreTenantScoped`, `TestThoughtSearchUsesStableUpdatedOrder`, `TestThoughtsAreTenantScopedOrderedAndLiteral`, `TestWishlistIsTenantScopedOrderedAndStateful`, `TestWishlistUpdatesPreserveCreationAndCanonicalizeTerminalTimes`.
- AC-7 (repo): `git grep --untracked -n -e ResolveUser -e testClerkID -e GetUserByClerkID -e clerk_user_id -- apps/api` matches only `db/migrations/000001_*`, `000006_*` and `000007_*`.
- AC-8 (manual): the "Migration rehearsal" in Verification runs on a restored copy of the step-0 dump and prints the expected rows listed there: up to `7|f` with no `clerk_user_id` column and unchanged counts, `down 1` to `6|f` with the nullable column and both constraints, and `up` again to `7|f` with unchanged counts.
- AC-9 (repo): `test ! -e apps/api/internal/migration && test ! -e apps/api/cmd/import-daybook && test ! -e scripts/export-sqlite-migration.mjs && test ! -e test/migration.test.js` exits 0.
- AC-10 (web-unit): `npm test` exits 0, and the root script is exactly `node --test test/workflows.test.js && npm --prefix apps/web test`.
- AC-11 (repo): `package.json` has no `dependencies` key, `git grep --untracked -n -e better-sqlite3 -e node-addon-api -- package.json package-lock.json` returns nothing, and `npm ci` at the root exits 0.
- AC-12 (repo): `git grep --untracked -n -e daybook_migration_test -e DAYBOOK_MIGRATION_TEST_DATABASE_URL` returns nothing outside `docs/superpowers/` and `docs/SAAS_MIGRATION_PLAN.md`.
- AC-13 (repo): `git grep --untracked -n -i -e clerk_user_id -e export-sqlite -e import-daybook -e TestImport -e better-sqlite3 -e "Clerk is no longer" -e "retained SQLite" -e "retained for rollback" -e "disposable databases" -- docs/CODEBASE.md README.md .claude/workflows scripts/test-api.sh` returns nothing.
- AC-14 (repo): `.claude/workflows/daybook-verify.js` contains no `Known pre-existing failures` text, `.claude/workflows/daybook-bugfix.js` contains no `test/migration.test.js`, and `node --test test/workflows.test.js` still passes, which covers the helper-identity check.
- AC-15 (repo): `git diff --stat main -- apps/api/internal/httpapi apps/api/internal/auth apps/api/internal/backup apps/web ':!*_test.go'` and `git status --short -- apps/api/internal/httpapi apps/api/internal/auth apps/api/internal/backup apps/web ':!*_test.go'` both print nothing, so there is no API, auth, backup-format or UI change. Test-only changes are allowed: review added a registration-defaults assertion to `auth/integration_test.go`, because deleting the ResolveUser tests removed the only check that a new account gets its `app_settings` row.
- AC-16 (review): in `backup_test.go`, `journal_test.go`, `read_models_test.go`, `store_test.go`, `thoughts_test.go` and `wishlist_test.go`, the diff is limited to: each `ResolveUser(ctx, testClerkID(t), ...)` call replaced by `newTestUser(t, tx)` or `newTestUser(t, pool)` and its following `if err != nil { t.Fatal(err) }` removed; `journal_test.go:74` dropping `clerkID := testClerkID(t)`; in `store_test.go`, deleting the two ResolveUser tests and `testClerkID`, adding `newTestUser`, and the import changes (drop `fmt`/`sync`, add `daybook/api/internal/postgres/gen`); and any import that becomes unused. No assertion changes.
- AC-17 (manual, operator, after the backup and `start.cmd`): `docker exec daybook-self-db-1 psql -U daybook -d daybook -At -c "<query>"` returns `7|f` for `SELECT version, dirty FROM schema_migrations`, `1|364|3|14|3` for the counts query in the rehearsal (or the step-0 dump's counts if content was added since 2026-10-23), and nothing for the column query; the owner signs in and sees the journal. Read-only queries only.

## Alternatives considered

- data-first: added a permanent `down 1` + `up` step to `scripts/test-api.sh`, unique-email test users with placeholder hashes, and explicit constraint names. It lost because it makes every run slower and adds a reversibility rule for every future migration. The email helper can collide on `users_local_email`, and the explicit names do nothing.
- user-first: has the same core, but keeps a duplicate defaults test and writes the one-time "back up before 000007" step into README/CODEBASE.md. It lost because the docs describe the current state, so that step belongs in the plan's step 0 and the PR hand-off.
- Keeping `clerk_user_id` and only regenerating sqlc: it leaves a dead column and a documented exception, and does not do what was asked.

## Open questions

Decided 2026-10-23: the owner approved every default below.

- Should the redirect-only `account/manage/[[...manage]]` route be deleted? Default: no, it stays (non-goal, possible follow-up).
- Should `docs/CODEBASE.md:3` ("former Clerk and SQLite migration work") be reworded? Default: keep it as is. It still accurately describes the historical docs.
- Keep or delete the root `package-lock.json` once it has no dependencies? Default: keep it, regenerated by `npm install` with no hand edits, so root `npm ci` stays valid.
- Should `newTestUser` set an email? Default: no. A NULL email cannot collide with `users_local_email`.
- Should the regenerated `Session`/`AccountToken` structs be accepted even though no code uses them? Default: yes. sqlc emits every table, and anything else would leave `sqlc diff` dirty.
- Was the `daybook-local` volume deleted on purpose? `docker volume ls` shows none on this engine. Default: the docs stop asserting it exists and say "where one still exists"; `start.cmd` keeps stopping `daybook-local` containers (out of scope).
- Should the code-rollback steps go into README? Default: no, PR hand-off only, like the backup step, because the docs describe the current state.

## Verification and documentation

Order matters. Step 0 comes before any file change. Write 000007 and delete `users.sql` before `sqlc generate`, otherwise `models.go` keeps `ClerkUserID`.

Test helper in `apps/api/internal/postgres/store_test.go`. It replaces `testClerkID` and drops the now-unused `fmt`/`sync` imports.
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

Commands, from the repo root in Git Bash:
0. Before any change: meet the backup precondition (Live-database safety, rule 1). Then record, for the PR description, the `go tests: N passed` count of `bash scripts/test-api.sh` (N_before; it exits non-zero today because of the `TestImport*` failures), of `PKG=./internal/migration/... bash scripts/test-api.sh` (P_migration) and of `PKG=./internal/postgres/... bash scripts/test-api.sh -run ResolveUser` (P_resolve).
1. `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 generate`, then the same command with `diff` (AC-3, AC-4).
2. Run `go mod tidy` in `apps/api` through the Go image. Expect no change to `go.mod`/`go.sum`.
3. `bash scripts/test-api.sh` (AC-1, AC-2, AC-5, AC-6).
4. `npm install` at the root to regenerate `package-lock.json`, then `npm ci`, then `npm test` (AC-10, AC-11, AC-14).
5. Run the migration rehearsal below (AC-8) and paste its output into the PR description.
6. Run the `git grep`/`test` checks for AC-4, AC-6, AC-7, AC-9, AC-12, AC-13 and AC-15, and review the diff for AC-16.
7. Do not use gofmt as a gate, because the Windows CRLF checkout fails it.

Migration rehearsal (AC-8). Throwaway container on an internal network with tmpfs storage, in the style of `scripts/test-api.sh`; `dump` is the step-0 file (forward-slash Windows path):
```bash
export MSYS_NO_PATHCONV=1
dump='C:/path/to/daybook-<timestamp>.dump'; n=daybook-ac8
docker network create --internal $n
docker run -d --name $n-db --network $n --tmpfs /var/lib/postgresql -e POSTGRES_USER=daybook -e POSTGRES_PASSWORD=ac8 -e POSTGRES_DB=daybook postgres:18.6-alpine3.24
until docker exec $n-db pg_isready -h 127.0.0.1 -U daybook -d daybook >/dev/null 2>&1; do sleep 1; done
docker cp "$dump" $n-db:/tmp/daybook.dump
docker exec $n-db pg_restore -U daybook -d daybook --exit-on-error --no-owner --no-acl /tmp/daybook.dump
m() { docker run --rm --network $n -v "$(pwd -W)/apps/api/db/migrations:/migrations:ro" migrate/migrate:v4.20.1 -path=/migrations -database "postgres://daybook:ac8@$n-db:5432/daybook?sslmode=disable" "$@"; }
q() { docker exec $n-db psql -U daybook -d daybook -At -c "$1"; }
V='SELECT version, dirty FROM schema_migrations'
C='SELECT (SELECT count(*) FROM users),(SELECT count(*) FROM daily_entries),(SELECT count(*) FROM thoughts),(SELECT count(*) FROM wishlist_items),(SELECT count(*) FROM thought_types)'
K="SELECT is_nullable FROM information_schema.columns WHERE table_name='users' AND column_name='clerk_user_id'"
X="SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='users'::regclass AND conname LIKE 'users_clerk%' ORDER BY conname"
q "$V"; q "$C"                    # 6|f ; 1|364|3|14|3
m up; q "$V"; q "$C"; q "$K"; q "$X"   # 7|f ; same counts ; (nothing) ; (nothing)
m down 1; q "$V"; q "$K"; q "$X"     # 6|f ; YES ; users_clerk_user_id_check|CHECK ((btrim(clerk_user_id) <> ''::text)) and users_clerk_user_id_key|UNIQUE (clerk_user_id)
m up; q "$V"; q "$C"; q "$K"         # 7|f ; same counts ; (nothing)
docker rm -f $n-db; docker network rm $n
```
The counts are the step-0 dump's; they are `1|364|3|14|3` if no content was added since 2026-10-23. The same `$V`, `$C` and `$K` queries serve AC-17 on the live database.

`scripts/test-api.sh` changes:
- Delete `:33`.
- Replace the `:36-39` loop with one `migrate up` against `$(url daybook_test)`.
- Drop the `-e DAYBOOK_MIGRATION_TEST_DATABASE_URL=...` from `:48`.
- Reword to the singular: `:2` "against disposable databases" → "against a disposable database"; `:3` "The databases live" → "The database lives"; `:63` "with databases provided" → "with a database provided"; `:65` "although test databases were provided" → "although a test database was provided".

`docs/CODEBASE.md` facts that change:
- `:19`: users are local accounts only. Migration 000006 added the account columns and tables, and `000007_drop_clerk_user_id` dropped the old `clerk_user_id` column. Registration creates the `app_settings` row. Remove both "prior migration artifacts" / "prior Clerk users" sentences.
- `:31`: remove the `apps/api/internal/migration/` and `scripts/export-sqlite-migration.mjs` sentences. Replace the old-data sentence with "Old data is kept as read-only archives under ignored `data/` (and in the separate `daybook-local` volume where one still exists); the app does not use them."
- `:37`:
  - Drop the root `npm install` step.
  - Root tests cover the `.claude/workflows/` scripts and the web unit tests.
  - `scripts/test-api.sh` creates one database, migrated with Compose's migrate image, for `DAYBOOK_TEST_DATABASE_URL`.
  - Delete the "six `internal/migration` `TestImport*` tests currently fail" sentence.
- `:3`, `:9` and `:15` stay.

`README.md` changes:
- `:3`: delete "Clerk is no longer needed."
- `:24`: delete "Existing Clerk accounts and imported journal data are not linked to new accounts, as requested." Keep the volume/`data/` note and "New accounts begin with an empty journal."
- `:38`: replace the second sentence with "The ignored `data/` files (and a separate `daybook-local` volume, where one still exists) are kept as read-only archives; the app does not use them."
- `:111`: delete the root `npm install` line.
- `:117`: "`npm test` runs the workflow script tests and the Next.js unit tests."
- `:119`: delete the exporter sentences. Keep the sentence about the historical plans in `docs/superpowers/` and `docs/SAAS_MIGRATION_PLAN.md`.

Workflow strings (prompt text, outside the helper blocks that `test/workflows.test.js` compares):
- In `daybook-verify.js:56`, change "against disposable databases" to "against a disposable database".
- In `daybook-verify.js:106`, delete the whole "Known pre-existing failures: ..." sentence.
- In `daybook-bugfix.js:79`, delete "   Root exporter tests: node --test test/migration.test.js".

Operator hand-off, in the PR description (in addition to plan step 0, not instead of it):
- Backup: `& .\scripts\backup-postgres.ps1 -Destination <existing folder outside the repo>` before the first `start.cmd` on this change, confirmed by the `OK <name> <sha256>` line in `data/backups/backup.log`. Compose applies 000007 at startup. Then run the AC-17 checks.
- Rollback: do not just check out older code; its `migrate up` fails at version 7 and the app stays down. From this change's checkout, take a fresh backup, then `docker compose -p daybook-self -f deploy/compose.yaml run --rm migrate -path=/migrations -database "postgres://daybook:<POSTGRES_PASSWORD>@db:5432/daybook?sslmode=disable" down 1` (exactly `down 1`), and only then check out the older code. Alternative: restore the pre-000007 dump into a fresh `daybook-postgres` volume (loses content written since the upgrade).
- Archives: the PR records the archive-versus-live count check from the non-goals (336/3/14/3 under user 1 against 364/3/14/3 live) and names the last commit that still contains `scripts/export-sqlite-migration.mjs`, `apps/api/internal/migration/` and `apps/api/cmd/import-daybook/` (the parent of the deletion commit; `016bb9e` at spec time), so the tooling can be recovered from git if ever needed.
