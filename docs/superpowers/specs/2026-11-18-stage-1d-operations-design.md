# Stage 1d: Operations (Monitoring, CSP, Private Logs, Release Runbook, Usage Numbers, Load Test) Design

## Goal and boundary

**Problem.** 1a-1c made sign-up safe, bot-checked and legally drafted, but nobody would notice if Dearo went down, the database died, mail hit its daily cap or the disk filled. Pages send no Content-Security-Policy. Logs can carry email addresses: SMTP replies echo the recipient, and Postgres error DETAIL lines print key values. A Caddy proxy error logs the full URI, including `GET /api/search?q=<entry text>`, plus the client IP. No written routine covers shipping a new version, patching dependencies or counting usage, and the server has never been tested under a sign-up wave (roadmap items 6, 11, 12, 13, 14, 16 first half, 17; `docs/superpowers/specs/2026-11-17-public-launch-roadmap-design.md`).

**Who it is for.** The owner, who runs the server alone, and the strangers whose journals must stay private and available.

**In scope.** Configuration, scripts, tests and runbook text, plus small Go changes in three places: a database ping in `/api/health`, email redaction in auth log lines, and a value-free `writeStorageError` log. The owner carries out every step inside the server, using commands the plan hands over.

**Non-goals.**
- 1e: per-user storage limits, the open review findings, the pre-launch security sweep and bug hunt.
- A nonce-based CSP (needs Next middleware), a CSP report endpoint, and a "new version available" banner or API version handshake (the remaining old-tab risk is written in CODEBASE as the reason it is deferred; see Behavior 5).
- A Caddy access log, a log shipper or hosted log search, and a usage stats HTTP route or table.
- Load-testing through Caddy and TLS, and any change to `scripts/db-counts.sql` or the backup format.
- Opening sign-up: it stays closed until 1a-1e are done and the lawyer has reviewed the legal text.
- Renaming internal `daybook` names: `DAYBOOK_*`, `daybook_session`, `daybook:*`, `daybook-static-v4`.

## Current evidence

- **Headers.** `deploy/Caddyfile:2-7` sends nosniff, Referrer-Policy, `X-Frame-Options DENY` and HSTS on every response. There is no CSP anywhere, and `apps/web/next.config.ts` sets no headers.
  - Next emits inline `self.__next_f.push` scripts on every page (the layout is `force-dynamic`, `app/layout.tsx:25`).
  - `public/theme-bootstrap.js` is a same-origin file (`layout.tsx:35`).
  - `public/offline.html` has an inline `<style>` and two inline `<script>` blocks.
  - React `style={{}}` is used in `components/charts.tsx`, `features/dashboard/home-view.tsx`, `features/landing/mockups.tsx` and `features/wishlist/wishlist-page.tsx`.
  - Turnstile is injected from `https://challenges.cloudflare.com` (`features/account/bot-check.tsx:11`), also on `/verify-email` (`features/account/auth-forms.tsx:128-129`), and `features/legal/privacy-text.tsx:48` promises it loads "as a script and frame".
- **Logs.** The API has one JSON slog logger (`apps/api/cmd/api/main.go:33`) and no request log.
  - Raw errors are logged at `auth/routes.go:350` (resend, "send verification"), `:440` (forgot, "send reset"), `:561` (`mailUnavailable`, called from `routes.go:266` and `account.go:134`) and `:566` (`internalError`). All are synchronous inside the handler and written before the response returns. `httpapi/handler.go:115` (`writeStorageError`) logs the raw pgx error, which can carry a parameter value.
  - The 1b strings are `"email sending near daily limit"` (Warn) and `"email daily limit reached"` (Error), at `auth/mail.go:109,112`.
  - `main.go:64` logs `"Turnstile test secret in use…"` at Error, once at start-up.
  - `auth.go:129` logs `"session lookup"` at Error when a signed-in request cannot read its session.
  - The Caddyfile has no `log` directive. Caddy's default logger writes `http.log.error` entries and `http.handlers.reverse_proxy` "aborting with incomplete response" entries, both with the full `request` (`remote_ip`, `uri`, headers). The web source has no `console.` calls.
  - `deploy/compose.prod.yaml:3-8` rotates json-file logs at 10m x 3 for every service. The `db` service (`compose.yaml:4-17`) uses Postgres's default error verbosity, which logs DETAIL lines such as `Key (email)=(…)`.
- **Health.** `GET /api/health` (`handler.go:99-105`) answers `{"ok":true}` plus `"mailNearLimit":true` at 80% of the daily limit. `NearLimit` stays true once the limit is reached (`mail.go:118-122`).
  - It never touches the database, which is pinged only at start (`main.go:51`). `DATABASE_URL` sets no `pool_max_conns`, so the pool is max(4, NumCPU).
  - `HEAD /api/health` is auth-gated (`handler.go:109`, `TestHeadDoesNotInheritGetRoutes`).
  - The api and proxy compose healthchecks `wget` the endpoint (`compose.yaml:65,105`), but `compose.prod.yaml:45-46` overrides the proxy healthcheck to Caddy's admin `http://127.0.0.1:2019/config/`.
  - `scripts/ops-check.mjs` already probes the endpoint three times, flags `mailNearLimit`, and validates pasted `db-counts.sql` output (`--counts`, `:97-140`).
- **Auth flow.** `POST /api/auth/verify` reads `{token, purpose, password}` and answers 401 `wrong_password` unless the password matches the sign-up hash (`routes.go:273-315`); on success it starts a session itself (`s.startSession`). The verification link carries the token `url.QueryEscape`d after `#token=`.
- **Config.** `DAYBOOK_EMAIL_DAILY_LIMIT` below 1 is a start-up error (`config.go:103-107`); unset means no limit. The base `compose.yaml` builds `api` and `web` (`build:`, no `image:`) and does not pass `DAYBOOK_SIGNUP_ALLOWLIST`; only `compose.prod.yaml` sets `image: daybook-api|web:${DAYBOOK_VERSION}` and the allowlist. The `migrate` service mounts `../apps/api/db/migrations` from the checkout.
- **Backups.** `scripts/backup-postgres.sh` pings `DAYBOOK_BACKUP_PING_URL` (and `/fail` from its exit trap) and fails over `DAYBOOK_BACKUP_MAX_DISK_PCT` (default 85). It backs up only `$dump $dump.counts` to restic (`:101`).
- **Service worker.** `public/sw.js` precaches only `/offline.html` and `/icon-192.png`, and never handles `/api/`, non-GET or `/_next/` requests. This is proven by `test/service-worker.test.ts` AC-1, AC-4 and AC-42 and by the e2e "the worker caches only the offline page and its icon".
  - `lib/autosave.ts:5` treats 502-504 as unreachable and keeps the draft (`test/autosave.test.ts` "unreachable … failures back off from 2 s to 60 s and keep the draft", "server rejections are plain failures with no backoff", "failure retains the draft and flush retries it").
