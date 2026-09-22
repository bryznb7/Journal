# Daybook SaaS Migration Phase 4 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and rehearse a fail-closed SQLite-to-PostgreSQL migration pipeline that preserves all Daybook data and proves parity before commit.

**Architecture:** A Node command uses the installed `better-sqlite3` backup API to export a consistent schema-version-5 snapshot into one versioned JSON document. A Go command strictly validates that document, imports it into an empty migration-version-5 PostgreSQL database in one transaction, resets identities, reads the destination back, and commits only when per-user/table counts, hashes, and tenant checks match.

**Tech Stack:** Node.js 22+, `better-sqlite3` 13.0.3, Go 1.27.1, pgx v5, PostgreSQL 18.6, Node `node:test`, Go `testing`, Docker Compose, Caddy 2.

**Spec:** `docs/superpowers/specs/2026-09-22-saas-migration-phase-4-design.md`

## Global Constraints

- Source SQLite must be `PRAGMA user_version = 5` and pass integrity and foreign-key checks.
- Destination PostgreSQL must have clean migration version 5 and zero rows in all six product tables.
- Preserve every user, owner ID, record ID, date, timestamp, null, and text value.
- Import all rows in one PostgreSQL transaction and commit only after parity and tenant checks pass.
- Preserve customer backup schema version 4; the migration document is a separate version domain.
- Use only installed dependencies; do not add a Go SQLite driver or Node PostgreSQL client.
- Do not dual-write, merge, overwrite, truncate, drop, switch traffic, change product APIs, modify the browser, or start Phase 5.
- Never print or commit the migration artifact, Clerk IDs, journal content, credentials, or `deploy/.env`.
- Keep the Node/SQLite application and original SQLite file unchanged as the rollback path.
- `npm test` remains a required completion gate.

## File Structure

| File | Responsibility |
| --- | --- |
| `scripts/export-sqlite-migration.mjs` | Read-only source validation, online SQLite snapshot, deterministic export, atomic exclusive artifact creation, CLI. |
| `test/migration.test.js` | Export regression tests using disposable two-tenant SQLite fixtures. |
| `package.json` | Discover both Node test files with `node --test`. |
| `apps/api/internal/migration/document.go` | Migration document types, strict decoding, semantic validation, canonical per-user/table parity reports. |
| `apps/api/internal/migration/document_test.go` | Decoder, validation, canonicalization, and hash unit tests. |
| `apps/api/internal/migration/import.go` | Empty-target lock/check, explicit-ID inserts, sequence reset, destination readback, tenant checks, transaction ownership. |
| `apps/api/internal/migration/import_test.go` | PostgreSQL integration tests through a dedicated disposable database. |
| `apps/api/cmd/import-daybook/main.go` | Thin `--input`/`DATABASE_URL` operator entry point and redacted report output. |
| `README.md` | Exact rehearsal, cutover-input, sensitive-artifact, failure, cleanup, and rollback procedure. |
| `docs/CODEBASE.md` | Current implemented migration commands, guarantees, file responsibilities, and verification gates. |
| `docs/SAAS_MIGRATION_PLAN.md` | Mark Phase 4 implementation boundaries and keep later phases unchanged. |

---

### Task 1: Consistent SQLite snapshot exporter

**Files:**
- Create: `scripts/export-sqlite-migration.mjs`
- Create: `test/migration.test.js`
- Modify: `package.json`

**Interfaces:**
- Consumes: a schema-version-5 SQLite file and a nonexistent output path.
- Produces: `exportSQLiteMigration({ sourcePath, outputPath, now }): Promise<MigrationDocument>` and the exact version-1 JSON document consumed by Task 2.

- [ ] **Step 1: Write the failing exporter test**

Create `test/migration.test.js`. Build the fixture with `better-sqlite3` directly so the test owns every source value. Include two users and rows in all six tables, with nonsequential IDs, null thought fields, Unicode content, empty content, and both nullable wishlist timestamps.

