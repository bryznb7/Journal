# Daybook Phase 6 Readiness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Produce real release evidence for the existing migration stack and identify any failed gate before writing the host-specific production cutover commands.

**Architecture:** Reuse the existing tests, guarded browser suite, SQLite exporter, PostgreSQL importer, and Phase 4 rehearsal commands. Keep every database, browser state, and operator report under ignored `data/` or `apps/web/.auth/`; change product code only to fix a demonstrated failure. Production deployment is a separate plan after the hosting target is selected.

**Tech Stack:** Node.js 22, npm, Docker Desktop, Go 1.27.1 container, PostgreSQL 18.6 container, Caddy 2 container, Playwright Chromium, PowerShell.

**Spec:** `docs/superpowers/specs/2026-09-24-saas-migration-phase-6-design.md`

## Global Constraints

- Use branch `codex/saas-migration-phase-6`, based on merged `main` commit `1c88e1e4b68a0bc4c31237055929fcc94ddf43b8`.
- The only rehearsal source is a protected SQLite online backup of the existing schema-version-5 database; never use a production PostgreSQL target for tests.
- The Playwright suite performs restore, so use only a disposable Clerk account and isolated local database; never point it at the real user's account or data.
- Keep the original SQLite database unchanged and available. Do not switch traffic, perform a live restore, open real-user PostgreSQL writes, or delete legacy runtime files during this readiness plan.
- For any code or configuration fix, read `docs/CODEBASE.md`, compare the final diff with it, update affected facts, and run `npm test`.
- A skipped integration test or unavailable external dependency is an unpassed gate.

## Review Focus

1. Source changes during backup: the online SQLite backup must pass schema, integrity, and foreign-key checks before export (Task 4).
2. A target already contains rows: the importer must reject it; every rehearsal starts a separately named empty Compose project (Task 4).
3. Two reports differ: compare all counts and hashes while excluding only elapsed time; stop on any difference (Task 4).
4. Browser state belongs to the real user: confirm the account is disposable before enabling the restore flag (Task 3).
5. PostgreSQL tests silently skip: run product and importer tests with their separate disposable database URLs and read skip output (Task 2).

---

### Task 1: Run the static release checks

**Files:** Existing `package.json`, `apps/web/package.json`, `apps/api/go.mod`, `deploy/compose.yaml`, and `deploy/Caddyfile`. Only ignored dependencies/cache are created.

**Interfaces:** Consumes the merged Phase 5 tree. Produces exit statuses for Node, web, Go unit/build, Compose, and Caddy checks.

- [ ] **Step 1: Install locked JavaScript dependencies into this worktree**

```powershell
New-Item -ItemType Directory -Path data -Force | Out-Null
$phase6NpmCache = (Join-Path (Get-Location) 'data\npm-cache')
npm ci --cache $phase6NpmCache
npm --prefix apps/web ci --cache $phase6NpmCache
```

Require both installs to exit 0. `data/` and both `node_modules/` paths are ignored.

- [ ] **Step 2: Run the Node and web gates**

```powershell
npm test
npm --prefix apps/web test
npm --prefix apps/web run build
git diff --check
```

Require zero failed tests, a successful production build, and no whitespace errors.

- [ ] **Step 3: Run Go and configuration checks with the existing Docker engine**

```powershell
$phase6Docker = 'C:\Users\rayk0\AppData\Local\Programs\DockerDesktop\resources\bin\docker.exe'
& $phase6Docker version --format '{{.Server.Version}}'
& $phase6Docker run --rm -v "${PWD}/apps/api:/src" -w /src golang:1.27.1-alpine go test ./...
& $phase6Docker run --rm -v "${PWD}/apps/api:/src" -w /src golang:1.27.1-alpine go build -o /tmp/import-daybook ./cmd/import-daybook
& $phase6Docker compose --env-file deploy/.env.example -f deploy/compose.yaml config
& $phase6Docker run --rm -v "${PWD}/deploy:/etc/caddy:ro" caddy:2-alpine caddy validate --config /etc/caddy/Caddyfile
```

Require all commands to exit 0. Go cases that report a missing database URL are recorded as skipped and remain open for Task 2.

### Task 2: Run dedicated PostgreSQL integration gates

