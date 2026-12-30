# Restore production

Use for an unsafe rollback, a damaged database or a lost VPS.
`dc` is the production Compose command; see [The `dc` command](launch-the-production-server.md#the-dc-command).

1. Lost VPS only: build a new server with [O1-O3](launch-the-production-server.md#launch-in-order), using `deploy/.env` and `~/.restic-password` from your password manager (same `POSTGRES_PASSWORD` and VAPID keys), point DNS at the new IP, and do not start the stack.
   8 weeks later, [retire the old server](retire-a-production-machine.md#a-server).
2. Get the dump and the `media.tar` taken with it: from `data/backups/` (whose `media.tar` belongs to the latest dump only), or `d=$(mktemp -d)`, `restic restore <snapshot> --target "$d"`, which restores both.
3. Check out the release tag whose migrations match the dump's `migration|` line, and put the three lines of that release's `release.env` in `deploy/.env` (as in [Deploy step 4](deploy-a-release.md#steps)).
   For v1.0.3 or earlier, first put every setting under its old name too (see [Choose the previous version](roll-back-a-release.md#choose-the-previous-version)).
   Their Compose file uses the old names too, so in the steps below write `daybook-self_daybook-postgres` and `daybook-self_daybook-media` for the volumes, and `daybook` for the database, its user and the api container's user.
4. Run `scripts/backup-postgres.sh --check <dump>`; it must print `counts match`.
5. Run `dc down` (never `-v`), `docker volume rm nowment-self_nowment-postgres`, then `dc up -d db`.
   Keep the `nowment-self_nowment-media` volume; step 8 restores its files.
6. Run [migration steps 4 and 6](migrate-the-pc-data-to-the-server.md) (pg_restore, then diff `db-counts.sql` output against `<dump>.counts`, `global|` lines included).
   Skip step 5: on a same-origin restore, sessions, tokens and push subscriptions stay valid, so users stay signed in.
7. Run `dc up -d` and check `/api/health`.
8. Restore the photo and audio files from that `media.tar`: `dc exec -T -u nowment api tar -C /data/media -xf - < data/backups/media.tar` (or the `media.tar` restored into `"$d"`).
   It writes back every file the dump has a row for and leaves other files in place; the api's hourly sweep removes the files that have no row.
   Then `rm -rf "$d"` if used.
