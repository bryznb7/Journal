# 0020. The storage cap refuses only growth past it, and keeps undo working at the cap

Status: Accepted.
Recorded: 2026-12-01, from code comments; amended 2026-12-07 for the storage counter and the store's cap, 2026-12-08 for journal import, and 2026-12-09 for end-to-end encryption.
Related: [0067](0067-storage-counter.md), [0069](0069-journal-import.md).

## Context

Each account is capped at 56 MiB.
The cap was 40 MiB until end-to-end encryption (ADR 0076): an encrypted day stores about a third more bytes than its text, plus an encrypted excerpt, so the same writing needs about 56 MiB.
A cap that refused every write over it would trap a full account: it could not shorten text or undo an accidental clear.
A journal save can also write a version copy of the old text, so a plain cap would refuse the save because of its own copy.
A client could mark every save as a snapshot and grow without limit if copies were always free.

## Decision

Each capped write runs through `beginCapped`: a transaction with `lock_timeout` 3 s that takes the user's row lock and reads the account's size, the `users.storage_bytes` counter (ADR 0067), in the same statement (`LockStorageBytes`).
The caller must roll back the transaction it returns (a deferred `Rollback`), and a lock wait that times out becomes `ErrBusy`.
`checkCap` reads the counter again after the write and refuses the write with `ErrStorageFull` only when it leaves the account over the cap and larger than it was before, so shrinking and deleting always work.
The cap is the store's `storageCap`, which `NewStore` sets from `maxUserStorageMiB`; it is not a package variable, so a test lowers it on its own store and can run in parallel.
Stored bytes are the encrypted text plus its encrypted excerpt, so every size below counts both.
In a journal save, the 10-minute interval copy is skipped when `before + len(content) + len(excerpt) + 256` passes the cap, which is the account size after the save with the copy: history pauses near the cap, the day's writing does not.
Copies for a clear or a halving, and for a snapshot whose text is no longer than the old, are exempt from the check, since they only move bytes the account already held: an accidental clear stays undoable, and a resumed draft (always a snapshot) can shrink the day while over the cap.
Copies made because another device replaced the text are never exempt.
An import runs each of its chunks through `beginCapped` too, and the copies it makes of the days it replaces are never exempt, so a chunk that would pass the cap writes nothing (ADR 0069).
Pruning to 20 versions per day bounds the overshoot, and past twice the cap a copy counts again, so a client that marks every save as a snapshot cannot grow without limit.
`TestStorageCapFixture` writes the cap in MiB and the `ErrStorageFull` message to `apps/api/internal/postgres/testdata/storage-cap.json`, and fails while that file is missing or stale; every other place that states the number is checked against the file rather than written beside it.

## Consequences

An account can sit above the cap, up to about twice it through exempt copies, and still save shorter text.
A capped write costs two primary-key reads of the counter, whatever the size of the account.
Changing `maxUserStorageMiB` fails the Go tests until `storage-cap.json` is written again, and then `npm test` names each stale copy: the Help sentence (`help.test.ts`), and `docs/reference/storage-cap.md` and this record (`docs.test.ts`); the handler test and the `storage_full` e2e test build the message from the constant or the file, so they hold no copy.

## Code

- `apps/api/internal/postgres/storage.go`: `beginCapped`, `checkCap`, `withCap`, `maxUserStorageMiB`, `ErrStorageFull`
- `apps/api/internal/postgres/store.go`: `Store.storageCap`, `NewStore`
- `apps/api/internal/postgres/journal.go`: `Store.SaveDailyEntry`
- `apps/api/internal/postgres/import.go`: `Store.ImportDailyEntries`
- `apps/api/db/queries/storage.sql`: `LockStorageBytes`, `StorageBytes`
- `apps/api/internal/postgres/storage_test.go`: `TestStorageCapFixture`
- `apps/web/test/help.test.ts`, `apps/web/test/docs.test.ts`, `apps/web/e2e/daybook.spec.ts`: readers of `storage-cap.json`
