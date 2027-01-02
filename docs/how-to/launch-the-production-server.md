# Launch the production server

Use this page to set up Nowment on a new production server, check it, move the PC data in and check it again.
This runbook moves Nowment to one small Linux VPS on a real HTTPS domain, with invite-only sign-up and a nightly off-server backup.
The design is `docs/superpowers/specs/2026-11-06-private-production-launch-design.md`.
The Windows sections of the [README](../../README.md) and [Back up the local database](back-up-the-local-database.md) are for your own PC.

## The `dc` command

In the commands below, `dc` means `docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml`, run in `~/nowment`.
Never paste full `dc config` output anywhere: it prints every secret in `deploy/.env`.

## Launch, in order

1. **O1: domain and DNS.**
   Buy the VPS and the domain.
   Add an A record for one host, `nowment.<domain>`, and no AAAA record (IPv6 stays off: Docker's IPv4-only network would merge every IPv6 visitor into one rate-limit bucket).
   An AAAA record needs `enable_ipv6` on the Compose network first.
   Make it DNS-only, with no CDN proxy, and TTL 300.
   `dig +short <host>` must return the VPS IP before step 5; until it does, ACME validation fails and Let's Encrypt rate-limits the retries.
2. **O2: harden the server.**
   - Run `adduser nowment` and `usermod -aG sudo,docker nowment`.
     The docker group is root-equivalent, which is accepted for a single operator.
   - Set up SSH keys.
     Add `/etc/ssh/sshd_config.d/10-nowment.conf` with `PasswordAuthentication no`, `KbdInteractiveAuthentication no` and `PermitRootLogin no`.
     Run `systemctl reload ssh` only after a second key-based session works.
   - Firewall: `ufw default deny incoming`, `ufw allow 22/tcp`, `ufw allow 80/tcp`, `ufw allow 443`, `ufw enable`.
   - Run `timedatectl set-timezone Etc/UTC`, so cron and log times are UTC.
   - Install `unattended-upgrades`, `restic` and `jq` with apt, then run `dpkg-reconfigure -plow unattended-upgrades`.
   - Add swap if the VPS has 1 GB RAM (it needs 2 GB RAM, or 1 GB plus a 2 GB swap file).
   - Install Docker Engine from Docker's apt repository (Engine 25 or later, Compose 2.24.4 or later).
   - ufw does not filter ports that Docker publishes, so only `proxy` may publish ports.
3. **O3: code and config.**
   - Clone the repo with a read-only deploy key into `~/nowment`, then run `git checkout vX.Y.Z`, the tag of the release you launch.
   - Run `cp deploy/.env.example deploy/.env && chmod 600 deploy/.env`.
   - Set `POSTGRES_PASSWORD=$(openssl rand -hex 24)`; `compose.prod.yaml` refuses to start without it.
     Use hex because the password goes unencoded into `DATABASE_URL`.
     Set it before the first `up`, because Postgres reads it only when the volume is initialised.
   - Set `NOWMENT_ORIGIN=https://<host>`, byte-identical to the browser origin: no slash, no `:443`, no www.
   - Set `NOWMENT_SIGNUP_ALLOWLIST` to the invitees' emails.
   - Set the seven `NOWMENT_LEGAL_*` values (see `deploy/.env.example`): `NOWMENT_LEGAL_OPERATOR`, `NOWMENT_LEGAL_REGION`, `NOWMENT_LEGAL_HOST`, `NOWMENT_LEGAL_BACKUP_PROVIDER`, `NOWMENT_LEGAL_EMAIL_PROVIDER`, `NOWMENT_LEGAL_GOVERNING_LAW` and `NOWMENT_LEGAL_EFFECTIVE_DATE` (`YYYY-MM-DD`).
     The legal pages have no draft state: until all seven are set, `/privacy` and `/terms` answer 500.
     A value that does not apply gets explicit text, such as `none; backups stay with <host name>`, never a blank.
     Each value is at most 120 characters and has no `<` or `>`.
   - Open sign-up checklist, in order: set all seven `NOWMENT_LEGAL_*` values and restart `web` and `api`; open `/privacy` and `/terms` and check that both answer 200 and name your values; only then add the production Turnstile keys and set `NOWMENT_SIGNUP_ALLOWLIST=open` and restart the api, after plans 1a-1e are done.
     The api refuses `open` without the seven legal values and the Turnstile keys.
   - Set `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` from the Cloudflare Turnstile widget (Managed mode, hostname `<host>`), together with the 1c privacy text that names Cloudflare; `open` refuses to start without them.
   - Set the release lines: open that release on the repository's Releases page and copy the three lines of its `release.env` asset (`NOWMENT_VERSION`, `NOWMENT_API_DIGEST` and `NOWMENT_WEB_DIGEST`) over the empty ones.
   - Give the server read access to the images: on GitHub, create a personal access token (classic) with only the `read:packages` scope.
     Run `docker login ghcr.io -u <GitHub user> --password-stdin`, paste the token, then press Enter and Ctrl-D.
     Docker keeps the token in `~/.docker/config.json`: run `chmod 600 ~/.docker/config.json`, and keep a copy of the token in your password manager.
   - Set the five required `SMTP_*` values (plus the optional `SMTP_FROM_NAME`), with port 587.
   - Set `NOWMENT_EMAIL_DAILY_LIMIT`.
   - Generate new VAPID keys with `dc run --rm --no-deps api vapid-keys`, and set `VAPID_SUBJECT=mailto:<contact>`.
   - Set `NOWMENT_CONTACT_EMAIL`.
   - Store a copy of the file in your password manager.
4. **O4: mail records.**
   Create the account with the provider chosen in stage 0 (Resend or Postmark).
   Verify the sending domain, adding every DNS record its domain page lists (SPF TXT, DKIM, and for Resend its return-path records), and `_dmarc.<domain>` TXT `v=DMARC1; p=none; rua=mailto:<owner>`.
   Change it to `p=quarantine` after two clean weeks.
   Then send a verification mail to a mail-tester.com address: a score of 9 out of 10 or better, with SPF, DKIM and DMARC passing.
   Use port 587: some VPS hosts block ports 25 and 465.
5. **Start empty.**
   Run `dc up -d`.
   Caddy gets its certificate on its own; check `dc logs proxy`.
   Nothing in this database is kept.
6. **O5: monitors.**
   - An HTTP check on `https://<host>/api/health`, expecting 200 and the exact body `{"ok":true}`, every 5 minutes, so it also alerts when email nears its daily limit (`mailNearLimit`); upgrade the email plan the same day.
   - A backup heartbeat with a 1-day period and 2 hours of grace.
   - A disk alert at 85% of `/`, if the provider offers one (the nightly script also checks).
   - All alert you.
7. **O6: backups.**
   - Write the restic password to `~/.restic-password` (chmod 600) and keep a copy in your password manager for disaster recovery.
   - Create `~/.nowment-backup.env` (chmod 600) with `export` lines for `RESTIC_REPOSITORY`, `RESTIC_PASSWORD_FILE=$HOME/.restic-password`, the backend credentials, `NOWMENT_BACKUP_PING_URL`, and optionally `NOWMENT_BACKUP_KEEP_DAYS` (default 7; keep it at 7, because `/privacy` and `/delete-account` say local dumps are kept about 8 days, which is what 7 gives, and another value makes those texts wrong) and `NOWMENT_BACKUP_MAX_DISK_PCT` (default 85).
   - Set up the bucket's deletion protection (bucket versioning plus object lock, or the provider's equivalent, with at least 30 days of retention; the server's key may write and delete current objects but not object versions or retention), then run `restic init`.
   - Add this crontab line: `30 19 * * * . "$HOME/.nowment-backup.env" && bash "$HOME/nowment/scripts/backup-postgres.sh" >> "$HOME/nowment-backup-cron.log" 2>&1`.
     The server runs on UTC (O2), so 19:30 is 03:30 Asia/Taipei.
8. **Pre-migration gates:** AC-11, AC-13 to AC-15, AC-17 to AC-20, AC-22 and AC-23.
   AC-20 includes the "[Restore production](restore-production.md)" rehearsal.
9. **O7: [data migration](migrate-the-pc-data-to-the-server.md)**, then AC-16, AC-21 and AC-24.

## Go/no-go gates

An unpassed gate is a no-go.
Pre-migration:

- [ ] AC-11: run `scripts/backup-postgres.sh` four ways.
  It exits 0 and the last `data/backups/backup.log` line is `<UTC time> OK nowment-<stamp>.dump <64 hex>`, and `restic snapshots` lists the dump.
  With `RESTIC_REPOSITORY` unset it appends `FAILED`, pings `/fail` and exits 1, and a dump aged with `touch -d '30 days ago'` beforehand still exists.
  With `NOWMENT_BACKUP_MAX_DISK_PCT=1` it appends `FAILED`, pings `/fail` and exits 1.
  With `NOWMENT_BACKUP_PING_URL` unset it still appends `FAILED` and exits 1.
- [ ] AC-13: `dc config | grep -c nowment-local` prints `0`.
- [ ] AC-13: `dc config --format json | jq -r '.services.api.environment | .SMTP_HOST, .NOWMENT_ORIGIN, .NOWMENT_SIGNUP_ALLOWLIST'` shows a host that is not `mailpit`, exactly `https://<host>`, and at least one valid address, or `open`.
- [ ] AC-13: when `NOWMENT_SIGNUP_ALLOWLIST` is `open`, `dc config --format json | jq -r '.services.api.environment.TURNSTILE_SECRET_KEY'` is set and does not start with `1x000`, `2x000` or `3x000`, and `dc logs api` has no `Turnstile test secret in use` line since the last start.
  Re-run it after every load test.
- [ ] AC-13: when `NOWMENT_SIGNUP_ALLOWLIST` is `open`, `dc config --format json | jq -r '.services.api.environment.NOWMENT_EMAIL_DAILY_LIMIT'` is a positive number, because an empty value turns the alert off without any warning.
- [ ] AC-13: `dc config --images` shows `ghcr.io/bryznb7/nowment-api:<sha12>@<api digest>` and `ghcr.io/bryznb7/nowment-web:<sha12>@<web digest>`, with the `NOWMENT_VERSION`, `NOWMENT_API_DIGEST` and `NOWMENT_WEB_DIGEST` of the deployed release's `release.env`.
- [ ] AC-14: `sudo ss -tlnup` shows no listener on a non-loopback address other than sshd 22/tcp, docker-proxy 80/tcp, 443/tcp and 443/udp, and the DHCP client 68/udp.
- [ ] AC-14: from outside, `nmap -Pn <host>` shows only 22, 80 and 443, `nmap -sU -p 5432,8025,1025 <host>` shows none open, and `dc ps` lists no mailpit.
- [ ] AC-14: from address A, run the AC-17 command 31 times: 403 thirty times, then 429.
  One POST from a different public address B (a phone on mobile data) still gives 403.
- [ ] AC-15: `curl -sI https://<host>/` shows a valid certificate and `strict-transport-security: max-age=31536000`, and `curl -sI http://<host>/` returns 308 to https.
- [ ] AC-17: while invite-only (not `open`), `curl -s -X POST -H 'Origin: https://<host>' -H 'Content-Type: application/json' -d '{"email":"not-invited@example.com","name":"Probe","password":"probe-password-123","ageConfirmed":true}' https://<host>/api/auth/register` returns 403 with `"code":"signup_closed"`.
- [ ] AC-18: for a throwaway mailbox listed temporarily (see [Invite someone](invite-someone.md)), the verification, reset and email-change mails reach the inbox, not spam.
  Each shows `spf=pass dkim=pass dmarc=pass`, and its link opens on `https://<host>`.
  Afterwards delete the account and unlist the address.
- [ ] AC-19: a manual `scripts/backup-postgres.sh` run exits 0, its last `backup.log` line is the `OK` line for its dump, `restic snapshots` shows a snapshot, and the heartbeat records a success.
- [ ] AC-20: a dump restored with `restic restore` into a `mktemp -d` directory passes `scripts/backup-postgres.sh --check <dump>` (prints `counts match`); a delete of a specific object version with the server's bucket key is refused; and "[Restore production](restore-production.md)" is rehearsed once on the pre-migration stack from that snapshot, ending with `curl -fsS https://<host>/api/health` returning 200.
- [ ] AC-22: roll back to the previous release and forward again with `dc up -d --no-build` (see [Rollback](roll-back-a-release.md); when the only earlier version is the one built before the registry, use the Rollback exception for it), and `curl -fsS https://<host>/api/health` returns 200 after each step.
- [ ] AC-23: `dc stop proxy` triggers the uptime alert within 10 minutes, and `dc start proxy` clears it.

Post-migration:

- [ ] AC-16: on a real phone on mobile data, sign in, save an entry, reload and still see it.
  Then install the PWA, save the reminder, and the reminder arrives.
- [ ] AC-21: [data-migration step 6](migrate-the-pc-data-to-the-server.md) matches `local-counts.txt` (before and after counts equal, only your `user|` line), with zero sessions, tokens and push rows, and step 7's file count equals the `media=` number of step 1.
  The local app was stopped before the dump, and after the pass the PC's scheduled backup task is disabled and its stack stopped.
- [ ] AC-24: `deploy/.env` and the restic password are in your password manager, `stat -c %a ~/.restic-password ~/.nowment-backup.env` prints `600` twice, and `curl -s https://<host>/privacy` contains `mailto:`.
