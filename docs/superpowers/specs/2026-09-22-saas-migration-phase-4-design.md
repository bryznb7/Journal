# Daybook SaaS Migration Phase 4 Design

Status: approved for implementation planning

Branch: `codex/saas-migration-phase-4`

## Goal

Build a rehearsable, one-use pipeline that copies all Daybook data from a consistent SQLite snapshot into an empty PostgreSQL database, preserves identifiers and timestamps, and proves parity before committing the import.

Phase 4 migrates data only. It does not switch production traffic, replace the legacy browser, add Next.js product pages, dual-write, or remove the Node/SQLite rollback path.

## Context

Phase 3 moved every product API to Go and PostgreSQL while leaving the existing Node/SQLite application as the rollback and reference runtime. Existing production-like data still lives in SQLite, so a verified migration path is required before the later UI and cutover phases.

The source schema is SQLite `user_version` 5. The destination is the PostgreSQL schema after migrations `000001` through `000005`. Both contain `users`, `app_settings`, `daily_entries`, `thought_types`, `thoughts`, and `wishlist_items`.

## Decisions

- Use a two-stage pipeline: Node exports SQLite; Go imports PostgreSQL.
- Use only installed dependencies: `better-sqlite3` and `pgx`.
- Require an empty PostgreSQL target and refuse merge, overwrite, or upsert behavior.
- Hold the whole export document in memory. This is the smallest reliable design for the current application size; add streaming only when measured production data no longer fits comfortably.
- Keep the import in one PostgreSQL transaction and commit only after verification.
- Preserve every source ID, calendar date, timestamp, nullable value, and ownership relationship.
- Compute expected and actual hashes in Go with one canonical encoder, avoiding duplicate cross-language hashing logic.
- Keep the migration artifact local and ignored. It contains private journal content and Clerk identifiers and must never be printed or committed.
- Do not add a migration-history table, orchestration framework, reverse synchronizer, or dual-write path.

## Considered approaches

### Selected: Node export plus Go import

The exporter can use the already-installed SQLite driver and the importer can use the existing PostgreSQL driver. The boundary is a versioned JSON artifact that is easy to inspect, retain during a rehearsal, and hash deterministically.

### Rejected: one Go command

Reading SQLite directly from Go would add a SQLite driver and likely a CGO/toolchain constraint solely for a one-use operation.

### Rejected: one Node command

Writing PostgreSQL directly from Node would add a PostgreSQL client solely for this phase and duplicate the destination-side timestamp and pgx behavior already implemented in Go.

## Components

### SQLite exporter

Create `scripts/export-sqlite-migration.mjs` with a small importable core and a command-line entry point.

Inputs:

- source SQLite path;
- output JSON path.

Behavior:

1. Open the source with `better-sqlite3` in read-only, file-must-exist mode.
2. Require `PRAGMA user_version = 5`.
3. Require `PRAGMA integrity_check` to return `ok` and `PRAGMA foreign_key_check` to return no rows.
4. Use `Database.backup()` to create a temporary consistent snapshot. Never query the live source directly after the snapshot is complete.
5. Open the snapshot read-only and repeat the version and integrity checks.
6. Read all six tables in deterministic order.
7. Write a version-1 migration document to a temporary sibling file, then rename it atomically to the requested output.
8. Refuse to overwrite an existing output and remove only the exporter-created temporary snapshot and partial output on failure.

The exporter never opens the Daybook storage API, migrates the source schema, mutates the source database, or prints row content.

### Migration document

The top-level shape is:

```json
{
  "formatVersion": 1,
  "sqliteSchemaVersion": 5,
  "exportedAt": "2026-09-22T00:00:00.000Z",
  "tables": {
    "users": [],
    "appSettings": [],
    "dailyEntries": [],
    "thoughtTypes": [],
    "thoughts": [],
    "wishlistItems": []
  }
}
```

Rows use camel-case JSON fields that map one-to-one to database columns. All nullable values are explicit JSON `null`. Ordering is fixed:

- users by `id`;
- settings by `userId`;
- daily entries by `userId`, then `date`;
- thought types, thoughts, and wishlist items by `userId`, then `id`.

The artifact preserves internal and Clerk user IDs because both are required to retain ownership and future authentication mappings. It is not the customer backup format and does not change backup schema version 4.

### PostgreSQL importer

Create `apps/api/cmd/import-daybook/main.go` backed by a focused `apps/api/internal/migration` package.

Inputs:

- `--input` migration-document path;
- existing `DATABASE_URL` environment variable.

Behavior:

1. Read and strictly decode the version-1 document, rejecting unknown fields, trailing JSON, unsupported versions, unsafe integers, invalid canonical dates or timestamps, missing owners, broken type references, duplicate keys, and values that violate current storage constraints.
2. Connect without logging the database URL.
3. Begin one transaction and acquire write-blocking locks on the six destination tables in a fixed order.
4. Require migration version 5, a clean migration state, and zero rows in every destination table.
5. Insert in dependency order: users, settings, daily entries, thought types, thoughts, and wishlist items. Identity tables use explicit IDs with PostgreSQL's `OVERRIDING SYSTEM VALUE` support.
6. Reset identity sequences for users, thought types, thoughts, and wishlist items so the next generated value is greater than every imported ID, including when a table is empty.
7. Read the imported rows back in canonical order, calculate parity, and run representative tenant/read checks inside the transaction.
8. Roll back all row changes and exit nonzero on any validation, SQL, parity, or read-check failure.
9. Commit once only after every check passes, then print the non-sensitive parity and elapsed-time report.