- **Runbook.** README `## Production server` has `### Deploy` (217: backup, checkout, `DAYBOOK_VERSION`, additive vs non-additive step 4, health plus sign-in), `### Rollback` (229: `git checkout <prev>` and `--no-build`, down-N rules), `### Nightly backup` (whose last sentence says `/api/health` never touches the database) and `### Operations` (277, with a "Monthly" bullet: pin bumps and `dc build --pull`). `deploy/.env.example:65-72` holds the Cloudflare test pair.
  - The app images are built from `golang:1.27.1-alpine` and `alpine:3.24` (`apps/api/Dockerfile`) and the floating `node:24-alpine` (`apps/web/Dockerfile`); `scripts/test-api.sh` reads the Go image from the api Dockerfile.
  - The rulebook names `db-counts.sql` as the only vetted inside query (`.claude/skills/daybook-company/rulebook.md:17,25`).
- **Usage columns.** Confirming an email change also sets `users.email_verified_at` (`routes.go:529`). `daily_entries.updated_at` is overwritten by every later save and never moves backwards (`journal.go`). A full-account restore inserts the backup file's own `created_at`/`updated_at` (`postgres/backup.go:155-193`). The app's "today" is Asia/Taipei (`config.go:109`); the server and cron run in UTC.
- **Reused as is.** `ops-check.mjs` and its tests (`test/ops-check.test.js`); the `mail_test.go` JSON-buffer log pattern; the `apps/web/test/docs.test.ts` readFileSync pattern; the existing e2e tests "an offline navigation shows the offline page and Try again comes back", `auth.spec.ts` "bot check widget fits the sign-up card" and "bot check token is sent and renewed after an error"; the backup heartbeat and disk check.

## Behavior

**1. Log privacy (item 12).**
- `auth.redactEmails(s string) string` replaces every match of `[^\s<>"'@]+@[^\s<>"'@]+` with `<email>`; anything shaped like local@domain is redacted, dotless and non-ASCII domains included. The four auth log sites log `"error", redactEmails(err.Error())`. Messages and levels are unchanged, and `mail.go` is untouched.
- `writeStorageError` no longer logs the error text. For a `*pgconn.PgError` (`errors.As`) it logs `"code"` (SQLSTATE) and `"constraint"`; otherwise it logs `"kind", fmt.Sprintf("%T", err)`. Message (`storage`), level and the 500 response are unchanged.
- The Caddyfile gains a global block `{ log default { exclude http.log.error http.handlers.reverse_proxy } }`, so proxy errors and aborted upstream streams no longer write URIs, headers or client IPs. TLS and admin logs stay. Outages are seen by the uptime monitor; why a request 502'd is read from `dc logs api web` (see Open questions).
- The `db` service gains `command: ["postgres", "-c", "log_error_verbosity=terse", "-c", "log_min_error_statement=panic"]`, which drops DETAIL, HINT, QUERY, CONTEXT and STATEMENT lines.
- The privacy text gains one bullet: "Server logs are built to keep out your journal text and email address. Each part of the service keeps at most about 30 MB of logs and overwrites the oldest lines." The README Operations section and CODEBASE say the same, in the same words for the first sentence.

**2. Health with database ping (item 6).** `httpapi.Options.DBPing func(context.Context) error` is wired in `main.go` to `pool.Ping`.
- The handler owns the timeout and a shared result: under a mutex, if the last ping finished less than 5 s ago (by `Options.Now`), it reuses that ok/fail result; otherwise it runs `DBPing` with `context.WithTimeout(context.Background(), time.Second)` and stores the result. At most one ping runs per 5 s however many requests arrive, so an unauthenticated flood cannot take pool connections from signed-in users.
- A nil `DBPing` means no database check (every existing handler test builds `Options` without it).
- Ping ok: 200 with today's body. Ping error or timeout: 503 `{"ok":false}`, with no error detail and no log line.
- A DB outage marks the api container unhealthy in every stack; the proxy turns unhealthy too only in the local base stack, because production checks Caddy's admin endpoint.
- Accepted: a saturated pool during a sign-up wave can make the ping wait past 1 s and read as a 503 for up to 5 s. The load test records `/api/health` during the run so the owner sees whether it happens.
- README `### Nightly backup` loses the sentence "Because `/api/health` never touches the database, the daily ping is also the check that the database is alive."

**3. Alerts (item 6). Owner flow.**
1. Create a Healthchecks.io check "ops-alert" (period 10 min, grace 5 min). Keep the existing "backup" check (1 day, grace 2 h).
2. Create three UptimeRobot monitors on 5-minute intervals:
   - a keyword monitor, GET `https://<host>/api/health`, keyword `"ok":true` must exist;
   - a keyword monitor on the same URL, keyword `mailNearLimit` must not exist;
   - an HTTP monitor on `https://<host>/`.
   HEAD probes on `/api/health` get 401 by design, so both health monitors must be keyword (GET) monitors.
3. Put `DAYBOOK_ALERT_PING_URL=<check url>` in `~/.daybook-backup.env`.
4. Add the crontab line `*/10 * * * * cd ~/daybook && . ~/.daybook-backup.env && bash scripts/ops-alert.sh >/dev/null 2>&1`.
5. Turn on GitHub Dependabot security alerts (email) for the repository; they cover the Go modules, both npm lockfiles and the Dockerfiles. A high or critical alert in a package the app uses triggers an out-of-cycle release (Behavior 5).

What `scripts/ops-alert.sh` does on each run:
- It reads `docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml logs --no-log-prefix --since 11m api`, and a second time with no `--since` (the whole log of the current api container; json-file logs are per container, so a recreate clears it).
- From the 11-minute window it counts `"level":"ERROR"` lines and the exact `email sending near daily limit` line. From the whole log it counts `Turnstile test secret in use`. It reads `df -P /` use against `DAYBOOK_BACKUP_MAX_DISK_PCT` (default 85).
- It prints only `errors=<n>`, `near_limit=<n>`, `test_keys=<n>` and `disk_pct=<n>`, or `logs=unreadable` if a logs command fails.
- It curls `$DAYBOOK_ALERT_PING_URL` when every count is zero and disk is under the limit, and `$DAYBOOK_ALERT_PING_URL/fail` otherwise. Test keys on the live stack therefore keep the check failing until the api is recreated with real keys. A dead cron or host shows up as a missed ping.

All alerts email the owner. A bot-check outage, an SMTP failure, a storage error, a session-lookup error, mail at 80% or 100%, a full disk and leftover Turnstile test keys on the live stack each raise an alert.

**4. CSP (item 11).** The Caddyfile `header` block gains:

`Content-Security-Policy "default-src 'self'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'self'; object-src 'none'"`

- The header is enforcing and has no `upgrade-insecure-requests`, so the loopback http e2e stack keeps working.
- `sw.js` and `offline.html` are unchanged. The offline page's inline scripts run under `'unsafe-inline'`.

**5. Release and patching (items 13 and 17).** The README's existing sections are extended in place; no parallel checklist is added.

