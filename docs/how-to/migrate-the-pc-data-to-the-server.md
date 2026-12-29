# Migrate the PC data to the server

Use this page once, at launch step O7, to move the journal data from the Nowment stack on your PC to the production server.
This reads the owner's live data, so ask before running it.
`dc` is the production Compose command; see [The `dc` command](launch-the-production-server.md#the-dc-command).

0. **Freeze the PC (PowerShell, repo root):**
   - On every device, open recent journal days and thoughts.
     None may show "Kept on this device" or "Not saved" with "Retry save".
     Drafts left in a browser stay on the `127.0.0.1:4318` origin and never reach the new host.
   - Set `$docker = "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin\docker.exe"`.
   - Run `& $docker compose -p nowment-self -f deploy\compose.yaml -f deploy\compose.self.yaml stop proxy web api`.
     Only db keeps running, so nothing can write.
   - List users without emails: `& $docker exec nowment-self-db-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -c "SELECT id, email_verified_at IS NOT NULL FROM users ORDER BY id"'`.
     It must list only your id (find it with `SELECT id FROM users WHERE lower(email) = lower('<owner email>')`).
     Remove any leftover test account with `DELETE FROM users WHERE id = <id>`, which cascades.
1. **Dump and counts (Windows):**
   - Counts before: `Get-Content scripts\db-counts.sql | & $docker exec -i nowment-self-db-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -v ON_ERROR_STOP=1' | Set-Content -Encoding ascii <outside-repo>\local-counts.txt`.
   - Run `scripts\backup-postgres.ps1 -Destination <folder>` and check that an `OK` line was written.
     The line ends with `media=<n>`: the script copied the photo and audio files into `data\backups\media`, `<n>` of them.
   - Pack those files: `tar -C data\backups\media -cf <outside-repo>\media.tar .`.
     They are ciphertext, like the files in the volume.
   - Repeat the counts into `local-counts-after.txt`; `Compare-Object (Get-Content <a>) (Get-Content <b>)` must print nothing.
2. **Copy:** `ssh <host> 'mkdir -p ~/daybook/data/backups && chmod 700 ~/daybook/data/backups'`, then `scp` these there and `chmod 600` each:
   - the newest `data/backups/nowment-*.dump`, renamed to `daybook-<stamp>.dump` so that the server's nightly prune finds it;
   - `media.tar`, renamed to `pc-media.tar`, because the server's nightly backup writes its own `media.tar` in that folder;
   - `local-counts.txt` (ids and numbers only).

   The dump and the files never go through git or any third party.
3. **Empty volumes:** run `dc down`, then `docker volume rm nowment-self_nowment-postgres nowment-self_nowment-media` to drop the pre-migration data and files (never `dc down -v`, which also deletes `caddy_data` and forces a new certificate).
   Then run `dc up -d db`.
   Do not start migrate, because pg_restore with `--exit-on-error` would fail on the existing tables.
4. **Restore:** run `dc exec -T db pg_restore -U nowment -d nowment --exit-on-error --no-owner --no-acl < data/backups/<dump>`.
5. **Clear old-origin state:** run `dc exec -T db psql -U nowment -d nowment -c 'DELETE FROM sessions; DELETE FROM account_tokens; DELETE FROM push_subscriptions;'`.
   These rows belong to the old origin and keys.
6. **Compare counts:** run `dc exec -T db psql -U nowment -d nowment -At -v ON_ERROR_STOP=1 < scripts/db-counts.sql > data/backups/prod-counts.txt`, then `diff <(tr -d '\r' < data/backups/local-counts.txt | grep -v '^global|') <(grep -v '^global|' data/backups/prod-counts.txt)`.
   It must print nothing; the first line must equal the first line of `local-counts.txt`; the only `user|` line must be your id; and the `global|sessions`, `global|account_tokens` and `global|push_subscriptions` lines in `prod-counts.txt` must be `0`.
   On any difference, stop and start again from step 3 (no one has written anything yet).
7. **Start the stack and restore the files:** run `dc up -d`.
   Migrate is a no-op.
   Then run `dc exec -T -u nowment api tar -C /data/media -xf - < data/backups/pc-media.tar`, and straight after it `dc exec -T api find /data/media -type f | wc -l`.
   The number must equal the `media=` number on the `OK` line of step 1.
   Windows `tar` stores loose permissions, so close them again: `dc exec -T api chmod -R u=rwX,go= /data/media`.
   Step 6 can't catch missing files, because its `global|media` line counts rows.
   On a difference, run `dc down` and start again from step 3.
8. **Owner checks:**
   - Sign in.
     The account is already verified.
   - Install the PWA and save the reminder again on each device.
   - If the account email is not a real mailbox, change it in Account.
9. **Retire the PC copy, after AC-21 passes:**
   - Disable the `Nowment Daily Backup` task in Task Scheduler.
     Left on, it restarts the old db and keeps logging `OK` for stale data.
   - Run `& $docker compose -p nowment-self -f deploy\compose.yaml -f deploy\compose.self.yaml stop`.
     Keep the volume cold as the rollback copy, and do not run `start.cmd` again: it would bring the old copy back at `127.0.0.1:4318`.
   - After the first nightly server backup is `OK`, delete the migration dump in `data/backups/`, `media.tar` and both `local-counts*.txt` on the PC, and `pc-media.tar`, `local-counts.txt` and `prod-counts.txt` on the server.
     The server's copy of the dump is pruned by the nightly `daybook-*.dump*` pattern.
   - 8 weeks after the PC's last backup, [retire the PC](retire-a-production-machine.md#the-pc): its encrypted copies and the cold volume hold accounts that `/privacy` says are gone by then.
10. **Fallback** (step 0 still applies first):
    - Sign up in production (your email is on the allowlist).
    - Use Settings > Export backup locally, then Restore in production.
    - Compare the four counts the restore reports, then delete the exported JSON from the PC.
    - Reminders are not carried over.
    - The SQLite files under `data/` stay cold on the PC.
