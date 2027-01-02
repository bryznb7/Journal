# Backup and restore in the API

Use this page to look up what the per-account backup holds, what a restore accepts, and how heavy reads are limited.
For the server's full database backups, see [Backups](backups.md).
Each route's parameters, body and answers are in the [HTTP API reference](openapi.yaml).

## The backup document

- Settings exports and restores are scoped to one account and exclude account records.
- `GET /api/backup` answers the sealed schema 6 document (`BackupSchemaVersion`): every text is an envelope as stored, each day also carries its sealed `excerpt` and plain `words`, and each day and thought carries its `place` envelope or `null`.
- The backup holds no photos or audio; a restore keeps the items of days and deletes those of thoughts (see [Photos and audio in the API](photos-and-audio-in-the-api.md)).
- `POST /api/restore` accepts at most 72 MiB (`maxRestoreBodyBytes`), so `GET /api/backup` builds the indented document into a temporary file first and returns 413 `backup_too_large` instead of the document when it is larger; every exported backup is therefore restorable.
- The document carries `ETag: "<BackupSchemaVersion>-<content_rev>"` (ADR 0097), and a request whose `If-None-Match` equals it gets 304 with `Cache-Control: no-store` and no body, after one counter read, without reading the rows and without taking the heavy-read slot, so it is answered while another device downloads.
- `WriteBackup` reads the revision of the `ETag`, settings, entries, thought types, thoughts and wishlist in one read-only REPEATABLE READ transaction, 200 rows at a time (`backupBatchRows`), so a write from another device during the export cannot leave a thought whose type is missing.

## Restore

- `backup.Parse` accepts only schema 6 (400 `invalid_backup` "Unsupported backup schema." otherwise), with every text an envelope within its limit ("Backup contains invalid text."), each day's `words` present, a `place` key on every day and thought (its value `null` or an envelope within `MaxPlaceBytes`, else "Backup contains an invalid place."), and every wishlist item's `timeframe` `custom`.
- The browser makes that document: Settings reads a plain schema 1 to 5 file (`readPlainBackup` in `lib/backup.ts`) and seals it with the journal key (`sealBackup`) before posting it, so a restore never sends plain text.

## Markdown export and print

- Settings also exports a year or all entries as Markdown (`nowment-journal-<year|all>.md`, headed `# Nowment journal`), built in the browser from `GET /api/backup?markdown=1` (`loadMarkdownDocument` in `lib/backup.ts`, whose error text the Markdown card shows): that form returns the sealed days only (`WriteJournal`, schema 6, each day with its `place`, no thoughts or wishlist), as compact unescaped JSON with `Cache-Control: no-store`, no `ETag`, no `Content-Disposition` and no size guard, which the sealed API client opens, so an account whose backup is too large to download can still export its text; the file is plain text and cannot be restored.
- The print view (`/print`, ADR 0070) reads the same form and keeps the requested date range in the browser; no API route takes a range.

## Heavy reads

- `GET /api/backup` (both forms), `POST /api/restore`, `POST /api/import`, `GET /api/journal/versions/{date}` and `GET /api/journal/versions/{date}/previews` share one in-flight slot per account (`heavyReads` in `heavy_reads.go`): a second request waits up to `heavyReadWait` (10 s) for the slot, then gets 429 `rate_limited` without a store call, so another device's export does not break conflict recovery or the backup download (a client that disconnects while waiting is dropped silently).
- `GET /api/backup` releases the slot once its file is built, before the first byte is sent, so a slow download holds up nothing else of the account; building also takes one of `maxConcurrentBuilds` (2) server-wide slots, with a wait of `heavyReadWait` and then 503 `busy`.
- The API sends the file with a `Content-Length` and keeps it until the download ends (`download_files.go`, ADR 0016): at most `maxDownloadsPerAccount` (4) downloads per account, a further one waiting `heavyReadWait` and then getting 429 `rate_limited`, and at most `maxDownloadFileBytes` (1 GiB) for all files together, past which a build gets 503 `busy`.
- A download whose client takes nothing for `downloadStall` (5 minutes) is cut off; a slow one that keeps moving has no time limit.
- The file is in the temporary folder of the API container (`/tmp`, or `TMPDIR`) and has no name while it holds data, so nothing is left after a crash; when the folder is full or missing, the answer is 500 `storage_error` and the log line `download file` gives the reason.
- A restore or an import also takes one of `maxConcurrentRestores` (2) server-wide slots, waiting up to `heavyReadWait` and then answering 503 `busy`; it takes both slots before reading its body, because buffering and decoding up to 72 MiB is what uses the memory.
- `GET /api/journal/versions/{date}/{id}` reads one text, like `GET /api/journal/{date}`, and takes no slot, so an export never delays opening a version.

## What is left out

- Reminder settings and subscriptions are excluded from the per-account export and untouched by restore; journal versions are excluded from the export and cleared by restore (the cascade from `ClearBackupDailyEntries`).
