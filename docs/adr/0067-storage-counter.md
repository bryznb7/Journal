# 0067. Account size is a counter kept by triggers, and every writer of an account takes its row lock first

Status: Accepted.
Recorded: 2026-12-07, issue #71.
Related: [0020](0020-storage-cap.md), [0021](0021-journal-version-history.md).

## Context

The storage cap (ADR 0020) needs the account's size before and after each capped write, and autosave makes the journal save the hottest write.
`UserStorageBytes` sums every row of five tables for the account, so measuring it twice per write cost time in proportion to the account: on a throwaway account of 39 MiB in about 13,000 rows, a save took 5 to 6 ms at the median against about 2 ms for a small account.
A counter kept by the store would have to follow every path that changes those rows: journal saves with their version copies and pruning, thought, thought type and wishlist writes, a thought type delete that clears thoughts' types, clearing a day's versions, restore, and the cascades of account deletion and of the unverified-account purge.

## Decision

`users.storage_bytes` holds the account's size in the units of `UserStorageBytes`: the byte length of the counted text columns plus 256 bytes per row.
Migration `000017` adds it, backfills every account, and adds `count_storage_bytes`, one statement-level trigger function with insert, update and delete triggers on `daily_entries`, `journal_versions`, `thoughts`, `wishlist_items` and `thought_types`.
Each trigger reads the statement's transition tables, sums the change per user and adds it to that user's counter in the same transaction, so every writer and every cascade keeps the counter exact without the store doing anything, and an empty statement or a change of zero writes nothing.
The function holds one size expression per table, written like the five parts of `UserStorageBytes`; `UserStorageBytes` stays as the reference, and `TestStorageBytesCounterMatchesTheSum` compares the two after every step of a randomized run of every write kind, refused writes, restores and account deletions included.
`TestStorageBytesMigrationBackfillsEveryAccount` runs the migration's down and up files on accounts with data and compares the backfill with the same reference.
Restore sets `daybook.recount_storage` for its transaction, so the triggers skip its row-by-row inserts, then turns it off and sets the counter once from `UserStorageBytes`: one trigger per inserted row would update the same user row thousands of times in one transaction, and restore took three times as long that way.
Every write to the counted tables takes the user's row lock before it touches a row: capped writes through `beginCapped`, the uncapped deletes and `DeleteJournalVersions` through `withUserLock`, restore through `LockBackupUser`, and account deletion and the purge by deleting the user row itself.
The trigger's update of the user row therefore never waits behind a writer that holds content rows of the same account; a delete that locked its row first and the user row last would deadlock with a capped write of that row, which `TestDeletesWaitForTheUserLockBeforeTheirRows` shows.

## Consequences

A capped write reads the counter by primary key, so its cost no longer grows with the account: the same 39 MiB account saves in about 2 ms, like a small one.
The trigger plans its statement on each call, which adds about 0.2 ms to a write that changes counted bytes.
`TRUNCATE`, `session_replication_role = replica` and disabled triggers bypass the counter; nothing in the app uses them, and running the migration's backfill statement again repairs a counter that drifted.
A new table whose bytes count toward the cap needs the three triggers, a part in `UserStorageBytes` and `scripts/storage-bytes.sql`, and a write kind in the randomized test; a new writer of a counted table must take the user's row lock first.
An older api run against this schema in an additive rollback still keeps the counter exact, but its deletes lock the user row last, so a delete and a capped write of the same row can deadlock and PostgreSQL aborts one of them.
Rolling back `000017` with `down` loses only derived data.

## Code

- `apps/api/db/migrations/000017_add_storage_bytes.up.sql`: `count_storage_bytes`, the `*_storage_insert`, `*_storage_update` and `*_storage_delete` triggers, the backfill
- `apps/api/db/queries/storage.sql`: `UserStorageBytes`, `LockStorageBytes`, `StorageBytes`, `SetStorageBytes`
- `apps/api/internal/postgres/storage.go`: `beginCapped`, `checkCap`, `withUserLock`
- `apps/api/internal/postgres/backup.go`: `Store.RestoreBackup`
- `apps/api/internal/postgres/thoughts.go`, `wishlist.go`, `journal.go`: the deletes
- `apps/api/internal/postgres/storage_counter_test.go`
