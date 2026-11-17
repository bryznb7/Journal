# Private Production Launch Design

This spec moves Daybook from the owner's Windows/Docker Desktop stack to one small Linux VPS on a real HTTPS domain. There, the owner and a few invited people use it, sign-up is invite-only, and a backup leaves the server every night. It replaces the stale go/no-go table in `docs/superpowers/reports/2026-09-24-saas-migration-phase-6-readiness.md`. The task plan comes next, in `docs/superpowers/plans/2026-11-06-private-production-launch.md`. Code tasks T1-T4 are for `daybook-feature`. Owner tasks O1-O7 cannot be automated.

## Goal and boundary

**Problem.** Daybook runs only on the owner's PC today:
- Caddy serves plain `:8080` (`deploy/Caddyfile:1`), and the proxy is bound to `127.0.0.1` (`deploy/compose.yaml:75`).
- No service has a restart policy or log rotation.
- Anyone who can reach `POST /api/auth/register` can sign up.
- The only full backup is a Windows script whose log shows silent failures.
- No restore or traffic switch has ever been rehearsed on a server.

**For whom.** One operator (the owner) plus a handful of trusted users added by email address.

**Recommendation.** Use a small x86_64 Debian or Ubuntu LTS VPS with Docker Engine and Compose 2.24.4 or later (needed for `!override`). It needs 2 GB RAM, or 1 GB plus a 2 GB swap file, because the api and web images, including the Next.js build, are built on the box. It runs the existing Compose stack plus one overlay file. The comparison is under Alternatives.

**In scope (code):**
- **T1** adds a `deploy/compose.prod.yaml` overlay that does the following:
  - Sets `restart: unless-stopped` on db, api, web and proxy. migrate gets none, because it is a one-shot.
  - Adds json-file logging (`max-size: 10m`, `max-file: "3"`) to every service through an `x-logging` anchor.
  - Proxy: `ports: !override` to `80:80`, `443:443` and `443:443/udp`; volumes `caddy_data:/data` and `caddy_config:/config`; `DAYBOOK_SITE_ADDRESS: ${DAYBOOK_ORIGIN:?…}`. One variable feeds both Caddy and the API, so they cannot drift.
  - Proxy healthcheck becomes `wget -q -O /dev/null http://127.0.0.1:2019/config/`. The base probe on `:8080` (`compose.yaml:84`) stops existing once the site is a hostname.
  - api: `depends_on: !override` keeps only migrate (the base also depends on mailpit at :51-52); adds `DAYBOOK_ORIGIN: ${DAYBOOK_ORIGIN:?…}` and `DAYBOOK_SIGNUP_ALLOWLIST: ${DAYBOOK_SIGNUP_ALLOWLIST:?…}`.
  - mailpit moves to `profiles: [dev-mail]`.
  - Images become `daybook-api:${DAYBOOK_VERSION:?…}` and `daybook-web:${DAYBOOK_VERSION:?…}`, so a rollback needs no rebuild.
  - The default network stays IPv4-only (see O1 and Open questions).
- **T1** also changes `deploy/Caddyfile`:
  - The site address becomes `{$DAYBOOK_SITE_ADDRESS::8080}`, so dev and `start.cmd` keep plain `:8080`.
  - The existing header block gains `Strict-Transport-Security "max-age=31536000"`.
  - The `trusted_proxies` comment is kept.
- **T1** pins `caddy:2-alpine` to the exact `2.x.y-alpine` tag it resolves to locally today.
- **T1** extends `deploy/.env.example`.
- **T2** adds `DAYBOOK_SIGNUP_ALLOWLIST`, an invite gate in the API only, with its own refusal rate limit.
- **T3** adds `scripts/backup-postgres.sh` (normal mode, `--dump-only <dir>` and `--check <dump>`) and `scripts/db-counts.sql`.
- **T4** adds a "Production server" runbook section to `README.md`, which holds the Behavior steps below, and a superseded note in the phase 6 report.

**In scope (owner):** VPS, domain and DNS; SMTP with SPF, DKIM and DMARC; server hardening; restic and monitors; the drills, the data migration and retiring the PC copy.

**Non-goals:**
- Multi-region, autoscaling, or more than one API instance (the limiter is process-local, `auth.go:177`), and shared rate-limit storage.
- A CDN or tunnel, which would need `trusted_proxies`.
- An image registry, CI, managed Postgres, or PITR.
- Hiding the sign-up links, an "invite only" web notice, or an invite table or migration `000009`.
- Re-importing the SQLite archives. The importer was deleted in `90a7a16`, and the archives are a subset of the live Postgres. Their restorable form is the in-app export `data/daybook-restore-20260926.json` (schema v4, 336 entries): Settings > Restore still accepts schema v1-v4 (`apps/api/internal/backup/backup.go:33`), per account, replacing that account's content and leaving reminders and push data out.
- A per-user time zone (see Open questions).
- Running Playwright against production.
- `Date` and `Message-ID` headers in `mail.go`, unless the deliverability check flags them.
- Changes to the legal text.

## Current evidence

**Compose today:**
- `name: daybook-self`, so the db volume is `daybook-self_daybook-postgres` on every host.
- `db` runs postgres:18.6-alpine3.24 on volume `daybook-postgres`.
- `migrate` runs `migrate/migrate:v4.20.1 up` with the migrations bind-mounted.
- `api` and `web` are built locally and untagged.
- `proxy` runs `caddy:2-alpine`.
- `mailpit` is on `127.0.0.1:8025`.
- `daybook-local` is the password fallback at `compose.yaml:9,24,44`, and `DAYBOOK_TRUST_PROXY: "true"` is set at :46.
- web already receives `DAYBOOK_CONTACT_EMAIL` (`compose.yaml:64`).

