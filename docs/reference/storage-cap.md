# Storage cap

Use this page to look up how much text an account can store, how its size is counted, and which writes are checked.
The decisions are [ADR 0020](../adr/0020-storage-cap.md) for the cap and [ADR 0067](../adr/0067-storage-counter.md) for the counter.

## The cap

- Each account is capped at 56 MiB (`maxUserStorageMiB` in `internal/postgres/storage.go`, which `NewStore` sets as the store's `storageCap`; a test lowers the cap on its own store).
- Photos and audio have their own counter and 1 GiB limit (`media.MaxAccountBytes`, which a test lowers through the store's `mediaCapBytes`) and are not part of this cap.

## How size is counted

- An account's size is `users.storage_bytes`: the byte length of the stored envelopes, which are `daily_entries` content, excerpt and place, `journal_versions` content and excerpt, thought title, content, excerpt and place, wishlist title, notes and category, and thought type names, plus 256 bytes per row.
- The statement-level triggers of `count_storage_bytes` (migration `000017`, extended by `000019`, `000021` and `000023`) on those five tables add each insert, update and delete to the counter in the writer's transaction, cascades included (ADR 0067).
- `UserStorageBytes` in `db/queries/storage.sql` computes the same sum from the rows, and `TestStorageBytesCounterMatchesTheSum` compares the two after every step of a randomized run of every write kind except a place, restores and account deletions included; the place tests in `internal/postgres/place_test.go` compare them after each place write, and `TestEncryptionMigrationBackfillsPreviewsAndKeepsTheCounter` after running every down file from the newest to `000019` and every up file again, with a place stored.
- Restore sets `nowment.recount_storage` for its transaction, so the triggers skip its row-by-row inserts, and then sets the counter once from `UserStorageBytes`; the triggers accept `daybook.recount_storage` too, which the previous API sets (ADR 0098).

## Checked writes

- Every write to those tables takes the user's row lock before its rows (capped writes and the journal import in `beginCapped`, the thought, thought type and wishlist deletes and `DeleteJournalVersions` in `withUserLock`, restore with `LockBackupUser`, account deletion by deleting the user row), so the trigger's update of the user row cannot deadlock with another write of the account.
- A settings save takes the same lock first (`withUserLock` in `Store.UpdateSettings`), because the trigger on `app_settings` updates the user row when the appearance, accent or birth date changes (ADR 0096).
- The ten covered writes (journal save, journal import, a day's place, thought type create and rename, thought create and update, a thought's place, wishlist create and update) run in a transaction under the user's row lock, read the counter before and after the write, and return 413 `storage_full`, with a message built from the constant, when they leave the account over the cap and larger than it was; a write that does not grow the account always succeeds, and deletes and restore are not checked.
- In a journal save the 10-minute interval copy is skipped when `before + len(content) + len(excerpt) + 256` passes the cap, `other` and growing `snapshot` copies are refused, and copies for clear and halving (the new `words` 0 or under half the old) and a `snapshot` whose envelope is not longer than the old are exempt (so undo works at the cap) only up to twice the cap, with the overshoot bounded by 20 versions per day.
- The transaction sets `lock_timeout` to 3 s, and a lock wait that times out returns 503 `busy` with the transaction rolled back, so autosave retries it, a new thought's first POST included.

## Copies of the number

- `TestStorageCapFixture` writes the cap in MiB and the 413 message to `internal/postgres/testdata/storage-cap.json` and fails while that file is missing or stale; `help.test.ts` and `docs.test.ts` (this page and ADR 0020) compare their copy of the number with the file, and the handler test and the `storage_full` e2e test build the message from `ErrStorageFull` or the file, so changing the constant fails every stale copy.
