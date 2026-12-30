# Operate the server

Use this page for the routine work of running the production server: logs, alerts, notices, patching, measures and capacity checks.
`dc` is the production Compose command; see [The `dc` command](launch-the-production-server.md#the-dc-command).

## Logs

`dc logs --since 1h api web` for errors; `dc logs proxy` for certificates.
Server logs are built to keep out your journal text and email address, and are deleted after 14 days.
The 14 days come from the owner's `/etc/systemd/journald.conf.d/dearo.conf`, which holds `MaxRetentionSec=14day` and `SystemMaxUse=500M`.

## Disk alert

Run `docker image prune -a -f`, which removes every image no container uses (a rollback pulls its release's images again), then check `df -h /`.
Until a second release from the registry is deployed, do not run that prune, which would delete the images built on this server that a rollback to the version before the registry needs (see [Rollback](roll-back-a-release.md#choose-the-previous-version)); remove other unused images by name with `docker image rm` instead, keeping `daybook-api:<old sha12>` and `daybook-web:<old sha12>`.
Photos and audio live on the `daybook-self_daybook-media` volume (up to 1 GiB per account), and `data/backups/media.tar` takes as much space again.

## Site notice

To tell visitors about an outage, set `NOWMENT_NOTICE` in `deploy/.env` and run `dc up -d --no-deps web`; no rebuild or deploy is needed.
Put the text in single quotes, so `$` and `#` stay as typed, and write an apostrophe as `\'`.
During an outage, say what is affected, that drafts stay on the device and retry, and when you expect it back.
When it is fixed, replace it with a short "resolved" note for a day.
To clear it, empty the setting, under its old name `DAYBOOK_NOTICE` too when the file has that line, and run the same command.
Only signed-out visitors to the landing page see it, as one line of plain text cut at 280 characters.

## Email health

Weekly, open the provider's dashboard and check the bounce and spam-complaint rates.
Providers stop sending to hard-bounced addresses and can suspend an account whose rates climb.
A person whose address is suppressed gets no mail at all; remove it from the provider's suppression list once they confirm the address.

## Alerts

Three Healthchecks.io checks: "ops-alert" (period 10 min, grace 5 min), "backup" (1 day, grace 2 h) and "monthly-patch" (31 days, grace 7 days).
Three UptimeRobot monitors at 5-minute intervals: a keyword GET on `https://<host>/api/health` that requires `"ok":true`, a keyword GET on the same URL that alerts when `mailNearLimit` appears, and an HTTP check on `https://<host>/`.
Use GET for both health monitors, because `/api/health` answers HEAD with 401.
Alerts reach you by email and as phone push: the UptimeRobot app, and ntfy or Telegram for the Healthchecks checks.
`NOWMENT_ALERT_PING_URL` (the "ops-alert" check URL) lives in `~/.daybook-backup.env`.
The crontab line is `*/10 * * * * cd ~/daybook && . ~/.daybook-backup.env && bash scripts/ops-alert.sh >/dev/null 2>&1`.
`ops-alert.sh` pings the check, or its `/fail` URL when the api log of the last 11 minutes has an ERROR line or the near-limit warning, the api holds a Cloudflare Turnstile test secret, a container was restarted by Docker, the certificate has under 14 days left, or the disk is above `NOWMENT_BACKUP_MAX_DISK_PCT`.
It prints counts only.
Turn on GitHub Dependabot security alerts (email): they cover Go and npm, and the version-update pull requests in `.github/dependabot.yml` cover the Docker images weekly and the Go modules, npm packages and GitHub Actions monthly.
Before the first public post, compare the email plan's daily limit with the sign-ups you expect, and upgrade first when the post could exceed it.

## Monthly

Dependabot proposes the Go, npm, GitHub Actions and Docker updates (the `golang:` builder among them), and CI's `security` job runs `govulncheck` and `npm audit` on every pull request and weekly.
Run these three steps, then ping the "monthly-patch" check:

1. Run the [restore drill](run-the-restore-drill.md).
2. Bump the pins Dependabot cannot see, in a normal commit: `sqlc` (in `scripts/ci.sh` and `docs/reference/go-checks.md`), the gitleaks and actionlint images pinned in `scripts/ci.sh`, the Vale image and the Google style package in `scripts/prose.sh`, and `govulncheck` (in `.github/workflows/ci.yml`).
3. Run `/sdlc deps` in Claude Code, merge the pull requests you accept, then [Deploy](deploy-a-release.md) the release that ships them.
   A PostgreSQL major upgrade is never one of them: it cannot start on the old data volume and is its own dump, new volume and restore, following [Restore production](restore-production.md).
   After a postgres bump, [Deploy step 6](deploy-a-release.md#steps) applies.
   A new Node major in `apps/web/Dockerfile` also needs every `node-version` line in `.github/workflows/ci.yml` changed in the same pull request; until then CI fails.

The routine ends with `curl -fsS <monthly-patch check url>`.
An urgent advisory (a vulnerability in something Nowment runs) gets `/sdlc deps`, its fix and a release within the week, not at the next month.

## Measures

Monthly, run `/sdlc measures` in Claude Code with the lowest 30-day uptime of the three monitors; it posts the error budget and the DORA measures on the `Lifecycle measures` issue.

## Usage

A daily line of sign-ups, verified accounts and people who wrote, in Asia/Taipei days, with counts only.
The crontab line is `30 16 * * * cd ~/daybook && cat scripts/usage-counts.sql | docker exec -i daybook-self-db-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -v ON_ERROR_STOP=1' >> data/backups/usage.log`; it appends yesterday's numbers.
Add `-v day=YYYY-MM-DD` to the `psql` command to count another day.
Check the log with `node scripts/ops-check.mjs --usage <file>`.
`usage.log` stays on the server.

## Storage

Before a release that changes the cap, and monthly, run `dc exec -T db psql -U daybook -d daybook -At -v ON_ERROR_STOP=1 < scripts/storage-bytes.sql`.
It prints one line, `storage|<largest account bytes>|<accounts over 42 MiB>|<largest account's version bytes>`, with no ids.
If any account is above 42 MiB or version bytes dominate, raise `maxUserStorageMiB` in `apps/api/internal/postgres/storage.go`, delete `apps/api/internal/postgres/testdata/storage-cap.json` and run the API tests twice to write it again, then fix each copy `npm test` names (the Help storage sentence, [Storage cap](../reference/storage-cap.md) and ADR 0020), and move the 42 MiB in this section, `scripts/storage-bytes.sql` and their tests by hand, all in one release.

## Load test

In a quiet window, never against the live stack, and only as the throwaway project `daybook-1d-load`.
Write `~/nowment-load.env` with the three lines of the deployed release's `release.env` (`NOWMENT_VERSION`, `NOWMENT_API_DIGEST` and `NOWMENT_WEB_DIGEST`) and Cloudflare's test key pair, `TURNSTILE_SITE_KEY=1x00000000000000000000AA` and `TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA`, and nothing else; that secret accepts only the dummy token `XXXX.DUMMY.TOKEN.XXXX` the load test sends, and production keys reject it.
Then run these three commands from `~/daybook` (`deploy/compose.load.yaml` runs the release images by digest and publishes no ports; `down` needs the env file too, or the required release values fail):

```sh
docker compose -p daybook-1d-load -f deploy/compose.yaml -f deploy/compose.load.yaml --env-file ~/nowment-load.env up -d --no-build
docker run --rm --network daybook-1d-load_default -v "$PWD/scripts:/s:ro" node:26-alpine node /s/load-test.mjs --api http://api:8080 --web http://web:3000 --mailpit http://mailpit:8025 --origin http://127.0.0.1:4318
docker compose -p daybook-1d-load -f deploy/compose.yaml -f deploy/compose.load.yaml --env-file ~/nowment-load.env down -v
```

Watch the live `/api/health` meanwhile.
Expect exit 0, p95 under 1500 ms and `verified` equal to `registers`; record `healthFails`, and record that the test skips Caddy, TLS and a full database.
After `down -v`, `docker compose -p daybook-1d-load -f deploy/compose.yaml -f deploy/compose.load.yaml ps -a` and `docker image ls --filter reference='daybook-1d-load*' -q` must both print nothing.
On a failure, record it, raise `pool_max_conns` in `DATABASE_URL` (for example 10) in a release, and rerun once; a second failure goes to the owner before the first public post.