**Files:** Existing `README.md:186`, `apps/api/internal/postgres/`, and `apps/api/internal/migration/`. Disposable Compose projects only.

**Interfaces:** Consumes Task 1's running Docker engine. Produces complete Go product and importer integration results against separate PostgreSQL databases.

- [ ] **Step 1: Create the disposable product-test database and run all Go tests**

```powershell
$phase6Docker = 'C:\Users\rayk0\AppData\Local\Programs\DockerDesktop\resources\bin\docker.exe'
& $phase6Docker compose -p daybook-phase6-product-test --env-file deploy/.env.example -f deploy/compose.yaml up -d --wait db
& $phase6Docker compose -p daybook-phase6-product-test --env-file deploy/.env.example -f deploy/compose.yaml run --rm --no-deps migrate
& $phase6Docker run --rm --network daybook-phase6-product-test_default -v "${PWD}/apps/api:/src" -w /src -e DAYBOOK_TEST_DATABASE_URL=postgres://daybook:daybook-local@db:5432/daybook?sslmode=disable golang:1.27.1-alpine go test ./...
```

Require migration and test exit 0. Confirm the PostgreSQL cases ran rather than skipped.

- [ ] **Step 2: Create an independent importer-test database and run importer tests**

```powershell
& $phase6Docker compose -p daybook-phase6-import-test --env-file deploy/.env.example -f deploy/compose.yaml up -d --wait db
& $phase6Docker compose -p daybook-phase6-import-test --env-file deploy/.env.example -f deploy/compose.yaml run --rm --no-deps migrate
& $phase6Docker run --rm --network daybook-phase6-import-test_default -v "${PWD}/apps/api:/src" -w /src -e DAYBOOK_MIGRATION_TEST_DATABASE_URL=postgres://daybook:daybook-local@db:5432/daybook?sslmode=disable golang:1.27.1-alpine go test ./internal/migration -run TestImport -v
```

Require importer tests to run and exit 0. Record exit status and non-sensitive failure details before removing either disposable project.

- [ ] **Step 3: Verify exact project names, then remove only these test volumes**

```powershell
& $phase6Docker compose ls
& $phase6Docker compose -p daybook-phase6-product-test --env-file deploy/.env.example -f deploy/compose.yaml down -v
& $phase6Docker compose -p daybook-phase6-import-test --env-file deploy/.env.example -f deploy/compose.yaml down -v
```

Do not use `down -v` on the default `daybook-migration` project or on either rehearsal project.

### Task 3: Run disposable Clerk and browser gates

**Files:** Existing `apps/web/playwright.config.ts`, `apps/web/e2e/`, `README.md:46`, and ignored `apps/web/.auth/` and `apps/web/test-results/`.

**Interfaces:** Consumes Tasks 1–2 and an ignored development `deploy/.env` with `pk_test_` and loopback `DAYBOOK_ORIGIN`. Produces desktop/mobile browser, visual review, and two-user Clerk smoke results.

- [ ] **Step 1: Launch an isolated loopback stack with development Clerk credentials**

```powershell
$phase6Docker = 'C:\Users\rayk0\AppData\Local\Programs\DockerDesktop\resources\bin\docker.exe'
$phase6DevEnv = Read-Host 'Absolute path to the existing ignored development deploy/.env'
$phase6Config = Get-Content -LiteralPath $phase6DevEnv
if (@($phase6Config | Select-String '^CLERK_PUBLISHABLE_KEY=pk_test_').Count -ne 1 -or @($phase6Config | Select-String '^DAYBOOK_ORIGIN=http://127\.0\.0\.1:4318$').Count -ne 1) { throw 'Expected development Clerk key and exact loopback origin.' }
& $phase6Docker compose -p daybook-phase6-browser --env-file $phase6DevEnv -f deploy/compose.yaml up --build -d
& $phase6Docker compose -p daybook-phase6-browser --env-file $phase6DevEnv -f deploy/compose.yaml ps
(Invoke-WebRequest -Uri 'http://127.0.0.1:4318/api/health').Content
```

Before launch, confirm the file uses a `pk_test_` publishable key and `DAYBOOK_ORIGIN=http://127.0.0.1:4318` without displaying secret values. Require proxy and API health at `http://127.0.0.1:4318/api/health`.

