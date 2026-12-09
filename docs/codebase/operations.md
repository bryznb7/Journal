# Operations

## Compose stack and proxy

`start.cmd` starts Docker Compose project `daybook-self`, stopping the older `daybook-local` project first without deleting its volume.
The active browser origin defaults to `http://127.0.0.1:4318`.
`deploy/compose.yaml` runs PostgreSQL 18 (started with `-c log_error_verbosity=terse -c log_min_error_statement=panic`, so error logs drop DETAIL lines such as `Key (email)=(...)` and the failing statement), a one-shot SQL migration container, the Go API, Next.js, Caddy, and Mailpit.
Caddy routes `/api/*` to Go and all other paths to Next.js.
Compose sets the api's `DAYBOOK_MEDIA_DIR` to `/data/media` and mounts the `daybook-media` named volume there; `apps/api/Dockerfile` creates `/data/media` owned by the `daybook` user with mode 700, and Docker copies that owner and mode into a new, empty volume, so the api can write photos and audio there.
`DAYBOOK_TRUST_PROXY` defaults to off, so the API uses the connection's `RemoteAddr` and ignores forwarded headers, the right setting for a directly exposed API.
Compose hard-codes it on (the API publishes no port, so Caddy is its only client): Caddy sets `X-Real-IP` from `{client_ip}`, overwriting any client value, and the API reads that header for its rate limits.
A CDN or tunnel in front of Caddy needs a global `servers { trusted_proxies static <its ranges> }` block in `deploy/Caddyfile`, plus `client_ip_headers` when it sends the visitor's address in a header other than `X-Forwarded-For`; without them `{client_ip}` is the CDN's address and every visitor shares one bucket.
The proxy image is pinned to `caddy:2.11.7-alpine`, and `apps/web/Dockerfile` pins both stages to an exact `node:24.x.y-alpine3.24` tag (bumped in the monthly patching routine).
`.github/dependabot.yml` opens weekly version-update pull requests for the Docker images in `apps/api`, `apps/web` and `deploy/`.
It also opens one grouped pull request a month, for the monthly patching routine, for the Go modules in `apps/api`, one for the npm packages in `apps/web`, and monthly ones for the GitHub Actions in `.github/workflows/`; ESLint and TypeScript major versions are ignored, because the plugins that `eslint-config-next` pulls in accept ESLint 9 only and TypeScript below 6.1 only, and TypeScript 7's package no longer exports the compiler API that `scripts/comments.mjs` parses with.
PostgreSQL major versions are ignored in `deploy/` too (ADR 0068): a new major cannot start on the previous major's data directory, so a major upgrade is a dump-and-restore done by hand, never a version-update pull request.

## Security headers and proxy logs