The first test must import the missing production function and assert exact row preservation and ordering:

```js
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import Database from 'better-sqlite3';
import { exportSQLiteMigration } from '../scripts/export-sqlite-migration.mjs';

test('SQLite migration export preserves two tenants from a consistent snapshot', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'daybook-export-'));
  try {
    const sourcePath = join(directory, 'journal.db');
    const outputPath = join(directory, 'migration.json');
    createMigrationFixture(sourcePath);
    const before = await stat(sourcePath);

    const document = await exportSQLiteMigration({
      sourcePath,
      outputPath,
      now: new Date('2026-09-22T01:02:03.004Z')
    });

    assert.equal(document.formatVersion, 1);
    assert.equal(document.sqliteSchemaVersion, 5);
    assert.equal(document.exportedAt, '2026-09-22T01:02:03.004Z');
    assert.deepEqual(document.tables.users.map(({ id }) => id), [2, 9]);
    assert.deepEqual(document.tables.dailyEntries.map(({ userId, date }) => [userId, date]), [
      [2, '2026-01-02'], [9, '2026-01-01']
    ]);
    assert.deepEqual(JSON.parse(await readFile(outputPath, 'utf8')), document);
    assert.equal((await stat(sourcePath)).size, before.size);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
```

Also add focused tests that assert rejection of source version 4, failed `integrity_check`, foreign-key violations, unsafe integer IDs, and an existing output. For the existing-output case, assert the original bytes remain unchanged. After a validation failure, assert no `.daybook-migration-*` files or snapshot directory remain.

- [ ] **Step 2: Run the exporter test and verify RED**

Run:

```powershell
node --test test/migration.test.js
```

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `scripts/export-sqlite-migration.mjs`.

- [ ] **Step 3: Implement the minimal exporter**

Use only Node standard-library modules and `better-sqlite3`. Export this exact function:

```js
export async function exportSQLiteMigration({ sourcePath, outputPath, now = new Date() })
```

Validate nonempty absolute-or-relative string paths, a valid `Date`, source existence, and output nonexistence. Open SQLite with:

```js
new Database(sourcePath, { readonly: true, fileMustExist: true })
```

Before and after backup, require:

```js
database.pragma('user_version', { simple: true }) === 5
database.pragma('integrity_check', { simple: true }) === 'ok'
database.pragma('foreign_key_check').length === 0
```

Create the snapshot under a temporary directory beside the output, call `await source.backup(snapshotPath)`, close the source in `finally`, then read only the snapshot. Convert every integer with this guard before JSON serialization:

```js
function safeID(value, field) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`Invalid ${field}.`);
  return value;
}
```

Use these deterministic queries and aliases:

```sql
SELECT id, clerk_user_id AS clerkUserId, created_at AS createdAt FROM users ORDER BY id;
SELECT user_id AS userId, appearance_mode AS appearanceMode, accent_color AS accentColor, birth_date AS birthDate FROM app_settings ORDER BY user_id;
SELECT user_id AS userId, date, content, created_at AS createdAt, updated_at AS updatedAt FROM daily_entries ORDER BY user_id, date;
SELECT id, user_id AS userId, name FROM thought_types ORDER BY user_id, id;
SELECT id, user_id AS userId, type_id AS typeId, title, content, created_at AS createdAt, updated_at AS updatedAt FROM thoughts ORDER BY user_id, id;
SELECT id, user_id AS userId, title, notes, timeframe, starts_on AS startsOn, ends_on AS endsOn, completed_at AS completedAt, category, progress, dropped_at AS droppedAt, created_at AS createdAt, updated_at AS updatedAt FROM wishlist_items ORDER BY user_id, id;
```

Create the document with those arrays, serialize compact JSON plus one trailing newline, and write a complete sibling partial file with `flag: 'wx'`. Publish without overwriting by hard-linking the partial file to the requested output using `fs.promises.link`, then unlink the partial. Always remove the exporter-created temporary directory and partial file in `finally`.

