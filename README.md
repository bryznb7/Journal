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

1. Open the ignored `deploy/.env` file. Replace its five required `SMTP_*` values (plus the optional `SMTP_FROM_NAME`, the sender name inboxes show, at most 64 characters) with your email provider's SMTP hostname (`SMTP_HOST`), STARTTLS port (`SMTP_PORT`), a sender address the provider has authorized on its verified domain (`SMTP_FROM`), username (`SMTP_USERNAME`), and password or API key (`SMTP_PASSWORD`). For Resend: `SMTP_HOST=smtp.resend.com`, `SMTP_PORT=587`, `SMTP_USERNAME=resend` and `SMTP_PASSWORD=<API key>`. For Postmark: `SMTP_HOST=smtp.postmarkapp.com`, `SMTP_PORT=587`, and the Server API token as both `SMTP_USERNAME` and `SMTP_PASSWORD`. Use the provider's STARTTLS settings; implicit TLS on port 465 is not supported. Keep the credential in `deploy/.env`, never in `deploy/.env.example` or Git.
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

This runbook moves Daybook to one small Linux VPS on a real HTTPS domain, with invite-only sign-up and a nightly off-server backup. The design is `docs/superpowers/specs/2026-11-06-private-production-launch-design.md`. The Windows sections above are for your own PC. For a laptop on a network you do not control, with no public address, see Home server (Tailscale) below.

In the commands below, `dc` means `docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml`, run in `~/daybook`. Never paste full `dc config` output anywhere: it prints every secret in `deploy/.env`.

### Launch, in order