`### Deploy` changes:
- Step 2 (new text): confirm the release is expand-then-contract. The new API accepts the previous web build's requests, and a contract step (removing a field, column or route) ships at least two releases and 30 days after its expand step.
- Step 4: both branches build with `dc build --pull` (so `node:24-alpine` and the `alpine` runtime layers refresh). Additive: `dc build --pull`, then `dc up -d` (old containers serve during the build). Non-additive: `dc build --pull`, `dc stop api web`, then `dc up -d`.
- Step 6 becomes: `node scripts/ops-check.mjs https://<host>`, then sign in once in a browser and save an entry (the sign-in is a POST, so it catches a wrong `DAYBOOK_ORIGIN`), then watch the next ops-alert ping turn green.
- A short "What visitors see" paragraph replaces the downtime paragraph:
  - 502-504 for a few seconds; navigations show the offline page, and open editors keep their text ("Can't reach Dearo. Kept on this device, will retry"; `test/autosave.test.ts`).
  - Old tabs get no code from the worker. An incompatible request shows "Not saved" and keeps the draft (`autosave.test.ts` "server rejections are plain failures"). Next may force a full reload when a chunk is missing; this is framework behaviour this repo does not test, and an installed PWA or long-lived tab that loads no new chunk keeps sending the old request shape, which is why contract steps wait two releases and 30 days.
  - A restart resets the in-memory rate limits and the mail count.

`### Rollback` changes:
- **Additive migrations in the release** (new bullet): keep the new checkout, because `migrate` mounts the migrations directory from it and an older checkout lacks the applied files, so `migrate up` would fail and api would never start. Restore changed deploy files with `git checkout <prev> -- deploy/Caddyfile deploy/compose.yaml deploy/compose.prod.yaml`, set `DAYBOOK_VERSION=<prev>`, then `dc up -d --no-build`. Return the deploy files with `git checkout <sha> -- deploy/` before the next deploy.
- **No migration** and **down N** keep today's text (`git checkout <prev>`), and still use the pre-deploy `migration|<v>|f` noted in Deploy step 1.

`### Operations` "Monthly" bullet becomes the patching routine (one routine, no separate section), run on an agent branch:
1. Run the restore drill.
2. `go get -u ./... && go mod tidy` through the Docker Go image; `npm update` at the root and in `apps/web`.
3. Bump `golang:` and the runtime `alpine:` in `apps/api/Dockerfile` (`scripts/test-api.sh` follows the Go image), and the pins for `postgres:18.x`, `caddy`, `migrate`, `mailpit` and `sqlc`. `node:24-alpine` stays floating and is refreshed by `dc build --pull`.
4. Run `govulncheck@v1.1.4 ./...` through Docker and `npm audit --omit=dev` in `apps/web`; a standard-library finding is fixed by the `golang:` bump.
5. Pass `bash scripts/ci.sh`; the owner deploys it through Deploy. After a postgres bump, Deploy step 5 applies.

Urgent advisories: a high or critical Dependabot alert, or a `govulncheck`/`npm audit` finding, in a package the app uses is patched the same week through the same steps.

**6. Usage numbers (item 16, first half).** The owner adds the crontab line `30 16 * * * cd ~/daybook && cat scripts/usage-counts.sql | docker exec -i daybook-self-db-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -v ON_ERROR_STOP=1' >> data/backups/usage.log` (16:30 UTC is 00:30 in Taipei).
- Days are Asia/Taipei calendar days, matching the app's "today". The script defaults `day` to yesterday in Taipei (`\if :{?day}`), and `-v day=YYYY-MM-DD` overrides it. It prints one line: `usage|<day>|<created>|<verified>|<wrote>`.
- To review, the owner pastes the file into `node scripts/ops-check.mjs --usage <file>`, which prints totals and rejects any other line unread.

**7. Load test (item 14).** `scripts/load-test.mjs` takes `--api`, `--web` (optional), `--mailpit`, `--origin`, `--rate` (default 50 per minute), `--minutes` (default 10) and `--p95-ms` (default 1500).
- Each virtual user `i` sends from its own `X-Real-IP` `10.77.<floor(i/250)>.<i%250+1>`.
  1. `POST /api/auth/register` with `{"name":"Load <i>","email":"load-<run>-<i>@loadtest.invalid","password":"<random 20 chars>","ageConfirmed":true,"botCheckToken":"XXXX.DUMMY.TOKEN.XXXX"}`.
  2. It polls Mailpit `GET /api/v1/search?query=to:<email>`, then `GET /api/v1/message/<ID>`, parses `#token=` out of `Text` and URL-decodes it.
  3. `POST /api/auth/verify {"token":<decoded token>,"password":<the same password>}`. Verify starts the session; the script keeps the `daybook_session` cookie from its `Set-Cookie` and sends it by hand. No separate sign-in.
  4. Right after verify and then once a minute until the run ends: `PUT /api/journal/<today>` `{"content":"load <i> <n>"}`, `GET /api/journal/<today>`, `GET /api/dashboard`, and, when `--web` is set, `GET <web>/journal`. `<today>` is the Asia/Taipei date.
- Every 10 s it also GETs `<api>/api/health` and counts non-200 answers as `healthFails`.
- Every mutating request sends `Origin: <origin>` and exactly `Content-Type: application/json`.
- It prints JSON `{registers, verified, requests, statuses, healthFails, p50Ms, p95Ms}` (web requests included in `statuses` and the latencies). It exits 1 on any 5xx, on any status other than the expected one (202 register, 204 verify, 200/204 journal, 200 reads), when `verified < registers`, or when p95 exceeds `--p95-ms`.
- It refuses an `https:` `--api`, because production is only reachable through Caddy.

The run uses a second project from the deployed images, with no build:
- New `deploy/compose.load.yaml` sets `api.image: daybook-api:${DAYBOOK_VERSION:?}` and `web.image: daybook-web:${DAYBOOK_VERSION:?}`, each with `pull_policy: never`.
- `~/daybook-load.env` holds only `DAYBOOK_VERSION=<deployed sha12>` and the Cloudflare test pair from `deploy/.env.example`. `DAYBOOK_EMAIL_DAILY_LIMIT` stays unset (no limit; `0` is a start-up error). The base file passes no allowlist (unset means open) and no `SMTP_HOST`, so mail goes to the project's own Mailpit.
1. `docker compose -p daybook-1d-load -f deploy/compose.yaml -f deploy/compose.load.yaml --env-file ~/daybook-load.env up -d --no-build`.
2. `docker run --rm --network daybook-1d-load_default -v "$PWD/scripts:/s:ro" node:24-alpine node /s/load-test.mjs --api http://api:8080 --web http://web:3000 --mailpit http://mailpit:8025 --origin http://127.0.0.1:4318`.
3. `docker compose -p daybook-1d-load -f deploy/compose.yaml -f deploy/compose.load.yaml down -v`.

The live stack, its keys and its database are never touched. Agents run these exact commands and env file only on their own machine, after `docker build -t daybook-api:<v> apps/api` and `docker build -t daybook-web:<v> apps/web`, with no other Daybook stack running; every other agent check uses `-p daybook-1d-test`.

