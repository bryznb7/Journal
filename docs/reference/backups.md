# Backups

Use this page to look up what `scripts/backup-postgres.sh` does in a nightly run and in a `--check` run.
`dc` is the production Compose command; see [The `dc` command](../how-to/launch-the-production-server.md#the-dc-command).

## The nightly run

`scripts/backup-postgres.sh` uses `set -eu`, umask 077 and an EXIT trap: any non-zero exit, including an unbound variable, appends `<UTC time> FAILED <reason>` to `data/backups/backup.log`, pings `<url>/fail` and exits 1.
Times use `date -u +%FT%TZ`.
A run does the following:

1. Dump and counts from one snapshot: one `psql` session opens `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` and runs `SELECT pg_export_snapshot()`; `dc exec -T db pg_dump -Fc --snapshot=<id>` writes `daybook-<UTC yyyyMMdd-HHmmss>.dump.partial`; `db-counts.sql` then runs in the same transaction into `<dump>.counts.partial`, which commits.
   Both are renamed on success.
2. Photos and audio: `dc exec -T api tar -C /data/media -cf - .` streams the media volume (ciphertext only) out of the api container into `data/backups/media.tar.partial`, which is renamed to `media.tar` on success, replacing the previous night's.
   Taken after the dump, it holds the file of every row in the dump unless the item was deleted in between.
   A failure appends `FAILED media`.
3. Runs `restic backup <dump> <dump>.counts data/backups/media.tar`, then `restic forget --group-by host --keep-daily 14 --keep-weekly 8 --prune`.
   Every dump has a new path, so restic's default grouping would never forget anything.
4. Deletes local dumps older than `DAYBOOK_BACKUP_KEEP_DAYS`, only now that the copy succeeded: `find data/backups -maxdepth 1 -name 'daybook-*.dump*' -mtime +$KEEP -delete`.
   It never touches `backup.log`, `media.tar` or other files.
5. Fails when `/` is more than `DAYBOOK_BACKUP_MAX_DISK_PCT` (default 85) used.
6. Appends `<UTC time> OK <dump> <sha256>`, as the last line of a good run.
7. Pings `DAYBOOK_BACKUP_PING_URL`.

The crontab line is in [launch step O6](../how-to/launch-the-production-server.md#launch-in-order):

```sh
30 19 * * * . "$HOME/.daybook-backup.env" && bash "$HOME/daybook/scripts/backup-postgres.sh" >> "$HOME/daybook-backup-cron.log" 2>&1
```

`--dump-only <dir>` runs step 1 only, into `<dir>`, with no `media.tar`, log, restic, prune or ping.
The script never starts a stopped database or api: `dc exec` fails, and so does the run.

## The `--check` run

`scripts/backup-postgres.sh --check <dump>` does the following:

1. Starts the db image, read from the `postgres:` line of `docker compose -f deploy/compose.yaml config --images`, with `--network none`.
2. Waits for `pg_isready -h 127.0.0.1` (the entrypoint's temporary init server answers only on the socket).
3. Streams the dump over stdin: `docker exec -i <c> pg_restore -U daybook -d daybook --exit-on-error --no-owner --no-acl < <dump>`.
4. Runs `db-counts.sql` on the restored copy and diffs the result with `<dump>.counts`.
5. Prints `counts match` or the diff, removes the container, and exits 0 or 1.

The [restore drill](../how-to/run-the-restore-drill.md) runs this check every month on a copy from the off-server backup.
