# Backup and restore in the API

Use this page to look up what the per-account backup holds, what a restore accepts, and how heavy reads are limited.
For the server's full database backups, see [Backups](backups.md).
Each route's parameters, body and answers are in the [HTTP API reference](openapi.yaml).

## The backup document

- Settings exports and restores are scoped to one account and exclude account records.
- `GET /api/backup` answers the sealed schema 6 document (`BackupSchemaVersion`): every text is an envelope as stored, each day also carries its sealed `excerpt` and plain `words`, and each day and thought carries its `place` envelope or `null`.
- The backup holds no photos or audio; a restore keeps the items of days and deletes those of thoughts (see [Photos and audio in the API](photos-and-audio-in-the-api.md)).
- `POST /api/restore` accepts at most 72 MiB (`maxRestoreBodyBytes`), so `GET /api/backup` builds the indented document first and returns 413 `backup_too_large` instead of the document when it is larger; every exported backup is therefore restorable.
- The document carries `ETag: "<BackupSchemaVersion>-<content_rev>-<fingerprint>"` (ADRs 0097 and 0111), and a request whose `If-None-Match` equals it gets 304 with `Cache-Control: no-store` and no body, after `BackupVersion` read the counter and a hash of the rows without their long texts; the 304 still takes the heavy-read slot.
- `ExportBackup` reads settings, entries, thought types, thoughts and wishlist in one read-only REPEATABLE READ transaction, so a write from another device during the export cannot leave a thought whose type is missing.

## The changes since a saved copy

- A browser that holds at least 256 KiB of sealed text adds `X-Nowment-Changes: wanted` to `GET /api/backup`; when the tag does not match, the API then answers 204 with no body and reads no texts.
- `POST /api/backup/changes` takes an `application/octet-stream` body, a big-endian 32-bit hash for each row of the copy in document order, and answers the compact document with only the rows the copy lacks, plus `removed` (the positions in that list of the rows that are gone) and `digest` (ADR 0111).
- `X-Nowment-Changes: mismatched` on a whole download means that the copy built from the changes did not match the digest, and the API logs `backup changes did not rebuild the backup` at WARN.
- A row's mark is its list's name and its fields in order, each present value after a `+` and each field and the name followed by a NUL, then a line feed; an envelope counts as its first 19 characters.
  The hash is FNV-1a of the mark, and the digest is the base64url SHA-256 of all marks in document order.
- `BackupChanges` reads the version, the marks and the changed rows in one read-only REPEATABLE READ transaction, and answers 413 `too_many_changes` before it reads the rows when they pass 8 MiB (`maxBackupChangesBytes`).

## Restore

- `backup.Parse` accepts only schema 6 (400 `invalid_backup` "Unsupported backup schema." otherwise), with every text an envelope within its limit ("Backup contains invalid text."), each day's `words` present, a `place` key on every day and thought (its value `null` or an envelope within `MaxPlaceBytes`, else "Backup contains an invalid place."), and every wishlist item's `timeframe` `custom`.
- The browser makes that document: Settings reads a plain schema 1 to 5 file (`readPlainBackup` in `lib/backup.ts`) and seals it with the journal key (`sealBackup`) before posting it, so a restore never sends plain text.

## Markdown export and print

- Settings also exports a year or all entries as Markdown (`nowment-journal-<year|all>.md`, headed `# Nowment journal`), built in the browser from `GET /api/backup?markdown=1` (`loadMarkdownDocument` in `lib/backup.ts`, whose error text the Markdown card shows): that form returns the sealed days only (`ExportJournal`, schema 6, each day with its `place`, no thoughts or wishlist), as compact unescaped JSON with `Cache-Control: no-store`, no `ETag`, no `Content-Disposition` and no size guard, which the sealed API client opens, so an account whose backup is too large to download can still export its text; the file is plain text and cannot be restored.
- The print view (`/print`, ADR 0070) reads the same form and keeps the requested date range in the browser; no API route takes a range.

## Heavy reads

- `GET /api/backup` (both forms), `POST /api/backup/changes`, `POST /api/restore`, `POST /api/import`, `GET /api/journal/versions/{date}` and `GET /api/journal/versions/{date}/previews` share one in-flight slot per account (`heavyReads` in `heavy_reads.go`): a second request waits up to `heavyReadWait` (10 s) for the slot, then gets 429 `rate_limited` without a store call, so another device's export does not break conflict recovery or the backup download (a client that disconnects while waiting is dropped silently).
- A restore or an import also takes one of `maxConcurrentRestores` (2) server-wide slots, waiting up to `heavyReadWait` and then answering 503 `busy`; it takes both slots before reading its body, because buffering and decoding up to 72 MiB is what uses the memory.
- `POST /api/backup/changes` takes the slot after it has read its body and frees it before it writes the answer, so a slow connection does not hold it.
- `GET /api/journal/versions/{date}/{id}` reads one text, like `GET /api/journal/{date}`, and takes no slot, so an export never delays opening a version.

## What is left out

- Reminder settings and subscriptions are excluded from the per-account export and untouched by restore; journal versions are excluded from the export and cleared by restore (the cascade from `ClearBackupDailyEntries`).