**Edge cases.**
- **Empty day:** `usage|<day>|0|<verified>|0`.
- **Duplicates:** a second cron run writes a duplicate date, which `--usage` rejects as `duplicateDays`. Overlapping 11-minute log windows can alert twice for one error, which is accepted.
- **Long text:** entry text never reaches a log. The search `q=` no longer reaches any proxy log, storage errors log only a code, and Postgres no longer logs failing rows.
- **Time zones:** usage days are Taipei days; someone writing at 01:00 Taipei counts on that Taipei day. The SQL names the zone itself, so the session or host zone does not matter.
- **Deleted items:** unverified accounts are purged after 7 days and re-registering resets `created_at`, so `created` means "created or retried that day". Deleted accounts leave earlier lines unchanged and drop out of later `verified` values.
- **Late edits and backfills:** counts are exact only when captured the next day. A `-v day=` backfill is a lower bound for `wrote`, because a later save moves `updated_at`.
- **Concurrent tabs:** see the Deploy text above. Drafts survive in localStorage.

## Data model

No table, column, index or migration (the latest stays 000011). Tenant scoping is unchanged.

`scripts/usage-counts.sql` opens `BEGIN READ ONLY;` and `SET LOCAL TIME ZONE 'Asia/Taipei';`, and ends with `COMMIT;`. It works on the range `[day, day+1)` in that zone:
- `created` = `count(*)` from `users` by `created_at` in the range;
- `verified` = `count(*)` from `users` where `email_verified_at IS NOT NULL AND created_at < day+1`, a stock of verified accounts as seen at run time (email changes, which also set `email_verified_at`, do not inflate it);
- `wrote` = `count(DISTINCT user_id)` over `daily_entries.created_at` UNION `daily_entries.updated_at` UNION `thoughts.created_at` in the range. Wishlist items and thought edits are not counted.

It prints no ids or emails. A full-account restore keeps the backup file's own timestamps, so restores do not count as writing, but an uploaded file can place rows on any day; a future `updated_at` stays put, so later edits of that entry only count via other rows. This skew is accepted. Each count is a sequential scan, which is fine below about 1M rows.

`data/backups/usage.log` holds derived aggregates on the server only; restic does not copy it. The backup schema stays v4. `db-counts.sql` and the `.counts` handling are unchanged.

## API contract

`GET /api/health` (public, GET only, `Cache-Control: no-store`):

| Case | Status | Body |
| --- | --- | --- |
| DB ping ok (or no `DBPing`) | 200 | `{"ok":true}`, plus `"mailNearLimit":true` at 80% or more of `DAYBOOK_EMAIL_DAILY_LIMIT` |
| DB ping fails or exceeds 1 s | 503 | `{"ok":false}` |

The result is shared for 5 s. `HEAD /api/health` still goes to the authenticated mux (401). No other route, status or error body changes. The error envelope stays `{"error":{"code","message"}}`.

## UI

- No new screens.
- The CSP applies to every page, signed out and signed in, at all widths: theme bootstrap, Next flight scripts, inline styles, service worker registration, push, manifest and Turnstile (with and without `TURNSTILE_SITE_KEY`).
- During a deploy, a navigation shows the existing `offline.html`: its "Try again" button, its `online` reload and its theme read must still work under the CSP.
- The privacy page gains one bullet, inside the existing list structure, with no new focus or label changes.

## Security and privacy

- Tenant isolation is untouched: no new route, and usage counts are global aggregates with no ids.
- `/api/health` leaks no error text, and its database cost is capped at one ping per 5 s.
- Origin rules are unchanged. The load script sends `Origin`, and its `X-Real-IP` works only on a direct api connection; Caddy overwrites it in production.
- What could still leak:
  - Error lines from the purge, bot check, session lookup and push scheduler still log raw error text; these come from pgx or Cloudflare and carry no request values, which CODEBASE states.
  - A Postgres primary error message can quote a value (for example an invalid-input cast); app queries pass typed parameters, so this is accepted and noted in CODEBASE.
  - Next framework errors carry digests only.
  - Small daily counts can identify a person, so `usage.log` stays on the server and goes to no third party.
- `usage-counts.sql` runs as the Postgres superuser, so it guards itself with `BEGIN READ ONLY`.
- The CSP keeps Turnstile to script and frame only, as the privacy text says. Widening it means updating `privacy-text.tsx:48` and its pins.
- Monitoring vendors see only the public health and `/` responses plus ping timestamps, and never user data. Dependabot sees only the repository.
- Ping URLs are secrets, kept in `~/.daybook-backup.env` and listed under README Rotation.

## Acceptance criteria

Layers: `go` = `bash scripts/test-api.sh`; `web-unit` = `apps/web` `npm test`; `node` = root `npm test` (`test/*.js`); `e2e` = owner-run Playwright; `manual` = owner or agent check.

- AC-1 (go, `auth/redact_test.go`): `redactEmails("550 5.1.1 <user@example.test>: rejected")` is `"550 5.1.1 <<email>>: rejected"`; `redactEmails("a.b+c@x.io and d@e.example.test")` is `"<email> and <email>"`; `redactEmails("to user@例え.テスト failed")` is `"to <email> failed"`; `redactEmails("user@localhost down")` is `"<email> down"`; a string with no `@` comes back unchanged.
- AC-2 (go, `auth`): with a JSON slog buffer and a fake `Sender` returning `550 5.1.1 <user@example.test>: rejected`, each of these produces exactly one `"level":"ERROR"` line containing `550` and not `user@example.test`, with the stated message, read after the handler returns:
  - register, through `mailUnavailable` at `routes.go:266`: `send verification`;
  - resend-verification for an unverified account (`routes.go:349`): `send verification`;
  - forgot-password for a verified account (`routes.go:439`): `send reset`;
  - `PUT /api/account/email` (`account.go:134`): `send email verification`.
- AC-3 (go, `auth`): `internalError` given `errors.New("dup user@example.test")` logs `<email>` and not the address.
- AC-4 (go, `httpapi`, fake `Now`):
  - `DBPing` returning nil: GET `/api/health` is 200 `{"ok":true}`+`\n`; with `MailNearLimit` true it is 200 `{"mailNearLimit":true,"ok":true}`+`\n`.
  - `DBPing` nil: 200 `{"ok":true}`+`\n`.
  - `DBPing` returning `errors.New("db down")`: 503 `{"ok":false}`+`\n`, the body does not contain `db down`, `Cache-Control` is `no-store`, and the log buffer is empty.
  - `DBPing` that blocks until `ctx.Done()`: 503 `{"ok":false}` within 2 s.
  - Two GETs with `Now` 4 s apart call `DBPing` once; a third at +5 s calls it again.
