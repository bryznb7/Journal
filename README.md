# Dearo

Dearo is a local journal app. The browser uses Next.js, the API uses Go, and PostgreSQL stores journal and account data. Docker Compose runs these together with Caddy and a local email inbox called Mailpit.

## Start on Windows

1. Install and start Docker Desktop.
2. Double-click `start.cmd` in this folder, or run `npm start` here.
3. Open <http://127.0.0.1:4318/>. The script opens this address automatically.
4. Choose **Create account**, enter a name, email address, and a password of at least 12 characters.
5. Open the local inbox at <http://127.0.0.1:8025/>, open the Dearo verification message, and follow its link.
6. Sign in at <http://127.0.0.1:4318/sign-in>.

The same inbox receives password reset and email change links. Mailpit captures messages locally; they are not delivered to your real email address. You may use any valid email address for local testing.

### Send real verification email during local development

1. Open the ignored `deploy/.env` file. Replace its five required `SMTP_*` values (plus the optional `SMTP_FROM_NAME`) with your email provider's SMTP hostname, STARTTLS port, authorized sender address, username, and password or API key. `deploy/.env.example` has worked Resend and Postmark examples. Use the provider's STARTTLS settings; implicit TLS on port 465 is not supported. Keep the credential in `deploy/.env`, never in `deploy/.env.example` or Git.
2. Keep `DAYBOOK_ORIGIN=http://127.0.0.1:4318` for now, then restart Dearo with `start.cmd` (or `npm start` if npm is installed) so the API receives the new settings. Docker Desktop must be running.
3. For an account already created, try signing in with its email and password, then select **Resend verification email** when the unverified message appears. Check the real inbox and spam folder. The resend endpoint gives the same success response even if delivery fails; if nothing arrives, check the API logs with `docker compose -p daybook-self -f deploy/compose.yaml logs api --tail 100` and the provider's delivery logs.

The verification link still opens the local app. `127.0.0.1` refers to the device that opens the link, so open it on the computer running Dearo. Access from other devices later requires a reachable HTTPS origin and deployment configuration; changing SMTP alone does not expose the app.

`start.cmd` stops the previous `daybook-local` containers if present and starts the fresh `daybook-self` Compose project. It does not delete the previous project's PostgreSQL volume or the ignored `data/` backups. New accounts begin with an empty journal.

To stop the new app without deleting data:

```powershell
& "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin\docker.exe" compose -p daybook-self -f deploy/compose.yaml stop
```

The app normally needs no manual setup beyond Docker Desktop. If you need to change the local port or database password, copy `deploy/.env.example` to `deploy/.env` and edit it. `DAYBOOK_ORIGIN` must match the browser origin, including the port. `start.cmd` opens the default port 4318; navigate to your chosen port manually if you change it.

## Accounts and data

Use **Account** from the profile menu to change your name, email address, or password, or delete your account. Changing an email address requires a verification link at the new address. Changing or resetting a password signs out existing sessions. Deleting an account also deletes its journal data. Use **Export backup** from Settings first if you want a copy.

The active database lives in Docker's `daybook-self_daybook-postgres` volume. The ignored `data/` files (and a separate `daybook-local` volume, where one still exists) are kept as read-only archives; the app does not use them.

## Full database backup

**Export backup** in Settings saves one account's content. To preserve accounts and everyone's data, make a PostgreSQL dump from this folder while `daybook-self-db-1` is running. If the app is stopped, use `& $docker start daybook-self-db-1` after setting `$docker` below, then stop it afterward with `& $docker stop daybook-self-db-1`.

```powershell
$docker = "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin\docker.exe"
New-Item -ItemType Directory -Force data/backups | Out-Null
$backup = Join-Path (Get-Location) "data/backups/daybook-$(Get-Date -Format 'yyyyMMdd-HHmmss').dump"
if (Test-Path -LiteralPath $backup) { throw 'Backup file already exists' }
& $docker exec daybook-self-db-1 sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -f /tmp/daybook.dump'
if ($LASTEXITCODE -ne 0) { throw 'pg_dump failed' }
& $docker cp daybook-self-db-1:/tmp/daybook.dump $backup
if ($LASTEXITCODE -ne 0) { throw 'docker cp failed' }
& $docker exec daybook-self-db-1 rm /tmp/daybook.dump
Get-FileHash -Algorithm SHA256 $backup
& $docker exec daybook-self-db-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -c "SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM daily_entries)"'
```

