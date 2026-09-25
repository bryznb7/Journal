# Daybook

Daybook is a small journal app with Clerk authentication and per-user data isolation.
The Node/SQLite reference app supports Google OAuth and email verification codes through Clerk's hosted Account Portal. The separate migration stack uses Daybook-hosted Clerk components, described below.

## Local setup

1. Create a Clerk development application.
2. In Clerk, enable Google and email verification code sign-in. Disable passwords, SMS, and Organizations.
3. Enable Account Portal. In Clerk Dashboard → Account Portal → Redirects, set the local fallback redirect to `http://127.0.0.1:4317`. Copy the Account Portal `/sign-in` URL into `CLERK_SIGN_IN_URL` and its `/user` URL into `CLERK_USER_PROFILE_URL`.
4. In Clerk Dashboard → API keys → Allowed origins (the trusted-origin setting), add exactly `http://127.0.0.1:4317`. Copy `.env.example` to `.env`, then replace every example value with the matching Clerk API Keys and Account Portal values. Keep `DAYBOOK_ORIGIN=http://127.0.0.1:4317`.
5. If `data/journal.db` already contains data, create the corresponding owner in Clerk, copy its `user_...` ID, and set `DAYBOOK_LEGACY_CLERK_USER_ID` before the first version-4 startup. Omit that variable only for a new or genuinely empty database.
6. Install, test, and start:

   ```powershell
   npm install
   npm test
   npm start
   ```

Open <http://127.0.0.1:4317> after the server starts.

Never deploy a Clerk development instance or commit `.env`. The `.env` file is ignored by Git; `.env.example` is intentionally tracked.

## Clerk production setup for the Node/SQLite reference app

Use a separate Clerk production instance before exposing Daybook to customers. Repeat the same provider choices (Google and email verification code; no passwords, SMS, or Organizations). In Clerk Dashboard → API keys → Allowed origins, replace the local entry with the exact HTTPS `DAYBOOK_ORIGIN` (scheme, host, and any port; no path). In Clerk Dashboard → Account Portal → Redirects, set the production fallback redirect URLs to that same exact origin. Set `CLERK_SIGN_IN_URL` to the production Account Portal `/sign-in` URL and `CLERK_USER_PROFILE_URL` to its `/user` URL. Keep the publishable key in browser configuration only; keep the secret key server-side.

Do not copy development credentials into production, commit either `.env`, or deploy without persistent database storage and a tested backup policy. The version-3-to-version-4 migration is one-way: take a database backup, set `DAYBOOK_LEGACY_CLERK_USER_ID` for a populated database, and start once with the matching Clerk user before removing the migration variable.

## Manual Clerk smoke test

The live check requires a Clerk development instance and test credentials; it is pending until those are supplied. When available, verify:

1. Signed-out `http://127.0.0.1:4317` redirects to Account Portal.
2. Email-code sign-in returns to the original Daybook hash route.
3. A saved journal draft survives a refresh while authenticated.
4. Signing out leaves protected APIs returning `401`.
5. Google sign-in with the same verified email links to the same Daybook account.
6. A pending edit survives session expiry, reauthentication, and the save retry.
7. Account opens Clerk's hosted profile page.
8. A second Clerk user sees an empty private account and cannot retrieve guessed thought or wishlist IDs from the first user.

The Node reference checks remain `npm test` plus `git diff --check`. The migration stack adds the web, Go, and optional browser gates below.

## Migration stack development and Phase 5 browser checks

The additive migration stack runs separately from the Node reference app. Its Next.js root redirects to the authenticated dashboard and implements Dashboard, Journal, Memories, Thoughts, Wishlist, Settings, Account, and global search. Sign-in, sign-up, and account management use Clerk components at Daybook's own `/sign-in`, `/sign-up`, and `/account/manage` routes. The unchanged browser is served at `/legacy/` as the visual and rollback reference. Go and PostgreSQL own every product API; Clerk supplies frontend identity, while Go alone authorizes same-origin `/api/*` requests.