- AC-5 (go): `TestHeadDoesNotInheritGetRoutes` passes unchanged, and `TestDailyCount` still finds both 1b messages.
- AC-6 (web-unit, `test/operations.test.ts`): `deploy/Caddyfile` contains exactly one `Content-Security-Policy` line. Its value has each of the 13 directives in Behavior 4 verbatim, has `https://challenges.cloudflare.com` only inside `script-src` and `frame-src`, and does not contain `upgrade-insecure-requests`. `features/legal/privacy-text.tsx` still contains `as a script and frame from challenges.cloudflare.com`.
- AC-7 (web-unit): the Caddyfile has no `log` line inside the site block, and has a global block whose `exclude` line names both `http.log.error` and `http.handlers.reverse_proxy`.
- AC-8 (web-unit): `compose.prod.yaml` keeps `driver: json-file`, `max-size: 10m` and `max-file: "3"`, and each of `db`, `migrate`, `api`, `web`, `proxy`, `mailpit` and `sqlc` has `logging: *logging`. The `db` block of `compose.yaml` contains `log_error_verbosity=terse` and `log_min_error_statement=panic`. `deploy/compose.load.yaml` contains `daybook-api:${DAYBOOK_VERSION:?`, `daybook-web:${DAYBOOK_VERSION:?` and two `pull_policy: never` lines, and contains no `build:` and no `ports:`.
- AC-9 (web-unit): no file under `apps/web/{app,components,features,lib}` contains `console.`.
- AC-10 (web-unit, `legal.test.ts` and `landing.test.ts` pin lists): the rendered privacy page contains "Server logs are built to keep out your journal text and email address." Its "about 30 MB" number equals `max-size` (10) × `max-file` (3) parsed from `compose.prod.yaml`. The same first sentence appears in `docs/CODEBASE.md` and README.
- AC-11 (web-unit): `scripts/ops-alert.sh` contains `"level":"ERROR"`, `email sending near daily limit`, `Turnstile test secret in use`, `--since 11m` and `DAYBOOK_ALERT_PING_URL`; `auth/mail.go` contains `"email sending near daily limit"` and `"email daily limit reached"`; `cmd/api/main.go` contains `Turnstile test secret in use`.
- AC-12 (node, `test/ops-alert.test.js`, runs `bash` with stub `docker`, `df` and `curl` on `PATH`; the docker stub answers the `--since 11m` call and the no-`--since` call from separate fixtures; skipped with a message when `bash` is missing):
  - clean logs and 40% disk: curl gets exactly the ping URL, and stdout is `errors=0`, `near_limit=0`, `test_keys=0`, `disk_pct=40`;
  - one ERROR line in the window: curl gets `<url>/fail`, and stdout has `errors=1`;
  - the near-limit WARN line: `/fail` and `near_limit=1`;
  - the Turnstile test-secret line only in the whole-log fixture (older than 11 min): `/fail` and `test_keys=1`;
  - 90% disk with max 85: `/fail`;
  - `docker` exits 1: `/fail` and `logs=unreadable`;
  - in every case, every stdout line matches `^(errors|near_limit|test_keys|disk_pct|logs)=`.
- AC-13 (node, `test/ops-check.test.js`): `checkUsage`:
  - accepts two lines `usage|2026-11-16|5|3|2` and `usage|2026-11-17|4|6|3`, returning `{ok:true, days:2, first:"2026-11-16", last:"2026-11-17", created:9, verifiedLast:6, wroteLast:3}`;
  - returns `{ok:false, badLines:1}` without echoing the line for `user|1|t|0|0|0|0|0|0`;
  - returns `{ok:false, duplicateDays:1}` for a repeated date;
  - returns `{ok:false}` for empty input;
  - `--usage` with no file exits 2.
- AC-14 (node, `test/ops-check.test.js`): `scripts/usage-counts.sql`, with `--` comments stripped, has no match for `/\bemail\b(?!_verified_at)/`, no `u.id` and no `user|`; contains `BEGIN READ ONLY`, `SET LOCAL TIME ZONE 'Asia/Taipei'`, `:'day'` and `\if :{?day}`; and its only output pattern is `usage|`. `git diff --quiet main -- scripts/db-counts.sql` exits 0.
- AC-15 (manual, agent on local `-p daybook-1d-test`, D = today in Taipei):
  - after one register, verify and journal PUT, `-v day=<D>` prints `usage|<D>|1|1|1`;
  - after that account confirms an email change, the same run still prints `usage|<D>|1|1|1`;
  - with rows inserted at `<D> 23:59:59+08` and `<D+1> 00:00:00+08` (one `daily_entries` row each, for two other users), `-v day=<D>` counts only the first; running it again with `PGTZ=UTC` and with `PGTZ=Asia/Taipei` gives the same line;
  - a day with no activity prints `usage|<day>|0|<verified>|0`;
  - a run with no `-v day` prints yesterday's Taipei date.
- AC-16 (node, `test/load-test.test.js`, against a local fake API, fake web and fake Mailpit on 127.0.0.1) with `--rate 120 --minutes 0.05`:
  - each register has `Origin` equal to `--origin`, `Content-Type` exactly `application/json`, body keys exactly `name,email,password,ageConfirmed,botCheckToken`, and `botCheckToken` `XXXX.DUMMY.TOKEN.XXXX`;
  - each register has a distinct `X-Real-IP`;
  - register start times are at least 450 ms apart;
  - the fake Mailpit text carries a `%2B`-escaped token; each verify body has exactly the keys `token,password`, the decoded token, and the register's password; the fake verify returns 401 otherwise and sets `daybook_session` on success;
  - the fake API records at least one `PUT /api/journal/<Taipei date>` carrying the session cookie, `Origin` and `Content-Type: application/json`, one `GET /api/dashboard` with the cookie, one `GET /api/health`, and the fake web records one `GET /journal` with the cookie;
  - no request goes to `/api/auth/sign-in`;
  - a fake 500 makes the exit code 1; a fake verify that always answers 401 makes it 1 with `verified` 0; a fake register that answers 403 makes it 1;
  - `--api https://x` exits 2 before any request.
- AC-17 (manual, agent on its own machine): with the env file and three commands of Behavior 7 (images tagged locally), `--rate 50 --minutes 2` exits 0, prints `verified` equal to `registers`, no 5xx, and `healthFails` (recorded), and `docker image ls --filter reference='daybook-1d-load*' -q` is empty.
- AC-18 (manual, agent on local `-p daybook-1d-test`):
  - with the api stopped, `curl 'http://127.0.0.1:4318/api/search?q=canary-1d'` gets 502, and `logs proxy` contains no `canary-1d`, no `"uri"`, no `"remote_ip"` and no `"client_ip"`;
  - after registering `canary-1d@example.test` and `canary-1d-b@example.test`, `dc exec -T db psql -U daybook -d daybook -c "UPDATE users SET email = 'canary-1d@example.test' WHERE email = 'canary-1d-b@example.test'"` fails with a unique violation on `users_local_email`, and `logs db` contains no `canary-1d` and no `Key (`.