The CLI accepts exactly two positional arguments:

```text
node scripts/export-sqlite-migration.mjs <source.db> <output.json>
```

It prints only the output path and per-table counts. Errors go to stderr and set `process.exitCode = 1`; neither path prints row content.

- [ ] **Step 4: Make the full Node test command discover both suites**

Change `package.json` from:

```json
"test": "node --test test/journal.test.js"
```

to:

```json
"test": "node --test"
```

Do not add a test dependency or helper package.

- [ ] **Step 5: Verify GREEN and commit Task 1**

Run:

```powershell
node --test test/migration.test.js
npm test
git diff --check
```

Expected: focused exporter tests pass, the existing 57 tests still pass, and whitespace check is clean.

Review that the source fixture remains unchanged, no real `data/journal.db` was opened, and no artifact is tracked. Commit:

```powershell
git add package.json scripts/export-sqlite-migration.mjs test/migration.test.js
git commit -m "feat: export consistent SQLite migration snapshots"
```

---

### Task 2: Strict migration document and deterministic parity report

**Files:**
- Create: `apps/api/internal/migration/document.go`
- Create: `apps/api/internal/migration/document_test.go`

**Interfaces:**
- Consumes: Task 1's version-1 JSON document.
- Produces: `Decode(io.Reader) (Document, error)`, `Validate(Document) error`, and `BuildReport(Document) (Report, error)` for Task 3.

- [ ] **Step 1: Write failing strict-decoder and hash tests**

Define tests in package `migration` so they exercise real exported behavior. Use one valid two-user document and assert:

```go
func TestBuildReportIsPerUserPerTableAndDeterministic(t *testing.T) {
	document := validDocument()
	first, err := BuildReport(document)
	if err != nil { t.Fatal(err) }
	document.Tables.Thoughts[0], document.Tables.Thoughts[1] = document.Tables.Thoughts[1], document.Tables.Thoughts[0]
	if err := Validate(document); err == nil {
		t.Fatal("expected noncanonical row order to be rejected")
	}
	second, err := BuildReport(validDocument())
	if err != nil { t.Fatal(err) }
	if !reflect.DeepEqual(first, second) { t.Fatalf("reports differ: %#v %#v", first, second) }
	if got := first.Users[0].Tables["thoughts"].Count; got != 1 { t.Fatalf("count = %d", got) }
}
```

Add one-table tests proving that changing content, ownership, ID, timestamp, or nullability changes the SHA-256. Assert the empty-stream hash is exactly:

```text
e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
```

Table-drive strict decode/validation failures for unknown fields, trailing JSON, versions other than `1`/`5`, noncanonical timestamps, invalid calendar dates, missing settings, unknown owners, duplicate primary/composite keys, duplicate ASCII-folded type names, cross-user type references, bad enums, text limits, wishlist range/progress, and simultaneous completion/drop timestamps.

- [ ] **Step 2: Run document tests and verify RED**

Run:

```powershell
go -C apps/api test ./internal/migration -run 'Test(Decode|Validate|BuildReport)'
```

Expected: FAIL because `internal/migration` does not exist.

- [ ] **Step 3: Add exact document types and strict decoding**

Define structs matching Task 1 field-for-field:

```go
type Document struct {
	FormatVersion       int    `json:"formatVersion"`
	SQLiteSchemaVersion int    `json:"sqliteSchemaVersion"`
	ExportedAt          string `json:"exportedAt"`
	Tables              Tables `json:"tables"`
}

type Tables struct {
	Users         []User         `json:"users"`
	AppSettings   []AppSettings  `json:"appSettings"`
	DailyEntries  []DailyEntry   `json:"dailyEntries"`
	ThoughtTypes  []ThoughtType  `json:"thoughtTypes"`
	Thoughts      []Thought      `json:"thoughts"`
	WishlistItems []WishlistItem `json:"wishlistItems"`
}
```

