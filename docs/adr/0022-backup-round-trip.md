# 0022. Every backup the API hands out can be restored

Status: Accepted.
Recorded: 2026-12-01, from code comments; amended 2027-01-01 to write the document row by row into a file.

## Context

The JSON backup is a user's own copy of their journal, and a file that restore turns away is no backup; the user would find out only when they need it.
Other devices can write while an export runs.
Restore also takes files written long ago, including ones from the SQLite era that can hold a NUL character, which PostgreSQL text cannot store.

## Decision

`GET /api/backup` builds the indented document first and answers 413 `backup_too_large` instead of a file when it is larger than `maxRestoreBodyBytes`, the most a restore accepts.
`Store.WriteBackup` reads the revision of the `ETag`, settings, entries, thought types, thoughts and wishlist in one read-only REPEATABLE READ transaction, so a write from another device in between cannot produce a file that restore rejects, such as a thought whose new type was created after the types were read.
`Store.WriteJournal` reads the days of the Markdown form in such a transaction too, because it reads them in batches.
The rows are encoded one at a time (`documentWriter`), and the result is byte for byte the indented encoding of `BackupDocument`, so a saved file and an older web build see no difference.
A store that is already inside a transaction (the tests) reads within it.
`backup.Parse` counts text limits in code points, as the services and PostgreSQL `char_length` do, so whatever the app stored fits on the way back.
`backup.Parse` rejects a NUL character in any text field with 400 `invalid_backup` ("Backup contains invalid text.") rather than failing later with a storage error at insert time.
The Markdown form, `GET /api/backup?markdown=1`, returns the journal only, compact and unescaped so it stays about the stored size, and has no size guard, because nothing restores it.

## Consequences

An account whose backup passes 50 MiB cannot download one; it is told to ask the operator for a database backup and can still export its text as Markdown.
A new field or text limit in the services needs the same limit in `backup.Parse`.

## Code

- `apps/api/internal/httpapi/backup_routes.go`: `registerBackupRoutes`
- `apps/api/internal/postgres/backup.go`: `Store.WriteBackup`, `Store.WriteJournal`, `snapshotStarter`
- `apps/api/internal/postgres/backup_document.go`: `documentWriter`
- `apps/api/internal/backup/backup.go`: `Parse`, `text`
- `apps/api/internal/postgres/backup_snapshot_test.go`: `TestBackupReadsOneSnapshot`
- `apps/api/internal/postgres/backup_document_test.go`: `TestBackupIsWrittenAsOneEncodedDocument`, `TestBackupRevisionBelongsToItsRows`