Keep a copy of the dump outside this computer; `data/backups/` is ignored by Git but is on the same drive as the app. To check a dump without touching the live volume, use a disposable PostgreSQL container. In a new PowerShell session, set `$docker` and `$backup` to the paths above first.

```powershell
& $docker run --rm -d --name daybook-recovery-check --network none -e POSTGRES_PASSWORD=temporary-recovery-check -e POSTGRES_USER=daybook -e POSTGRES_DB=daybook postgres:18.6-alpine3.24
if ($LASTEXITCODE -ne 0) { throw 'Disposable database failed to start' }
try {
  $ready = $false
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    & $docker exec daybook-recovery-check pg_isready -U daybook -d daybook *> $null
    if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    Start-Sleep -Seconds 1
  }
  if (-not $ready) { throw 'Disposable database did not become ready' }
  & $docker cp $backup daybook-recovery-check:/tmp/daybook.dump
  if ($LASTEXITCODE -ne 0) { throw 'docker cp failed' }
  & $docker exec daybook-recovery-check pg_restore -U daybook -d daybook --exit-on-error --no-owner --no-acl /tmp/daybook.dump
  if ($LASTEXITCODE -ne 0) { throw 'pg_restore failed' }
  & $docker exec daybook-recovery-check psql -U daybook -d daybook -At -c 'SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM daily_entries)'
  if ($LASTEXITCODE -ne 0) { throw 'Restore verification failed' }
} finally {
  & $docker stop daybook-recovery-check | Out-Null
}
```

The account and entry counts should match the source database. The disposable container has no network connection or persistent volume and is removed when stopped.

## Daily backups

`scripts/backup-postgres.ps1` makes a timestamped full database dump in ignored `data/backups/`, copies it to an existing second location, and compares SHA-256 hashes. It starts only the database container if needed and returns it to its previous state. Set the destination to a folder on an external drive or in a synced cloud folder; the script fails if that folder is unavailable. Confirm that a cloud copy has finished syncing.

Run one backup manually before scheduling it:

```powershell
$destination = 'E:\DaybookBackups' # Replace with your existing backup folder.
& .\scripts\backup-postgres.ps1 -Destination $destination
```

Schedule it for 8:00 p.m. local time while signed in to Windows and Docker Desktop is available:

```powershell
$script = (Resolve-Path .\scripts\backup-postgres.ps1).Path
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$script`" -Destination `"$destination`""
$trigger = New-ScheduledTaskTrigger -Daily -At 20:00
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 5) -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName 'Daybook Daily Backup' -Action $action -Trigger $trigger -Principal $principal -Settings $settings
```

Each run records its result in `data/backups/backup.log`. To verify a copy, set `$backup` in the restore-check commands above to the file in the second location. Copies are not deleted automatically. On a Linux server, use `scripts/backup-postgres.sh` and the Production server section below instead.

## Production server

This runbook moves Daybook to one small Linux VPS on a real HTTPS domain, with invite-only sign-up and a nightly off-server backup. The design is `docs/superpowers/specs/2026-11-06-private-production-launch-design.md`. The Windows sections above are for your own PC.

In the commands below, `dc` means `docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml`, run in `~/daybook`. Never paste full `dc config` output anywhere: it prints every secret in `deploy/.env`.

### Launch, in order