Prerequisites: Go 1.27.1+ and Docker Desktop with Compose. Copy `deploy/.env.example` to the ignored `deploy/.env`, replace every Clerk placeholder with development credentials, configure Clerk for the exact origin `http://127.0.0.1:4318`, and keep `DAYBOOK_ORIGIN` set to that value. For this local stack, keep `CLERK_SIGN_IN_URL=http://127.0.0.1:4318/sign-in` and `CLERK_USER_PROFILE_URL=http://127.0.0.1:4318/account/manage`. On a later public HTTPS deployment, change both URLs and `DAYBOOK_ORIGIN` to that same public origin. The separate Node/SQLite `.env` continues using the hosted Account Portal URLs. Then start the isolated stack:

```powershell
docker compose --env-file deploy/.env -f deploy/compose.yaml up --build -d
docker compose --env-file deploy/.env -f deploy/compose.yaml ps
```

Open <http://127.0.0.1:4318> for the Next.js app and <http://127.0.0.1:4318/legacy/> for the unchanged browser backed entirely by the Go/PostgreSQL API. Sign out and open a deep link in each browser to confirm that `/sign-in` stays on Daybook and returns to that page after authentication; open `/account/manage` to check profile and security controls.

Stop it without removing PostgreSQL data:

```powershell
docker compose --env-file deploy/.env -f deploy/compose.yaml down
```

To deliberately delete only the migration stack's PostgreSQL volume and rebuild from an empty database:

```powershell
docker compose --env-file deploy/.env -f deploy/compose.yaml down -v
```

Regenerate sqlc output after changing migrations or queries:

```powershell
docker compose --env-file deploy/.env.example -f deploy/compose.yaml --profile tools run --rm sqlc
```

Validate the new projects independently:

```powershell
go -C apps/api test ./...
npm --prefix apps/web test
npm --prefix apps/web run build
docker compose --env-file deploy/.env.example -f deploy/compose.yaml config
```

The optional Playwright browser suite restores `apps/web/e2e/fixtures/daybook-backup.json` into the signed-in account before each check. Use only a disposable local Clerk account and database. The fixture contains synthetic writing and schema-required local numeric record references, never a Clerk ID or private user content. Save a signed-in Playwright Chromium storage state in a Git-ignored file, such as `apps/web/.auth/test-user.json`; never commit that state or browser output. The suite uses Chromium at desktop 1440×1000 and mobile 390×844, checks same-origin signed-out deep links and sign-up, captures Next.js and `/legacy/` route comparisons under ignored `apps/web/test-results/`, and retains failed traces there.

```powershell
$env:DAYBOOK_E2E_BASE_URL='http://127.0.0.1:4318'
$env:DAYBOOK_E2E_STORAGE_STATE=(Resolve-Path 'apps/web/.auth/test-user.json').Path
$env:DAYBOOK_E2E_ALLOW_RESTORE='1'
npm --prefix apps/web run test:e2e
```

The browser command aborts before restore unless `DAYBOOK_E2E_ALLOW_RESTORE=1` and the base URL is loopback. It also rejects absent, invalid, or non-ignored state files without printing their paths or contents. Local browser, two-user Clerk, PostgreSQL, and migration-rehearsal results are recorded in `docs/superpowers/reports/2026-09-24-saas-migration-phase-6-readiness.md`; public-route verification and production cutover gates remain open.

The Node/SQLite app remains available through `npm start` on <http://127.0.0.1:4317> as the rollback/reference runtime. It continues to use `data/journal.db`; the two stacks do not share product data.

### Phase 3 acceptance gate

Before review, use two Clerk development users at <http://127.0.0.1:4318/legacy/> and verify:

1. Sign-in returns to the preserved hash route without a handshake loop.
2. Daily autosave, blank-entry exclusion, month markers, and streak survive reload.
3. Thought types and thoughts can be created, renamed, searched, edited, and deleted.
4. Wishlist create, retick, drop, filters, and delete work.
5. Dashboard, literal global search, and Memories pagination/time-zone dates match the Node reference.
6. Export downloads schema-version-4 JSON; an invalid restore changes nothing; a valid restore replaces only the signed-in user's data.
7. Switching to user 2 reveals no user 1 data, and switching back preserves user 1 data.
8. Signed-out product API requests return `401`.

