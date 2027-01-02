# 0097. The backup ETag names the backup format

Status: Accepted.
Recorded: 2026-12-29.
Related: [0076](0076-end-to-end-encryption.md), [0096](0096-backed-up-settings-move-the-backup-etag.md), [0111](0111-an-edited-journal-downloads-only-its-changed-rows.md).

## Context

The browser keeps the backup it downloaded and sends its `ETag` as `If-None-Match`, and a 304 makes it reuse that copy (ADR 0076).
The `ETag` was `users.content_rev` alone, which moves with writes and not with releases.
A release that changed the backup format, as places did from 5 to 6, left the tag alone, so a browser kept reading a copy in the old format until the account's next write.

## Decision

The `ETag` of `GET /api/backup` is `BackupSchemaVersion` and `content_rev`, as in `"6-42"`.
A new format version therefore matches no saved tag, and each browser downloads the backup again.
The browser compares and returns the tag without reading it, so the web app needs no change.
ADR 0111 adds a fingerprint of the rows after `content_rev`.

## Consequences

Every change to the backup document's shape must raise `BackupSchemaVersion`, or saved copies of the old shape are reused until the next write.
The first request after the release that adds the version downloads the full backup once, and so does the first after a later format change or a rollback across one.

## Code

- `apps/api/internal/httpapi/backup_routes.go`: `registerBackupRoutes`
- `apps/api/internal/postgres/backup.go`: `BackupSchemaVersion`
- `apps/api/internal/httpapi/backup_routes_test.go`: `TestBackupDownloadDoesNotReuseACopyOfAnotherFormat`