Caddy's site address is `{$DAYBOOK_SITE_ADDRESS::8080}` (plain `:8080` when unset) and every response carries a one-year `Strict-Transport-Security` and an enforcing `Content-Security-Policy`.
Page responses get theirs from `apps/web/proxy.ts`, which mints a per-request nonce for `script-src` (`'unsafe-eval'` only in development); its matcher lists the real static files (`public/` and the three metadata routes), so an unknown dotted path such as `/index.html` renders the 404 page with a nonce, and a new `public/` file must be added to the matcher (`proxy.test.ts` fails otherwise).
The proxy also answers 404 for an invalid signed-in route param (see the web app's 404 pages and ADR 0074).
Caddy's `?Content-Security-Policy` is only the default for responses without one (the API, static files and `offline.html`), so a page never gets two.
Both policies allow `blob:` in `img-src` (with `'self' data:`) and in `media-src 'self' blob:`, for the decrypted photos and audio the browser shows (ADR 0077).
Caddy sets `Permissions-Policy: camera=(), microphone=(self), geolocation=(self), payment=(), usb=()` on every response and `proxy.ts` sets the same value on pages, so only this site may use the microphone and location and nothing may use the camera; `operations.test.ts` keeps the two equal and `proxy.test.ts` checks the page header.
`script-src` has no `'unsafe-inline'` in either policy (`style-src` still allows it).
Both pin Cloudflare Turnstile's host `https://challenges.cloudflare.com` for `script-src` and `frame-src`; `apps/web/features/legal/privacy-text.tsx` names the same host, so change both together.
A global Caddy `log default { exclude http.log.error http.handlers.reverse_proxy http.stdlib }` drops the proxy's error lines, which carry the URI, headers and client IP, so diagnose from `dc logs api web` and not from the proxy.

## Production overlay and settings

`deploy/compose.prod.yaml` is the production overlay, run as `-f deploy/compose.yaml -f deploy/compose.prod.yaml`: it requires `DAYBOOK_VERSION`, `DAYBOOK_ORIGIN`, `DAYBOOK_SIGNUP_ALLOWLIST` and `POSTGRES_PASSWORD` from `deploy/.env` (`config -q` fails if any is empty), runs `daybook-api:` and `daybook-web:` images tagged `DAYBOOK_VERSION`, sets `restart: unless-stopped` and the `journald` log driver (retention is the host's journald config), makes the API depend only on the finished migration, passes `DAYBOOK_ORIGIN` to Caddy as `DAYBOOK_SITE_ADDRESS` so it obtains HTTPS certificates itself (volumes `caddy_data` and `caddy_config`), publishes 80, 443 and 443/udp, probes Caddy's admin endpoint on `127.0.0.1:2019` for health (so the proxy stays healthy through a database outage in production), and moves Mailpit to the `dev-mail` profile so it does not run.
`deploy/compose.home.yaml` is the home-server overlay, run after the prod overlay: it publishes the proxy's 80, 443 and 443/udp only on `DAYBOOK_TAILSCALE_IP` (required, so `config` fails without it), and mounts the host's `/var/run/tailscale` directory read-only so Caddy gets the `*.ts.net` certificate from tailscaled.
README Home setup keeps that directory across tailscaled restarts (`RuntimeDirectoryPreserve=yes`), turns off Tailscale's source NAT (`--snat-subnet-routes=false`) so each device keeps its own rate-limit bucket, and adds a `DOCKER-USER` drop for LAN traffic addressed to the Tailscale IP.
`backup-postgres.sh` and `ops-alert.sh` keep their two-file `dc` on a home server, which still finds the containers because through Compose they only run `exec`, `logs` and `ps` (plus `docker inspect`, and a throwaway `docker run` for `--check`), never starting the stack's services.
On the home server, deploys are pulled, never pushed (ADR 0079): `.github/workflows/promote-home.yml` runs after each `CI` run and, only for a successful `push` run on `main`, force-moves the `release/home` branch to its commit when that commit is a descendant of the branch, holding `contents: write` and `actions: read` and no secret; a manual run takes a full sha that is on `main` and has a successful CI push run.
A system timer, `daybook-deploy.timer`, starts `daybook-deploy.service` (as `daybook`, after sourcing `~/.daybook-backup.env`) every 5 minutes, and it runs `scripts/deploy-home.sh --poll`, which deploys only between 08:00 and 22:00 Asia/Taipei and only a fetched `release/home` commit that differs from `data/deploy/current`, `held` and `failed`.
`scripts/deploy-home.sh` defines the three-file `dc`, takes a lock directory with a pid (`data/deploy/lock`), refuses a dirty tree, holds a release whose diff touches `apps/api/db/migrations/` (recorded in `held`, pinged to `DAYBOOK_DEPLOY_PING_URL/fail` with the body `held migrations=<n>`) unless run with `--allow-migrations <sha>`, then backs up, checks out, rewrites only the `DAYBOOK_VERSION` line of `deploy/.env`, builds, starts, recreates the proxy when `deploy/` changed, waits up to 3 minutes for `"ok":true` from `/api/health` and runs `ops-check.mjs` in `node:24-alpine`.
On a failure it restores the checkout (build), rolls back with the README "No migration in the release" steps (stack or health, without `--allow-migrations`), or stops with `needs-owner`, appends `FAILED <step> <outcome> <sha>` to `data/deploy/deploy.log` and pings `/fail`; a timer run also records the commit in `failed`.
A good deploy moves `current` to `previous`, keeps the last three `daybook-api` and `daybook-web` tags, prunes the build cache, appends `OK <sha>` and pings the check; the whole body runs from `main "$@"; exit` on one line, so checking out a new copy of the script mid-run cannot change what bash reads.
`DAYBOOK_SIGNUP_ALLOWLIST` is passed to the api only.
`DAYBOOK_MEDIA_DIR` (api only, set in `deploy/compose.yaml` and not in `deploy/.env.example`) is the directory for photos and audio: it must be an absolute path or the api refuses to start, and when it is empty the api starts with photos and audio turned off (see API and storage).
`TURNSTILE_SECRET_KEY` is passed to the api only and `TURNSTILE_SITE_KEY` to both api and web (the web container must never get the secret); both are empty in `deploy/.env.example`, and the api and web need a restart after a change.
The load test runs with Cloudflare's test pair instead (README Operations, **Load test**).
`DAYBOOK_EMAIL_DAILY_LIMIT` (api only) is the provider plan's daily send limit (for a monthly plan such as Postmark's, the monthly limit divided by 30): empty means 0 (off), anything else must be a whole number of at least 1 or the api refuses to start.
`main.go` wraps the SMTP sender in `auth.DailyCount` (`mail.go`), which counts accepted messages per UTC day in the `mail_daily_counts` table (migration `000016`, a day and a number, no addresses), with one upsert per accepted message, so an api restart keeps the day's count.
It logs `email sending near daily limit` at Warn when a send crosses 80% and `email daily limit reached` at Error at the limit, each once per day, deciding from the count the upsert returns, so concurrent sends and restarts still log each line once.
`NearLimit()` answers from a copy in memory, read from the table once per UTC day and raised by each send, so `/api/health` costs no query.
When the upsert fails, the api logs `count sent mail` at Error and counts that message in memory only; when the daily read fails, it logs `read mail count` at Error and starts the day's copy at 0.
The hourly purge deletes the counts of days before yesterday.
Mailpit's browser inbox is exposed only on `127.0.0.1:8025` in the base file only (the overlay publishes no Mailpit port); its SMTP port 1025 is internal to Compose.
The README "Production server" section is the VPS runbook (launch, go/no-go gates, deploy, rollback, restore, backup, rotation), and "Home server (Tailscale)" lists how a laptop behind a network you do not control differs, with gates H-1 to H-8.
The active PostgreSQL data (`daybook-postgres`), the photo and audio files (`daybook-media`) and the Mailpit data (`daybook-mail`) have separate named volumes.
`deploy/.env.example` lists every setting with its local default, including the three `VAPID_*` values for reminders (all empty to disable them); the README says how to fill them in for real email and for production.
Its `POSTGRES_PASSWORD` is empty, so the base file's `daybook-local` default applies locally and the production overlay refuses to load until it is set: its guard sits on the `db` service, and a failed guard stops the whole project loading, so `migrate` and `api` cannot start with the local default either.
Real secret values (a production `POSTGRES_PASSWORD`, `SMTP_PASSWORD`, `VAPID_PRIVATE_KEY` and `TURNSTILE_SECRET_KEY`) go only in the ignored `deploy/.env`, never in `deploy/.env.example` or Git.
`SMTP_FROM_NAME` is the sender name inboxes show: one line of at most 64 characters, or the api refuses to start.
Generate the keys once with the API image's `vapid-keys` command, which prints the two key lines; `VAPID_SUBJECT` is a `mailto:` or `https:` contact.
Changing the keys needs `DELETE FROM push_subscriptions` and a save of the reminder on each device.
`DAYBOOK_ANDROID_PACKAGE` and `DAYBOOK_ANDROID_CERT_SHA256` are passed to the web service only, for `/.well-known/assetlinks.json` (empty in `deploy/.env.example`; restart the web container after a change); the README "Google Play" section is the store runbook.
`DAYBOOK_CONTACT_EMAIL` is passed to the web service only and read on each request by `/privacy` and `/terms`: a valid address is shown as a `mailto:` link, and when it is empty or invalid the pages say contact details have not been set up; restart the web container after changing it.
`deploy/.env` and `data/` are ignored.

## Health and logs

The api turns unhealthy on a database outage in every stack, because its health check calls `/api/health`, which pings the database; the proxy does so only in the local base stack, whose proxy probe also goes through `/api/health`.
Server logs are built to keep out your journal text and email address, and are deleted after 14 days.
The 14 days come from `MaxRetentionSec=14day` and `SystemMaxUse=500M` in the owner's `/etc/systemd/journald.conf.d/dearo.conf`, and `/privacy` says the same.
The rule is kept by code: `auth.redactEmails` wraps the error text at the four auth log sites (resend, forgot, mail unavailable, internal error), `writeStorageError` logs only the SQLSTATE `code` and `constraint` for a Postgres error or the Go error type otherwise, and the web app has no `console.` calls (a test pins this).
A request the client cancelled (a closed tab, an aborted fetch) is not an error: `auth.ClientGone` (the error wraps `context.Canceled` and the request's context is cancelled) makes `writeStorageError`, the auth internal error, the session lookup and touch, and the bot check answer 499 `client_closed_request` with no log line, so it never raises the ops alert (ADR 0017).
Some error lines still carry raw non-request error text: the hourly purge, the mail count, the bot-check call, the session lookup and the push scheduler.
A Postgres primary error message can also quote a value, which the terse setting does not remove.

## Backups, alerts and usage scripts

`scripts/storage-bytes.sql` prints one `storage|<largest account bytes>|<accounts over 42 MiB>|<largest account's version bytes>` line with no ids; run it through stdin into the db container (README Operations, **Storage**), never with `-f`, since the file is not inside the container.
It repeats the five subqueries of `apps/api/db/queries/storage.sql`, which the AC-27 test in `apps/web/test/operations.test.ts` checks.
Full database backups use custom-format `pg_dump` from `daybook-self-db-1` into ignored `data/backups/`.
`scripts/backup-postgres.sh` is the Linux server job (run from cron): one exported-snapshot dump plus a `.counts` file taken from `scripts/db-counts.sql` (read-only row counts, no emails, six per-user table counts including `journal_versions`, and global counts of sessions, account tokens, push subscriptions and `media` rows), then the media volume streamed out of the api container (`dc exec -T api tar -C /data/media -cf - .`) into `data/backups/media.tar`, replaced each night, a `restic backup` of the dump, its counts and `media.tar`, `restic forget` keeping 14 daily and 8 weekly snapshots, then deletion of local dumps older than `DAYBOOK_BACKUP_KEEP_DAYS` (default 7) only after the copy succeeded, a disk check against `DAYBOOK_BACKUP_MAX_DISK_PCT` (default 85), the `OK` line in `data/backups/backup.log` last, and a heartbeat ping to `DAYBOOK_BACKUP_PING_URL`.
Any failure appends a `FAILED` line and pings `/fail` through an exit trap; a failed media copy logs `FAILED media`, leaves no `media.tar.partial`, and copies nothing to restic.
The tar holds only ciphertext and is taken after the dump, so every row in the dump has its file unless the item was deleted in between; it is restored with `tar -xf` in the api container as the `daybook` user (README "Restore production").
`--dump-only DIR` writes only the dump and counts (no `media.tar`), and `--check DUMP` restores into a throwaway PostgreSQL container and compares counts.
`scripts/ops-alert.sh` is the ten-minute server check (cron, from the repository root): it pings `DAYBOOK_ALERT_PING_URL`, or its `/fail` URL when anything is wrong, and prints counts only, never a log line or a secret.
Its outputs are `errors` (`"level":"ERROR"` lines in the api log of the last 11 minutes), `near_limit` (the `email sending near daily limit` warning), `test_keys` (Cloudflare test secrets in the running api container's environment, read with `docker inspect`, not from logs), `disk_pct` (against `DAYBOOK_BACKUP_MAX_DISK_PCT`, default 85), `logs=unreadable` when the log read fails, `cert_days` or `cert=unknown` (the site certificate of the `DAYBOOK_ORIGIN` host from `deploy/.env`, failing under 14 days) and `restarted` (api, web, db and proxy containers Docker restarted, `RestartCount` above 0, within the last 11 minutes; a deploy recreates them with `RestartCount` 0, so it does not count).
`scripts/usage-counts.sql` prints one `usage|<day>|<created>|<verified>|<wrote>` line of aggregate counts for a calendar day in Asia/Taipei (yesterday unless `-v day=YYYY-MM-DD` is passed).
`created` counts accounts created that day, so a sign-up redone after its unverified account was purged counts again.
`verified` is a stock, not a flow: every verified account created up to the end of that day, as seen when the script runs.
`wrote` counts distinct accounts that created or updated a journal day or created a thought that day; a later edit moves `updated_at`, so a day counted after the fact is a lower bound.
It is read-only (`BEGIN READ ONLY`) and sets `\set QUIET on` so the daily cron output holds only that line, appended to `data/backups/usage.log` on the server; `node scripts/ops-check.mjs --usage <file>` validates and summarises a pasted log.
`scripts/backup-postgres.ps1` starts the database if needed, copies each new dump to an existing operator-specified folder, verifies the copy's SHA-256 hash, logs the result, and returns the database to its previous running state.
The README records manual backup commands, a daily Windows Task Scheduler setup, and an isolated restore check using an ephemeral, network-isolated PostgreSQL 18 container.
Full dumps include the push endpoints and reminder columns, so keep the `deploy/.env` VAPID keys with the backups, or run `DELETE FROM push_subscriptions` after restoring onto a stack with other keys.
The `.ps1` script has no automatic retention; the second folder must be on another drive or sync off the computer for drive-loss protection.