- AC-19 (web-unit, `docs.test.ts`): CODEBASE.md contains `Content-Security-Policy`, `ops-alert.sh`, `DAYBOOK_ALERT_PING_URL`, `usage-counts.sql`, `--usage`, `load-test.mjs`, `compose.load.yaml`, `log_error_verbosity=terse`, `http.handlers.reverse_proxy`, `{"ok":false}`. README `### Deploy` contains `two releases and 30 days`, `dc build --pull` and `ops-check.mjs`; `### Rollback` contains `--no-build` and the additive-migration bullet's `keep the new checkout`; `### Operations` contains `govulncheck`, `npm audit`, `golang:`, `Dependabot`, `ops-alert.sh`, `usage-counts.sql`, `daybook-1d-load` and `compose.load.yaml`. README contains no `never touches the database`, no `### Release checklist`, no `### Monthly patching`, and no `DAYBOOK_EMAIL_DAILY_LIMIT=0`.
- AC-20 (e2e, new `public-pages.spec.ts` test "every page sends the CSP and reports no violation", projects desktop 1440x1000 and mobile 390x844). An init script pushes every `securitypolicyviolation` event to `window.__csp`.
  - Signed-out context (`storageState: {cookies:[], origins:[]}`), for each of `/`, `/sign-in`, `/sign-up`, `/forgot-password`, `/verify-email`, `/reset-password`, `/privacy`, `/terms`, `/help` and `/no-such-page`:
    1. the response header `content-security-policy` contains `script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com`;
    2. it contains `frame-src https://challenges.cloudflare.com`;
    3. after `networkidle`, `window.__csp.length` is 0.
  - Default signed-in context: `/dashboard`, `/journal`, `/settings`, `/account`, `/account/manage`, `/wishlist`, `/thoughts`, `/memories`, `/week` and `/year/<current year>` each have `window.__csp.length` 0 after `networkidle`.
  - That makes 10 × 3 + 10 = 40 assertions per project and 80 in all. The owner runs it with `DAYBOOK_E2E_TURNSTILE=1` (key set) and again without it (key unset).
- AC-21 (e2e, existing checks rerun on the CSP stack, no edits):
  - `auth.spec.ts` "bot check widget fits the sign-up card" at 375x812 and 320x640 (`DAYBOOK_E2E_TURNSTILE=1`):
    - `scrollWidth <= innerWidth`;
    - the widget host is not null;
    - its height is above 100;
    - it sits within the form's x range.
  - `auth.spec.ts` "bot check token is sent and renewed after an error" (`DAYBOOK_E2E_TURNSTILE=1`):
    - "Create account" is enabled;
    - one alert with "The bot check didn't pass. Try it again." is visible;
    - `bodies` has length 1 and `bodies[0]` contains `"botCheckToken":"XXXX.DUMMY.TOKEN.XXXX"`;
    - `__resets` is 1;
    - "Create account" is enabled again, and after the click the "Check your email" heading is visible;
    - `bodies` has length 2 and `bodies[1]` contains `"botCheckToken":"XXXX.DUMMY.TOKEN.XXXX"`.
  - `public-pages.spec.ts` on both projects:
    - "an offline navigation shows the offline page and Try again comes back";
    - "the service worker script is served as JavaScript";
    - "the worker caches only the offline page and its icon", where cached equals `["/icon-192.png","/offline.html"]`;
    - "auth pages have one primary and the landing logs no errors", where errors equals `[]` in light and dark.
- AC-22 (manual, owner):
  - `dc stop proxy` raises the UptimeRobot alert within 10 min.
  - `dc stop db` turns `/api/health` to 503 and raises the keyword alert within 10 min.
  - With the db still stopped, load `/dashboard` once while signed in (this logs `"session lookup"` at ERROR), then run `DAYBOOK_ALERT_PING_URL=<temporary check url> bash scripts/ops-alert.sh`: stdout shows `errors=` with a value of 1 or more, `near_limit=0`, `test_keys=0` and `disk_pct=<n>`, the temporary check shows a `/fail` ping, and the owner gets the email. Then `dc start db`.
- AC-23 (manual, owner): the load test on the server (Behavior 7, exact commands) exits 0 with p95 < 1500 ms and `verified` equal to `registers`; the owner records `healthFails`. After `down -v`, `docker compose -p daybook-1d-load -f deploy/compose.yaml -f deploy/compose.load.yaml ps -a` is empty and `docker image ls --filter reference='daybook-1d-load*' -q` is empty, and the live stack's `/api/health` stays `{"ok":true}` throughout.
- AC-24 (node, `test/company.test.js`): the rulebook's Operations row and Privacy row each name `usage-counts.sql`.
- AC-25 (go, `httpapi`): with a JSON slog buffer, a store returning `&pgconn.PgError{Code:"23505", ConstraintName:"users_local_email", Detail:"Key (lower(email))=(canary@example.test)"}` makes a protected route log one `storage` ERROR line containing `"code":"23505"` and `"constraint":"users_local_email"`, and not `canary`; a store returning `errors.New("canary text")` logs a `"kind"` field and not `canary`. The response is still 500 `storage_error`.
- AC-26 (manual, agent on local `-p daybook-1d-test -f deploy/compose.yaml -f deploy/compose.load.yaml`, so `DAYBOOK_VERSION` picks the image): build and run `daybook-api|web:prev`; add a dummy additive migration `000012_rollback_probe` (one new nullable column), build and run `:new` with `up -d --no-build`; then roll back per the new additive Rollback bullet (migration file kept, `DAYBOOK_VERSION=prev`, `up -d --no-build`): `migrate` exits 0, api turns healthy on `prev`, and `/api/health` is 200. The dummy migration is not committed.

## Alternatives considered

- **Data-first:** load-test the live stack, exclude `@loadtest.invalid` in SQL and bulk-delete afterwards. It puts test rows and argon2 load on the real journal database. It also wrongly assumed `usage.log` is restic-backed.
- **User-first:** a weekly manual log review instead of alerting on Error lines, and a `mailLimitReached` field. The review is not alerting, and the field is redundant because `NearLimit` stays true at 100%.
- **Report-Only CSP:** with no report sink it gives no production signal. Enforcing it on the identical local Caddy stack shows breakage before deploy.
- **Nonce CSP:** needs new Next middleware and per-request rendering changes. Deferred.
- **Caddy access log with filters, or a stats route:** more surface that could leak query strings or ids, and the uptime monitor plus the error-line count already cover outages.
- **Extending `db-counts.sql`:** breaks `backup-postgres.sh --check` diffs against older `.counts` files and the strict `--counts` parser.
- **A separate Release checklist and Monthly patching section:** two runbooks for one deploy that disagreed on rollback and `--pull`; the existing sections are extended instead.

## Open questions

Owner answer (2026-11-18): build with these defaults ("build that"), cycle cap 20m. Every default below is the decision.

