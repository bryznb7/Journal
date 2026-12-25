# 0093. Windows backups use restic in the synced folder, and delete only what they made

Status: Accepted.
Recorded: 2026-12-25.
Related: [0022](0022-backup-round-trip.md), [0077](0077-photos-and-audio.md), [0081](0081-product-name-is-display-text.md), [0091](0091-documentation-starts-with-a-security-contact-a-register-and-the-runbook.md).
Issue: [#164](https://github.com/bryznb7/Journal/issues/164).

## Context

`scripts/backup-postgres.ps1` backs up a stack that runs on a Windows PC.
It copied only the database, left the copy unencrypted in a synced cloud folder, and never deleted anything.
Losing the PC would have lost every photo and recording, and a deleted account stayed readable in the backups without limit, which `/privacy` and `/delete-account` deny.

## Decision

The script makes the same promises as the server job, with the same tool.

- **restic, in a `restic` folder inside the second folder.**
  It encrypts, removes duplicates and expires copies itself, and the public pages already name it.
  An encrypted file per day would store every photo again each day.
- **One password, kept twice:** in a file under `%USERPROFILE%\.nowment` that only the owner's Windows account can read, for the scheduled run, and in the owner's password manager, for the day the PC is gone.
- **Setup is a separate switch.**
  A run that finds no encrypted store fails; it never creates one, because a missing or unsynced folder would otherwise start an empty store without anyone noticing.
- **No older dump or encrypted copy is deleted before the new copy is verified.**
  The run reads back all stored data (`restic check --read-data`), restores the dump and compares its hash, and compares the name and size of every photo and audio file.
  It also expires nothing while the stack has fewer photo and audio files than its database lists, because a lost volume would otherwise age out the last good copies.
  The local media folder is the exception: a complete new copy replaces it at once, as `media.tar` is on the server.
- **Expiry goes by date,** with `--keep-within-daily 14d --keep-within-weekly 56d`, because a PC is not on every day and `--keep-daily 14` counts only the days that have a copy.
- **The script deletes only files it named itself,** `nowment-<UTC stamp>.dump`.
  The older `daybook-*.dump` files are the owner's to delete, after a restore has been tested.
  ADR 0081 keeps the name of an existing identifier; this is a new kind of file, and the new name is what tells the two apart.

## Consequences

Losing the password loses the encrypted copies; there is no way back in.
Reading back all stored data takes longer as the photos grow; `--read-data-subset` is the next step when a run gets too slow.
A synced folder also syncs a deletion, so the provider's recycle bin holds expired files, still encrypted, for about 30 days more, and the public pages say so.
The local dump stays unencrypted as a file, as on the server.
`deploy/.env` is not in the backup, so the owner keeps a copy of it in the password manager.

## Code

- `scripts/backup-postgres.ps1`: `Initialize-Store`, `Save-LocalCopies`, `Confirm-EncryptedCopy`, `Remove-ExpiredCopies`.
- `test/backup-postgres-windows.test.js`: the rules above, and the retention numbers against `scripts/backup-postgres.sh`.
- `docs/how-to/back-up-the-local-database.md` and `docs/reference/backups.md`.