- [ ] **Step 2: Obtain a disposable signed-in Chromium state**

```powershell
New-Item -ItemType Directory -Path apps/web/.auth -Force | Out-Null
& .\apps\web\node_modules\.bin\playwright.cmd install chromium
& .\apps\web\node_modules\.bin\playwright.cmd codegen --save-storage=apps/web/.auth/phase6-test-user.json http://127.0.0.1:4318
```

Sign in to a disposable development Clerk account, close codegen to save state, and confirm `git check-ignore -q apps/web/.auth/phase6-test-user.json` succeeds. Do not run the restore suite if the account is the real user's account.

- [ ] **Step 3: Run guarded browser flows and review captures**

```powershell
$env:DAYBOOK_E2E_BASE_URL = 'http://127.0.0.1:4318'
$env:DAYBOOK_E2E_STORAGE_STATE = (Resolve-Path 'apps/web/.auth/phase6-test-user.json').Path
$env:DAYBOOK_E2E_ALLOW_RESTORE = '1'
try { npm --prefix apps/web run test:e2e } finally {
  Remove-Item Env:DAYBOOK_E2E_BASE_URL,Env:DAYBOOK_E2E_STORAGE_STATE,Env:DAYBOOK_E2E_ALLOW_RESTORE -ErrorAction SilentlyContinue
}
```

Require desktop and mobile tests to pass. Review the ignored Next.js and `/legacy/` captures for layout, overflow, hierarchy, focus, dialogs, and navigation. Then perform the two-user manual smoke in `README.md:99` with two disposable Clerk users; record sign-in return, tenant isolation, and cross-user ID checks. A missing second account leaves this gate open.

### Task 4: Rehearse the data migration twice

**Files:** Existing `scripts/export-sqlite-migration.mjs`, `apps/api/cmd/import-daybook/`, `README.md:114`, and ignored `data/` artifacts.

**Interfaces:** Consumes Tasks 1–2 and read-only access to the existing SQLite source. Produces two independent import reports with equal per-user/per-table counts and SHA-256 hashes plus elapsed times.

- [ ] **Step 1: Make and validate one protected SQLite online backup**

```powershell
$phase6Docker = 'C:\Users\rayk0\AppData\Local\Programs\DockerDesktop\resources\bin\docker.exe'
$phase6Source = Read-Host 'Absolute path to the existing journal.db'
$phase6Copy = (Join-Path (Get-Location) 'data\phase6-source.db')
if (Test-Path -LiteralPath $phase6Copy) { throw 'Protected rehearsal copy already exists.' }
git check-ignore -q data/phase6-source.db
if ($LASTEXITCODE -ne 0) { throw 'Rehearsal copy path is not ignored.' }
$env:DAYBOOK_PHASE6_SOURCE = $phase6Source
$env:DAYBOOK_PHASE6_COPY = $phase6Copy
try {
  node --input-type=module -e "import Database from 'better-sqlite3'; const db = new Database(process.env.DAYBOOK_PHASE6_SOURCE, {readonly:true,fileMustExist:true}); try { await db.backup(process.env.DAYBOOK_PHASE6_COPY); } finally { db.close(); }"
} finally {
  Remove-Item Env:DAYBOOK_PHASE6_SOURCE,Env:DAYBOOK_PHASE6_COPY -ErrorAction SilentlyContinue
}
node --input-type=module -e "import Database from 'better-sqlite3'; const db = new Database(process.argv[1], {readonly:true,fileMustExist:true}); try { if (db.pragma('user_version',{simple:true}) !== 5 || db.pragma('integrity_check',{simple:true}) !== 'ok' || db.pragma('foreign_key_check').length) process.exitCode = 1; } finally { db.close(); }" $phase6Copy
```

Require exit 0. Keep the source unchanged; do not use a raw filesystem copy of an active SQLite database.

- [ ] **Step 2: Export once from that copy**

```powershell
$phase6Snapshot = (Join-Path (Get-Location) 'data\phase6-migration.json')
if (Test-Path -LiteralPath $phase6Snapshot) { throw 'Rehearsal export already exists.' }
node scripts/export-sqlite-migration.mjs $phase6Copy $phase6Snapshot
```