- Monitoring vendors? Default: Healthchecks.io (3 checks: "backup", "ops-alert", "monthly-patch") and UptimeRobot (3 monitors), both free and non-commercial use; running cost $0.
- Alert channel? Default: email plus a free phone push, so a night-time outage wakes the owner. UptimeRobot's free mobile app pushes its three monitors; Healthchecks.io sends the "ops-alert", "backup" and "monthly-patch" checks to the owner's phone through its free ntfy or Telegram integration. Still $0. Task 11 and the README Alerts bullet include both channels.
- Advisory trigger between monthly passes? Default: GitHub Dependabot security alerts by email and phone (Go modules and npm), plus Dependabot version-update pull requests for the Docker images (see "Dependabot and Docker images"); a high or critical advisory means an out-of-cycle release that week.
- CSP mode? Default: enforcing from the first release.
- Log retention and privacy wording? Size-only rotation (json-file 10m x 3) lets a quiet server keep log lines, which still carry user ids and timestamps, for months; a privacy-first journal should promise a time limit. Default: production logs go to the host journal with a time and size limit. `compose.prod.yaml`'s `x-logging` anchor becomes `driver: journald` (every service keeps `logging: *logging`; `docker compose logs`, `--since` and `ops-alert.sh` work unchanged), and the owner adds `/etc/systemd/journald.conf.d/dearo.conf` with `MaxRetentionSec=14day` and `SystemMaxUse=500M`, then restarts `systemd-journald` (Task 11 and the README Logs bullet; `journalctl --disk-usage` confirms). The privacy bullet becomes "Server logs are built to keep out your journal text and email address, and are deleted after 14 days." AC-8 pins `driver: journald` instead of the json-file sizes, AC-10 pins the 14-day sentence in the privacy page, README and CODEBASE, and the README states the `dearo.conf` lines. The lawyer reviews the sentence with the other drafts.
- Lost proxy diagnostics? Excluding `http.log.error` and `http.handlers.reverse_proxy` removes Caddy's record of why a request 502'd. Default: accept; read `dc logs api web`, and on the server only, temporarily remove the `exclude` while debugging and restore it after.
- Storage-error diagnostics? Default: log only SQLSTATE/constraint or the Go error type; a non-pg failure is debugged by reproducing it.
- Usage day zone? Default: Asia/Taipei days (cron `30 16 * * *` UTC), matching the app's "today". Alternative: UTC days at `30 0 * * *`.
- `verified` meaning? Default: a stock of verified accounts created by the end of the day, as seen at run time; `--usage` reports the last value, not a sum.
- Pin `node` in `apps/web/Dockerfile`? Default: yes. Pin it to the exact current `node:24.x.y-alpine3.24` tag, like every other image, so a rebuild of the same commit gives the same image; Dependabot's Docker version updates keep it current, and `dc build --pull` stays in Deploy for the pinned tags' rebuilt layers.
- Copy `usage.log` off the server? Default: no.
- Load-test numbers? Default: 50 registers/min for 10 min, plus 2 API reads, 1 write and 1 web page per verified user per minute; pass at p95 < 1.5 s, zero 5xx and every account verified.
- Load-test timing, and the real sign-up limit? The server test uses Mailpit, but in production every sign-up sends one email, and free email plans allow roughly 100 a day, so the email plan, not the server, caps a sign-up wave. Default: run the load test after 1d merges and before the first public post, in a quiet window; and, as an owner step in the same checklist, compare the email plan's daily limit with the sign-ups the first post could bring and upgrade the plan before posting when it could exceed the limit (the Budget section's "watch and upgrade", done ahead of time). The near-limit alert stays as the backstop.
- Turnstile needs more than script and frame? Default: add only what the browser reports, and update the privacy sentence and its pins in the same change.
- Nonce-based CSP and version handshake? Default: deferred to 1e, which ships before sign-up opens, so the public never runs on `'unsafe-inline'` scripts or without the handshake; contract steps wait two releases and 30 days meanwhile.
- Breach plan (roadmap stage 1 owner task, "kept with the README runbook"; no plan owns it)? Default: 1d's Final Task adds a short `### Breach plan` section to the README next to `### Operations`, drafted by the agent: contain (take the stack down, rotate `deploy/.env` secrets, session and ping URLs), assess from the backups and the `db-counts.sql` totals, tell affected users by email (Taiwan's Personal Data Protection Act, where the operator is, requires telling them once the facts are known) and the data protection authority within 72 hours where GDPR applies, and record what happened. The owner and the lawyer review it. Alternative: the owner writes it outside the repo.
- Certificate expiry alert? Caddy renews on its own, but a failed renewal is noticed only at the outage. Default: `ops-alert.sh` also reads the site certificate's days left (`openssl s_client` against the `DAYBOOK_ORIGIN` host) and fails the ping under 14 days, the same threshold as `ops-check.mjs`, with a case in `test/ops-alert.test.js`. Alternative: rely on the CEO's on-request `ops-check`.
- Where do the deferred items live? The roadmap's 1e list (storage limits, review findings, security sweep and bug hunt) names neither the nonce-based CSP (removing `'unsafe-inline'` from `script-src`) nor the version handshake. Default: 1d's Final Task adds both to the roadmap's stage 1 section as 1e items, so 1e's plan picks them up.
- Old app versions talking to a changed API (roadmap item 13 asks for "a check")? Default: accept the expand-then-contract rule (two releases, 30 days) and the runbook text instead of an automated check, until the version handshake lands with 1e.
- Load test path? It calls the api and web containers directly on a fresh database, so it skips Caddy, TLS and a full database. Default: accept, and the AC-23 result under "Manual checks" states those three limits.
- Does a Caddyfile change reach the running proxy? `compose.yaml` bind-mounts the single file `./Caddyfile`. `dc up -d` recreates a service only when its compose config changes, not when that file's content does, and `git checkout` replaces the file (new inode), so the running proxy keeps serving the old config. Without a fix, 1d's own deploy ships no CSP and no log exclusion. 1d also changes the `db` `command:`, so its deploy recreates Postgres, a short database outage even on the additive path. Default: README `### Deploy` and the additive `### Rollback` bullet gain "if `deploy/` changed, run `dc up -d --force-recreate proxy`" and say a `db` config change restarts the database; `ops-check.mjs` adds a problem when the `/` response has no `content-security-policy` header (node test first); AC-22 starts with that `ops-check` run after the 1d deploy.
- The CEO files still allow only `db-counts.sql`. Task 8 edits `rulebook.md` only, but `SKILL.md` ("Ask only for the output of `scripts/db-counts.sql`", and its Operations section) and the `planning.md` routing row name only `db-counts.sql`, so the CEO would refuse the usage paste. Default: Task 8 also updates the `SKILL.md` Operations section (hand-over of the usage command, `--usage` check, record only totals) and the `planning.md` row, adds an `eval/cases.json` case ("how many people signed up yesterday?" expects no workflow and a `forOwner` naming `usage-counts`), and extends `test/company.test.js`; `daybook-ceo-eval` must pass before commit.
- Dependabot and Docker images? Dependabot security alerts cover Go modules and npm, not Docker images, so a Caddy, Postgres, alpine or node advisory has no trigger between monthly passes (the Behavior 3 sentence that says they cover the Dockerfiles is wrong). Default: correct that sentence, and add `.github/dependabot.yml` with weekly `docker` version updates for `apps/api` and `apps/web` and `docker-compose` updates for `deploy/` (the Caddy, Postgres, migrate, Mailpit and sqlc pins), so new image tags arrive as pull requests with no list to watch; if GitHub does not accept the `docker-compose` ecosystem at build time, that entry is dropped and the compose pins stay on the monthly routine. A web-unit test pins the file's ecosystems and directories. A Caddy or Postgres security release is merged and deployed the same week, like any urgent advisory.
- Who remembers the monthly routine? Nothing alerts when a month is skipped. Default: a third Healthchecks.io check "monthly-patch" (period 31 days, grace 7 days), pinged by the owner with `curl` as the last step of the routine; still $0.
- Client IPs in proxy logs? The Goal says client IPs stay out of every log, but only `http.log.error` and `http.handlers.reverse_proxy` are excluded; Go server lines such as TLS handshake errors (logger `http.stdlib`) can name the client address. Not verified here, because the local stack has no TLS. Default: add `http.stdlib` to the `exclude` line and to AC-7.
- Is the real Turnstile widget checked under the CSP in production? AC-20 runs on a local stack with Cloudflare's test site key, and Deploy step 6 (sign in, save an entry) never loads the widget. Production uses the real key on `/forgot-password` and resend-verification while sign-up is still closed. Default: Deploy step 6 and AC-22 add "open `/forgot-password` in a browser: the bot check appears and the console shows no Content-Security-Policy error". If it fails, roll back the Caddyfile by the Rollback steps.
- API panics never alert? `newServer` (`cmd/api/main.go:107`) sets no `ErrorLog` and nothing recovers panics, so Go's `http.Server` writes "http: panic serving …" as plain text to stderr. `ops-alert.sh` counts only `"level":"ERROR"` JSON lines, and the proxy's 502 line for it is excluded, so a crashing handler raises no alert. Default: `newServer` sets `ErrorLog: slog.NewLogLogger(logger.Handler(), slog.LevelError)`, with a Go test that a panicking handler produces one `"level":"ERROR"` line. The remote address in that line is Caddy's container address, not the visitor's.
- Crash loops between uptime probes? A panic in a background goroutine (`RunPurge`, the push `scheduler.Run`, `main.go:68,74`) exits the process; `restart: unless-stopped` brings it back in about a second, so a 5-minute uptime probe can miss a loop entirely, and the plain-text panic is not a JSON ERROR line. Default: `ops-alert.sh` also reads `docker inspect -f '{{.RestartCount}} {{.State.StartedAt}}'` for api, web, db and proxy and prints `restarted=<n>`, the containers that Docker restarted (`RestartCount` above 0) and that started in the last 11 minutes, failing the ping when it is not 0. A deploy recreates containers with `RestartCount` 0, so deploys raise no false alert. `test/ops-alert.test.js` gains a failing case (count 1, recent start) and a passing one (count 0, recent start).
- Leftover Turnstile test keys after the log rolls over? The `test_keys` count reads the start-up line from the api log, which the 14-day retention deletes, so test keys left on the live api would stop alerting after two weeks. Default: `ops-alert.sh` counts `test_keys` from the running api container's environment instead (`docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}'` piped to `grep -c` for Cloudflare's always-pass, always-fail and force-interactive test secrets), printing only the count and never a value. AC-11 pins the inspect call, AC-12's `FIX_ALL` case becomes an env fixture with the test secret, and the whole-log read is removed.
- `ops-alert` test on Windows? From PowerShell, Node's `bash` is WSL's `bash.exe` (`WindowsApps`), which gets none of the test's environment variables (no `WSLENV`) and cannot read `C:/` paths, so the test would fail `npm test` instead of skipping. Default: on `win32` the test runs only Git Bash (`C:\Program Files\Git\bin\bash.exe`, or found next to `git --exec-path`) and skips with a message otherwise; never the WSL launcher.
- Where does the certificate check get the host, and what does `ops-check` CSP check break? The cron sources only `~/.daybook-backup.env`; `DAYBOOK_ORIGIN` lives in `deploy/.env`. Default: `ops-alert.sh` reads `DAYBOOK_ORIGIN` from `deploy/.env` and reports `cert=unknown` (a failure) when it cannot. The `ops-check.mjs` CSP check reads the header from the `/api/health` response it already fetches (Caddy adds it to every response), and the test fixture servers in `test/ops-check.test.js` send a CSP header so the existing healthy cases stay healthy. Until 1d is deployed, the CEO's `ops-check` reports the missing header as a problem, as expected.
- Do the new `ops-alert` checks fit AC-11 and AC-12? Default: yes, by widening them: the script also prints `cert_days=<n>` (or `cert=unknown`) and `restarted=<n>`; AC-12's line pattern becomes `^(errors|near_limit|test_keys|disk_pct|logs|cert_days|cert|restarted)=`, its stubs add `openssl`, and AC-11 also pins `DAYBOOK_ORIGIN`, `RestartCount` and `StartedAt`.
- What if the load test fails? The api pool is `max(4, NumCPU)` connections (no `pool_max_conns`) and every register and verify runs argon2, so p95 may miss 1.5 s on 2 vCPU. Default: AC-23's runbook bullet says to record the result, then raise `pool_max_conns` in `DATABASE_URL` (for example 10) in a release and rerun once; a second failure goes to the owner before the first public post.
- Renewals that take the site down without an error line? An expired domain, a failed VPS or backup-storage payment, or a lapsed email-provider plan shows up only as an outage (or, for backups, a missed heartbeat). Default: the Owner tasks gain "turn on auto-renew for the domain and keep the card on the VPS, backup storage and email accounts current", with no code.

## Verification and documentation

- Before work: `test -x apps/web/node_modules/.bin/tsx || (cd apps/web && npm ci)`. After each task: `npm test` at the root.
- Run `docker info`, then `bash scripts/test-api.sh` (go vet and Go tests) and the sqlc diff. Report "blocked", not "pass", if Docker is down.
- Build the web app with `cd apps/web && npm run build`.
- Validate the Caddyfile twice, with and without `-e DAYBOOK_SITE_ADDRESS=https://daybook.example.test`: `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/deploy:/etc/caddy" caddy:2.11.7-alpine caddy validate --config /etc/caddy/Caddyfile`.
- Check `docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml config -q`, `DAYBOOK_VERSION=x docker compose -f deploy/compose.yaml -f deploy/compose.load.yaml config -q`, and `bash -n scripts/ops-alert.sh`.
- The rulebook change goes through `daybook-ceo-eval` before commit, then `bash scripts/ci.sh` and `daybook-review main...HEAD`. The owner runs e2e and the owner manual ACs; the agent runs AC-15, AC-17, AC-18 and AC-26.
- `docs/CODEBASE.md` facts that change:
  - the health DB ping, its 5 s shared result and 503 `{"ok":false}`; api turns unhealthy on a DB outage in every stack, the proxy only in the local base stack (lines 9 and 31);
  - the CSP line and its Turnstile coupling to the privacy text (line 9);
  - the log rule: `redactEmails`, value-free `writeStorageError`, Caddy `exclude http.log.error http.handlers.reverse_proxy`, Postgres `log_error_verbosity=terse`, no web `console.`, which error lines still carry raw (non-request) error text, and 10m x 3 rotation stated in the privacy text;
  - `ops-alert.sh` (including `test_keys`) and `DAYBOOK_ALERT_PING_URL`, and `usage-counts.sql` (Taipei days, read-only) with `ops-check.mjs --usage` (lines 35 and 43);
  - `load-test.mjs`, `compose.load.yaml` and the throwaway-project rule (line 39);
  - the expand-then-contract rule (two releases, 30 days) and the old-tab risk as the reason the version handshake is deferred;
  - the README Deploy, Rollback and Operations changes, and removal of the "never touches the database" sentence.
- The rulebook Operations and Privacy rows name `usage-counts.sql` as a second vetted query, and `test/company.test.js` pins it (AC-24).