Inspect any Clerk handshake for loops or dropped cookies/headers. Clerk's Go SDK validates the session token but does not expose the Node adapter's handshake response headers; do not recreate Clerk's private handshake protocol. If the live flow fails, keep production routing on Node and open a focused compatibility follow-up.

## Migration Phase 4 operator runbook

Phase 4 copies the complete schema-version-5 SQLite database into a separately migrated, empty PostgreSQL database. It does not dual-write, merge, overwrite existing PostgreSQL rows, or reverse-synchronize changes. Stop writes before exporting, or export from a copied production-like SQLite database whose contents will not change during the rehearsal.

Keep every migration artifact under the ignored `data/` directory. The JSON artifact contains all private journal content and Clerk user IDs; protect it like the source database and delete it through the normal secure operator process after the migration and rollback window. Neither command prints row content, credentials, or a database URL. The exporter prints only the output path and table counts, while the importer prints elapsed milliseconds plus per-user/per-table counts and SHA-256 hashes. Never commit a database, migration JSON, `.env`, or command output containing real identifiers.

The exporter refuses a source that is not SQLite schema version 5, fails integrity or foreign-key checks, or would overwrite an existing output. The importer validates the complete version-1 artifact before opening one transaction, then requires a clean migration-version-5 target with all six application tables empty. It locks the tables in a fixed order, preserves IDs, ownership, nulls, content, dates, and timestamps, verifies canonical readback counts and hashes plus tenant isolation, resets identity sequences, and commits once. A failed row import rolls back all rows. PostgreSQL sequence changes are nontransactional, but retrying against the still-empty target resets every sequence from the imported maxima. There is no force or merge mode.

Rollback means retaining and restarting the unchanged SQLite database with the Node application. It is not reverse synchronization from PostgreSQL. Do not accept PostgreSQL writes if the run may still be rolled back without an explicit plan to export those writes.

### Normal migration commands

With writes stopped and the destination migrated but still empty:

```powershell
node scripts/export-sqlite-migration.mjs data/journal.db data/daybook-migration.json
$env:DATABASE_URL='postgres://daybook:daybook-local@127.0.0.1:5432/daybook?sslmode=disable'
try {
  go -C apps/api run ./cmd/import-daybook --input ../../data/daybook-migration.json
} finally {
  Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
}
```

The example URL is local-only. For a real destination, use a masked prompt so the URL is not stored in shell history, and clear it after the importer exits:

```powershell
$secureDatabaseUrl = Read-Host 'DATABASE_URL' -AsSecureString
try {
  $env:DATABASE_URL = [System.Net.NetworkCredential]::new('', $secureDatabaseUrl).Password
  go -C apps/api run ./cmd/import-daybook --input ../../data/daybook-migration.json
} finally {
  Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
  $secureDatabaseUrl.Dispose()
  $secureDatabaseUrl = $null
}
```

Do not put the URL in Git. If `data/daybook-migration.json` already exists, choose a new ignored filename or remove it only after verifying it is no longer needed.

### Disposable rehearsals

Export once from the authorized copied production-like SQLite database, then import the same artifact into two independently fresh projects. Rehearsal 1:

```powershell
docker compose -p daybook-phase4-rehearsal-1 --env-file deploy/.env.example -f deploy/compose.yaml up -d --wait db
docker compose -p daybook-phase4-rehearsal-1 --env-file deploy/.env.example -f deploy/compose.yaml run --rm --no-deps migrate
docker run --rm --network daybook-phase4-rehearsal-1_default -v "${PWD}:/src" -w /src/apps/api -e DATABASE_URL=postgres://daybook:daybook-local@db:5432/daybook?sslmode=disable golang:1.27.1-alpine go run ./cmd/import-daybook --input /src/data/daybook-migration.json
```

Before cleanup, verify the project name is exactly `daybook-phase4-rehearsal-1`, save the import output and exit status in the protected operator record, then run only:

```powershell
docker compose -p daybook-phase4-rehearsal-1 --env-file deploy/.env.example -f deploy/compose.yaml down -v
```

Rehearsal 2 must start from a separate empty database:

```powershell
docker compose -p daybook-phase4-rehearsal-2 --env-file deploy/.env.example -f deploy/compose.yaml up -d --wait db
docker compose -p daybook-phase4-rehearsal-2 --env-file deploy/.env.example -f deploy/compose.yaml run --rm --no-deps migrate
docker run --rm --network daybook-phase4-rehearsal-2_default -v "${PWD}:/src" -w /src/apps/api -e DATABASE_URL=postgres://daybook:daybook-local@db:5432/daybook?sslmode=disable golang:1.27.1-alpine go run ./cmd/import-daybook --input /src/data/daybook-migration.json
```

Before cleanup, verify the project name is exactly `daybook-phase4-rehearsal-2`, save the import output and exit status in the protected operator record, then run only:

```powershell
docker compose -p daybook-phase4-rehearsal-2 --env-file deploy/.env.example -f deploy/compose.yaml down -v
```

Never use the live `daybook-migration` Compose project for rehearsal cleanup. For each rehearsal, record start/end time or reported `elapsedMilliseconds`, exit status, exact equality of every displayed count and hash, confirmation that the target was independently empty, and the rollback action: discard rehearsal PostgreSQL and retain SQLite. Two independent rehearsals from a protected SQLite copy passed on September 24, 2026; see the [Phase 6 readiness report](docs/superpowers/reports/2026-09-24-saas-migration-phase-6-readiness.md). This is not a production cutover.

### Phase 4 verification gate

Run the locally available static checks:

```powershell
npm test
go -C apps/api test ./...
go -C apps/api build ./cmd/import-daybook
npm --prefix apps/web run build
docker compose --env-file deploy/.env.example -f deploy/compose.yaml config
docker run --rm -v "${PWD}/deploy:/etc/caddy:ro" caddy:2-alpine caddy validate --config /etc/caddy/Caddyfile
git diff --check
```

Then run the PostgreSQL suites only against dedicated disposable databases:

```powershell
docker compose -p daybook-phase4-test --env-file deploy/.env.example -f deploy/compose.yaml up -d --wait db
docker compose -p daybook-phase4-test --env-file deploy/.env.example -f deploy/compose.yaml run --rm --no-deps migrate
docker run --rm --network daybook-phase4-test_default -v "${PWD}/apps/api:/src" -w /src -e DAYBOOK_TEST_DATABASE_URL=postgres://daybook:daybook-local@db:5432/daybook?sslmode=disable golang:1.27.1-alpine go test ./...
```

Verify the project name is exactly `daybook-phase4-test`, then remove only that disposable database:

```powershell
docker compose -p daybook-phase4-test --env-file deploy/.env.example -f deploy/compose.yaml down -v
```

Start the importer-test target independently:

```powershell
docker compose -p daybook-phase4-import-test --env-file deploy/.env.example -f deploy/compose.yaml up -d --wait db
docker compose -p daybook-phase4-import-test --env-file deploy/.env.example -f deploy/compose.yaml run --rm --no-deps migrate
docker run --rm --network daybook-phase4-import-test_default -v "${PWD}/apps/api:/src" -w /src -e DAYBOOK_MIGRATION_TEST_DATABASE_URL=postgres://daybook:daybook-local@db:5432/daybook?sslmode=disable golang:1.27.1-alpine go test ./internal/migration -run TestImport -v
```

Verify the project name is exactly `daybook-phase4-import-test`, then remove only that disposable database:

```powershell
docker compose -p daybook-phase4-import-test --env-file deploy/.env.example -f deploy/compose.yaml down -v
```

Phase 4 is not complete until all static and PostgreSQL checks pass, the Phase 3 two-user live Clerk smoke test passes, and two clean rehearsals from one authorized copied production-like SQLite source produce exactly equal count/hash reports with recorded timings. An unavailable executable, credential, service, or source copy is an unpassed operator gate, not a passing result and not a code failure.