**API config and register:**
- `config.go:129-143` requires an https `DAYBOOK_ORIGIN` except on loopback. Every mutation needs the exact `Origin` (`auth.go:114-121`), and the cookie is Secure only for https (`auth.go:132`).
- SMTP requires STARTTLS unless `SMTP_HOST` is `mailpit` (`config.go:111`, `mail.go:218-236`). Port 465 is unsupported.
- `DAYBOOK_TRUST_PROXY` is parsed at `config.go:95-101`, the pattern T2 copies.
- `register` (`routes.go:160-213`) runs in this order: validate (:165-169), rate limit `register:<ip>` 10 per 15 min (:170, `auth.go:26`), Argon2, insert, 409 `email_in_use` (:187), commit (:199), then token and mail (:203-211). A mail failure after the commit returns 500 with the account already created.
- Sign-in returns `email_unverified` for a correct password on an unverified account, and only then does the form offer "Resend verification email" (`auth-forms.tsx:37,51`).
- `clientIP` (`auth.go:140-157`) keys every per-IP limit; IPv6 is grouped by /64.
- `auth.New` (`auth.go:65`) has five callers: `cmd/api/main.go:58`, `auth_test.go:39,64,79` and `integration_test.go:35`.
- "Today" is fixed to Asia/Taipei (`main.go:72`, `config.go:87`) and drives streaks, the dashboard and wishlist state.

**Backups:**
- `scripts/backup-postgres.ps1` is Windows-only. It hard-codes `daybook-self-db-1` and starts it if stopped (:17-22), keeps no retention, makes no off-server copy, and logs OK (only after a hash-verified copy, :50) and FAILED lines to `data/backups/backup.log`, which shows failures on 2026-10-04 through 2026-10-07. The README schedules it daily in Task Scheduler.
- The `README.md:58-82` drill counts only `users` and `daily_entries`.
- The in-app `GET /api/backup` and `POST /api/restore` (schema v4) work per account and exclude users, sessions, tokens and push data (`docs/CODEBASE.md:35`).

**Web:**
- `SignUpForm` shows any API `error.message` in `role="alert"` (`features/account/auth-forms.tsx:75-92`).
- Unsent drafts live in the browser's localStorage under the page origin (`daybook:<userId>:…`), so drafts on `http://127.0.0.1:4318` never reach a new origin.
- `public/sw.js` serves `offline.html` on 502-504.
- `privacy/page.tsx:28,35` already covers operator backups and the email provider.

**Owner data.** It is in volume `daybook-self_daybook-postgres` at migration 8: 1 user and 364 entries as of 2026-10-23. Since then e2e has run against this live stack with throwaway accounts (`55b1100`), so leftovers are possible; O7 step 0 checks. Dumps and `vapid-keys-20261106.env` are in the ignored `data/backups/`.

**Reused:** the Compose stack and migrate-before-api ordering, `writeAuthError`, `limited` and the sign-up alert path, the `.ps1` dump logic and README drill, `api vapid-keys`, `GET /api/health`, and Settings export and restore as the fallback migration.

## Behavior

In the commands below, `dc` means `docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml`, run in `~/daybook`. Never paste full `dc config` output anywhere: it prints every secret in `deploy/.env`.

**Launch, in order:**
1. **O1: domain and DNS.** Buy the VPS and the domain. Add an A record for one host, `daybook.<domain>`, and no AAAA record (see Open questions). Make it DNS-only, with no CDN proxy, and TTL 300. `dig +short <host>` must return the VPS IP before step 5; until it does, ACME validation fails and Let's Encrypt rate-limits the retries.
2. **O2: harden the server.**
   - Run `adduser daybook` and `usermod -aG sudo,docker daybook`. The docker group is root-equivalent, which is accepted for a single operator.
   - Set up SSH keys. Add `/etc/ssh/sshd_config.d/10-daybook.conf` with `PasswordAuthentication no`, `KbdInteractiveAuthentication no` and `PermitRootLogin no`. Run `systemctl reload ssh` only after a second key-based session works.
   - Firewall: `ufw default deny incoming`, `ufw allow 22/tcp`, `ufw allow 80/tcp`, `ufw allow 443`, `ufw enable`.
   - Run `timedatectl set-timezone Etc/UTC`, so cron and log times are UTC.
   - Install `unattended-upgrades`, `restic` and `jq` with apt, then run `dpkg-reconfigure -plow unattended-upgrades`.
   - Add swap if the VPS has 1 GB RAM.
   - Install Docker Engine from Docker's apt repository.
   - ufw does not filter ports that Docker publishes, so only `proxy` may publish ports.
3. **O3: code and config.**
   - Clone the repo with a read-only deploy key into `~/daybook`, then run `git checkout <sha>`.
   - Run `cp deploy/.env.example deploy/.env && chmod 600 deploy/.env`.
   - Set `POSTGRES_PASSWORD=$(openssl rand -hex 24)`. Use hex because the password goes unencoded into `DATABASE_URL`. Set it before the first `up`, because Postgres reads it only when the volume is initialised.
   - Set `DAYBOOK_ORIGIN=https://<host>`, byte-identical to the browser origin: no slash, no `:443`, no www.
   - Set `DAYBOOK_SIGNUP_ALLOWLIST` to the invitees' emails.
   - Set `DAYBOOK_VERSION=$(git rev-parse --short=12 HEAD)`.
   - Set the five `SMTP_*` values, with port 587.
   - Generate new VAPID keys with `docker compose -f deploy/compose.yaml run --rm --no-deps api vapid-keys`, and set `VAPID_SUBJECT=mailto:<contact>`.
   - Set `DAYBOOK_CONTACT_EMAIL`.
   - Store a copy of the file in the owner's password manager.