1. **O1: domain and DNS.** Buy the VPS and the domain. Add an A record for one host, `daybook.<domain>`, and no AAAA record (IPv6 stays off: Docker's IPv4-only network would merge every IPv6 visitor into one rate-limit bucket). Make it DNS-only, with no CDN proxy, and TTL 300. `dig +short <host>` must return the VPS IP before step 5; until it does, ACME validation fails and Let's Encrypt rate-limits the retries.
2. **O2: harden the server.**
   - Run `adduser daybook` and `usermod -aG sudo,docker daybook`. The docker group is root-equivalent, which is accepted for a single operator.
   - Set up SSH keys. Add `/etc/ssh/sshd_config.d/10-daybook.conf` with `PasswordAuthentication no`, `KbdInteractiveAuthentication no` and `PermitRootLogin no`. Run `systemctl reload ssh` only after a second key-based session works.
   - Firewall: `ufw default deny incoming`, `ufw allow 22/tcp`, `ufw allow 80/tcp`, `ufw allow 443`, `ufw enable`.
   - Run `timedatectl set-timezone Etc/UTC`, so cron and log times are UTC.
   - Install `unattended-upgrades`, `restic` and `jq` with apt, then run `dpkg-reconfigure -plow unattended-upgrades`.
   - Add swap if the VPS has 1 GB RAM (it needs 2 GB RAM, or 1 GB plus a 2 GB swap file, because the images are built on the box).
   - Install Docker Engine from Docker's apt repository (Compose 2.24.4 or later).
   - ufw does not filter ports that Docker publishes, so only `proxy` may publish ports.
3. **O3: code and config.**
   - Clone the repo with a read-only deploy key into `~/daybook`, then run `git checkout <sha>`.
   - Run `cp deploy/.env.example deploy/.env && chmod 600 deploy/.env`.
   - Set `POSTGRES_PASSWORD=$(openssl rand -hex 24)`. Use hex because the password goes unencoded into `DATABASE_URL`. Set it before the first `up`, because Postgres reads it only when the volume is initialised.
   - Set `DAYBOOK_ORIGIN=https://<host>`, byte-identical to the browser origin: no slash, no `:443`, no www.
   - Set `DAYBOOK_SIGNUP_ALLOWLIST` to the invitees' emails.
   - Set the eight `DAYBOOK_LEGAL_*` values (see `deploy/.env.example`): `DAYBOOK_LEGAL_STATUS`, `DAYBOOK_LEGAL_OPERATOR`, `DAYBOOK_LEGAL_REGION`, `DAYBOOK_LEGAL_HOST`, `DAYBOOK_LEGAL_BACKUP_PROVIDER`, `DAYBOOK_LEGAL_EMAIL_PROVIDER`, `DAYBOOK_LEGAL_GOVERNING_LAW` and `DAYBOOK_LEGAL_EFFECTIVE_DATE` (`YYYY-MM-DD`). A value that does not apply gets explicit text, such as `none; backups stay with <host name>`, never a blank. Each value is at most 120 characters and has no `<` or `>`.
   - Open sign-up checklist, in order: set all eight `DAYBOOK_LEGAL_*` values; set `DAYBOOK_LEGAL_STATUS=final` and restart `web` and `api`; open `/privacy` and `/terms` and check that neither shows a draft banner or an `[owner to set: ...]` marker (with a value missing, `final` makes them answer 500); only then add the production Turnstile keys and set `DAYBOOK_SIGNUP_ALLOWLIST=open` and restart the api, after plans 1a-1e are done. The api refuses `open` without `DAYBOOK_LEGAL_STATUS=final` and the Turnstile keys.
   - Set `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` from the Cloudflare Turnstile widget (Managed mode, hostname `<host>`), together with the 1c privacy text that names Cloudflare; `open` refuses to start without them.
   - Set `DAYBOOK_VERSION=$(git rev-parse --short=12 HEAD)`.
   - Set the five required `SMTP_*` values (plus the optional `SMTP_FROM_NAME`), with port 587.
   - Set `DAYBOOK_EMAIL_DAILY_LIMIT`.
   - Generate new VAPID keys with `docker compose -f deploy/compose.yaml run --rm --no-deps api vapid-keys`, and set `VAPID_SUBJECT=mailto:<contact>`.
   - Set `DAYBOOK_CONTACT_EMAIL`.
   - Store a copy of the file in your password manager.
4. **O4: mail records.** Create the account with the provider chosen in stage 0 (Resend or Postmark). Verify the sending domain, adding every DNS record its domain page lists (SPF TXT, DKIM, and for Resend its return-path records), and `_dmarc.<domain>` TXT `v=DMARC1; p=none; rua=mailto:<owner>`. Change it to `p=quarantine` after two clean weeks. Then send a verification mail to a mail-tester.com address: 9/10 or better, with SPF, DKIM and DMARC passing. Use port 587: some VPS hosts block ports 25 and 465.
5. **Start empty.** Run `dc up -d --build`. Caddy gets its certificate on its own; check `dc logs proxy`. Nothing in this database is kept.
6. **O5: monitors.**
   - An HTTP check on `https://<host>/api/health`, expecting 200 and the exact body `{"ok":true}`, every 5 minutes, so it also alerts when email nears its daily limit (`mailNearLimit`); upgrade the email plan the same day.
   - A backup heartbeat with a 1-day period and 2 hours of grace.
   - A disk alert at 85% of `/`, if the provider offers one (the nightly script also checks).
   - All alert you.
7. **O6: backups.**
   - Write the restic password to `~/.restic-password` (chmod 600) and keep a copy in your password manager for disaster recovery.
   - Create `~/.daybook-backup.env` (chmod 600) with `export` lines for `RESTIC_REPOSITORY`, `RESTIC_PASSWORD_FILE=$HOME/.restic-password`, the backend credentials, `DAYBOOK_BACKUP_PING_URL`, and optionally `DAYBOOK_BACKUP_KEEP_DAYS` (default 7; keep it at 7 or less, because `/privacy` says local dumps are kept up to 7 days and a larger value makes that text wrong) and `DAYBOOK_BACKUP_MAX_DISK_PCT` (default 85).
   - Set up the bucket's deletion protection (bucket versioning plus object lock, or the provider's equivalent, with at least 30 days of retention; the server's key may write and delete current objects but not object versions or retention), then run `restic init`.
   - Add this crontab line: `30 19 * * * . "$HOME/.daybook-backup.env" && "$HOME/daybook/scripts/backup-postgres.sh" >> "$HOME/daybook-backup-cron.log" 2>&1`. The server runs on UTC (O2), so 19:30 is 03:30 Asia/Taipei.
8. **Pre-migration gates:** AC-11, AC-13 to AC-15, AC-17 to AC-20, AC-22 and AC-23. AC-20 includes the "Restore production" rehearsal.
9. **O7: data migration** (below), then AC-16, AC-21 and AC-24.

### Go/no-go gates

An unpassed gate is a no-go. Pre-migration:

- [ ] AC-11: run `scripts/backup-postgres.sh` four ways. It exits 0 and the last `data/backups/backup.log` line is `<UTC time> OK daybook-<stamp>.dump <64 hex>`, and `restic snapshots` lists the dump. With `RESTIC_REPOSITORY` unset it appends `FAILED`, pings `/fail` and exits 1, and a dump aged with `touch -d '30 days ago'` beforehand still exists. With `DAYBOOK_BACKUP_MAX_DISK_PCT=1` it appends `FAILED`, pings `/fail` and exits 1. With `DAYBOOK_BACKUP_PING_URL` unset it still appends `FAILED` and exits 1.
- [ ] AC-13: `dc config | grep -c daybook-local` prints `0`.
- [ ] AC-13: `dc config --format json | jq -r '.services.api.environment | .SMTP_HOST, .DAYBOOK_ORIGIN, .DAYBOOK_SIGNUP_ALLOWLIST'` shows a host that is not `mailpit`, exactly `https://<host>`, and at least one valid address, or `open`.
- [ ] AC-13: when `DAYBOOK_SIGNUP_ALLOWLIST` is `open`, `dc config --format json | jq -r '.services.api.environment.TURNSTILE_SECRET_KEY'` is set and does not start with `1x000`, `2x000` or `3x000`, and `dc logs api` has no `Turnstile test secret in use` line since the last start. Re-run it after every load test.
- [ ] AC-13: when `DAYBOOK_SIGNUP_ALLOWLIST` is `open`, `dc config --format json | jq -r '.services.api.environment.DAYBOOK_EMAIL_DAILY_LIMIT'` is a positive number, because an empty value turns the alert off without any warning.
- [ ] AC-13: `dc config --images` shows `daybook-api` and `daybook-web` tagged with `git rev-parse --short=12 HEAD`.
- [ ] AC-14: `sudo ss -tlnup` shows no listener on a non-loopback address other than sshd 22/tcp, docker-proxy 80/tcp, 443/tcp and 443/udp, and the DHCP client 68/udp.
- [ ] AC-14: from outside, `nmap -Pn <host>` shows only 22, 80 and 443, `nmap -sU -p 5432,8025,1025 <host>` shows none open, and `dc ps` lists no mailpit.
- [ ] AC-14: from address A, run the AC-17 command 31 times: 403 thirty times, then 429. One POST from a different public address B (a phone on mobile data) still gives 403.
- [ ] AC-15: `curl -sI https://<host>/` shows a valid certificate and `strict-transport-security: max-age=31536000`, and `curl -sI http://<host>/` returns 308 to https.
- [ ] AC-17: while invite-only (not `open`), `curl -s -X POST -H 'Origin: https://<host>' -H 'Content-Type: application/json' -d '{"email":"not-invited@example.com","name":"Probe","password":"probe-password-123","ageConfirmed":true}' https://<host>/api/auth/register` returns 403 with `"code":"signup_closed"`.
- [ ] AC-18: for a throwaway mailbox listed temporarily (see Invite someone), the verification, reset and email-change mails reach the inbox, not spam. Each shows `spf=pass dkim=pass dmarc=pass`, and its link opens on `https://<host>`. Afterwards delete the account and unlist the address.
- [ ] AC-19: a manual `scripts/backup-postgres.sh` run exits 0, its last `backup.log` line is the `OK` line for its dump, `restic snapshots` shows a snapshot, and the heartbeat records a success.
- [ ] AC-20: a dump restored with `restic restore` into a `mktemp -d` directory passes `scripts/backup-postgres.sh --check <dump>` (prints `counts match`); a delete of a specific object version with the server's bucket key is refused; and "Restore production" is rehearsed once on the pre-migration stack from that snapshot, ending with `curl -fsS https://<host>/api/health` returning 200.
- [ ] AC-22: roll back to the previous sha and forward again with `dc up -d --no-build` (see Rollback), and `curl -fsS https://<host>/api/health` returns 200 after each step.
- [ ] AC-23: `dc stop proxy` triggers the uptime alert within 10 minutes, and `dc start proxy` clears it.

Post-migration:

- [ ] AC-16: on a real phone on mobile data, sign in, save an entry, reload and still see it. Then install the PWA, save the reminder, and the reminder arrives.
- [ ] AC-21: data-migration step 6 matches `local-counts.txt` (before and after counts equal, only your `user|` line), with zero sessions, tokens and push rows. The local app was stopped before the dump, and after the pass the PC's scheduled backup task is disabled and its stack stopped.
- [ ] AC-24: `deploy/.env` and the restic password are in your password manager, `stat -c %a ~/.restic-password ~/.daybook-backup.env` prints `600` twice, and `curl -s https://<host>/privacy` contains `mailto:`.

### Data migration (O7)

This reads the owner's live data, so ask before running it.

0. **Freeze the PC (PowerShell, repo root):**
   - On every device, open recent journal days and thoughts. None may show "Kept on this device" or "Not saved" with "Retry save". Drafts left in a browser stay on the `127.0.0.1:4318` origin and never reach the new host.
   - Set `$docker = "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin\docker.exe"` (as in the Full database backup section).
   - Run `& $docker compose -p daybook-self -f deploy\compose.yaml stop proxy web api`. Only db keeps running, so nothing can write.
   - List users without emails: `& $docker exec daybook-self-db-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -c "SELECT id, email_verified_at IS NOT NULL FROM users ORDER BY id"'`. It must list only your id (find it with `SELECT id FROM users WHERE lower(email) = lower('<owner email>')`). Remove any leftover test account with `DELETE FROM users WHERE id = <id>`, which cascades.
1. **Dump and counts (Windows):**
   - Counts before: `Get-Content scripts\db-counts.sql | & $docker exec -i daybook-self-db-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -v ON_ERROR_STOP=1' | Set-Content -Encoding ascii <outside-repo>\local-counts.txt`.
   - Run `scripts\backup-postgres.ps1 -Destination <folder>` and check that an `OK` line was written.
   - Repeat the counts into `local-counts-after.txt`; `Compare-Object (Get-Content <a>) (Get-Content <b>)` must print nothing.
2. **Copy:** `ssh <host> 'mkdir -p ~/daybook/data/backups && chmod 700 ~/daybook/data/backups'`, then `scp` the dump and `local-counts.txt` (ids and numbers only) there, and `chmod 600` both. The dump never goes through git or any third party.
3. **Database only, on an empty volume:** run `dc down` and `docker volume rm daybook-self_daybook-postgres` to drop the pre-migration data (never `dc down -v`, which also deletes `caddy_data` and forces a new certificate). Then run `dc up -d db`. Do not start migrate, because pg_restore with `--exit-on-error` would fail on the existing tables.
4. **Restore:** run `dc exec -T db pg_restore -U daybook -d daybook --exit-on-error --no-owner --no-acl < data/backups/<dump>`.
5. **Clear old-origin state:** run `dc exec -T db psql -U daybook -d daybook -c 'DELETE FROM sessions; DELETE FROM account_tokens; DELETE FROM push_subscriptions;'`. These rows belong to the old origin and keys.
6. **Compare counts:** run `dc exec -T db psql -U daybook -d daybook -At -v ON_ERROR_STOP=1 < scripts/db-counts.sql > data/backups/prod-counts.txt`, then `diff <(tr -d '\r' < data/backups/local-counts.txt | grep -v '^global|') <(grep -v '^global|' data/backups/prod-counts.txt)`. It must print nothing; the first line must equal the first line of `local-counts.txt`; the only `user|` line must be your id; and the three `global|` lines in `prod-counts.txt` must be `0`. On any difference, stop and start again from step 3 (no one has written anything yet).
7. **Start the stack:** run `dc up -d --build`. Migrate is a no-op.
8. **Owner checks:**
   - Sign in. The account is already verified.
   - Install the PWA and save the reminder again on each device.
   - If the account email is not a real mailbox, change it in Account.
9. **Retire the PC copy, after AC-21 passes:**
   - Disable the daily backup task in Task Scheduler. Left on, it restarts the old db and keeps logging `OK` for stale data.
   - Run `& $docker compose -p daybook-self -f deploy\compose.yaml stop`. Keep the volume cold as the rollback copy, and do not run `start.cmd` again: it would bring the old copy back at `127.0.0.1:4318`.
   - After the first nightly server backup is `OK`, delete the `-Destination` copy of the migration dump and both `local-counts*.txt` on the PC, and `local-counts.txt` and `prod-counts.txt` on the server. The server's copy of the dump is pruned by the nightly `daybook-*.dump*` pattern.
10. **Fallback** (step 0 still applies first):
    - Sign up in production (your email is on the allowlist).
    - Use Settings > Export backup locally, then Restore in production.
    - Compare the four counts the restore reports, then delete the exported JSON from the PC.
    - Reminders are not carried over.
    - The SQLite files under `data/` stay cold on the PC.

### Deploy

1. Run `scripts/backup-postgres.sh`. It must exit 0, and `tail -1 data/backups/backup.log` must be the `OK` line for this dump. Note the first line of its `.counts` (`migration|<v>|f`) as the pre-deploy version.
2. Run `git fetch && git checkout <sha>`.
3. Set `DAYBOOK_VERSION` in `deploy/.env` to `git rev-parse --short=12 HEAD`. It lives in `.env`, never on the command line, so a later `dc up -d api` cannot quietly run an older image.
4. If the release adds a migration that the previous api image cannot run against (anything not additive: a dropped or renamed table or column, a new NOT NULL without a default), run `dc build`, `dc stop api web`, then `dc up -d`, accepting the longer downtime. Otherwise run `dc up -d --build`: images build while the old containers keep serving, then migrate runs while the old api still serves, and api and web are recreated. Write migrations as additive by default, and drop old columns in a later release.
5. If the db image changed, run the stored-zone check from `docs/CODEBASE.md` with `dc exec -T db psql -U daybook -d daybook -c '<UPDATE>'`.
6. Run `curl -fsS https://<host>/api/health`, then sign in and save an entry.
7. Run `docker builder prune -f` (dangling build cache only).

Downtime is usually under a minute. During it, navigations show `offline.html` and journal saves show "Kept on this device, will retry".

### Rollback

- **No migration in the release:** `git checkout <prev>`, set `DAYBOOK_VERSION=<prev>`, then `dc up -d --no-build`. Keep the last three tags, and remove older ones with `docker image rm daybook-api:<old> daybook-web:<old>`.
- **With migrations:** N is the number of migrations in the release (current version minus the pre-deploy version from Deploy step 1). Rollback by `down` is unsafe when any of those down files contains `DROP TABLE` or `DROP COLUMN` (for example `000008`'s down drops `push_subscriptions` and three `app_settings` columns), except a down that only drops a table added in the same release and holding only derived data, which is safe (`000009`'s `journal_versions`), or when it reaches `000006`, whose down refuses to run while any local account exists, so a rollback past it is safe only on an empty `users` table. Unsafe: check out `<prev>` and follow "Restore production" with the Deploy step 1 dump; writes made since the deploy are lost. Safe: while the new checkout still holds the down files, run `POSTGRES_PASSWORD=$(grep '^POSTGRES_PASSWORD=' deploy/.env | cut -d= -f2-)` (keeps the value out of shell history), then `dc run --rm migrate -path=/migrations -database "postgres://daybook:$POSTGRES_PASSWORD@db:5432/daybook?sslmode=disable" down N`, then follow the step above. Never run a bare `down`.

### Restore production

Use for an unsafe rollback, a damaged database or a lost VPS.

1. Lost VPS only: build a new server with O1-O3, using `deploy/.env` and `~/.restic-password` from your password manager (same `POSTGRES_PASSWORD` and VAPID keys), point DNS at the new IP, and do not start the stack.
2. Get the dump: from `data/backups/`, or `d=$(mktemp -d)`, `restic restore <snapshot> --target "$d"`.
3. Check out the sha whose migrations match the dump's `migration|` line, and set `DAYBOOK_VERSION` to it.
4. Run `scripts/backup-postgres.sh --check <dump>`; it must print `counts match`.
5. Run `dc down` (never `-v`), `docker volume rm daybook-self_daybook-postgres`, then `dc up -d db`.
6. Run migration steps 4 and 6 (pg_restore, then diff `db-counts.sql` output against `<dump>.counts`, `global|` lines included). Skip step 5: on a same-origin restore, sessions, tokens and push subscriptions stay valid, so users stay signed in.
7. Run `dc up -d --build`, check `/api/health`, and `rm -rf "$d"` if used.

### Nightly backup

`scripts/backup-postgres.sh` uses `set -eu`, umask 077 and an EXIT trap: any non-zero exit, including an unbound variable, appends `<UTC time> FAILED <reason>` to `data/backups/backup.log`, pings `<url>/fail` and exits 1. Times use `date -u +%FT%TZ`. A run does the following:

1. Dump and counts from one snapshot: one `psql` session opens `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` and runs `SELECT pg_export_snapshot()`; `dc exec -T db pg_dump -Fc --snapshot=<id>` writes `daybook-<UTC yyyyMMdd-HHmmss>.dump.partial`; `db-counts.sql` then runs in the same transaction into `<dump>.counts.partial`, which commits. Both are renamed on success.
2. Runs `restic backup <dump> <dump>.counts`, then `restic forget --group-by host --keep-daily 14 --keep-weekly 8 --prune`. Every dump has a new path, so restic's default grouping would never forget anything.
3. Deletes local dumps older than `DAYBOOK_BACKUP_KEEP_DAYS`, only now that the copy succeeded: `find data/backups -maxdepth 1 -name 'daybook-*.dump*' -mtime +$KEEP -delete`. It never touches `backup.log` or other files.
4. Fails when `/` is more than `DAYBOOK_BACKUP_MAX_DISK_PCT` (default 85) used.
5. Appends `<UTC time> OK <dump> <sha256>`, as the last line of a good run.
6. Pings `DAYBOOK_BACKUP_PING_URL`.

The crontab line is in launch step O6:

```sh
30 19 * * * . "$HOME/.daybook-backup.env" && "$HOME/daybook/scripts/backup-postgres.sh" >> "$HOME/daybook-backup-cron.log" 2>&1
```

`--dump-only <dir>` runs step 1 only, into `<dir>`, with no log, restic, prune or ping. Because `/api/health` never touches the database, the daily ping is also the check that the database is alive.

### Restore drill

`scripts/backup-postgres.sh --check <dump>` does the following:

1. Starts the db image, read from the `postgres:` line of `docker compose -f deploy/compose.yaml config --images`, with `--network none`.
2. Waits for `pg_isready -h 127.0.0.1` (the entrypoint's temporary init server answers only on the socket).
3. Streams the dump over stdin: `docker exec -i <c> pg_restore -U daybook -d daybook --exit-on-error --no-owner --no-acl < <dump>`.
4. Runs `db-counts.sql` on the restored copy and diffs the result with `<dump>.counts`.
5. Prints `counts match` or the diff, removes the container, and exits 0 or 1.

Monthly drill from the off-server copy: `d=$(mktemp -d)`, `restic restore latest --target "$d"`, `--check` the restored file, then `rm -rf "$d"`. A dump older than the checkout's migrations is checked from a checkout at a matching sha (for example `git worktree add ../daybook-check <sha>`), because `--check` compares counts using that checkout's `db-counts.sql`.

### Operations

- **Logs:** `dc logs --since 1h api web` for errors; `dc logs proxy` for certificates.
- **Disk alert:** run `docker builder prune -f`, remove image tags older than the last three, then check `df -h /`.
- **Email health:** weekly, open the provider's dashboard and check the bounce and spam-complaint rates. Providers stop sending to hard-bounced addresses and can suspend an account whose rates climb. A person whose address is suppressed gets no mail at all; remove it from the provider's suppression list once they confirm the address.
- **Monthly:** run the restore drill; check for new Caddy and postgres patch tags, bump the pins in a normal commit, and deploy it with `dc build --pull` in place of Deploy step 4's build, which also picks up Go and Node base-image fixes. After a postgres bump, Deploy step 5 applies.

### Rotation

- **SMTP:** edit `.env`, then `dc up -d api`.
- **DB password:** run `dc exec db psql -U daybook -d daybook` and, inside it, `\password daybook`; edit `.env`, then `dc up -d`. This recreates db, migrate and api, and keeps the volume.
- **Turnstile:** create a new secret in Cloudflare, edit `.env`, then `dc up -d api web`.
- **VAPID:** generate new keys and run `DELETE FROM push_subscriptions`. Everyone then saves their reminder again.
- **Sessions:** `DELETE FROM sessions`.
- **Invite someone:**
  1. Add the email to `.env`, then `dc up -d api` (a few seconds of API restart).
  2. Send the invitee the `https://<host>` URL and the exact address that was listed. Matching is exact after lower-casing, so an alias or another address gets `signup_closed`. Ask them to register right away, and never to click a verification mail they did not trigger.
  3. If the mail does not arrive, or the verify page says the password doesn't match the one chosen at sign-up, they sign up again with the same address and their own password. That replaces any earlier unverified sign-up for the address, including one someone else made, voids its older links and sends a new one; no database step is needed. If sign-up says "This email already has an account", the address is already verified: they sign in, or use Forgot password.
  4. The same applies to the AC-18 throwaway mailbox.

### Edge cases

- **Empty allowlist:** unset or `""` means open, so dev, `scripts/test-api.sh` and e2e behave as today. A whitespace-only value is a startup error. The value `open` (any case) also means open and is the deliberate production setting; `open,ann@example.com` is a startup error. Production refuses to start with it unset or empty because of the `:?` guard.
- **Duplicates:** a repeated allowlist entry is harmless. A listed address that already has an account still gets 409. A restore into a non-empty database stops at the first conflict.
- **Bad entries:** an empty entry (`a@x.com,`), a display-name form, a whitespace-only value, or an address over 254 characters is a startup error.
- **Time zones:** dump names and log times are UTC, and cron runs in server UTC. The API's "today" stays Asia/Taipei whatever the host's time zone, so an invitee outside UTC+8 sees streaks and the dashboard's "today" switch on the Taipei day.
- **Deleted items:** removing an email from the allowlist does not delete that account. Use account deletion or `DELETE FROM users WHERE id = <id>`, which cascades. Deleted content survives in restic for up to 8 weeks, which `/privacy` already discloses.
- **Concurrent tabs:** open tabs keep their drafts through a deploy. An invited user may change their email to an unlisted one, because the gate covers creation only.

## Development checks

```powershell
npm --prefix apps/web install
npm test
npm --prefix apps/web run build
```

The Go API uses Go 1.27.1. Run `go test ./...` from `apps/api`. Account integration tests also run when `DAYBOOK_TEST_DATABASE_URL` points to a disposable PostgreSQL database with all migrations applied. `npm test` runs the workflow script tests and the Next.js unit tests. Compose builds the API and web app from their Dockerfiles and applies migrations on startup.

Historical migration plans under `docs/superpowers/` and `docs/SAAS_MIGRATION_PLAN.md` describe the earlier transition and are not startup instructions.