A failed attempt leaves the destination with zero rows and reusable. PostgreSQL sequence changes are not transactional, so an attempt interrupted after sequence reset may leave advanced sequence state; the next attempt resets every sequence from the imported maxima before commit. A successful rerun against the same database is refused because the destination is no longer empty; rehearsals rebuild or discard the destination first.

## Validation and parity

The importer builds two reports using the same Go function:

- expected report from the decoded SQLite export;
- actual report from rows read back from PostgreSQL.

For each internal user and each of the six tables, the report contains:

- row count;
- SHA-256 of UTF-8 canonical JSON rows in deterministic order.

Canonical structs fix field order. Dates remain `YYYY-MM-DD`; timestamps are normalized to canonical UTC strings with milliseconds; nulls stay explicit. Empty table/user combinations receive the hash of an empty byte stream. The displayed report includes internal user IDs, counts, and hashes but no Clerk ID, journal text, title, notes, or settings values.

Parity requires exact equality for every count and hash. This proves content, ownership, ordering keys, identifiers, timestamps, and nullability survived the import.

Representative read checks additionally prove:

- every user has the expected settings row;
- one available row from each owned table can be read using its owner;
- another user's ID cannot retrieve an ID-addressed thought type, thought, or wishlist item;
- all foreign-key references are valid;
- PostgreSQL sequences generate IDs above imported maxima.

Sequence behavior is verified without retaining probe rows: probes occur under savepoints and are rolled back before final parity and commit.

## Failure and safety behavior

- Source schema, integrity, or foreign-key failure stops before export.
- Existing output stops export; there is no force-overwrite flag.
- Malformed or unsupported documents stop before destination writes.
- A dirty, outdated, or non-empty PostgreSQL target stops before inserts.
- Concurrent destination writes are prevented by table locks during the emptiness check, import, and verification.
- Any insert, parity, or tenant-check failure rolls back all imported rows. A retry corrects any nontransactional sequence state left by a failure after sequence reset.
- Neither command drops tables, truncates data, deletes the source, resets a Compose volume, or starts/stops production services.
- Logs and errors identify the failing stage and table without including user content or credentials.

## Rehearsal and rollback

The operator procedure will document:

1. stop SQLite writes or run the exporter while the source remains available for its online backup;
2. retain a recoverable copy of the original SQLite database;
3. provision a fresh PostgreSQL database and apply migrations `000001` through `000005`;
4. export, import, capture the parity report and elapsed time, and exercise representative Go reads;
5. discard the rehearsal database;
6. repeat from the same production-like SQLite source at least twice.

Phase 4's rollback is to discard PostgreSQL and keep using the unchanged SQLite source. Phase 6 will own traffic switching and the rule that rollback after accepting PostgreSQL writes requires an explicit export of those writes rather than reverse synchronization.

## Testing

### Node tests

Add a focused migration test file and let `npm test` discover both test files. Use temporary two-user SQLite fixtures containing explicit IDs, Unicode, nulls, empty strings, and all tables. Prove:

- export uses a copied snapshot and leaves the source unchanged;
- row order and field preservation are exact;
- version, integrity, and foreign-key failures are rejected;
- an existing output is not overwritten;
- partial files and exporter-created snapshots are cleaned after failure.

### Go unit tests

Test strict decoding, semantic validation, canonicalization, per-user/table counts, deterministic hashes, empty-table hashes, timestamp normalization, and redaction-safe errors without PostgreSQL.

### PostgreSQL integration tests

Use a dedicated disposable database URL so migration tests cannot race with the existing package tests. Apply migrations first, then prove:

- all rows, IDs, timestamps, nulls, and ownership import exactly;
- next generated identities exceed imported maxima;
- a non-empty target is refused without changes;
- malformed references and forced SQL/parity failures roll back completely;
- foreign-user ID reads fail;
- a failed import can be retried against the still-empty target.

### Phase gate

Before Phase 4 is complete:

- `npm test` passes;
- all Go unit tests pass;
- PostgreSQL migration integration tests pass against a fresh migrated database;
- `npm --prefix apps/web run build` passes;
- Compose and Caddy configuration checks pass;
- `git diff --check` passes;
- two clean rehearsals produce matching reports with recorded elapsed times;
- `docs/CODEBASE.md`, `README.md`, and the migration roadmap match the implemented commands and guarantees.

Docker/Caddy verification and live PostgreSQL rehearsals remain operator gates on any host where those tools are unavailable. Live Clerk users are not required for the data importer itself, but the existing two-user browser gate remains outstanding until suitable accounts and the full stack are available.

## Files and boundaries

Expected implementation files:

- create `scripts/export-sqlite-migration.mjs`;
- create `test/migration.test.js`;
- modify `package.json` so the full Node test command discovers both suites;
- create `apps/api/cmd/import-daybook/main.go`;
- create `apps/api/internal/migration/migration.go` and focused tests;
- update `README.md`, `docs/CODEBASE.md`, and `docs/SAAS_MIGRATION_PLAN.md` when behavior exists.

Do not change the legacy browser, product HTTP contracts, PostgreSQL product schema, customer backup format, Clerk authentication, or Next.js pages in Phase 4.