Require format-version-1 export success. Record only counts outside the protected artifact.

- [ ] **Step 3: Import the same artifact into two separately empty targets**

```powershell
foreach ($phase6Project in @('daybook-phase6-rehearsal-1','daybook-phase6-rehearsal-2')) {
  $phase6ReportPath = (Join-Path (Get-Location) "data\$phase6Project.json")
  if (Test-Path -LiteralPath $phase6ReportPath) { throw "Rehearsal report already exists: $phase6Project" }
  & $phase6Docker compose -p $phase6Project --env-file deploy/.env.example -f deploy/compose.yaml up -d --wait db
  if ($LASTEXITCODE -ne 0) { throw "Database startup failed: $phase6Project" }
  & $phase6Docker compose -p $phase6Project --env-file deploy/.env.example -f deploy/compose.yaml run --rm --no-deps migrate
  if ($LASTEXITCODE -ne 0) { throw "Migration failed: $phase6Project" }
  $phase6RawReport = & $phase6Docker run --rm --network "${phase6Project}_default" -v "${PWD}:/src" -w /src/apps/api -e DATABASE_URL=postgres://daybook:daybook-local@db:5432/daybook?sslmode=disable golang:1.27.1-alpine go run ./cmd/import-daybook --input /src/data/phase6-migration.json
  if ($LASTEXITCODE -ne 0) { throw "Import failed: $phase6Project" }
  $phase6RawReport | Set-Content -LiteralPath $phase6ReportPath
}
```

Require fresh project names, successful empty-target imports, and exit 0. Keep each full report private under ignored `data/`.

- [ ] **Step 4: Compare reports and record duration**

```powershell
$phase6First = Get-Content -LiteralPath 'data/daybook-phase6-rehearsal-1.json' -Raw | ConvertFrom-Json
$phase6Second = Get-Content -LiteralPath 'data/daybook-phase6-rehearsal-2.json' -Raw | ConvertFrom-Json
$phase6Durations = @($phase6First.elapsedMilliseconds, $phase6Second.elapsedMilliseconds)
$phase6First.PSObject.Properties.Remove('elapsedMilliseconds')
$phase6Second.PSObject.Properties.Remove('elapsedMilliseconds')
if (($phase6First | ConvertTo-Json -Depth 30 -Compress) -cne ($phase6Second | ConvertTo-Json -Depth 30 -Compress)) { throw 'Rehearsal count/hash reports differ.' }
$phase6Document = Get-Content -LiteralPath 'data/phase6-migration.json' -Raw | ConvertFrom-Json
$phase6Names = @{ users='users'; appSettings='app_settings'; dailyEntries='daily_entries'; thoughtTypes='thought_types'; thoughts='thoughts'; wishlistItems='wishlist_items' }
foreach ($phase6Name in $phase6Names.Keys) {
  $phase6Table = $phase6Names[$phase6Name]
  $phase6Expected = @($phase6Document.tables.$phase6Name).Count
  $phase6Actual = [long](($phase6First.users | ForEach-Object { $_.tables.$phase6Table.count } | Measure-Object -Sum).Sum)
  if ($phase6Expected -ne $phase6Actual) { throw "Source/import count differs for $phase6Table" }
}
$phase6Durations
```

Record start/end times and elapsed milliseconds privately, and retain the unchanged SQLite source as the rehearsed rollback.

- [ ] **Step 5: Verify exact project names, then remove only their disposable volumes**

```powershell
& $phase6Docker compose ls
& $phase6Docker compose -p daybook-phase6-rehearsal-1 --env-file deploy/.env.example -f deploy/compose.yaml down -v
& $phase6Docker compose -p daybook-phase6-rehearsal-2 --env-file deploy/.env.example -f deploy/compose.yaml down -v
```

Keep the protected source copy, export, and reports until the agreed artifact-retention policy is in force.

## Readiness completion and next plan

Re-read the seven go/no-go gates in the spec and mark each as passed or open using fresh evidence. This plan ends with a gate report. When hosting, PostgreSQL backup/PITR, domain, maintenance and rollback windows, artifact retention, and alerting are selected, write a second plan containing exact host-specific deployment and traffic-switch commands. Do not infer a platform or count this readiness plan as the production cutover.