1. **O1: domain and DNS.** Buy the VPS and the domain. Add an A record for one host, `daybook.<domain>`, and no AAAA record (IPv6 stays off: Docker's IPv4-only network would merge every IPv6 visitor into one rate-limit bucket). An AAAA record needs `enable_ipv6` on the Compose network first. Make it DNS-only, with no CDN proxy, and TTL 300. `dig +short <host>` must return the VPS IP before step 5; until it does, ACME validation fails and Let's Encrypt rate-limits the retries.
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
   - Set `POSTGRES_PASSWORD=$(openssl rand -hex 24)`; `compose.prod.yaml` refuses to start without it. Use hex because the password goes unencoded into `DATABASE_URL`. Set it before the first `up`, because Postgres reads it only when the volume is initialised.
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
   - Add this crontab line: `30 19 * * * . "$HOME/.daybook-backup.env" && bash "$HOME/daybook/scripts/backup-postgres.sh" >> "$HOME/daybook-backup-cron.log" 2>&1`. The server runs on UTC (O2), so 19:30 is 03:30 Asia/Taipei.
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
6. **Compare counts:** run `dc exec -T db psql -U daybook -d daybook -At -v ON_ERROR_STOP=1 < scripts/db-counts.sql > data/backups/prod-counts.txt`, then `diff <(tr -d '\r' < data/backups/local-counts.txt | grep -v '^global|') <(grep -v '^global|' data/backups/prod-counts.txt)`. It must print nothing; the first line must equal the first line of `local-counts.txt`; the only `user|` line must be your id; and the `global|sessions`, `global|account_tokens` and `global|push_subscriptions` lines in `prod-counts.txt` must be `0`. On any difference, stop and start again from step 3 (no one has written anything yet).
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
2. Follow expand-then-contract for every schema or API change: the new API must accept the previous web build's requests, because old browser tabs keep running the old web code until they reload. A contract step (dropping a column or table, removing or renaming a route or field) ships at least two releases and 30 days after its expand step. Check the release against this before going on. A write the previous web build can no longer send is a contract step for writes, which has its own switch: the web client sends the contract number in `X-Daybook-Contract` (`API_CONTRACT` in `apps/web/lib/api.ts`), and the API refuses a write below `minWebContract` (`apps/api/internal/httpapi/handler.go`) with 426 `client_outdated`. Bump both numbers, and `CONTRACT` in `scripts/load-test.mjs`, together, in the release that stops accepting the old writes; reads are never refused, so response shapes still follow expand-then-contract.
3. Run `git fetch && git checkout <sha>`.
4. Set `DAYBOOK_VERSION` in `deploy/.env` to `git rev-parse --short=12 HEAD`. It lives in `.env`, never on the command line, so a later `dc up -d api` cannot quietly run an older image.
5. Check the size of what the release's migrations rewrite: `000014` rewrites `daily_entries` and `thoughts` at about half a second per MB of their text (`dc exec -T db psql -U daybook -d daybook -At -c 'SELECT (sum(octet_length(content)) / 1048576)::int FROM daily_entries'` prints the MB), and requests wait while it runs, so above a few MB treat that release as not additive. If the release adds a migration that the previous api image cannot run against (anything not additive: a dropped or renamed table or column, a new NOT NULL without a default), run `dc build --pull`, `dc stop api web`, then `dc up -d`, accepting the longer downtime. Otherwise (additive) run `dc build --pull`, then `dc up -d`: images build while the old containers keep serving, then migrate runs while the old api still serves, and api and web are recreated. Write migrations as additive by default, and drop old columns in a later release. If `deploy/` changed, also run `dc up -d --force-recreate proxy`: the Caddyfile is a single-file bind mount, so `dc up -d` does not recreate the proxy and a checkout replaces the file under it. A change to the `db` service's configuration (such as its `command:`) restarts Postgres, which briefly stops the api.
6. If the db image changed, run the stored-zone check from `docs/codebase/api.md` with `dc exec -T db psql -U daybook -d daybook -c '<UPDATE>'`.
7. Run `node scripts/ops-check.mjs https://<host>` (it must print no `problems`; it reports a missing Content-Security-Policy header, which means the proxy was not recreated: run `dc up -d --no-deps --force-recreate proxy`; a failing `pageCsp` means the landing page has no nonce policy, so roll back the release), sign in and save an entry (the save catches a wrong `DAYBOOK_ORIGIN`), then open `/forgot-password` in a browser and confirm the bot check appears with no Content-Security-Policy error in the console. If the page policy fails (a CSP error in the console) or the bot check does not appear, roll back the release (Rollback), because the page policy now comes from the web image. Then watch the next `ops-alert.sh` ping turn green in Healthchecks.
8. Run `docker builder prune -f` (dangling build cache only).

What visitors see: for a few seconds the proxy answers 502 to 504, navigations show `offline.html` and journal saves show "Can't reach Dearo. Kept on this device, will retry". Open tabs keep their drafts, but the service worker gives them no new code. From a release that bumps the contract number, a tab that saves shows "Dearo has been updated. Reload to continue." with a Reload button and keeps the draft; a tab opened before the handshake existed sends no number and shows a generic "Not saved" and keeps the draft. Next may also force a reload when a tab asks for a chunk that no longer exists (untested here), which is why contract steps wait. A restart resets the in-memory rate limits; the day's email count is kept in the database.

### Rollback

- **No migration in the release:** `git checkout <prev>`, set `DAYBOOK_VERSION=<prev>`, then `dc up -d --no-deps --force-recreate proxy`, then `dc up -d --no-build`. The order matters: the checkout swaps the bind-mounted Caddyfile under the running proxy, and recreated first the proxy carries the previous static policy, which allows both builds' scripts, while the reverse order leaves the pre-1e web behind 1e's `?` default policy, which blocks Next's inline scripts on every page. Keep the last three tags, and remove older ones with `docker image rm daybook-api:<old> daybook-web:<old>`.
- **With migrations:** N is the number of migrations in the release (current version minus the pre-deploy version from Deploy step 1). Rollback by `down` is unsafe when any of those down files contains `DROP TABLE` or `DROP COLUMN` (for example `000008`'s down drops `push_subscriptions` and three `app_settings` columns), except a down that only drops a table or column added in the same release and holding only derived data, which is safe (`000009`'s `journal_versions`, `000014`'s search columns, indexes and `pg_trgm`, `000016`'s `mail_daily_counts`, `000017`'s `users.storage_bytes` and its triggers; `000015`'s `reminder_claims` too, since its down first copies each user's latest claim back into `app_settings`), or when it reaches `000006`, whose down refuses to run while any local account exists, so a rollback past it is safe only on an empty `users` table. Unsafe: check out `<prev>` and follow "Restore production" with the Deploy step 1 dump; writes made since the deploy are lost. Safe: while the new checkout still holds the down files, run `POSTGRES_PASSWORD=$(grep '^POSTGRES_PASSWORD=' deploy/.env | cut -d= -f2-)` (keeps the value out of shell history), then `dc run --rm migrate -path=/migrations -database "postgres://daybook:$POSTGRES_PASSWORD@db:5432/daybook?sslmode=disable" down N`, then follow the step above. Never run a bare `down`. `000018`'s down drops the `passkeys` people added, which are not derived, but it loses no writing: prefer it to a restore, which loses every write since the deploy, and tell people first that their passkeys are gone and that they sign in with their password and add them again (ADR 0071). `000020`'s down drops `media` and `users.media_bytes`: every photo and recording added since the deploy loses its row, and the api's hourly sweep deletes their files once an api with photos and audio runs again; a restore loses them too, so tell people first (ADR 0077). `000021`'s down drops the `place` columns of `daily_entries` and `thoughts`: every place added since the deploy is lost, and a restore loses them too, so tell people first (ADR 0078); since `000021` is additive, prefer the additive rollback below, which keeps the places.
- **Additive migrations in the release:** keep the new checkout, so the migration files stay and the schema stays at the new version (the previous api image runs against an additive schema). Run `git checkout <prev> -- deploy/Caddyfile deploy/compose.yaml deploy/compose.prod.yaml`, set `DAYBOOK_VERSION=<prev>`, then `dc up -d --no-deps --force-recreate proxy`, then `dc up -d --no-build` (the same order as above, for the same reason). Before the next deploy, run `git checkout <sha> -- deploy/` (the release being deployed) to restore those files.

### Restore production

Use for an unsafe rollback, a damaged database or a lost VPS.

1. Lost VPS only: build a new server with O1-O3, using `deploy/.env` and `~/.restic-password` from your password manager (same `POSTGRES_PASSWORD` and VAPID keys), point DNS at the new IP, and do not start the stack.
2. Get the dump and the `media.tar` taken with it: from `data/backups/` (whose `media.tar` belongs to the latest dump only), or `d=$(mktemp -d)`, `restic restore <snapshot> --target "$d"`, which restores both.
3. Check out the sha whose migrations match the dump's `migration|` line, and set `DAYBOOK_VERSION` to it.
4. Run `scripts/backup-postgres.sh --check <dump>`; it must print `counts match`.
5. Run `dc down` (never `-v`), `docker volume rm daybook-self_daybook-postgres`, then `dc up -d db`. Keep the `daybook-self_daybook-media` volume; step 8 restores its files.
6. Run migration steps 4 and 6 (pg_restore, then diff `db-counts.sql` output against `<dump>.counts`, `global|` lines included). Skip step 5: on a same-origin restore, sessions, tokens and push subscriptions stay valid, so users stay signed in.
7. Run `dc up -d --build` and check `/api/health`.
8. Restore the photo and audio files from that `media.tar`: `dc exec -T -u daybook api tar -C /data/media -xf - < data/backups/media.tar` (or the `media.tar` restored into `"$d"`). It writes back every file the dump has a row for and leaves other files in place; the api's hourly sweep removes the files that have no row. Then `rm -rf "$d"` if used.

### Nightly backup

`scripts/backup-postgres.sh` uses `set -eu`, umask 077 and an EXIT trap: any non-zero exit, including an unbound variable, appends `<UTC time> FAILED <reason>` to `data/backups/backup.log`, pings `<url>/fail` and exits 1. Times use `date -u +%FT%TZ`. A run does the following:

1. Dump and counts from one snapshot: one `psql` session opens `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` and runs `SELECT pg_export_snapshot()`; `dc exec -T db pg_dump -Fc --snapshot=<id>` writes `daybook-<UTC yyyyMMdd-HHmmss>.dump.partial`; `db-counts.sql` then runs in the same transaction into `<dump>.counts.partial`, which commits. Both are renamed on success.
2. Photos and audio: `dc exec -T api tar -C /data/media -cf - .` streams the media volume (ciphertext only) out of the api container into `data/backups/media.tar.partial`, which is renamed to `media.tar` on success, replacing the previous night's. Taken after the dump, it holds the file of every row in the dump unless the item was deleted in between. A failure appends `FAILED media`.
3. Runs `restic backup <dump> <dump>.counts data/backups/media.tar`, then `restic forget --group-by host --keep-daily 14 --keep-weekly 8 --prune`. Every dump has a new path, so restic's default grouping would never forget anything.
4. Deletes local dumps older than `DAYBOOK_BACKUP_KEEP_DAYS`, only now that the copy succeeded: `find data/backups -maxdepth 1 -name 'daybook-*.dump*' -mtime +$KEEP -delete`. It never touches `backup.log`, `media.tar` or other files.
5. Fails when `/` is more than `DAYBOOK_BACKUP_MAX_DISK_PCT` (default 85) used.
6. Appends `<UTC time> OK <dump> <sha256>`, as the last line of a good run.
7. Pings `DAYBOOK_BACKUP_PING_URL`.

The crontab line is in launch step O6:

```sh
30 19 * * * . "$HOME/.daybook-backup.env" && bash "$HOME/daybook/scripts/backup-postgres.sh" >> "$HOME/daybook-backup-cron.log" 2>&1
```

`--dump-only <dir>` runs step 1 only, into `<dir>`, with no `media.tar`, log, restic, prune or ping. The script never starts a stopped database or api: `dc exec` fails, and so does the run.
### Restore drill

`scripts/backup-postgres.sh --check <dump>` does the following:

1. Starts the db image, read from the `postgres:` line of `docker compose -f deploy/compose.yaml config --images`, with `--network none`.
2. Waits for `pg_isready -h 127.0.0.1` (the entrypoint's temporary init server answers only on the socket).
3. Streams the dump over stdin: `docker exec -i <c> pg_restore -U daybook -d daybook --exit-on-error --no-owner --no-acl < <dump>`.
4. Runs `db-counts.sql` on the restored copy and diffs the result with `<dump>.counts`.
5. Prints `counts match` or the diff, removes the container, and exits 0 or 1.

Monthly drill from the off-server copy: `d=$(mktemp -d)`, `restic restore latest --target "$d"`, `--check` the restored file, then `rm -rf "$d"`. A dump older than the checkout's migrations is checked from a checkout at a matching sha (for example `git worktree add ../daybook-check <sha>`), because `--check` compares counts using that checkout's `db-counts.sql`.

### Operations

- **Logs:** `dc logs --since 1h api web` for errors; `dc logs proxy` for certificates. Server logs are built to keep out your journal text and email address, and are deleted after 14 days. The 14 days come from the owner's `/etc/systemd/journald.conf.d/dearo.conf`, which holds `MaxRetentionSec=14day` and `SystemMaxUse=500M`.
- **Disk alert:** run `docker builder prune -f`, remove image tags older than the last three, then check `df -h /`. Photos and audio live on the `daybook-self_daybook-media` volume (up to 1 GiB per account), and `data/backups/media.tar` takes as much space again.
- **Email health:** weekly, open the provider's dashboard and check the bounce and spam-complaint rates. Providers stop sending to hard-bounced addresses and can suspend an account whose rates climb. A person whose address is suppressed gets no mail at all; remove it from the provider's suppression list once they confirm the address.
- **Alerts:** three Healthchecks.io checks: "ops-alert" (period 10 min, grace 5 min), "backup" (1 day, grace 2 h) and "monthly-patch" (31 days, grace 7 days). Three UptimeRobot monitors at 5-minute intervals: a keyword GET on `https://<host>/api/health` that requires `"ok":true`, a keyword GET on the same URL that alerts when `mailNearLimit` appears, and an HTTP check on `https://<host>/`. Use GET for both health monitors, because `/api/health` answers HEAD with 401. Alerts reach you by email and as phone push: the UptimeRobot app, and ntfy or Telegram for the Healthchecks checks. `DAYBOOK_ALERT_PING_URL` (the "ops-alert" check URL) lives in `~/.daybook-backup.env`. The crontab line is `*/10 * * * * cd ~/daybook && . ~/.daybook-backup.env && bash scripts/ops-alert.sh >/dev/null 2>&1`. `ops-alert.sh` pings the check, or its `/fail` URL when the api log of the last 11 minutes has an ERROR line or the near-limit warning, the api holds a Cloudflare Turnstile test secret, a container was restarted by Docker, the certificate has under 14 days left, or the disk is above `DAYBOOK_BACKUP_MAX_DISK_PCT`. It prints counts only. Turn on GitHub Dependabot security alerts (email): they cover Go and npm, and the version-update pull requests in `.github/dependabot.yml` cover the Docker images weekly and the Go modules, npm packages and GitHub Actions monthly. Before the first public post, compare the email plan's daily limit with the sign-ups you expect, and upgrade first when the post could exceed it.
- **Monthly:** run these five steps, then ping the "monthly-patch" check:
  1. Run the restore drill.
  2. Update dependencies: `go get -u ./... && go mod tidy` in `apps/api` through the Docker Go image, and `npm update` in `apps/web` and the repository root.
  3. Bump the pins in a normal commit: the `golang:` builder, the runtime `alpine:`, `postgres:18.x` (minor versions only; a PostgreSQL major upgrade cannot start on the old data volume and is its own dump, new volume and restore, following Restore production), `caddy`, `migrate`, `mailpit`, `sqlc` (in `scripts/ci.sh`, `docs/codebase/testing.md` and the `.claude/workflows/` prompts, which Dependabot does not see) and the `node:24.x.y-alpine` tag in `apps/web/Dockerfile`.
  4. Run `govulncheck@v1.9.0 ./...` through Docker in `apps/api` and `npm audit --omit=dev` in `apps/web`, and fix what they report.
  5. Run `bash scripts/ci.sh`, then Deploy. Deploy step 5's `dc build --pull` also picks up base-image fixes; after a postgres bump, Deploy step 6 applies.

  The routine ends with `curl -fsS <monthly-patch check url>`. An urgent advisory (a vulnerability in something Dearo runs) gets the same routine within the week, not at the next month.
- **Usage:** a daily line of sign-ups, verified accounts and people who wrote, in Asia/Taipei days, with counts only. The crontab line is `30 16 * * * cd ~/daybook && cat scripts/usage-counts.sql | docker exec -i daybook-self-db-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -v ON_ERROR_STOP=1' >> data/backups/usage.log`; it appends yesterday's numbers. Add `-v day=YYYY-MM-DD` to the `psql` command to count another day. Check the log with `node scripts/ops-check.mjs --usage <file>`. `usage.log` stays on the server.
- **Storage:** before a release that changes the cap, and monthly, run `dc exec -T db psql -U daybook -d daybook -At -v ON_ERROR_STOP=1 < scripts/storage-bytes.sql`. It prints one line, `storage|<largest account bytes>|<accounts over 42 MiB>|<largest account's version bytes>`, with no ids. If any account is above 42 MiB or version bytes dominate, raise `maxUserStorageMiB` in `apps/api/internal/postgres/storage.go`, delete `apps/api/internal/postgres/testdata/storage-cap.json` and run the API tests twice to write it again, then fix each copy `npm test` names (the Help storage sentence, `docs/codebase/api.md` and ADR 0020), and move the 42 MiB in this bullet, `scripts/storage-bytes.sql` and their tests by hand, all in one release.
- **Load test:** in a quiet window, never against the live stack, and only as the throwaway project `daybook-1d-load`. Write `~/daybook-load.env` with `DAYBOOK_VERSION=<deployed sha12>` and Cloudflare's test key pair, `TURNSTILE_SITE_KEY=1x00000000000000000000AA` and `TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA`, and nothing else; that secret accepts only the dummy token `XXXX.DUMMY.TOKEN.XXXX` the load test sends, and production keys reject it. Then run these three commands from `~/daybook` (`deploy/compose.load.yaml` runs the built images and publishes no ports; `down` needs the env file too, or the required `DAYBOOK_VERSION` fails):

  ```sh
  docker compose -p daybook-1d-load -f deploy/compose.yaml -f deploy/compose.load.yaml --env-file ~/daybook-load.env up -d --no-build
  docker run --rm --network daybook-1d-load_default -v "$PWD/scripts:/s:ro" node:24-alpine node /s/load-test.mjs --api http://api:8080 --web http://web:3000 --mailpit http://mailpit:8025 --origin http://127.0.0.1:4318
  docker compose -p daybook-1d-load -f deploy/compose.yaml -f deploy/compose.load.yaml --env-file ~/daybook-load.env down -v
  ```

  Watch the live `/api/health` meanwhile. Expect exit 0, p95 under 1500 ms and `verified` equal to `registers`; record `healthFails`, and record that the test skips Caddy, TLS and a full database. After `down -v`, `docker compose -p daybook-1d-load -f deploy/compose.yaml -f deploy/compose.load.yaml ps -a` and `docker image ls --filter reference='daybook-1d-load*' -q` must both print nothing. On a failure, record it, raise `pool_max_conns` in `DATABASE_URL` (for example 10) in a release, and rerun once; a second failure goes to the owner before the first public post.

### Breach plan

If you suspect personal data has leaked, in this order:

1. Contain: take the stack down (`dc down`, never `-v`), and rotate the `deploy/.env` secrets, the sessions and the ping URLs (see Rotation).
2. Assess: use the backups and the `db-counts.sql` totals to see what was reachable and how many accounts it covers.
3. Tell affected users once the facts are known (Taiwan's Personal Data Protection Act), and the data protection authority within 72 hours where GDPR applies.
4. Record what happened, what you did and when.

The owner and the lawyer review this plan.

### Rotation

- **SMTP:** edit `.env`, then `dc up -d api`.
- **DB password:** run `dc exec db psql -U daybook -d daybook` and, inside it, `\password daybook`; edit `.env`, then `dc up -d`. This recreates db, migrate and api, and keeps the volume.
- **Turnstile:** create a new secret in Cloudflare, edit `.env`, then `dc up -d api web`.
- **VAPID:** generate new keys and run `DELETE FROM push_subscriptions`. Everyone then saves their reminder again.
- **Sessions:** `DELETE FROM sessions`.
- **Ping URLs:** `DAYBOOK_BACKUP_PING_URL` and `DAYBOOK_ALERT_PING_URL` are secrets in `~/.daybook-backup.env`: anyone holding one can send a green ping. Regenerate the check URL in Healthchecks and edit that file.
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

## Home server (Tailscale)

This variant runs the production stack on your own Linux laptop when it sits on a network you do not control, such as a shared boarding-house router behind the ISP's shared addressing, where nothing can forward ports 80 and 443 to it. Dearo is then reachable only from your own devices on your Tailscale network (tailnet), under a `*.ts.net` HTTPS name with no domain to buy. The design is `docs/superpowers/specs/2026-11-27-home-server-tailscale-design.md`. Follow "Production server" above with the changes below.

### Home setup

1. **Tailscale account.** Create one, then turn on MagicDNS and HTTPS Certificates in the admin console. Choose the laptop's machine name and the tailnet name with care: both are published in public certificate-transparency logs when the certificate is issued, so neither should identify you. The origin is `https://<machine>.<tailnet>.ts.net`.
2. **Install.** Use a server install with no desktop session, or disable the desktop's listeners such as CUPS and avahi. Encrypt the disk with LUKS at install time. Where the laptop has a TPM 2.0, add a TPM key so it boots unattended, and keep the passphrase as a fallback; `lsblk -f` shows the encrypted partition as `crypto_LUKS`. On Ubuntu, run `sudo apt install clevis clevis-luks clevis-tpm2 clevis-initramfs`, `sudo clevis luks bind -d /dev/<luks partition> tpm2 '{}'`, then `sudo update-initramfs -u`. On a distribution with a systemd-based initramfs (dracut, for example), run `sudo systemd-cryptenroll --tpm2-device=auto /dev/<luks partition>`, add `tpm2-device=auto` to that volume's options in `/etc/crypttab`, then rebuild the initramfs. Without a TPM you type the passphrase after every reboot, and Dearo stays down until you do. Then do O2 as written, except its firewall lines (step 5 here).
3. **Tailscale and Docker at boot.** Install Tailscale from its Linux packages, run `sudo systemctl enable --now docker tailscaled`, then `sudo tailscale up --snat-subnet-routes=false`. Without that flag Tailscale rewrites the source address of the traffic it hands to Docker, so all your devices would share one rate-limit bucket. Keep tailscaled's socket directory across restarts, or the proxy is left holding a deleted copy of it after an upgrade: run `sudo systemctl edit tailscaled`, add `[Service]` and `RuntimeDirectoryPreserve=yes`, save, then `sudo systemctl restart tailscaled`. In the admin console, disable key expiry for this machine; otherwise it leaves the tailnet when its key expires (180 days by default) until someone signs in on it again. `tailscale ip -4` prints the address for `DAYBOOK_TAILSCALE_IP`.
4. **Boot order.** Docker can start before Tailscale has its address, and a port bound to an address that does not exist yet fails. Let the bind succeed early: `echo 'net.ipv4.ip_nonlocal_bind=1' | sudo tee /etc/sysctl.d/90-dearo.conf`, then `sudo sysctl --system`.
5. **Firewall.** Run `ufw default deny incoming`, `ufw allow in on tailscale0 to any port 22 proto tcp` and `ufw enable`. Add no rule for 22 on the LAN and none for 80 or 443: Docker bypasses ufw, and the home overlay binds the proxy to the Tailscale address only. SSH then works only over the tailnet; a lockout is fixed at the laptop's own keyboard. Tailscale's own `ts-input` firewall chain runs before ufw and accepts everything that arrives on `tailscale0`, so every service on the laptop is reachable from your tailnet devices, not just SSH; the ufw rule matters only if Tailscale's firewall rules are turned off. Tailscale needs no inbound rule. Docker's published ports would still answer a LAN host that deliberately routes the Tailscale address to the laptop, so drop that too: append these lines to the end of `/etc/ufw/after.rules`, with the address from step 3, then run `sudo ufw reload`.

   ```text
   *filter
   :DOCKER-USER - [0:0]
   -A DOCKER-USER -m conntrack --ctstate NEW --ctorigdst <tailscale ip> ! -i tailscale0 -j DROP
   COMMIT
   ```
6. **Lid, sleep and power.** Create `/etc/systemd/logind.conf.d/dearo.conf` with a `[Login]` section holding `HandleLidSwitch=ignore`, `HandleLidSwitchExternalPower=ignore` and `HandleLidSwitchDocked=ignore`, run `sudo systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target`, then reboot. Use Ethernet if the room has a port. Otherwise the Wi-Fi must come up at boot without a login: the Ubuntu Server installer writes it to netplan, which already does; on a desktop install, run `nmcli connection modify <name> connection.autoconnect yes connection.permissions ''`. Limit the battery charge to 80% where the laptop supports it (`/sys/class/power_supply/BAT0/charge_control_end_threshold` exists). A value written there resets at boot, so set it with TLP: `sudo apt install tlp`, set `STOP_CHARGE_THRESH_BAT0=80` in `/etc/tlp.conf`, then `sudo systemctl enable --now tlp`. Turn on the firmware's "power on when AC is connected" if it has one; otherwise press the power button after an outage longer than the battery lasts.

### Home dc

On the laptop, `dc` means three files. Add this line to the `daybook` user's `~/.bashrc`:

```sh
alias dc='docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml -f deploy/compose.home.yaml'
```

Every Deploy, Rollback and Restore command above then includes `deploy/compose.home.yaml`. Never run `up` with only `compose.yaml` and `compose.prod.yaml` here: that publishes 80 and 443 to everyone on the LAN. `scripts/backup-postgres.sh` and `scripts/ops-alert.sh` keep their own two-file `dc`, which is fine because they never start the stack's services.

### Home launch differences

- **O1:** no domain and no DNS records; Home setup step 1 replaces them.
- **O2:** as written, plus Home setup steps 2 to 6, without the `ufw allow 22/tcp`, `ufw allow 80/tcp` and `ufw allow 443` lines.
- **O3:** as written, except:
  - `DAYBOOK_ORIGIN=https://<machine>.<tailnet>.ts.net`, lower case, with no port and no slash.
  - `DAYBOOK_TAILSCALE_IP=` the output of `tailscale ip -4`.
  - `DAYBOOK_SIGNUP_ALLOWLIST` holds only your email, and both Turnstile keys stay empty.
  - `DAYBOOK_LEGAL_HOST` and `DAYBOOK_LEGAL_REGION` describe the laptop, for example `the operator, on their own computer`. `DAYBOOK_LEGAL_STATUS` stays `draft` while yours is the only account.
  - SMTP is the provider the PC stack already uses, on port 587.
- **O4:** skip it when mail goes out from the provider's own address (Gmail with an app password, for example): SPF, DKIM and DMARC are then the provider's. AC-18 still checks inbox delivery.
- **Start empty:** `dc up -d --build` with the home `dc`. Caddy asks tailscaled for the `ts.net` certificate; check `dc logs proxy`.
- **O5:** no UptimeRobot, because it cannot reach the tailnet. The Healthchecks "ops-alert" check reports a dead laptop or internet connection (no ping arrives), a stopped proxy (`cert=unknown`), api errors and the disk. Keep the "backup" and "monthly-patch" checks.
- **O6:** as written.
- **O7:** as written; copy the dump with `scp` to the `ts.net` name.
- **Deploy and Rollback:** Home continuous deploy below does them for every green `main` commit; by hand they are as written, with the home `dc`. A checkout of a sha from before the home overlay existed (the first AC-22 rehearsal, or Restore step 3) deletes `deploy/compose.home.yaml`, and the home `dc` then fails. Put the file back with `git checkout <current> -- deploy/compose.home.yaml`, where `<current>` is the sha you are leaving, before any other `dc` command; never fall back to the two-file command.
- **Restore production, lost laptop:** set up the new machine with Home setup, remove the old machine from the tailnet first so the new one can take the same name, and set the new `DAYBOOK_TAILSCALE_IP`. A different name is a different origin: everyone is signed out, and drafts and reminders stay with the old origin (as in O7 step 5).

### Home gates

These replace AC-14, AC-15, AC-23 and the host parts of AC-13 and AC-16; every other gate applies as written. `<ts host>` is `<machine>.<tailnet>.ts.net`.

- [ ] H-1: `dc config --format json | jq -r '.services.proxy.ports[].host_ip'` prints the Tailscale IP three times, and `dc config --format json | jq -r '.services.proxy.volumes[].target'` includes `/var/run/tailscale`, `/data`, `/config` and `/etc/caddy/Caddyfile`. After `sudo systemctl restart tailscaled`, `dc exec proxy ls /var/run/tailscale` still lists `tailscaled.sock`.
- [ ] H-2: `sudo ss -tlnup` shows docker-proxy on 80/tcp, 443/tcp and 443/udp only on the Tailscale IP. Apart from loopback, the only other listeners are sshd 22/tcp, tailscaled's own sockets and the DHCP client.
- [ ] H-3: from your PC on the same LAN, `Test-NetConnection <laptop LAN IP> -Port 22`, then `-Port 80` and `-Port 443`, each print `TcpTestSucceeded : False`. Then disconnect Tailscale on the PC and, in an administrator PowerShell, run `route add <tailscale ip> mask 255.255.255.255 <laptop LAN IP>`; `Test-NetConnection <tailscale ip> -Port 443` must print `TcpTestSucceeded : False`; remove the route with `route delete <tailscale ip>` and reconnect. Over the tailnet, the AC-17 command (with the `ts.net` name as `<host>`) run 31 times from the PC gives 403 thirty times, then 429, and one POST from the phone still gives 403.
- [ ] H-4: from a tailnet device, `curl -sI https://<ts host>/` shows a valid certificate for the `ts.net` name and `strict-transport-security: max-age=31536000`, and `curl -sI http://<ts host>/` returns 308 to https.
- [ ] H-5: after `dc stop proxy`, the next `ops-alert.sh` run pings `/fail` (`cert=unknown`), and after `dc start proxy` the next run is green. Unplugging the laptop's network turns the "ops-alert" check red after its period and grace.
- [ ] H-6: `sudo reboot` with the lid closed and nobody signing in. Within 5 minutes the phone, on mobile data with Tailscale on, gets 200 and exactly `{"ok":true}` from `https://<ts host>/api/health`.
- [ ] H-7: on the phone, on mobile data with Tailscale on: sign in, save an entry, reload and still see it, then install the PWA and save the reminder. The reminder arrives even with Tailscale off, because it travels through the browser's push service.
- [ ] H-8: `stat -c %a ~/.restic-password ~/.daybook-backup.env deploy/.env` prints `600` three times, and `sysctl net.ipv4.ip_nonlocal_bind` prints `net.ipv4.ip_nonlocal_bind = 1`.

If H-6 fails, make Docker wait for Tailscale's address: run `sudo systemctl edit docker`, add these lines, save, then reboot and run H-6 again. The leading `-` lets Docker start anyway after 60 seconds.

```ini
[Unit]
After=tailscaled.service
Wants=tailscaled.service

[Service]
ExecStartPre=-/usr/bin/timeout 60 /bin/sh -c 'until ip -4 addr show dev tailscale0 | grep -q inet; do sleep 1; done'
```

### Home continuous deploy

Once set up, a commit that lands on `main` and passes CI reaches the laptop without the hand-run Deploy. The design is `docs/superpowers/specs/2026-12-09-home-continuous-deploy-design.md`. Nothing in GitHub can reach the laptop: when the CI run of a push to `main` passes, the "Promote home" workflow (`.github/workflows/promote-home.yml`) moves the `release/home` branch to that commit, and a systemd timer on the laptop fetches the branch with the read-only deploy key every 5 minutes and runs `scripts/deploy-home.sh --poll`.

The script deploys only between 08:00 and 22:00 Asia/Taipei. It runs the three-file `dc` itself, never the two-file one, and in order: refuses a dirty working tree; holds a release that adds, changes or removes a file under `apps/api/db/migrations/`; runs `scripts/backup-postgres.sh`; checks out the commit and sets `DAYBOOK_VERSION` (only that line of `deploy/.env` changes); runs `dc build --pull` and `dc up -d`, plus `dc up -d --no-deps --force-recreate proxy` when `deploy/` changed; waits up to 3 minutes for `/api/health` to answer `"ok":true` and then runs `scripts/ops-check.mjs` in a `node:24-alpine` container; and keeps the last three image tags and prunes the build cache. When the build fails it restores the previous checkout; when the stack or the health check fails it runs the Rollback "No migration in the release" steps itself. It prints step names and counts only, and keeps its state in `data/deploy/`: `current` (the deployed commit), `previous`, `held`, `failed`, `deploy.log` and `lock`. The timer skips a commit recorded in `held` or `failed`, so neither repeats every 5 minutes.

Setup, once:

1. Merge the workflow to `main`. In the Healthchecks project add a check "deploy" (period 30 days, grace 1 day, with the same phone alerts), and add `export DAYBOOK_DEPLOY_PING_URL=<its URL>` to `~/.daybook-backup.env`. The URL is a secret like the other ping URLs (Rotation).
2. Create the branch at the commit the laptop runs: in GitHub, Actions > Promote home > Run workflow, with that full sha. A manual run accepts a `main` commit only if its CI push run passed. Keep write access to the repository to yourself: anyone who can run the workflow or push to `main` decides what the laptop runs.
3. On the laptop, in `~/daybook`, with `DAYBOOK_VERSION` matching the checkout: `mkdir -p data/deploy && git rev-parse HEAD > data/deploy/current`.
4. Write `/etc/systemd/system/daybook-deploy.service`:

   ```ini
   [Unit]
   Description=Dearo deploy from release/home
   After=docker.service tailscaled.service network-online.target
   Wants=network-online.target

   [Service]
   Type=oneshot
   User=daybook
   WorkingDirectory=/home/daybook/daybook
   ExecStart=/bin/bash -c '. /home/daybook/.daybook-backup.env && exec bash scripts/deploy-home.sh --poll'
   TimeoutStartSec=45min
   ```

5. Write `/etc/systemd/system/daybook-deploy.timer`, then run `sudo systemctl daemon-reload` and `sudo systemctl enable --now daybook-deploy.timer`:

   ```ini
   [Unit]
   Description=Poll release/home for Dearo

   [Timer]
   OnBootSec=5min
   OnUnitActiveSec=5min
   RandomizedDelaySec=60

   [Install]
   WantedBy=timers.target
   ```

When the deploy check turns red (a hand run of the script needs `. ~/.daybook-backup.env` in that shell first):

- **Held** (`HELD migrations=<n> <sha>` is the last line of `data/deploy/deploy.log`): read the migrations with `git diff $(cat data/deploy/current) <sha> -- apps/api/db/migrations/`. If they are additive (Deploy step 5), run `bash scripts/deploy-home.sh --allow-migrations <sha>`; it backs up and deploys, and on a failure after the stack starts it stops with `needs-owner` and never rolls back by itself, so follow Rollback. Otherwise deploy by hand (below).
- **Failed** (`FAILED <step> <outcome> <sha>`): `rolled-back`, `restored` and `unchanged` mean the previous release still runs. Read `journalctl -u daybook-deploy --since today`, then fix forward with a new commit to `main`, or rerun the same commit with `bash scripts/deploy-home.sh <sha>` once the cause is gone (a dirty tree, a full disk). `needs-owner`, `restore-failed` and `rollback-failed` need the hand-run Rollback now.
- **Deploy or roll back by hand:** run `sudo systemctl stop daybook-deploy.timer`, follow Deploy or Rollback with the home `dc`, run `git rev-parse HEAD > data/deploy/current`, then `sudo systemctl start daybook-deploy.timer`. To roll back to an older green commit without a shell, run Promote home with its sha; a rollback across a migration is held like any other.

Gates, once after setup:

- [ ] D-1: push a documentation-only commit to `main`. Within 15 minutes of CI passing (inside deploy hours), the last line of `data/deploy/deploy.log` is `OK <sha>`, `grep DAYBOOK_VERSION deploy/.env` shows its first 12 characters, and the deploy check is green.
- [ ] D-2: on the laptop, make a throwaway commit that adds a migration and hand it to the script: `git switch -q -c hold-test`, `touch apps/api/db/migrations/999999_hold_test.up.sql`, `git add apps/api/db/migrations && git commit -qm hold-test`, `sha=$(git rev-parse HEAD)`, `git checkout -q --detach $(cat data/deploy/current)`, then `bash scripts/deploy-home.sh $sha`. It prints `held migrations=1`, the phone gets the deploy check's alert, and `git rev-parse HEAD` and `deploy/.env` are unchanged. Then run `git branch -D hold-test` and `rm data/deploy/held`; the check turns green at the next deploy.
- [ ] D-3: in a quiet window, run `bash scripts/deploy-home.sh <sha>` for a new commit by hand, and run `dc stop api` in a second shell while it waits for health. The log ends with `FAILED health rolled-back <sha>`, and `curl -s https://<ts host>/api/health` answers `{"ok":true}` again.

## Google Play

Stage 2 of the launch roadmap ships Dearo on Google Play as a Trusted Web Activity: the Android app opens the live HTTPS site full screen. Every step here is the owner's (accounts, keys, store forms); the repository provides the pieces below.

**What the repository provides**

- `/.well-known/assetlinks.json`, answered by the web app from `DAYBOOK_ANDROID_PACKAGE` and `DAYBOOK_ANDROID_CERT_SHA256` in `deploy/.env` (404 until both are valid). Android shows a browser bar in the app until this file names the app's signing key.
- `/delete-account`, the public account deletion page Play asks for: the steps, what is deleted, what backups and logs keep and for how long, and the contact address for people who cannot sign in.
- Store images in `store/google-play/`: five 1080x1920 phone screenshots and the 1024x500 feature graphic, made from the production build with invented demo data. Regenerate them after a visible change with `npm --prefix apps/web run build`, then `node scripts/store-assets.mjs`.
- The manifest's name, icons (512 maskable), `start_url`, shortcuts and theme colours, which Bubblewrap reads.

**Steps**

1. Create the Play developer account (an organization account if the operator's name should stay off the listing; see the roadmap's owner identity section). A new personal account must run a closed test with about 12 testers for 14 days before production.
2. Install Bubblewrap (`npm i -g @bubblewrap/cli`) and run `bubblewrap init --manifest https://<host>/manifest.webmanifest`. Choose the package id (for example `app.dearo.twa`), keep the generated signing key and its passwords in the password manager, then `bubblewrap build`.
3. Create the app in Play Console and upload the `.aab`. Opt in to Play App Signing.
4. Copy the **app signing key** SHA-256 fingerprint from the App signing page in Play Console into `DAYBOOK_ANDROID_CERT_SHA256` (add the upload key's fingerprint after a comma to test a sideloaded build), set `DAYBOOK_ANDROID_PACKAGE`, restart the web container, and check `curl https://<host>/.well-known/assetlinks.json`.
5. Store listing: title "Dearo: Private Journal", the images from `store/google-play/`, privacy policy `https://<host>/privacy`, and account deletion URL `https://<host>/delete-account`.
6. Data safety form, from what the code does: collected are the email address and name (account management), and the user's own journal content (app functionality), all required for the app to work, none shared with third parties for their own use, none used for ads or analytics; data is encrypted in transit (HTTPS), and the journal text, titles and notes are also end-to-end encrypted in the browser, so dates and word counts are the only journal data the server can read; users can request deletion (in the app and at `/delete-account`). Cloudflare Turnstile sees the IP address and browser signals on the sign-up, reset and resend forms; declare it as a security service if the form asks.
7. Content rating questionnaire (no user-to-user content, no ads), target audience 13 and over, outside the Families program.
8. Create the demo account the reviewers will use (verified, two-factor sign-in off) and give its sign-in in App access.
9. Release to the closed test, then production.

## Development checks

```powershell
npm --prefix apps/web install
npm test
npm --prefix apps/web run build
```

The Go API uses Go 1.27.4. Run `go test ./...` from `apps/api`. Account integration tests also run when `DAYBOOK_TEST_DATABASE_URL` points to a disposable PostgreSQL database with all migrations applied. `npm test` runs the workflow script tests and the Next.js unit tests. Compose builds the API and web app from their Dockerfiles and applies migrations on startup.

Historical migration plans under `docs/superpowers/` and `docs/SAAS_MIGRATION_PLAN.md` describe the earlier transition and are not startup instructions.
