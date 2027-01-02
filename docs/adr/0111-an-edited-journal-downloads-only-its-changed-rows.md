# 0111. An edited journal downloads only its changed rows

Status: Accepted.
Recorded: 2027-01-02.
Related: [0016](0016-request-resource-bounds.md), [0022](0022-backup-round-trip.md), [0076](0076-end-to-end-encryption.md), [0096](0096-backed-up-settings-move-the-backup-etag.md), [0097](0097-the-backup-etag-names-the-backup-format.md).

## Context

Search reads a sealed copy of the whole journal in the browser, and one `ETag` covers that copy.
So one changed word made the next search download everything: 25 MB for ten years of days, 127 seconds on a slow phone connection.

The server holds nothing that says which rows changed.
`updated_at` cannot say it: a place, a deleted thought type and a restore change rows without moving it, and a deleted row leaves nothing behind.
`content_rev` is one number for the account, and it goes back when the database is restored from a dump.

## Decision

The browser tells the API which rows it holds, and the API answers the rows it lacks, the places in the browser's list of the rows that are gone, and a digest of the whole journal.

Each row has a **mark**: every field of its backup row in order, in which an envelope counts as its first 19 characters.
Those characters hold the 12-byte random IV that every seal makes new, so a sealed text that changed has another mark, and the API reads only the first bytes of each text.
A text that is not an envelope counts in full.
Both sides build the mark from whatever fields the row has, so a field added to the backup later is covered without more code.
A Go test fails when a field has a type that the two languages could write differently, or when the sample that both sides check has no value for a field.

The browser sends a 32-bit FNV-1a hash of each mark.
It only chooses which rows travel, and it does not have to be free of collisions: the answer carries the SHA-256 of all marks, read in the same transaction as the rows, and the browser compares it with the copy it built before it keeps it.
A copy that does not match is dropped, and the browser downloads the whole journal and says why in `X-Nowment-Changes: mismatched`, which the API logs as a warning without any account or content.

The first request stays `GET /api/backup` with `If-None-Match`, so an unchanged journal still costs one request and a 304.
A browser whose copy holds at least 256 KiB of sealed text adds `X-Nowment-Changes: wanted`, and the API then answers a changed journal with 204 instead of the whole document.
A smaller copy is downloaded whole, as before, because a second request would cost more than it saves on a fast connection.

The `ETag` names a fingerprint of the rows after `content_rev`, as in `"6-42-71c7cadd6a684dc7"`, because a revision can repeat after the database is restored from a dump.
PostgreSQL computes it from every column of the backup except the long texts, whose sealed excerpt and `updated_at` are in it, so it does not read them.
It takes about 4 ms for ten years of days and 3,000 thoughts.

### Options not taken

- **A revision or a tombstone per row** needs a migration and a trigger that also holds during a restore, and a restored database could still repeat a revision.
- **A list of row ids and hashes from the API** needs a second read for the rows, which can see a later state than the list.
- **Keeping the opened rows in memory**, so that an edit in the same page opens only the changed rows, made the first search on each page slower and adds code to the decrypting.
- **Sharing one download between searches started together** makes the second wait for a connection that hangs.
- **A hash of each text in PostgreSQL** reads all 25 MB for each request.

## Consequences

The document of `GET /api/backup` is unchanged, and an older web app, which sends no `X-Nowment-Changes`, still gets it whole.
An API that does not know the header ignores it and answers the whole journal, as before.
The first search after the release that adds the fingerprint, and after a rollback across it, finds another tag: it brings the changes, or the whole journal for a small copy or an older web app.
The mark is a contract between the two sides: a change to it makes every digest differ until both run the new version, which costs whole downloads and never a wrong copy.
An envelope must keep starting with a new random IV; a format that does not needs another mark.
A column added to the backup must also join `BackupFingerprint`; without it, a change of that column alone is missed only when the revision also repeats.
The browser sends the API hashes of rows the API itself holds, so the API learns only which rows the device has seen.

## Code

- `apps/api/internal/postgres/backup_changes.go`: `backupRowMark`, `backupRowHash`, `Store.BackupChanges`, `Store.BackupVersion`, `maxBackupChangesBytes`
- `apps/api/db/queries/backup.sql`: `BackupFingerprint`
- `apps/api/internal/httpapi/backup_routes.go`: `backupTag`, `X-Nowment-Changes`
- `apps/api/internal/httpapi/backup_changes_routes.go`: `registerBackupChangesRoutes`
- `apps/web/lib/snapshot-changes.ts`: `rowMark`, `rowHashes`, `applyChanges`, `worthChanges`
- `apps/web/lib/snapshot.ts`: `fetchSealedBackup`, `fetchChanges`
- `apps/api/internal/postgres/backup_changes_test.go`: `TestBackupChangesRebuildAFreshBackup`, `TestBackupRowMarkSeesAChangeInEveryField`, `TestBackupRowHashesMatchTheSharedSample`
- `apps/api/internal/postgres/testdata/backup-changes.json`: the sample both sides check their marks against