4. **O4: mail records.** Create the SMTP account. Add the provider's SPF TXT and DKIM records, and `_dmarc.<domain>` TXT `v=DMARC1; p=none; rua=mailto:<owner>`. Change it to `p=quarantine` after two clean weeks.
5. **Start empty.** Run `dc up -d --build`. Caddy gets its certificate on its own; check `dc logs proxy`. Nothing in this database is kept.
6. **O5: monitors.**
   - An HTTP check on `https://<host>/api/health`, expecting 200 and `{"ok":true}`, every 5 minutes.
   - A backup heartbeat with a 1-day period and 2 hours of grace.
   - A disk alert at 85% of `/`, if the provider offers one (the nightly script also checks).
   - All alert the owner.
7. **O6: backups.**
   - Write the restic password to `~/.restic-password` (chmod 600) and keep a copy in the password manager for disaster recovery.
   - Create `~/.daybook-backup.env` (chmod 600) with `export` lines for `RESTIC_REPOSITORY`, `RESTIC_PASSWORD_FILE=$HOME/.restic-password`, the backend credentials, `DAYBOOK_BACKUP_PING_URL`, and optionally `DAYBOOK_BACKUP_KEEP_DAYS` (default 7) and `DAYBOOK_BACKUP_MAX_DISK_PCT` (default 85).
   - Set up the bucket's deletion protection (Open questions: off-server deletion), then run `restic init`.
   - Add this crontab line: `30 19 * * * . "$HOME/.daybook-backup.env" && "$HOME/daybook/scripts/backup-postgres.sh" >> "$HOME/daybook-backup-cron.log" 2>&1`. The server runs on UTC (O2), so 19:30 is 03:30 Asia/Taipei.
8. **Pre-migration gates:** AC-11, AC-13 to AC-15, AC-17 to AC-20, AC-22 and AC-23. AC-20 includes the "Restore production" rehearsal.
9. **O7: data migration** (below), then AC-16, AC-21 and AC-24.

**Data migration (O7).** This reads the owner's live data, so ask before running it.
0. **Freeze the PC (PowerShell, repo root):**
   - On every device, open recent journal days and thoughts. None may show "Kept on this device" or "Not saved" with "Retry save". Drafts left in a browser stay on the `127.0.0.1:4318` origin and never reach the new host.
   - Set `$docker = "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin\docker.exe"` (as in `README.md:45`).
   - Run `& $docker compose -p daybook-self -f deploy\compose.yaml stop proxy web api`. Only db keeps running, so nothing can write.
   - List users without emails: `& $docker exec daybook-self-db-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -c "SELECT id, email_verified_at IS NOT NULL FROM users ORDER BY id"'`. It must list only the owner's id (find it with `SELECT id FROM users WHERE lower(email) = lower('<owner email>')`). Remove any leftover test account with `DELETE FROM users WHERE id = <id>`, which cascades.
1. **Dump and counts (Windows):**
   - Counts before: `Get-Content scripts\db-counts.sql | & $docker exec -i daybook-self-db-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -v ON_ERROR_STOP=1' | Set-Content -Encoding ascii <outside-repo>\local-counts.txt`.
   - Run `scripts\backup-postgres.ps1 -Destination <folder>` and check that an `OK` line was written.
   - Repeat the counts into `local-counts-after.txt`; `Compare-Object (Get-Content <a>) (Get-Content <b>)` must print nothing.
2. **Copy:** `ssh <host> 'mkdir -p ~/daybook/data/backups && chmod 700 ~/daybook/data/backups'`, then `scp` the dump and `local-counts.txt` (ids and numbers only) there, and `chmod 600` both. The dump never goes through git or any third party.
3. **Database only, on an empty volume:** run `dc down` and `docker volume rm daybook-self_daybook-postgres` to drop the pre-migration data (never `dc down -v`, which also deletes `caddy_data` and forces a new certificate). Then run `dc up -d db`. Do not start migrate, because pg_restore with `--exit-on-error` would fail on the existing tables.
4. **Restore:** run `dc exec -T db pg_restore -U daybook -d daybook --exit-on-error --no-owner --no-acl < data/backups/<dump>`.
5. **Clear old-origin state:** run `dc exec -T db psql -U daybook -d daybook -c 'DELETE FROM sessions; DELETE FROM account_tokens; DELETE FROM push_subscriptions;'`. These rows belong to the old origin and keys.
6. **Compare counts:** run `dc exec -T db psql -U daybook -d daybook -At -v ON_ERROR_STOP=1 < scripts/db-counts.sql > data/backups/prod-counts.txt`, then `diff <(tr -d '\r' < data/backups/local-counts.txt | grep -v '^global|') <(grep -v '^global|' data/backups/prod-counts.txt)`. It must print nothing; the first line must be `migration|8|f`; the only `user|` line must be the owner's id; and the three `global|` lines in `prod-counts.txt` must be `0`. On any difference, stop and start again from step 3 (no one has written anything yet).
7. **Start the stack:** run `dc up -d --build`. Migrate is a no-op.
8. **Owner checks:**
   - The owner signs in. The account is already verified.
   - The owner installs the PWA and saves the reminder again on each device.
   - If the account email is not a real mailbox, the owner changes it in Account.
9. **Retire the PC copy, after AC-21 passes:**
   - Disable the daily backup task in Task Scheduler. Left on, it restarts the old db and keeps logging `OK` for stale data.
   - Run `& $docker compose -p daybook-self -f deploy\compose.yaml stop`. Keep the volume cold as the rollback copy, and do not run `start.cmd` again: it would bring the old copy back at `127.0.0.1:4318`.
   - After the first nightly server backup is `OK`, delete the `-Destination` copy of the migration dump and both `local-counts*.txt` on the PC, and `local-counts.txt` and `prod-counts.txt` on the server. The server's copy of the dump is pruned by the nightly `daybook-*.dump*` pattern.