Use `int64` IDs, `int32` progress, `*int64`/`*string` nullable fields, and field names from the spec. `Decode` must call `DisallowUnknownFields`, decode once, then require a second decode to return `io.EOF`:

```go
decoder := json.NewDecoder(reader)
decoder.DisallowUnknownFields()
if err := decoder.Decode(&document); err != nil { return Document{}, fmt.Errorf("decode migration document: %w", err) }
if err := decoder.Decode(&struct{}{}); err != io.EOF { return Document{}, errors.New("migration document contains trailing JSON") }
```

Return stage-specific errors without embedding input values.

- [ ] **Step 4: Implement semantic validation and canonical ordering**

Validate the complete document before PostgreSQL is contacted. Use `time.Parse(time.DateOnly, value)` plus exact format equality for dates, and this exact timestamp layout plus exact UTC reformat equality:

```go
const timestampLayout = "2006-01-02T15:04:05.000Z"
```

Use `utf8.RuneCountInString` for PostgreSQL `char_length` compatibility and ASCII-only folding equivalent to the schema's `translate(A-Z,a-z)`. Require one settings row per user, every owner to exist, every nonnull type to exist for the same user, all keys unique, and every input slice already in the canonical order defined by the spec.

- [ ] **Step 5: Implement one canonical report builder**

Define:

```go
type TableDigest struct {
	Count  int    `json:"count"`
	SHA256 string `json:"sha256"`
}

type UserReport struct {
	UserID int64                  `json:"userId"`
	Tables map[string]TableDigest `json:"tables"`
}

type Report struct {
	Users []UserReport `json:"users"`
}
```

For each sorted user ID, hash that user's canonical row structs table-by-table in this fixed name set: `users`, `app_settings`, `daily_entries`, `thought_types`, `thoughts`, `wishlist_items`. Hash each `json.Marshal(row)` followed by `\n`; do not hash a whole map or any displayed formatting. This same function must accept the document reconstructed from PostgreSQL in Task 3.

- [ ] **Step 6: Verify GREEN and commit Task 2**

Run:

```powershell
go -C apps/api test ./internal/migration -run 'Test(Decode|Validate|BuildReport)'
go -C apps/api test ./...
git diff --check
```

Expected: all unit tests pass; existing PostgreSQL tests may skip when their configured database URL is absent.

Commit:

```powershell
git add apps/api/internal/migration/document.go apps/api/internal/migration/document_test.go
git commit -m "feat: validate Daybook migration documents"
```

---

### Task 3: Empty-target transactional PostgreSQL importer

**Files:**
- Create: `apps/api/internal/migration/import.go`
- Create: `apps/api/internal/migration/import_test.go`
- Create: `apps/api/cmd/import-daybook/main.go`

**Interfaces:**
- Consumes: a validated `migration.Document`, `*pgxpool.Pool`, and migration-version-5 empty PostgreSQL schema.
- Produces: `Import(context.Context, *pgxpool.Pool, Document) (Report, error)`, a committed exact copy, and a CLI JSON report containing elapsed milliseconds plus parity digests.

- [ ] **Step 1: Write failing PostgreSQL import tests**

Use `DAYBOOK_MIGRATION_TEST_DATABASE_URL`, separate from existing `DAYBOOK_TEST_DATABASE_URL`. Skip only when absent. Each test begins a transaction on the dedicated migrated database, calls the package-private `importDocument(ctx, tx, document)`, and rolls back so no destructive cleanup command is needed.

Cover:

- two-user exact import and report equality;
- original IDs/timestamps/nulls and owner relationships;
- foreign-user type/thought/wishlist ID reads return no row;
- next identity value is above the imported maximum and is reset to that same safe next value after its probe;
- one preexisting row causes `destination is not empty` before any imported row;
- a trigger-induced insert error aborts all row writes;
- a failed attempt leaves zero imported rows and a second attempt in a fresh transaction succeeds;
- a readback mismatch prevents success.

