# 0099. The PC stack moves to its new names by restoring its own backup, and the old volumes stay at most 8 days

Status: Accepted.
Recorded: 2026-12-29.
Related: [0093](0093-windows-backups-use-restic-in-the-synced-folder.md), [0094](0094-the-pc-stack-starts-again-with-docker.md), [0098](0098-internal-names-are-nowment.md).
Issue: [#177](https://github.com/bryznb7/Journal/issues/177).

## Context

Docker Compose builds volume names from the project name, so a stack started under the name `nowment-self` gets new, empty volumes.
PostgreSQL reads the database and role names only when it first fills a volume, so an existing volume keeps `daybook`.
The stack on the owner's PC holds real journals, so its data has to reach the new names without a moment when only one unproven copy exists.

## Decision

`scripts/move-to-nowment.ps1`, run by the owner at the deploy, carries out the data move.

- **The backup is what moves.**
  The api, the web app and the proxy stop, so nothing writes.
  `scripts/backup-postgres.ps1` then makes and verifies its encrypted copy, and the script restores the dump of that run as database and role `nowment`.
  The deploy so proves that the backup it relies on can be restored.
  Renaming the role and database inside a copied volume was rejected: it proves nothing about the backup.
- **Media is copied with its ownership,** and Mailpit's captured mail is not moved.
- **The copies are compared before use:** row counts and a hash of every table, computed inside PostgreSQL, and the SHA-256 of every media file.
  The output holds counts and match or mismatch, never row values.
- **A failed move puts the old stack back by itself.**
  When a step fails after the old api has stopped, a mismatch included, the script removes the new containers and volumes it made, restores the settings file, starts the old containers again and names the step that failed.
- **Nothing writes journal data to the old volumes after the api stops.**
  PostgreSQL still runs on the old one, for the backup and the comparison.
  Removing the old containers is the last step, so that a failed move can still start them, and so that Docker cannot start them after a move that worked and an older backup script cannot save outdated data.
- **An empty or outdated stack does not start.**
  `start.cmd` refuses while a `daybook-self` container exists, or while the old volumes exist without the new ones, and names the data move.
  The data move refuses when the new volumes already exist.
- **Rollback is v1.0.3 on the old volumes,** which stay at migration 000021, the last one that version ships.
  It loses what was written after the move, so its window is the deploy session, before anyone writes again.
  Later failures are fixed forward or restored from a backup.
- **The old volumes stay at most 8 days.**
  The owner may delete them once the first nightly backup of the new stack has passed a test restore, and does so within 8 days of the move.
  That is how long a local dump stays, so an account deleted after the move does not outlive what `/privacy` states.
- **Between the merge and the deploy,** the backup script uses `nowment-self`, and `daybook-self` when only that project's database container exists.

The move and the rollback are rehearsed on a throwaway project with made-up data on the same Docker Desktop, never on the real stack.

## Consequences

Nowment is down on the PC for the length of one backup, one restore and one build.
The PC needs free disk space for a second copy of the database and the media for up to 8 days.
The rehearsal is not part of GitHub Actions; a Node test pins the script's commands instead, and the pull request carries the rehearsal's output.

## Code

The tickets of #177 add `scripts/move-to-nowment.ps1`, its test, the `start.cmd` guard and the steps in `docs/how-to/`.