10. **Fallback** (step 0 still applies first):
   - Sign up in production (the owner's email is on the allowlist).
   - Use Settings > Export backup locally, then Restore in production.
   - Compare the four counts the restore reports, then delete the exported JSON from the PC.
   - Reminders are not carried over.
   - The SQLite files under `data/` stay cold on the PC.

**Deploy:**
1. Run `scripts/backup-postgres.sh`. It must exit 0, and `tail -1 data/backups/backup.log` must be the `OK` line for this dump. Note the first line of its `.counts` (`migration|<v>|f`) as the pre-deploy version.
2. Run `git fetch && git checkout <sha>`.
3. Set `DAYBOOK_VERSION` in `deploy/.env` to `git rev-parse --short=12 HEAD`. It lives in `.env`, never on the command line, so a later `dc up -d api` cannot quietly run an older image.
4. If the release adds a migration that the previous api image cannot run against (anything not additive: a dropped or renamed table or column, a new NOT NULL without a default), run `dc build`, `dc stop api web`, then `dc up -d`, accepting the longer downtime. Otherwise run `dc up -d --build`: images build while the old containers keep serving, then migrate runs while the old api still serves, and api and web are recreated. Write migrations as additive by default, and drop old columns in a later release.
5. If the db image changed, run the stored-zone check from `docs/CODEBASE.md:17` with `dc exec -T db psql -U daybook -d daybook -c '<UPDATE>'`.
6. Run `curl -fsS https://<host>/api/health`, then sign in and save an entry.
7. Run `docker builder prune -f` (dangling build cache only).

Downtime is usually under a minute. During it, navigations show `offline.html` and journal saves show "Kept on this device, will retry".

**Rollback:**
- **No migration in the release:** `git checkout <prev>`, set `DAYBOOK_VERSION=<prev>`, then `dc up -d --no-build`. Keep the last three tags, and remove older ones with `docker image rm daybook-api:<old> daybook-web:<old>`.
- **With migrations:** N is the number of migrations in the release (current version minus the pre-deploy version from Deploy step 1). Rollback by `down` is unsafe when any of those down files contains `DROP TABLE` or `DROP COLUMN` (for example `000008`'s down drops `push_subscriptions` and three `app_settings` columns), or when it reaches `000006`, whose down is broken. Unsafe: check out `<prev>` and follow "Restore production" with the Deploy step 1 dump; writes made since the deploy are lost. Safe: while the new checkout still holds the down files, run `POSTGRES_PASSWORD=$(grep '^POSTGRES_PASSWORD=' deploy/.env | cut -d= -f2-)` (keeps the value out of shell history), then `dc run --rm migrate -path=/migrations -database "postgres://daybook:$POSTGRES_PASSWORD@db:5432/daybook?sslmode=disable" down N`, then follow the step above. Never run a bare `down`.

**Restore production.** Use for an unsafe rollback, a damaged database or a lost VPS.
1. Lost VPS only: build a new server with O1-O3, using `deploy/.env` and `~/.restic-password` from the password manager (same `POSTGRES_PASSWORD` and VAPID keys), point DNS at the new IP, and do not start the stack.
2. Get the dump: from `data/backups/`, or `d=$(mktemp -d)`, `restic restore <snapshot> --target "$d"`.
3. Run `scripts/backup-postgres.sh --check <dump>`; it must print `counts match`.
4. Check out the sha whose migrations match the dump's `migration|` line, and set `DAYBOOK_VERSION` to it.
5. Run `dc down` (never `-v`), `docker volume rm daybook-self_daybook-postgres`, then `dc up -d db`.
6. Run migration steps 4 and 6 (pg_restore, then diff `db-counts.sql` output against `<dump>.counts`, `global|` lines included). Skip step 5: on a same-origin restore, sessions, tokens and push subscriptions stay valid, so users stay signed in.
7. Run `dc up -d --build`, check `/api/health`, and `rm -rf "$d"` if used.

**Nightly backup (T3).** `backup-postgres.sh` uses `set -eu`, umask 077 and an EXIT trap: any non-zero exit, including an unbound variable, appends `<UTC time> FAILED <reason>` to `data/backups/backup.log`, pings `<url>/fail` and exits 1. Times use `date -u +%FT%TZ`. A run does the following:
1. Dump and counts from one snapshot: one `psql` session opens `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` and runs `SELECT pg_export_snapshot()`; `dc exec -T db pg_dump -Fc --snapshot=<id>` writes `daybook-<UTC yyyyMMdd-HHmmss>.dump.partial`; `db-counts.sql` then runs in the same transaction into `<dump>.counts.partial`, which commits. Both are renamed on success.
2. Runs `restic backup <dump> <dump>.counts`, then `restic forget --group-by host --keep-daily 14 --keep-weekly 8 --prune`. Every dump has a new path, so restic's default grouping would never forget anything.
3. Deletes local dumps older than `DAYBOOK_BACKUP_KEEP_DAYS`, only now that the copy succeeded: `find data/backups -maxdepth 1 -name 'daybook-*.dump*' -mtime +$KEEP -delete`. It never touches `backup.log` or other files.
4. Fails when `/` is more than `DAYBOOK_BACKUP_MAX_DISK_PCT` (default 85) used.
5. Appends `<UTC time> OK <dump> <sha256>`, as the last line of a good run.
6. Pings `DAYBOOK_BACKUP_PING_URL`.

`--dump-only <dir>` runs step 1 only, into `<dir>`, with no log, restic, prune or ping; AC-10 uses it. Because `/api/health` never touches the database, the daily ping is also the check that the database is alive.

**Restore drill.** `--check <dump>` does the following:
1. Starts the db image, read from the `postgres:` line of `docker compose -f deploy/compose.yaml config --images`, with `--network none`.
2. Waits for `pg_isready -h 127.0.0.1` (the entrypoint's temporary init server answers only on the socket).
3. Streams the dump over stdin: `docker exec -i <c> pg_restore -U daybook -d daybook --exit-on-error --no-owner --no-acl < <dump>`. No bind mount, so it works the same under Git Bash.
4. Runs `db-counts.sql` on the restored copy and diffs the result with `<dump>.counts`.
5. Prints `counts match` or the diff, removes the container, and exits 0 or 1.

Monthly drill from the off-server copy: `d=$(mktemp -d)`, `restic restore latest --target "$d"`, `--check` the restored file, then `rm -rf "$d"`.

**Operations:**
- **Logs:** `dc logs --since 1h api web` for errors; `dc logs proxy` for certificates.
- **Disk alert:** run `docker builder prune -f`, remove image tags older than the last three, then check `df -h /`.
- **Monthly:** run the restore drill; check for new Caddy and postgres patch tags, bump the pins in a normal commit, and deploy it with `dc build --pull` in place of Deploy step 4's build, which also picks up Go and Node base-image fixes. After a postgres bump, Deploy step 5 applies.

**Rotation:**
- **SMTP:** edit `.env`, then `dc up -d api`.
- **DB password:** run `dc exec db psql -U daybook -d daybook` and, inside it, `\password daybook`; edit `.env`, then `dc up -d`. This recreates db, migrate and api, and keeps the volume.
- **VAPID:** generate new keys and run `DELETE FROM push_subscriptions`. Everyone then saves their reminder again.
- **Sessions:** `DELETE FROM sessions`.
- **Invite someone:**
  1. Add the email to `.env`, then `dc up -d api` (a few seconds of API restart).
  2. Send the invitee the `https://<host>` URL and the exact address that was listed. Matching is exact after lower-casing, so an alias or another address gets `signup_closed`. Ask them to register right away, and never to click a verification mail they did not trigger.
  3. If their first try says "This email already has an account", they sign in with the password they just chose. If it offers "Resend verification email", they press it (the earlier mail failed after the account was created). If it says the password is wrong, someone else registered the address: the owner runs `DELETE FROM users WHERE lower(email) = lower('<addr>') AND email_verified_at IS NULL` and the invitee registers again.
  4. The same applies to the AC-18 throwaway mailbox.

**Edge cases:**
- **Empty allowlist:** unset or `""` means open, so dev, `scripts/test-api.sh` and e2e behave as today. A whitespace-only value is a startup error. Production refuses to start with it unset or empty because of the `:?` guard.
- **Duplicates:** a repeated allowlist entry is harmless. A listed address that already has an account still gets 409. A restore into a non-empty database stops at the first conflict.
- **Bad entries:** an empty entry (`a@x.com,`), a display-name form, a whitespace-only value, or an address over 254 characters is a startup error.
- **Time zones:** dump names and log times are UTC, and cron runs in server UTC. The API's "today" stays Asia/Taipei whatever the host's time zone, so an invitee outside UTC+8 sees streaks and the dashboard's "today" switch on the Taipei day.
- **Deleted items:** removing an email from the allowlist does not delete that account. Use account deletion or `DELETE FROM users WHERE id = <id>`, which cascades. Deleted content survives in restic for up to 8 weeks, which `privacy/page.tsx:28` already discloses.
- **Concurrent tabs:** open tabs keep their drafts through a deploy. An invited user may change their email to an unlisted one, because the gate covers creation only.

## Data model

There are no table, column, index or migration changes (the latest stays `000008`). Tenant scoping and the backup JSON schema v4 are unchanged.

New state:
- **Volumes:** `caddy_data` (certificates and the ACME account, re-issued if lost) and `caddy_config`.
- **Image tags:** `daybook-api:<sha12>` and `daybook-web:<sha12>`.
- **Backup files:** `data/backups/daybook-<UTC yyyyMMdd-HHmmss>.dump` plus `.counts`, and `backup.log`. Only `daybook-*.dump*` is pruned.

`scripts/db-counts.sql` is read-only. Its `psql -At` output is:
```
migration|<version>|<dirty t/f>
user|<id>|<verified t/f>|<daily_entries>|<thought_types>|<thoughts>|<wishlist_items>|<app_settings>   (ORDER BY id)
global|sessions|<n>
global|account_tokens|<n>
global|push_subscriptions|<n>
```
The output contains no emails. Comparisons are per table, never by thought-type id, because restore remaps those ids. A nightly `.counts` comes from the same snapshot as its dump, so every line, `global|` included, must match on restore.

## API contract

Only `POST /api/auth/register` changes. The request is `{"email":string,"name":string,"password":string}` with `Content-Type: application/json` exactly, `Origin` equal to `DAYBOOK_ORIGIN`, and at most 4096 bytes. Checks run in this order:
1. 403 `{"error":{"code":"FORBIDDEN_ORIGIN","message":"Request origin is not allowed."}}`.
2. 400 `invalid_content_type` or `invalid_input`.
3. **New:** when the allowlist is non-empty and the normalised email (trimmed and lower-cased by `validEmail`) is not on it:
   - 429 `rate_limited` ("Try again later.") when `s.limited("signup-closed:"+s.clientIP(r), signupClosedIPMax)` is over its count (`signupClosedIPMax = 30` per 15 minutes). Only refusals count, in their own bucket, so strangers never use up the `register:` budget.
   - Otherwise 403 `{"error":{"code":"signup_closed","message":"Daybook is invite-only right now. Ask the person who runs it to add your email, then try again."}}` with `Cache-Control: no-store`.
   - Neither uses Argon2 or the database.
4. 429 `rate_limited` (the existing `register:` limit).
5. 409 `email_in_use`.
6. 500 `storage_error`.
7. 202 with an empty body.

Wiring: `config.Load` returns `SignupAllowlist []string`; `auth.New(db, origin, mail, now, logger, trustProxy bool, allowlist []string)` stores it as a set, and all five callers are updated (tests pass `nil` unless they test the gate).

Sign-in, verify, resend, forgot and reset password, and the account routes ignore the allowlist. `GET /api/health` stays `{"ok":true}` and does not check the database.

## UI

There is no web change. `/sign-up` and every "Create account" link stay, so `apps/web/test/landing.test.ts:203-209` still holds.
- **Unlisted visitor:** the existing `<p role="alert">` shows the `signup_closed` message (or "Try again later." after 30 tries) and screen readers announce it. Focus and the form values stay, and the button re-enables.
- **Listed visitor:** gets the existing "Check your email" view, with focus on its heading.
- **Account deletion:** still redirects to `/sign-up`.
- **During a deploy:** navigations show `offline.html` and saves show the existing retry status.
- **On HTTPS:** phones can install the app, run the service worker and get push.

## Security and privacy

- **Tenant isolation:** unchanged.
- **Origin:** the exact `https://<host>` origin gives Secure cookies and passing Origin checks. A mismatch makes every mutation return 403 `FORBIDDEN_ORIGIN`, and gates AC-13 and AC-16 catch that.
- **Client IP:**
  - Caddy faces the internet directly over IPv4, so `{client_ip}` is the TCP peer and `DAYBOOK_TRUST_PROXY=true` stays correct.
  - IPv6 is off by default: on Compose's IPv4-only network, docker-proxy forwards IPv6 connections from the bridge gateway (172.x.0.1), which would merge every IPv6 visitor into one rate-limit bucket. AC-14 checks per-address limits.
  - A DNS-provider proxy or a tunnel would merge all visitors the same way.
- **Exposure:**
  - Only `proxy` publishes ports (80, 443, 443/udp). Mailpit stays off in production, and AC-13 refuses `SMTP_HOST=mailpit`.
  - SSH accepts keys only, root login is off, ufw allows only 22, 80 and 443, and unattended-upgrades patches the system. Pinned images are patched by the monthly step.
- **HSTS:** one year, without includeSubDomains or preload, so other subdomains are unaffected. Browsers ignore it over dev HTTP.
- **Allowlist oracle:** the 403 confirms whether a guessed address is invited. Unlike the 409 leak, which sits behind the `register:` limit (10 per 15 min per IP) and an Argon2 hash, refusals are cheap, so they get their own cap of 30 per 15 minutes per IP. The residual risk is pre-registration: an attacker who learns an invited address registers it with their own password, and if the invitee clicks the verification mail, the attacker can sign in until a password reset. The invite runbook covers it: register right away, never click a mail you did not trigger, and the owner deletes an unverified squatter row. Accepted for a private launch.
- **Sensitive data:**
  - Dumps hold journal text and password hashes. They are written with umask 077 and encrypted by restic at another provider. Drill restores go to a `mktemp -d` (mode 700) directory and are removed afterwards.
  - `deploy/.env` (chmod 600) is copied only to the password manager, never to git or next to the dumps. Full `dc config` output is never pasted anywhere, and secrets never go on a command line that lands in shell history.
  - `~/.restic-password` (chmod 600) is on the server for cron, with a copy in the password manager. The server's bucket key cannot delete object versions (Open questions), so a compromised server cannot destroy older backups.
  - Logs are capped at 30 MB per container.
  - The migration dump travels over scp only, and its extra copies and any exported JSON are deleted after the migration (O7 steps 9 and 10).
  - Counts files hold ids and numbers only.

## Acceptance criteria

The layers are go, web-unit, config, script and manual. AC-13 to AC-24 are go/no-go gates: an unpassed gate is a no-go. They replace the phase 6 table as follows:
- Gates 1-2 move to Verification.
- Gate 3 (Clerk) and gate 5 (SQLite importer) are retired.
- Gate 4 becomes AC-16.
- Gate 6 becomes AC-19, AC-20, AC-23 and AC-24.
- Gate 7 becomes AC-21 and AC-22.

- AC-1 (go, `config_test.go`): `DAYBOOK_SIGNUP_ALLOWLIST` unset or `""` gives `Config.SignupAllowlist == nil`.
- AC-2 (go): `" Ann@Example.com , bob@example.com "` gives `[]string{"ann@example.com","bob@example.com"}`.
- AC-3 (go): `"ann@example.com,"`, `"Ann <ann@example.com>"`, `"nope"`, `"  "` and a 255-character address each make `Load` fail with `DAYBOOK_SIGNUP_ALLOWLIST must be a comma-separated list of email addresses`.
- AC-4 (go, `auth_test.go`, nil pool): with allowlist `["ann@example.com"]`, 30 valid register POSTs for `zed@example.com` from one IP each return 403 `signup_closed`, the exact message and `Cache-Control: no-store`; the 31st returns 429 `rate_limited`; a POST from a second IP (via `X-Real-IP`, trustProxy on) still returns 403. None panics, which shows the gate runs before Argon2 and the database.
- AC-5 (go, `auth_test.go`): with the allowlist set, a 5-character password returns 400 `invalid_input`.
- AC-6 (go, `integration_test.go`): with allowlist `["ann@example.com"]`, after 30 refused POSTs for `zed@example.com` from one IP, `ANN@example.com` from the same IP registers with 202 and is stored as `users.email = 'ann@example.com'`. The existing register tests pass with an empty allowlist.
- AC-7 (config): `docker compose -f deploy/compose.yaml config` still shows the proxy on `127.0.0.1:4318:8080`, mailpit active, and no `restart` key.
- AC-8 (config): with `DAYBOOK_VERSION`, an https `DAYBOOK_ORIGIN` and the allowlist set, base plus overlay `config` shows the following. With the allowlist or `DAYBOOK_VERSION` empty, `config` fails with the `:?` message.
  - `restart: unless-stopped` on db, api, web and proxy only.
  - json-file 10m×3 logging.
  - Proxy on 80, 443 and 443/udp, with the caddy volumes and the admin healthcheck.
  - api depending only on migrate.
  - No mailpit unless `--profile dev-mail`.
  - `daybook-api:<v>` and `daybook-web:<v>`.
- AC-9 (config): `caddy validate` passes with no `DAYBOOK_SITE_ADDRESS` (serving `:8080`) and with `https://daybook.example.test`, and the header block holds `Strict-Transport-Security "max-age=31536000"`.
- AC-10 (script, Git Bash on Windows): with `COMPOSE_PROJECT_NAME=daybook-backup-test DAYBOOK_VERSION=test DAYBOOK_ORIGIN=https://daybook.example.test DAYBOOK_SIGNUP_ALLOWLIST=a@example.com` exported, `docker compose -f deploy/compose.yaml up -d db migrate`, then `t=$(mktemp -d)`:
  - While a loop inserts a `users` row into that database every 50 ms, `bash scripts/backup-postgres.sh --dump-only "$t"` succeeds, and after the loop stops, `--check "$t"/daybook-*.dump` prints `counts match` and exits 0.
  - After one number is edited in the `.counts` file, `--check` prints the diff and exits 1.
  - Afterwards `docker compose -f deploy/compose.yaml down -v` for that project and `rm -rf "$t"`. The live `daybook-self` is never touched.
- AC-11 (script, first VPS run, before O7):
  - A run exits 0, its last `backup.log` line is `<UTC time> OK daybook-<stamp>.dump <64 hex>`, and `restic snapshots` lists the dump.
  - With `RESTIC_REPOSITORY` unset, a run appends `FAILED`, pings `/fail` and exits 1, and a dump aged with `touch -d '30 days ago'` beforehand still exists.
  - With `DAYBOOK_BACKUP_MAX_DISK_PCT=1`, a run appends `FAILED`, pings `/fail` and exits 1.
  - With `DAYBOOK_BACKUP_PING_URL` unset (unbound variable), a run still appends `FAILED` and exits 1.
- AC-12 (web-unit): `npm test` passes, including the strings pinned by `apps/web/test/docs.test.ts`.
- AC-13 (manual, prints no secrets):
  - `dc config | grep -c daybook-local` prints `0`.
  - `dc config --format json | jq -r '.services.api.environment | .SMTP_HOST, .DAYBOOK_ORIGIN, .DAYBOOK_SIGNUP_ALLOWLIST'` shows a host that is not `mailpit`, exactly `https://<host>`, and at least one valid address.
  - `dc config --images` shows `daybook-api` and `daybook-web` tagged with `git rev-parse --short=12 HEAD`.
- AC-14 (manual):
  - `sudo ss -tlnup` shows no listener on a non-loopback address other than sshd 22/tcp, docker-proxy 80/tcp, 443/tcp and 443/udp, and the DHCP client 68/udp.
  - Deciding check, from outside: `nmap -Pn <host>` shows only 22, 80 and 443, and `nmap -sU -p 5432,8025,1025 <host>` shows none open. `dc ps` lists no mailpit.
  - Client IP: from address A, 31 POSTs as in AC-17 give 403 thirty times, then 429; one POST from a different public address B (a phone on mobile data) still gives 403. If an AAAA record is ever added, repeat B over IPv6.
- AC-15 (manual): `curl -sI https://<host>/` shows a valid certificate and `strict-transport-security: max-age=31536000`, and `curl -sI http://<host>/` returns 308 to https.
- AC-16 (manual): on a real phone on mobile data, the owner signs in, saves an entry, reloads and still sees it. The owner then installs the PWA, saves the reminder, and the reminder arrives.
- AC-17 (manual): `curl -s -X POST -H 'Origin: https://<host>' -H 'Content-Type: application/json' -d '{"email":"not-invited@example.com","name":"Probe","password":"probe-password-123","ageConfirmed":true}' https://<host>/api/auth/register` returns 403 with `"code":"signup_closed"`.
- AC-18 (manual): for a throwaway mailbox listed temporarily (invited through the runbook step), the verification, reset and email-change mails reach the inbox, not spam. Each shows `spf=pass dkim=pass dmarc=pass`, and its link opens on `https://<host>`. Afterwards the account is deleted and the address unlisted.
- AC-19 (manual): a manual `scripts/backup-postgres.sh` run exits 0, its last `backup.log` line is the `OK` line for its dump, a restic snapshot exists, and the heartbeat records a success.
- AC-20 (manual): a dump restored from restic into a `mktemp -d` directory passes `--check`; a delete of a specific object version with the server's bucket key is refused; and "Restore production" is rehearsed once on the pre-migration stack from that snapshot, ending with `/api/health` 200.
- AC-21 (manual): data-migration step 6 matches `local-counts.txt` (before and after counts equal, only the owner's `user|` line), with zero sessions, tokens and push rows. The local app was stopped before the dump, and after the pass the PC's scheduled backup task is disabled and its stack stopped.
- AC-22 (manual): a tag rollback to the previous sha and back with `dc up -d --no-build` is rehearsed, and `/api/health` returns 200 after each step.
- AC-23 (manual): `dc stop proxy` triggers the uptime alert within 10 minutes, and `dc start proxy` clears it.
- AC-24 (manual): `deploy/.env` and the restic password are in the password manager, `~/.restic-password` and `~/.daybook-backup.env` are mode 600, and `curl -s https://<host>/privacy` contains `mailto:`.

## Alternatives considered

| Option | Cost/month | Effort | Reliability | Backups | Data control |
| --- | --- | --- | --- | --- | --- |
| **Small VPS + Compose (chosen)** | ~US$5-12, plus a domain and cents of object storage | One-time hardening. The Compose stack runs as is | Single host with a provider SLA; under 1 min of downtime per deploy | T3 plus encrypted restic off-server | Full: root on the box |
| Managed container platform | ~US$15-40 (managed Postgres is most of it) | Rewrite Compose and Caddy routing into platform config | Platform restarts, managed PITR | Provider-managed | Platform and database vendor hold the data |
| Home server behind a tunnel | ~0 plus power | Tunnel setup plus `trusted_proxies` | Home power and ISP, no SLA; the owner's PC already missed scheduled backups | Same script | At home, but TLS ends at the tunnel vendor |

**Rejected designs:**
- **A separate `Caddyfile.prod`:** it duplicates the routes and the X-Real-IP block, and the copies would drift.
- **An open/closed flag plus an email list:** an allowlist holding only the owner already means closed.
- **An invite table or `000009`:** too much storage and backup scope for a few addresses.
- **A `/sign-up` notice:** web could read the env per request as `/privacy` already does, but it would only repeat the 403 message for the very few strangers who find the domain. The cost of skipping it is that a stranger fills in the form, including a 12-character password, before learning sign-up is closed.
- **A gate after the limiter:** refused strangers would burn the per-IP register budget; refusals get their own bucket instead.
- **`restart` on every service:** the one-shot migrate would loop.
- **A separate `restore-check.sh`:** `--check` covers it.
- **A generic copy hook:** restic already reaches S3, B2 and SFTP.
- **Reusing the dev VAPID keys:** the subscriptions are deleted anyway.
- **Counts before and after the dump instead of one snapshot:** a busy database would fail the pair, and an exported snapshot is exact.

## Open questions

Each question lists the default that applies if nobody answers.
- **VPS provider and region.** Default: any provider with x86_64 Debian 12 or Ubuntu 24.04, 2 GB RAM and at least 25 GB of disk, in the region nearest Asia/Taipei.
- **Domain.** Default: one subdomain, `daybook.<owner domain>`, with no www record.
- **IPv6.** Default: A record only. Adding AAAA needs IPv6 enabled in the Docker daemon, `enable_ipv6: true` on the overlay's default network, and the AC-14 client-IP check repeated over IPv6.
- **SMTP vendor.** Default: a transactional provider with STARTTLS on 587, domain DKIM and a free tier of at least 100 mails/day, sending from `daybook@<domain>`.
- **Off-server target.** Default: restic to S3-compatible storage at a different company from the VPS.
- **Off-server deletion protection.** Default: bucket versioning plus object lock (or the provider's equivalent) with at least 30 days of retention; the server's key may write and delete current objects but not object versions or retention. Pruned or deleted data stays recoverable for 30 days with an owner key kept only in the password manager. Alternative: restic rest-server `--append-only`, with `forget --prune` run from the owner's PC.
- **Monitors.** Default: free healthchecks-style heartbeat and HTTP uptime services.
- **Invitees outside UTC+8.** They see Taipei-day streaks and dashboard. Default: accept for the private launch and tell invitees; a per-user zone is out of scope.
- **Image patch cadence.** Default: monthly, as in Operations.
- **Legal review of `/privacy` and `/terms` for the owner's jurisdiction.** Default: no text change, and stay invite-only until it is reviewed.
- **When to open sign-up.** Default: never implicitly. Opening takes a deliberate commit that drops the allowlist `:?` guard, after the legal review and with AC-13 to AC-24 re-run.
- **Code delivery.** Default: `git clone` with a read-only deploy key.
- **Local retention.** Default: `DAYBOOK_BACKUP_KEEP_DAYS=7`.
- **SQLite archives in `data/`.** Default: keep them cold on the PC; deleting them is the owner's call.
- **The cold PC volume.** Default: keep it stopped as the rollback copy until production has three months of good nightly backups; deleting it is then the owner's call.

## Verification and documentation

**Commands (Git Bash, repo root):**
- `bash scripts/test-api.sh`, for AC-1 to AC-6.
- The sqlc diff from `docs/CODEBASE.md:39`, expecting no change.
- `npm test`.
- `docker compose -f deploy/compose.yaml config -q`.
- `DAYBOOK_VERSION=test DAYBOOK_ORIGIN=https://daybook.example.test DAYBOOK_SIGNUP_ALLOWLIST=a@example.com docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml config -q`, then again with `DAYBOOK_SIGNUP_ALLOWLIST=`, which must fail.
- `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/deploy:/etc/caddy" caddy:<pin> caddy validate --config /etc/caddy/Caddyfile`, with and without `-e DAYBOOK_SITE_ADDRESS=https://daybook.example.test`.
- `bash -n scripts/backup-postgres.sh`, then AC-10 exactly as written.

**`docs/CODEBASE.md` changes.** First grep every occurrence of `local multi-user`, `:8080`, `8025`, `Task Scheduler`, `no automatic retention` and `register 10 per IP`.
- **Line 7:** "local" becomes "self-hosted".
- **Line 9:**
  - The Caddy site address is `{$DAYBOOK_SITE_ADDRESS::8080}`, plus HSTS.
  - Describe `deploy/compose.prod.yaml`: restart policies, logging, 80/443, the caddy volumes, `DAYBOOK_VERSION` tags, the `:?` guards, mailpit in `dev-mail`, and IPv4 only.
  - `DAYBOOK_SIGNUP_ALLOWLIST` goes to the api only.
  - The `127.0.0.1:8025` statement is limited to the base file.
- **Lines 25 and 27:** the `signup_closed` gate runs before the register limit with its own `signup-closed:<ip>` limit of 30 per 15 minutes; a whitespace-only allowlist is a startup error; production sets the allowlist.
- **Line 35:**
  - Describe `backup-postgres.sh`: cron, one snapshot for dump and counts, restic, 14 daily and 8 weekly, `daybook-*.dump*` prune after the copy, disk check, OK last, heartbeat, EXIT trap, `--dump-only`, and `--check`, whose image comes from the base compose file.
  - Describe `db-counts.sql`.
  - "No automatic retention" now applies to the `.ps1` only.
- **Line 39:** add the overlay `config` and `caddy validate` commands.

**Other files:**
- `deploy/.env.example` gains `DAYBOOK_SIGNUP_ALLOWLIST=` and `DAYBOOK_VERSION=`, plus a production comment block: https origin, port 587, a hex `POSTGRES_PASSWORD` set before the first `up`, and new VAPID keys.
- `README.md` gains the "Production server" runbook (launch, migration, deploy, rollback, restore production, operations, rotation).
- The phase 6 report gains one top line: `Superseded by docs/superpowers/specs/2026-11-06-private-production-launch-design.md`.