The primary assertion is:

```go
expected, err := BuildReport(document)
if err != nil { t.Fatal(err) }
actual, err := importDocument(ctx, tx, document)
if err != nil { t.Fatal(err) }
if !reflect.DeepEqual(actual, expected) { t.Fatalf("report mismatch\nwant: %#v\n got: %#v", expected, actual) }
```

- [ ] **Step 2: Run import tests and verify RED**

With a dedicated empty migrated database:

```powershell
$env:DAYBOOK_MIGRATION_TEST_DATABASE_URL='postgres://daybook:daybook-local@127.0.0.1:5432/daybook_migration_test?sslmode=disable'
go -C apps/api test ./internal/migration -run TestImport -v
```

Expected: FAIL because `Import` and `importDocument` do not exist.

- [ ] **Step 3: Lock and validate the destination**

`Import` must call `Validate` and `BuildReport` before beginning a transaction. It then begins, defers rollback, calls `importDocument`, and commits once.

At the start of `importDocument`, execute one fixed lock statement:

```sql
LOCK TABLE users, app_settings, daily_entries, thought_types, thoughts, wishlist_items IN ACCESS EXCLUSIVE MODE;
```

Require:

```sql
SELECT version, dirty FROM schema_migrations LIMIT 1;
```

to return `5, false`. Query every table count and return `destination is not empty` if any count is nonzero. Do not truncate, delete, or offer a force option.

- [ ] **Step 4: Insert every row with original ownership and values**

Use direct `pgx.Tx.Exec` calls in dependency order. Identity inserts use these forms:

```sql
INSERT INTO users (id, clerk_user_id, created_at) OVERRIDING SYSTEM VALUE VALUES ($1, $2, $3);
INSERT INTO thought_types (id, user_id, name) OVERRIDING SYSTEM VALUE VALUES ($1, $2, $3);
INSERT INTO thoughts (id, user_id, type_id, title, content, created_at, updated_at) OVERRIDING SYSTEM VALUE VALUES ($1, $2, $3, $4, $5, $6, $7);
INSERT INTO wishlist_items (id, user_id, title, notes, timeframe, category, progress, starts_on, ends_on, completed_at, dropped_at, created_at, updated_at) OVERRIDING SYSTEM VALUE VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13);
```

Insert settings and daily entries with their natural keys. Parse dates and timestamps with the already-tested canonical helpers. Keep row-at-a-time inserts; do not add COPY/batching until measured migration time requires it. Mark that ceiling in code:

```go
// ponytail: row inserts keep the one-use importer auditable; use pgx.CopyFrom only if rehearsals show this is the bottleneck.
```

- [ ] **Step 5: Read back, compare, and check tenancy**

Read all six tables into a new `Document` using the Task 1 ordering, canonicalize PostgreSQL dates/timestamps back to the exact document strings, then call `BuildReport`. Compare the complete report with the expected report using `reflect.DeepEqual`; identify only the mismatched user ID/table in the returned error.

Run orphan checks for settings, entries, types, thoughts, and wishlist ownership plus thought/type ownership. When at least two users and an ID-addressed table has a row, query that row with another user ID and require no result.

- [ ] **Step 6: Reset and verify identities**

For `users`, `thought_types`, `thoughts`, and `wishlist_items`, execute:

```sql
SELECT setval(pg_get_serial_sequence('TABLE_NAME', 'id'), COALESCE(MAX(id), 0) + 1, false) FROM TABLE_NAME;
```

Probe each sequence with `nextval`, require the result to be greater than the table maximum, then immediately restore the same safe next value with `setval(..., probe, false)`. Document in the error path that sequence operations are nontransactional; a retry resets them from imported maxima.

- [ ] **Step 7: Add the thin command**

`apps/api/cmd/import-daybook/main.go` must:

1. accept exactly `--input <path>`;
2. require `DATABASE_URL` without displaying it;
3. open and decode the file;
4. create a pgx pool;
5. measure `migration.Import` with `time.Now`/`time.Since`;
6. print indented JSON containing `elapsedMilliseconds` and the returned report;
7. print a redacted stage error to stderr and exit 1 on failure.

Keep `main` as wiring. Do not add a config package, logging framework, progress callback, or import-service abstraction.

- [ ] **Step 8: Verify GREEN and commit Task 3**

Run:

```powershell
go -C apps/api test ./internal/migration -v
go -C apps/api test ./...
go -C apps/api build ./cmd/import-daybook
git diff --check
```

Expected: all migration unit/integration tests pass against the dedicated database, all existing Go tests pass, and the command builds.

Commit:

```powershell
git add apps/api/cmd/import-daybook apps/api/internal/migration
git commit -m "feat: import SQLite snapshots into PostgreSQL"
```

---

### Task 4: Operator workflow, documentation, and Phase 4 gate

**Files:**
- Modify: `README.md`
- Modify: `docs/CODEBASE.md`
- Modify: `docs/SAAS_MIGRATION_PLAN.md`

**Interfaces:**
- Consumes: the Task 1 exporter, Task 3 importer, a copied production-like SQLite database, and disposable migrated PostgreSQL databases.
- Produces: exact rehearsal commands, two saved parity/timing results, rollback instructions, and documentation matching implemented behavior.

- [ ] **Step 1: Document the sensitive-artifact and failure contract**

In `README.md`, add a Phase 4 section that states:

- `data/` is ignored and is the required example location for migration artifacts;
- the artifact contains all private content and Clerk IDs;
- neither command prints content or credentials;
- export refuses an existing output;
- import requires an empty migration-version-5 target;
- failed row imports roll back, while a retry resets any sequence state;
- rollback is the unchanged SQLite database, not reverse synchronization.

Document the normal commands:

```powershell
node scripts/export-sqlite-migration.mjs data/journal.db data/daybook-migration.json
$env:DATABASE_URL='postgres://daybook:daybook-local@127.0.0.1:5432/daybook?sslmode=disable'
go -C apps/api run ./cmd/import-daybook --input ../../data/daybook-migration.json
```

Do not include real credentials, Clerk values, or `deploy/.env` contents.

- [ ] **Step 2: Document disposable Docker rehearsals**

Use exact project names `daybook-phase4-rehearsal-1` and `daybook-phase4-rehearsal-2`. For each rehearsal:

```powershell
docker compose -p daybook-phase4-rehearsal-1 --env-file deploy/.env.example -f deploy/compose.yaml up -d db migrate
docker run --rm --network daybook-phase4-rehearsal-1_default -v "${PWD}:/src" -w /src/apps/api -e DATABASE_URL=postgres://daybook:daybook-local@db:5432/daybook?sslmode=disable golang:1.27.1-alpine go run ./cmd/import-daybook --input /src/data/daybook-migration.json
```

Repeat with suffix `-2`. Before either cleanup, require the operator to verify the exact project name, then run only:

```powershell
docker compose -p daybook-phase4-rehearsal-1 --env-file deploy/.env.example -f deploy/compose.yaml down -v
```

Never use the live `daybook-migration` Compose project for rehearsal cleanup.

- [ ] **Step 3: Synchronize architecture documentation**

Update `docs/CODEBASE.md` with:

- the two new commands and files;
- version-1 artifact versus backup version 4;
- empty-target/table-lock/transaction behavior;
- ID/timestamp preservation, sequence reset, parity report, and retry semantics;
- the new Node and Go verification commands;
- Docker/Caddy and two-rehearsal operator gates.

Update Phase 4 in `docs/SAAS_MIGRATION_PLAN.md` to describe the implemented two-stage pipeline and leave Phases 5 and 6 unchanged. Remove no rollback/reference guidance.

- [ ] **Step 4: Run static gates**

Run fresh commands:

```powershell
npm test
go -C apps/api test ./...
go -C apps/api build ./cmd/import-daybook
npm --prefix apps/web run build
docker compose --env-file deploy/.env.example -f deploy/compose.yaml config
docker run --rm -v "${PWD}/deploy:/etc/caddy:ro" caddy:2-alpine caddy validate --config /etc/caddy/Caddyfile
git diff --check
```

Expected: every available command exits 0. Report absent executables as environment gates rather than code failures; do not claim those gates passed without their output.

- [ ] **Step 5: Run PostgreSQL gates from a fresh dedicated database**

Start two disposable test databases and migrations: one for the existing Go suite and one guaranteed-empty target for importer tests. Do not point either URL at a database containing user data.

```powershell
docker compose -p daybook-phase4-test --env-file deploy/.env.example -f deploy/compose.yaml up -d db migrate
docker run --rm --network daybook-phase4-test_default -v "${PWD}/apps/api:/src" -w /src -e DAYBOOK_TEST_DATABASE_URL=postgres://daybook:daybook-local@db:5432/daybook?sslmode=disable golang:1.27.1-alpine go test ./...
docker compose -p daybook-phase4-import-test --env-file deploy/.env.example -f deploy/compose.yaml up -d db migrate
docker run --rm --network daybook-phase4-import-test_default -v "${PWD}/apps/api:/src" -w /src -e DAYBOOK_MIGRATION_TEST_DATABASE_URL=postgres://daybook:daybook-local@db:5432/daybook?sslmode=disable golang:1.27.1-alpine go test ./internal/migration -run TestImport -v
```

- [ ] **Step 6: Perform and record two rehearsals**

Export once from a copied production-like SQLite database, run the importer against two independently fresh migrated PostgreSQL databases, and record:

- start/end or reported elapsed milliseconds;
- exit status;
- exact equality of every displayed count and hash;
- confirmation that the second run started from a separately empty database;
- rollback action: discard rehearsal PostgreSQL and retain SQLite.

Do not use the user's live database unless the user explicitly supplies and authorizes it. Do not fabricate rehearsal evidence when Docker, PostgreSQL, or a production-like copy is unavailable.

- [ ] **Step 7: Final documentation review and commit Task 4**

Compare the complete diff with `docs/CODEBASE.md`. Confirm every changed fact is documented and every documented command matches code. Run:

```powershell
git status --short
git diff --stat origin/main
git diff --check
```

Confirm no `.env`, database, migration JSON, generated binary, or user content is tracked. Commit:

```powershell
git add README.md docs/CODEBASE.md docs/SAAS_MIGRATION_PLAN.md
git commit -m "docs: add Phase 4 migration operations"
```

## Final Branch Verification

- [ ] Source `main` includes merged Phase 3 and Phase 4 remains on `codex/saas-migration-phase-4`.
- [ ] Exporter reads only a copied snapshot and never mutates or overwrites source/output data.
- [ ] Importer refuses dirty/outdated/non-empty targets and has no force path.
- [ ] All IDs, timestamps, ownership, nulls, and content survive exact parity checks.
- [ ] PostgreSQL identity sequences are safe after imported IDs.
- [ ] Failed imports leave zero rows and are retryable even if sequence state advanced.
- [ ] `npm test` passes, including the existing 57 tests and new migration tests.
- [ ] All Go unit and PostgreSQL integration tests pass with Go 1.27.1.
- [ ] `npm --prefix apps/web run build` passes.
- [ ] Compose config and Caddy validation pass.
- [ ] Two clean rehearsals from one copied production-like SQLite source have matching reports and recorded elapsed times.
- [ ] `git diff --check` passes.
- [ ] `docs/CODEBASE.md`, `README.md`, and `docs/SAAS_MIGRATION_PLAN.md` match the final behavior.
- [ ] No Phase 5 UI, Phase 6 cutover, product API, browser, customer backup-format, dual-write, merge-import, or destructive cleanup behavior was added.
