# Backups

Use this page to look up what `scripts/backup-postgres.sh` does in a nightly run and in a `--check` run on the server, and what `scripts/backup-postgres.ps1` and `scripts/move-to-nowment.ps1` do on a Windows PC.
`dc` is the production Compose command; see [The `dc` command](../how-to/launch-the-production-server.md#the-dc-command).

## The nightly run

`scripts/backup-postgres.sh` uses `set -eu`, umask 077 and an EXIT trap: any non-zero exit, including an unbound variable, appends `<UTC time> FAILED <reason>` to `data/backups/backup.log`, pings `<url>/fail` and exits 1.
Times use `date -u +%FT%TZ`.
A run does the following:

1. Dump and counts from one snapshot: one `psql` session opens `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` and runs `SELECT pg_export_snapshot()`; `dc exec -T db pg_dump -Fc --snapshot=<id>` writes `nowment-<UTC yyyyMMdd-HHmmss>.dump.partial`; `db-counts.sql` then runs in the same transaction into `<dump>.counts.partial`, which commits.
   Both are renamed on success.
2. Photos and audio: `dc exec -T api tar -C /data/media -cf - .` streams the media volume (ciphertext only) out of the api container into `data/backups/media.tar.partial`, which is renamed to `media.tar` on success, replacing the previous night's.
   Taken after the dump, it holds the file of every row in the dump unless the item was deleted in between.
   A failure appends `FAILED media`.
3. Runs `restic backup <dump> <dump>.counts data/backups/media.tar`, then `restic forget --group-by host --keep-daily 14 --keep-weekly 8 --prune`.
   Every dump has a new path, so restic's default grouping would never forget anything.
   The rules count from each host's newest snapshot, so a server that stops backing up keeps its last copies until [Retire a production machine](../how-to/retire-a-production-machine.md) removes them.
4. Deletes local dumps older than `NOWMENT_BACKUP_KEEP_DAYS`, only now that the copy succeeded: `find data/backups -maxdepth 1 \( -name 'daybook-*.dump*' -o -name 'nowment-*.dump*' \) -mtime +$KEEP -delete`.
   The `daybook-` name is the one the script gave its dumps before version 1.1.0, so the last of those still expire.
   It never touches `backup.log`, `media.tar` or other files.
5. Fails when `/` is more than `NOWMENT_BACKUP_MAX_DISK_PCT` (default 85) used.
6. Appends `<UTC time> OK <dump> <sha256>`, as the last line of a good run.
7. Pings `NOWMENT_BACKUP_PING_URL`.

The crontab line is in [launch step O6](../how-to/launch-the-production-server.md#launch-in-order):

```sh
30 19 * * * . "$HOME/.nowment-backup.env" && bash "$HOME/nowment/scripts/backup-postgres.sh" >> "$HOME/nowment-backup-cron.log" 2>&1
```

`--dump-only <dir>` runs step 1 only, into `<dir>`, with no `media.tar`, log, restic, prune or ping.
The script never starts a stopped database or api: `dc exec` fails, and so does the run.

## The `--check` run

`scripts/backup-postgres.sh --check <dump>` does the following:

1. Starts the db image, read from the `postgres:` line of `docker compose -f deploy/compose.yaml config --images`, with `--network none`.
2. Waits for `pg_isready -h 127.0.0.1` (the entrypoint's temporary init server answers only on the socket).
3. Streams the dump over stdin: `docker exec -i <c> pg_restore -U nowment -d nowment --exit-on-error --no-owner --no-acl < <dump>`.
4. Runs `db-counts.sql` on the restored copy and diffs the result with `<dump>.counts`.
5. Prints `counts match` or the diff, removes the container, and exits 0 or 1.

The [restore drill](../how-to/run-the-restore-drill.md) runs this check every month on a copy from the off-server backup.

## The Windows run

`scripts/backup-postgres.ps1 -Destination <folder>` does the following, in order; [ADR 0093](../adr/0093-windows-backups-use-restic-in-the-synced-folder.md) gives the reasons:

1. Takes `data/backups/backup.lock`, so a second run logs `FAILED another backup is still running` and stops, without a ping.
2. Starts the `<project>-db-1` container if it is stopped, and stops it again at the end, so a stack stopped by hand stays stopped through a restart ([ADR 0094](../adr/0094-the-pc-stack-starts-again-with-docker.md)).
   Removes the unencrypted `.partial` files that a killed run left in `data/backups/` and in the container.
3. Writes `data/backups/nowment-<UTC yyyyMMdd-HHmmssfff>.dump` with `pg_dump -Fc`, then copies `/data/media` out of `<project>-api-1`, running or stopped, into `data/backups/media/`, replacing the previous run's copy.
   Both are written under a `.partial` name and renamed when complete, and the previous media folder stays until the new one is in place.
4. Copies both into the restic repository `<folder>\restic`, under the host name `nowment` whatever the PC is called.
   A missing repository or password fails the run.
5. Verifies the new copy: `restic check --read-data`, the restored dump's SHA-256 hash against the local dump, and the path and size of every photo and audio file.
   Then the run fails when there are fewer photos and recordings than rows in the `media` table, so good copies do not expire after a loss.
6. Deletes expired copies, only after step 5: `restic forget --host nowment --group-by host --keep-within-daily 14d --keep-within-weekly 56d --prune`, then local `nowment-<stamp>.dump` files whose stamp is more than 8 days old.
   It leaves every file with another name alone, the older `daybook-*.dump` files included.
   The `--keep-within` rules count from the newest snapshot, so the copies of a PC that stops backing up stay until [Retire a production machine](../how-to/retire-a-production-machine.md) removes them.
7. Appends `<local time> OK <dump> <sha256> media=<files>` to `data/backups/backup.log` and requests the ping URL.

A failure in any later step requests `<ping URL>/fail`, appends `<local time> FAILED <dump> <reason>`, exits 1 and deletes nothing but its own `.partial` files.
A failed ping adds a `WARNING` line and does not fail the run.

| Parameter | Default | Meaning |
| --- | --- | --- |
| `-Destination` | None, required | An existing folder outside the repository |
| `-Setup` | Off | Creates the password, if there is none, and the restic repository, then stops |
| `-Project` | `nowment-self`, or `daybook-self` when only that project has a `db` container | The Compose project whose containers are backed up |
| `-ConfigDir` | `%USERPROFILE%\.nowment` | The folder of the two files below |

| File in `-ConfigDir` | Content |
| --- | --- |
| `restic-password` | The repository's password, readable only by the Windows account that ran `-Setup` |
| `ping-url` | Optional: the Healthchecks.io ping URL, on the first line |

[Back up the local database](../how-to/back-up-the-local-database.md) has the setup, the daily schedule and the restore steps.

## The data move

`scripts/move-to-nowment.ps1 -Destination <folder>` moves a Windows PC's stack from the `daybook-self` names to the `nowment-self` names; [ADR 0099](../adr/0099-the-pc-stack-moves-by-restoring-its-own-backup.md) gives the reasons, and [Move the PC to the Nowment names](../how-to/move-the-pc-to-the-nowment-names.md) the steps around it.
It does the following, in order:

1. Refuses unless Docker answers, the old `db` and `api` containers run, the old database is at migration 21, and Docker's disk and the Windows drives have room for twice the old data and 3 GB more.
   It also refuses when a container or volume of the new project, or a saved settings copy, already exists.
   When the old stack is stopped, it prints the `docker start` command for it, without the `migrate` container, which would apply newer migrations to the old database.
2. Builds the new images while the old stack still serves.
3. Stops the old proxy, web app and api.
4. Runs `scripts/backup-postgres.ps1` on the old project, and checks the dump against the hash of its `OK` line.
5. Copies `deploy/.env` to `data/<old project>.env`, then renames each `DAYBOOK_` setting in the original to `NOWMENT_` and sets `POSTGRES_DB` and `POSTGRES_USER` to `nowment`.
   A `NOWMENT_` setting that already has a value wins over the old one, and a blank one does not.
6. Starts only the new database and restores the dump into it.
7. Copies the media volume, with owners and modes.
8. Compares both sides with `scripts/move-compare.sql`: the row count and a hash of every table, and the state of every sequence.
   It also compares the SHA-256, owner and mode of every photo and audio file.
9. Removes the old containers and keeps their volumes.

It prints the steps, counts, and `match` or `mismatch`; it discards what its own Docker commands print, so when the build fails, it names the command that shows the reason.
A failure in steps 3 to 8, or Ctrl+C, removes the new containers and volumes, puts the settings file back and starts the old containers that were running.
A failure in step 9 undoes nothing, because the data has moved.

| Parameter | Default | Meaning |
| --- | --- | --- |
| `-Destination` | None, required without `-Rollback` | The backup folder, as for the backup script |
| `-ConfigDir` | `%USERPROFILE%\.nowment` | The folder of the backup script's password file |
| `-Rollback` | Off | Takes the new stack down, keeps its volumes, puts the saved settings file back, then stops; it refuses when the old volumes are gone |
| `-OldProject`, `-NewProject` | `daybook-self`, `nowment-self` | The two Compose projects, so that a rehearsal never touches the real ones |

The ports come from the settings file, and the script itself publishes none.
