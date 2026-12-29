# 0096. The settings a backup holds move its ETag, through a trigger, under the account's row lock

Status: Accepted.
Recorded: 2026-12-29, issue #185.
Related: [0067](0067-storage-counter.md), [0076](0076-end-to-end-encryption.md).

## Context

`GET /api/backup` answers `users.content_rev` as its `ETag` and a 304 when `If-None-Match` matches, and the browser then reuses the backup it saved (ADR 0076).
`content_rev` moved only with writes to the five content tables and with a restore's recount, but the backup also holds `appearance_mode`, `accent_color` and `birth_date` from `app_settings`.
A settings-only change therefore left the `ETag` alone, and a browser downloaded its earlier copy with the old settings until the next content write.
`app_settings` also holds the reminder columns, which change without changing the backup.

## Decision

A row trigger on `app_settings` moves `content_rev` when an update changes `appearance_mode`, `accent_color` or `birth_date`, and only then: a reminder write, or a save of the same values, leaves it.
A trigger rather than a line in `Store.UpdateSettings` puts the rule beside the content tables' triggers, and holds for every writer of those columns.
`Store.UpdateSettings` takes the account's row lock (`withUserLock`) before it updates the settings row, as every other writer of an account does (ADR 0067), because the trigger updates the user row.
Without it, a settings save beside a restore or a reminder save, which lock the user row first, could deadlock.

## Consequences

An unchanged journal still gets its 304; a backup downloaded after a settings change holds the new settings.
A restore moves `content_rev` once more than before, through `RestoreSettings`, which changes nothing a client sees.
A new column of `app_settings` that the backup holds must join the trigger's column list and its `WHEN` clause, or the gap returns.
A settings save waits behind a running restore or import of the same account, as the other writes do.

## Code

- `apps/api/db/migrations/000022_settings_move_content_rev.up.sql`: `move_content_rev_on_settings`, `app_settings_content_rev_update`
- `apps/api/internal/postgres/store.go`: `Store.UpdateSettings`
- `apps/api/internal/postgres/storage.go`: `withUserLock`
- `apps/api/internal/postgres/encryption_test.go`: `TestContentRevMovesWithEverySettingTheBackupHolds`, `TestSettingsSaveWaitsForTheAccountLockBeforeTheSettingsRow`
