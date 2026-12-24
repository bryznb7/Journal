# Reference

Each page here lists facts to look up, not steps to follow.

## Accounts and security

- [Account data and routes](account-data-and-routes.md): where account data is stored, the account routes and their body limits.
- [Sign-in and sessions](sign-in-and-sessions.md): how a password sign-in is checked, what a session holds and what ends it.
- [Rate limits](rate-limits.md): how often the account routes can be called.
- [Journal keys and password resets](journal-keys-and-password-resets.md): how the wrapped journal keys are stored and replaced.
- [Two-factor sign-in](two-factor-sign-in.md): authenticator codes and recovery codes.
- [Passkeys](passkeys.md): how passkeys are stored, added, used and removed.
- [Sign-up and the bot check](sign-up-and-bot-check.md): who may register, and what the bot check answers.
- [Account email](account-email.md): verification, reset and email-change links, and how mail is sent.

## API and storage

- [API process and jobs](api-process-and-jobs.md): what the API starts, which package owns what, and the background jobs.
- [Product routes](product-routes.md): health, the private routes, memories, reviews and version history.
- [Reminders](reminders.md): when a reminder is sent, and how the scheduler claims and retries it.
- [Request conventions](request-conventions.md): request headers, response shape fixtures and the version handshake.
- [Encryption and envelopes](encryption-and-envelopes.md): what an envelope is, the write gate and the encryption routes.
- [Photos and audio in the API](photos-and-audio-in-the-api.md): files, limits and routes for photos and audio.
- [Places in the API](places-in-the-api.md): how a place is stored and set.
- [Migrations](migrations.md): what each migration adds and what its down file loses.
- [Backup and restore in the API](backup-and-restore-in-the-api.md): the per-account backup, restore, and the limit on heavy reads.
- [Journal import in the API](journal-import-in-the-api.md): what `POST /api/import` accepts and writes.
- [Storage cap](storage-cap.md): how much text an account can store, and how it is counted.

## Operations

- [Compose stack](compose-stack.md): the containers, images, volumes and ports, locally and in production.
- [Settings](settings.md): what each setting does, which service reads it, and what an empty or wrong value does.
- [Security headers and logs](security-headers-and-logs.md): the headers each response carries and what the logs may hold.
- [Server scripts](server-scripts.md): what the backup, alert, storage and usage scripts read and print.
- [Backups](backups.md): what `scripts/backup-postgres.sh` does in a nightly run and in a `--check` run.
- [Production settings edge cases](production-settings-edge-cases.md): how the invite list, backups and time zones behave at their edges.
- [Operations checks](operations-checks.md): what `scripts/ops-check.mjs` checks, prints and refuses.
- [Personal data register](personal-data.md): each kind of personal data Nowment keeps, why, where, who can read it, for how long, and how it is deleted.

## Development workflow

- [Lifecycle paths](lifecycle-paths.md): what each `/sdlc` path does, which file it follows and which gates it has.
- [Lifecycle scripts and labels](lifecycle-scripts-and-labels.md): the scripts behind `/sdlc` and the GitHub labels.
- [Sweeps and comment removal](sweeps-and-comment-removal.md): what `bug-hunt`, `docs-drift` and `delete-comment` read and report.
