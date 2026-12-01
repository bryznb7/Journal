# 0020. The storage cap refuses only growth past it, and keeps undo working at the cap

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

Each account is capped at 40 MiB.
A cap that refused every write over it would trap a full account: it could not shorten text or undo an accidental clear.
A journal save can also write a version copy of the old text, so a plain cap would refuse the save because of its own copy.
A client could mark every save as a snapshot and grow without limit if copies were always free.

## Decision

Each capped write runs through `beginCapped`: a transaction with `lock_timeout` 3 s that takes the user's row lock and measures the account with `UserStorageBytes` before the write.
The caller must roll back the transaction it returns (a deferred `Rollback`), and a lock wait that times out becomes `ErrBusy`.
`checkCap` refuses a write with `ErrStorageFull` only when it leaves the account over the cap and larger than it was before, so shrinking and deleting always work.
In a journal save, the 10-minute interval copy is skipped when `before + len(content) + 256` passes the cap, which is the account size after the save with the copy: history pauses near the cap, the day's writing does not.
Copies for a clear or a halving, and for a snapshot whose text is no longer than the old, are exempt from the check, since they only move bytes the account already held: an accidental clear stays undoable, and a resumed draft (always a snapshot) can shrink the day while over the cap.
Copies made because another device replaced the text are never exempt.
Pruning to 20 versions per day bounds the overshoot, and past twice the cap a copy counts again, so a client that marks every save as a snapshot cannot grow without limit.

## Consequences

An account can sit above the cap, up to about twice it through exempt copies, and still save shorter text.
Each capped write measures the account twice; that is tracked as an issue.

## Code

- `apps/api/internal/postgres/storage.go`: `beginCapped`, `checkCap`, `withCap`, `MaxUserStorageBytes`
- `apps/api/internal/postgres/journal.go`: `Store.SaveDailyEntry`
- `apps/api/db/queries/storage.sql`: `UserStorageBytes`
