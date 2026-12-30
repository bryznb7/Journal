# Server scripts

Use this page to look up what the scripts on the production server and the owner's PC read, print and change.
What a backup run does step by step, on the server and on a Windows PC, is in [Backups](backups.md).

## Backup scripts

- Full database backups use custom-format `pg_dump` from `nowment-self-db-1` into ignored `data/backups/`.
- `scripts/backup-postgres.sh` is the Linux server job (run from cron): one exported-snapshot dump plus a `.counts` file taken from `scripts/db-counts.sql` (read-only row counts, no emails, six per-user table counts including `journal_versions`, and global counts of sessions, account tokens, push subscriptions and `media` rows), then the media volume streamed out of the api container (`dc exec -T api tar -C /data/media -cf - .`) into `data/backups/media.tar`, replaced each night, a `restic backup` of the dump, its counts and `media.tar`, `restic forget` keeping 14 daily and 8 weekly snapshots, then deletion of local dumps older than `NOWMENT_BACKUP_KEEP_DAYS` (default 7) only after the copy succeeded, a disk check against `NOWMENT_BACKUP_MAX_DISK_PCT` (default 85), the `OK` line in `data/backups/backup.log` last, and a heartbeat ping to `NOWMENT_BACKUP_PING_URL`.
- Any failure appends a `FAILED` line and pings `/fail` through an exit trap; a failed media copy logs `FAILED media`, leaves no `media.tar.partial`, and copies nothing to restic.
- The tar holds only ciphertext and is taken after the dump, so every row in the dump has its file unless the item was deleted in between; it is restored with `tar -xf` in the api container as the `nowment` user ([Restore production](../how-to/restore-production.md)).
- `scripts/backup-postgres.sh` and `scripts/ops-alert.sh` read each `NOWMENT_*` setting under its old `DAYBOOK_*` name when the new one is missing or blank ([Old names](settings.md#old-names)).
- `--dump-only DIR` writes only the dump and counts (no `media.tar`), and `--check DUMP` restores into a throwaway PostgreSQL container and compares counts.
- `scripts/backup-postgres.ps1` is the job for a stack on a Windows PC: a dump and every photo and audio file into `data/backups/`, an encrypted restic copy of both in an operator-specified folder, a check of that copy, then the removal of expired copies, with the server job's retention.
- [Back up the local database](../how-to/back-up-the-local-database.md) records its setup, a daily Windows Task Scheduler task, an isolated restore check using an ephemeral, network-isolated PostgreSQL 18 container, and a full restore.
- Full dumps include the push endpoints and reminder columns, so keep the `deploy/.env` VAPID keys with the backups, or run `DELETE FROM push_subscriptions` after restoring onto a stack with other keys.
- `scripts/move-to-nowment.ps1` moves the stack on a Windows PC to the Nowment names, once ([The data move](backups.md#the-data-move)).
- The `.ps1` script's second folder must be on another drive or sync off the computer for drive-loss protection.

## Alert check

- `scripts/ops-alert.sh` is the ten-minute server check (cron, from the repository root): it pings `NOWMENT_ALERT_PING_URL`, or its `/fail` URL when anything is wrong, and prints counts only, never a log line or a secret.
  Its outputs are `errors` (`"level":"ERROR"` lines in the api log of the last 11 minutes), `near_limit` (the `email sending near daily limit` warning), `test_keys` (Cloudflare test secrets in the running api container's environment, read with `docker inspect`, not from logs), `disk_pct` (against `NOWMENT_BACKUP_MAX_DISK_PCT`, default 85), `logs=unreadable` when the log read fails, `cert_days` or `cert=unknown` (the site certificate of the `NOWMENT_ORIGIN` host from `deploy/.env`, failing under 14 days) and `restarted` (api, web, db and proxy containers Docker restarted, `RestartCount` above 0, within the last 11 minutes; a deploy recreates them with `RestartCount` 0, so it does not count).

## Storage counts

- `scripts/storage-bytes.sql` prints one `storage|<largest account bytes>|<accounts over 42 MiB>|<largest account's version bytes>` line with no ids; run it through stdin into the db container ([Storage](../how-to/operate-the-server.md#storage)), never with `-f`, since the file is not inside the container.
  It repeats the five subqueries of `apps/api/db/queries/storage.sql`, which the AC-27 test in `apps/web/test/operations.test.ts` checks.

## Usage counts

- `scripts/usage-counts.sql` prints one `usage|<day>|<created>|<verified>|<wrote>` line of aggregate counts for a calendar day in Asia/Taipei (yesterday unless `-v day=YYYY-MM-DD` is passed).
- `created` counts accounts created that day, so a sign-up redone after its unverified account was purged counts again.
- `verified` is a stock, not a flow: every verified account created up to the end of that day, as seen when the script runs.
- `wrote` counts distinct accounts that created or updated a journal day or created a thought that day; a later edit moves `updated_at`, so a day counted after the fact is a lower bound.
  It is read-only (`BEGIN READ ONLY`) and sets `\set QUIET on` so the daily cron output holds only that line, appended to `data/backups/usage.log` on the server; `node scripts/ops-check.mjs --usage <file>` validates and summarises a pasted log.
