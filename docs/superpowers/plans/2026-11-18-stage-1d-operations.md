# Stage 1d: Operations (Monitoring, CSP, Private Logs, Release Runbook, Usage Numbers, Load Test) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make an outage, a dead database, a mail cap, a full disk or leftover test keys raise an email alert; send an enforcing Content-Security-Policy on every page; keep email addresses, entry text and client IPs out of every log; extend the README runbook for releases, rollbacks and patching; count daily usage in Taipei days; and load-test a sign-up wave on a throwaway project, without touching data, routes (other than the health status) or the backup format.

**Architecture:** No migration, no sqlc query, no new route. Go changes in three places: `auth.redactEmails` applied at the four auth log sites (`mailUnavailable`, `internalError`, resend and forgot), a value-free `httpapi.writeStorageError`, and `httpapi.Options.DBPing` (wired to `pool.Ping` in `cmd/api/main.go`) behind a 5 s shared, mutex-guarded result in `GET /api/health`. Everything else is configuration and scripts: the Caddyfile gains a global `log default { exclude … }` block and a CSP header, `compose.yaml` runs Postgres with terse error logging, new `deploy/compose.load.yaml` runs a second project from already-built images, and three new scripts (`scripts/ops-alert.sh`, `scripts/usage-counts.sql`, `scripts/load-test.mjs`) plus `ops-check.mjs --usage`. One privacy bullet, the rulebook rows and README/CODEBASE text complete it.

**Tech Stack:** Go 1.27 API (`net/http`, `log/slog`, pgx v5 `pgconn`), Next.js 16 web app (`tsx --test`, `renderToStaticMarkup`), Node 24 scripts (`node:test`, built-in `fetch`), Bash (cron script), PostgreSQL 18 `psql` script, Caddy 2.11, Docker Compose, Playwright e2e (owner-run).

**Spec:** `docs/superpowers/specs/2026-11-18-stage-1d-operations-design.md`

## Where this plan sits

1a, 1b and 1c are merged. This plan (1d) covers operations:
- monitoring and API error alerting (item 6), including the 1b hand-over: `email daily limit reached` (Error), `email sending near daily limit` (Warn) and `mailNearLimit`;
- the Content-Security-Policy header in `deploy/Caddyfile` (item 11), allowing `https://challenges.cloudflare.com` in `script-src` and `frame-src` (1b/1c hand-over);
- logs without private data (item 12);
- the release runbook (item 13) with the monthly security patching routine (item 17);
- private usage numbers (first half of item 16; the feedback link shipped in 1c);
- the load test (item 14), using 1b's bot-check test mode.

**Not in 1d** (later plans):
- **1e:** per-user storage limits, the open review findings, and the pre-launch security sweep and bug hunt.
- **Deferred to 1e or later:** a nonce-based CSP, a CSP report endpoint, and a "new version available" banner or API version handshake (see Open questions).
- Opening sign-up: it stays closed until 1a-1e are done and the lawyer has reviewed the legal text.

## Global Constraints (from the spec and docs/CODEBASE.md)

- No migration (latest stays `000011`), no sqlc change, backup `schemaVersion` stays 4, `scripts/db-counts.sql` and the `.counts` handling are byte-for-byte unchanged (`git diff --quiet main -- scripts/db-counts.sql`). Tenant scoping untouched.
- The only contract change is `GET /api/health`: 503 `{"ok":false}` when the shared DB ping fails or exceeds 1 s; no error text, no log line. `HEAD /api/health` stays on the authenticated mux (401). Every other route, status and the `{"error":{"code","message"}}` envelope are unchanged.
- Log message strings and levels stay exactly as they are (`ops-alert.sh` greps them): `send verification`, `send reset`, `send email verification`, `storage`, `session lookup`, `"email sending near daily limit"`, `"email daily limit reached"`, `Turnstile test secret in use`. `auth/mail.go` is not edited.
- Internal `daybook` names stay (`DAYBOOK_*`, `daybook_session`, `daybook:*`, `daybook-static-v4`, project `daybook-self`). `public/sw.js` and `public/offline.html` are not edited.
- The CSP is enforcing, has no `upgrade-insecure-requests`, and names `https://challenges.cloudflare.com` only in `script-src` and `frame-src`, matching `privacy-text.tsx` "as a script and frame". Widening it means changing that sentence and its pins in the same change.
- Agents never touch the live stack, `daybook-self`, production data, SSH or real keys. Agent stack checks use `-p daybook-1d-test`; the load project is `-p daybook-1d-load`, only on the agent's own machine with no other Daybook stack running (the base file binds `127.0.0.1:4318` and `:8025`), and always ends with `down -v`.
- Go and sqlc run only in Docker: `PKG=./internal/<pkg>/... bash scripts/test-api.sh [-run …]` and `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff`. Probe `docker info` first; if Docker is unreachable report Go and sqlc as "blocked", not "pass".
- Before Task 1: `test -x apps/web/node_modules/.bin/tsx || (cd apps/web && npm ci)`. Every task ends with root `npm test` green.
- New root Node tests must be added to the `test` script list in the root `package.json`, or `npm test` never runs them.
- The rulebook edit (Task 8) goes through `daybook-ceo-eval` before it is committed.

## Review Focus

1. **Spec vs code: verify status.** Behavior 7 says verify answers 204; `routes.go:411` (`startSession` → `writeAccount(w, 200, …)`) answers **200** with the account JSON and the `daybook_session` cookie. The load test expects 200, and the AC-16 fake verify mirrors the real 200. Source is authoritative.
2. **psql prints command tags.** The cron line runs `psql -At` without `-q`, so `BEGIN`, `SET` and `COMMIT` would land in `usage.log` and `--usage` would reject them as bad lines. `usage-counts.sql` starts with `\set QUIET on` (Task 5).
3. **An existing test pins the leak.** `TestStoreErrorsAreHidden` (`handler_test.go:122-136`) asserts the raw error *is* logged; Task 2 flips it.
4. **Health ping with no `Now`.** `testHandler` and other tests build `Options` without `Now`; the ping path must fall back to `time.Now` so a future test that sets `DBPing` alone cannot nil-panic.
5. **Health ping holds the mutex while pinging.** That is what caps it at one ping per 5 s; the 1 s timeout bounds the wait for queued requests.

---

### Task 1: `redactEmails` at the four auth log sites

**Files:**
- Create: `apps/api/internal/auth/redact.go`, `apps/api/internal/auth/redact_test.go`
- Modify: `apps/api/internal/auth/routes.go` (`:350` resend, `:440` forgot, `:561` `mailUnavailable`, `:566` `internalError`)
- Test: `apps/api/internal/auth/integration_test.go` (new `TestMailErrorsAreRedacted`), `apps/api/internal/auth/mail_test.go` (unchanged, rerun)

**Covers:** AC-1, AC-2, AC-3, AC-5 (`TestDailyCount` part)
**Difficulty:** medium (Unicode regex; four log sites, one needs a DB)

- [x] Write the failing tests:
  - `redact_test.go` `TestRedactEmails` (table): `"550 5.1.1 <user@example.test>: rejected"` → `"550 5.1.1 <<email>>: rejected"`; `"a.b+c@x.io and d@e.example.test"` → `"<email> and <email>"`; `"to user@例え.テスト failed"` → `"to <email> failed"`; `"user@localhost down"` → `"<email> down"`; `"no address here"` unchanged.
  - `redact_test.go` `TestInternalErrorRedacts` (AC-3, no DB): `s := New(nil, "http://127.0.0.1:4318", nil, time.Now, slog.New(slog.NewJSONHandler(&logs, nil)), false, nil)`; call `s.internalError(httptest.NewRecorder(), httptest.NewRequest("POST", "/", nil), "create account", errors.New("dup user@example.test"))`; log contains `<email>` and not `user@example.test`.
  - `integration_test.go` `TestMailErrorsAreRedacted` (skips without `DAYBOOK_TEST_DATABASE_URL`, like `TestMailFailureIsClear`): reuse the `flakyMail` shape with a `failWith error` field set to `errors.New("550 5.1.1 <user@example.test>: rejected")`; logger `slog.New(slog.NewJSONHandler(&logs, nil))`. A helper `oneError(t, step)` reads `logs.String()` after the handler returns and asserts exactly one `"level":"ERROR"` line, that it contains `"msg":"<step>"` and `550`, and not `user@example.test`; then `logs.Reset()`. Sequence:
    1. register account A with mail failing → 503; `oneError("send verification")` (`routes.go:266`).
    2. resend-verification for A (still unverified) → 202; `oneError("send verification")` (`routes.go:350`).
    3. mail succeeds: register account B, verify it with the mailed token and password (200 + cookie); `logs.Reset()`; mail fails again.
    4. forgot-password for B → 202; `oneError("send reset")` (`routes.go:440`).
    5. `PUT /api/account/email` for B with its cookie → 503; `oneError("send email verification")` (`account.go:134`).
    Clean up both users in `t.Cleanup`.
- [x] Run them and see them fail: `PKG=./internal/auth/... bash scripts/test-api.sh -run 'TestRedactEmails|TestInternalErrorRedacts|TestMailErrorsAreRedacted'` (undefined `redactEmails`; then, once it compiles, the address appears in the log).
- [x] Implement:
  - `redact.go`: `var emailPattern = regexp.MustCompile(`[^\s<>"'@]+@[^\s<>"'@]+`)` and `func redactEmails(s string) string { return emailPattern.ReplaceAllString(s, "<email>") }`, with a one-line comment that any local@domain shape is redacted, dotless and non-ASCII domains included.
  - `routes.go`: the four sites log `"error", redactEmails(err.Error())`. Messages and levels unchanged. `mail.go` untouched; the other `s.logger` calls (bot check `:82`, purge `auth.go:103`, session lookup `auth.go:129`) stay raw, per the spec's accepted list.
- [x] Run them and see them pass; then `PKG=./internal/auth/... bash scripts/test-api.sh` (includes `TestDailyCount`, which must still find both 1b messages).

### Task 2: Health DB ping and value-free storage errors

**Files:**
- Modify: `apps/api/internal/httpapi/handler.go` (`Options`, health handler `:99-105`, `writeStorageError` `:114-117`), `apps/api/cmd/api/main.go` (`httpapi.Options{… DBPing: pool.Ping}`)
- Test: `apps/api/internal/httpapi/handler_test.go`

**Covers:** AC-4, AC-5 (`TestHeadDoesNotInheritGetRoutes` part), AC-25
**Difficulty:** medium (shared mutable state, timeout)

- [x] Write the failing tests in `handler_test.go`:
  - `TestHealthDatabasePing` (AC-4), with `now := time.Date(2026, 11, 18, 0, 0, 0, 0, time.UTC)`, `Now: func() time.Time { return now }`, a JSON logger on `&logs`, and a counting `DBPing`:
    - ping nil → 200 `{"ok":true}\n`; with `MailNearLimit: func() bool { return true }` → 200 `{"mailNearLimit":true,"ok":true}\n` (separate handler, so the cache does not carry over).
    - `DBPing` unset → 200 `{"ok":true}\n` (existing `TestPublicRoutes` also covers it).
    - ping returns `errors.New("db down")` → 503 `{"ok":false}\n`, body has no `db down`, `Cache-Control` is `no-store`, `logs.Len() == 0`.
    - ping `func(ctx context.Context) error { <-ctx.Done(); return ctx.Err() }` → 503 `{"ok":false}` and the request returns within 2 s (measure with `time.Since`).
    - caching: GET at `now`, set `now = now.Add(4*time.Second)`, GET → `calls == 1`; `now = start.Add(5*time.Second)`, GET → `calls == 2`.
  - `TestStoreErrorsAreHidden` (`:122`): switch to `slog.NewJSONHandler`; flip the assertion to `!strings.Contains(logs.String(), "database details")` and `strings.Contains(logs.String(), `"kind":"*errors.errorString"`)`.
  - `TestStorageErrorLogsCodeOnly` (AC-25): store `&fakeSettingsStore{err: &pgconn.PgError{Code: "23505", ConstraintName: "users_local_email", Detail: "Key (lower(email))=(canary@example.test)"}}`, GET `/api/settings` via `testAuth` → 500 body `{"error":{"code":"storage_error","message":"Unable to access local journal storage."}}\n`; exactly one `"level":"ERROR"` line with `"msg":"storage"`, `"code":"23505"`, `"constraint":"users_local_email"`, and no `canary`. Then `errors.New("canary text")` → a `"kind"` field and no `canary`.
- [x] Run them and see them fail: `PKG=./internal/httpapi/... bash scripts/test-api.sh -run 'TestHealthDatabasePing|TestStoreErrorsAreHidden|TestStorageErrorLogsCodeOnly'`.
- [x] Implement in `handler.go`:
  - `Options.DBPing func(context.Context) error` (nil means no DB check).
  - Health: locals `var healthMu sync.Mutex; var healthAt time.Time; var healthOK bool` and `now := options.Now; if now == nil { now = time.Now }` inside `New`. When `DBPing != nil`: lock; if `healthAt.IsZero() || now().Sub(healthAt) >= 5*time.Second`, run `DBPing` with `context.WithTimeout(context.Background(), time.Second)`, store `healthOK = err == nil` and `healthAt = now()`; read `ok`; unlock (one-line comment: the lock is held during the ping so a flood costs at most one pool connection per 5 s). If `!ok`, `writeJSON(response, http.StatusServiceUnavailable, map[string]bool{"ok": false})` and return, with no log. Otherwise today's body.
  - `writeStorageError`: `var pgErr *pgconn.PgError; if errors.As(err, &pgErr) { logger.ErrorContext(ctx, "storage", "code", pgErr.Code, "constraint", pgErr.ConstraintName) } else { logger.ErrorContext(ctx, "storage", "kind", fmt.Sprintf("%T", err)) }`. Response unchanged.
  - `main.go`: add `DBPing: pool.Ping` to the `httpapi.Options` literal.
- [x] Run them and see them pass; then `PKG=./internal/httpapi/... bash scripts/test-api.sh` (must keep `TestHeadDoesNotInheritGetRoutes`, `TestPublicRoutes`, `TestHealthMailNearLimit` green unchanged) and `PKG=./cmd/... bash scripts/test-api.sh` (vet/build of `main.go`).

### Task 3: CSP, Caddy log exclusion, terse Postgres logs, load overlay

**Files:**
- Modify: `deploy/Caddyfile`, `deploy/compose.yaml` (`db` service)
- Create: `deploy/compose.load.yaml`, `apps/web/test/operations.test.ts`

**Covers:** AC-6, AC-7, AC-8, AC-9
**Difficulty:** medium (CSP must not break any page; Caddy global block)

- [x] Write the failing tests in `apps/web/test/operations.test.ts` (readFileSync pattern of `docs.test.ts`; `const root = (p: string) => readFileSync(new URL(`../../../${p}`, import.meta.url), "utf8")`; the `block` helper in `docs.test.ts` is a closure over `compose.yaml` inside one test and cannot be imported, so define a file-level one here that takes the text: `const block = (text: string, name: string) => { const start = text.search(new RegExp(`^  ${name}:`, "m")); assert.ok(start >= 0, name); return text.slice(start).split(/\r?\n\r?\n/)[0]; };`, used as `block(root("deploy/compose.prod.yaml"), "db")` and `block(root("deploy/compose.yaml"), "db")`):
  - "AC-6 the Caddyfile sends the CSP": exactly one line matching `/Content-Security-Policy/`; its quoted value contains each of the 13 directives of Behavior 4 verbatim (`default-src 'self'`, `script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com`, `frame-src https://challenges.cloudflare.com`, `style-src 'self' 'unsafe-inline'`, `img-src 'self' data:`, `font-src 'self' data:`, `connect-src 'self'`, `worker-src 'self'`, `manifest-src 'self'`, `frame-ancestors 'none'`, `form-action 'self'`, `base-uri 'self'`, `object-src 'none'`); splitting the value on `;` and removing the `script-src` and `frame-src` parts leaves no `challenges.cloudflare.com`; no `upgrade-insecure-requests`. `apps/web/features/legal/privacy-text.tsx` contains `as a script and frame from challenges.cloudflare.com`.
  - "AC-7 Caddy drops proxy error logs": the text from `{$DAYBOOK_SITE_ADDRESS` to the end has no line matching `/^\s*log\b/`; the text before it is a global block with a line matching `/exclude .*http\.log\.error/` that also contains `http.handlers.reverse_proxy`.
  - "AC-8 log rotation, terse db logs and the load overlay": `compose.prod.yaml` contains `driver: json-file`, `max-size: 10m`, `max-file: "3"`; for each of `db, migrate, api, web, proxy, mailpit, sqlc` the service block contains `logging: *logging`; the `db` block of `compose.yaml` contains `log_error_verbosity=terse` and `log_min_error_statement=panic`; `compose.load.yaml` contains `daybook-api:${DAYBOOK_VERSION:?`, `daybook-web:${DAYBOOK_VERSION:?`, exactly two `pull_policy: never`, and no `build:` or `ports:`.
  - "AC-9 web code has no console calls": walk `apps/web/{app,components,features,lib}` (`readdirSync(…, { recursive: true })`, files only); none contains `console.`. This guard passes on today's code; break it locally (add a `console.log` to a lib file) to see it fail, then revert.
- [x] Run it and see it fail: `cd apps/web && npx tsx --test test/operations.test.ts`.
- [x] Implement:
  - `deploy/Caddyfile`: first lines `{\n\tlog default {\n\t\texclude http.log.error http.handlers.reverse_proxy\n\t}\n}` with a one-line comment (proxy errors carry the full URI, headers and client IP; read `dc logs api web` instead). Add the `Content-Security-Policy "…"` line from Behavior 4 to the existing `header` block, plus a one-line comment that Turnstile's hosts are pinned by the privacy text.
  - `deploy/compose.yaml` `db`: `command: ["postgres", "-c", "log_error_verbosity=terse", "-c", "log_min_error_statement=panic"]` (comment: drops DETAIL lines such as `Key (email)=(…)`).
  - `deploy/compose.load.yaml`: header comment naming the three commands of Behavior 7 and the throwaway-project rule; `services: api: { image: "daybook-api:${DAYBOOK_VERSION:?set DAYBOOK_VERSION in ~/daybook-load.env}", pull_policy: never }`, same for `web`. Nothing else.
  - Validate: `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/deploy:/etc/caddy" caddy:2.11.7-alpine caddy validate --config /etc/caddy/Caddyfile`, again with `-e DAYBOOK_SITE_ADDRESS=https://daybook.example.test`; `docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml config -q` (with a throwaway `--env-file` holding the required `:?` values if `deploy/.env` is absent); `DAYBOOK_VERSION=x docker compose -f deploy/compose.yaml -f deploy/compose.load.yaml config -q`.
- [x] Run it and see it pass; then root `npm test`.

### Task 4: `scripts/ops-alert.sh`

**Files:**
- Create: `scripts/ops-alert.sh`, `test/ops-alert.test.js`
- Modify: `package.json` (add `test/ops-alert.test.js` to the `node --test` list), `apps/web/test/operations.test.ts`

**Covers:** AC-11, AC-12
**Difficulty:** medium (shell script tested through PATH stubs on Windows and Linux)

- [x] Write the failing tests:
  - `operations.test.ts` "AC-11 the alert script greps the real log strings": `scripts/ops-alert.sh` contains `"level":"ERROR"`, `email sending near daily limit`, `Turnstile test secret in use`, `--since 11m`, `DAYBOOK_ALERT_PING_URL`; `apps/api/internal/auth/mail.go` contains `"email sending near daily limit"` and `"email daily limit reached"`; `apps/api/cmd/api/main.go` contains `Turnstile test secret in use`.
  - `test/ops-alert.test.js` (AC-12): skip every case with `t.skip('bash not found')` when `spawnSync('bash', ['--version']).error`. Per case, a `mkdtempSync` dir with `stubs/docker`, `stubs/df`, `stubs/curl` (bash scripts, written with `\n` endings):
    - `docker`: `case "$*" in *--since*) cat "$FIX_WINDOW";; *) cat "$FIX_ALL";; esac; exit "${DOCKER_EXIT:-0}"`;
    - `df`: prints `Filesystem 1024-blocks Used Available Capacity Mounted on` and `/dev/sda1 100 40 60 ${DISK}% /`;
    - `curl`: appends `$*` as one line to `$CURL_LOG`.
    Run `spawnSync('bash', ['-c', 'export PATH="$PWD/stubs:$PATH"; bash "$0"', scriptPath], { cwd: dir, env: { ...process.env, DAYBOOK_ALERT_PING_URL: 'https://hc.example.test/abc', FIX_WINDOW, FIX_ALL, DISK, CURL_LOG, DAYBOOK_BACKUP_MAX_DISK_PCT: '85' }, encoding: 'utf8' })`, with every path passed with forward slashes. Cases:
    - clean fixtures, `DISK=40`: `CURL_LOG` has one line whose last word is exactly `https://hc.example.test/abc`; stdout lines are `errors=0`, `near_limit=0`, `test_keys=0`, `disk_pct=40`;
    - one `{"level":"ERROR","msg":"storage",…}` line in the window: last word `…/abc/fail`, stdout has `errors=1`;
    - `{"level":"WARN","msg":"email sending near daily limit",…}` in the window: `/fail`, `near_limit=1`;
    - `{"level":"ERROR","msg":"Turnstile test secret in use: …"}` only in `FIX_ALL`: `/fail`, `test_keys=1`;
    - `DISK=90`: `/fail`;
    - `DOCKER_EXIT=1`: `/fail`, stdout has `logs=unreadable`;
    - every case: every stdout line matches `/^(errors|near_limit|test_keys|disk_pct|logs)=/`, and stdout never contains the fixture's `msg` text.
- [x] Run them and see them fail: `node --test test/ops-alert.test.js` and `cd apps/web && npx tsx --test test/operations.test.ts`.
- [x] Implement `scripts/ops-alert.sh` (`#!/usr/bin/env bash`, `set -u`, no `set -e` so a failed `grep -c` or `docker` is handled):
  - header comment: cron line from Behavior 3, prints counts only and never a log line.
  - `dc() { docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml "$@"; }`; `url=${DAYBOOK_ALERT_PING_URL:?set DAYBOOK_ALERT_PING_URL}`; `max=${DAYBOOK_BACKUP_MAX_DISK_PCT:-85}`.
  - `if window=$(dc logs --no-log-prefix --since 11m api 2>/dev/null) && all=$(dc logs --no-log-prefix api 2>/dev/null); then` count with `grep -cF` (`"level":"ERROR"` and `email sending near daily limit` in `$window`, `Turnstile test secret in use` in `$all`), echo the three counts, any non-zero sets `fail=1`; `else echo logs=unreadable; fail=1`.
  - `disk=$(df -P / | awk 'NR==2{sub("%","",$5); print $5}')`, echo `disk_pct=$disk`, `fail=1` when `"$disk" -gt "$max"` (the same comparison as `backup-postgres.sh:106`) or `disk` is empty.
  - `curl -fsS -m 10 --retry 3 "$url"` when `fail=0`, else `curl -fsS -m 10 --retry 3 "$url/fail"`, output to `/dev/null`.
  - `bash -n scripts/ops-alert.sh` passes.
- [x] Run them and see them pass; then root `npm test`.

### Task 5: `scripts/usage-counts.sql` and `ops-check.mjs --usage`

**Files:**
- Create: `scripts/usage-counts.sql`
- Modify: `scripts/ops-check.mjs` (export `checkUsage`, `--usage` CLI branch, header comment)
- Test: `test/ops-check.test.js`

**Covers:** AC-13, AC-14, AC-15 (agent, manual)
**Difficulty:** hard (Taipei calendar days, read-only superuser script)

- [x] Write the failing tests in `test/ops-check.test.js`:
  - "usage parses the documented format": `checkUsage('usage|2026-11-16|5|3|2\nusage|2026-11-17|4|6|3\n')` deep-equals `{ ok: true, days: 2, first: '2026-11-16', last: '2026-11-17', created: 9, verifiedLast: 6, wroteLast: 3 }`.
  - "usage rejects a stray line and never echoes it": `checkUsage('user|1|t|0|0|0|0|0|0')` deep-equals `{ ok: false, badLines: 1 }`; the CLI on a temp file holding it exits 1 and its stdout does not contain `user|1`.
  - "usage rejects duplicate days and empty input": two `usage|2026-11-16|…` lines → `{ ok: false, duplicateDays: 1 }`; `''` → `{ ok: false }`.
  - "bad usage exits 2": add `['--usage']` to the existing args loop (`:103`).
  - "usage-counts.sql prints only aggregates" (AC-14): read `scripts/usage-counts.sql`, strip `--` comments (`/--.*$/gm`); assert no match for `/\bemail\b(?!_verified_at)/`, no `u.id`, no `user|`; contains `BEGIN READ ONLY`, `SET LOCAL TIME ZONE 'Asia/Taipei'`, `:'day'`, `\if :{?day}`; every single-quoted string literal that starts a printed line starts with `usage|` (assert the file contains `'usage|'` and no other `'<word>|'` literal). `spawnSync('git', ['diff', '--quiet', 'main', '--', 'scripts/db-counts.sql']).status === 0`.
- [x] Run them and see them fail: `node --test test/ops-check.test.js`.
- [x] Implement:
  - `scripts/usage-counts.sql`:
    - header comment: read-only daily usage in Asia/Taipei days, prints `usage|<day>|<created>|<verified>|<wrote>` and no ids or emails, the cron line from Behavior 6, `-v day=YYYY-MM-DD` overrides the default of yesterday in Taipei, and the counting caveats (`created` = created or retried that day; `verified` = stock as seen at run time; backfilled `wrote` is a lower bound).
    - `\set QUIET on` (psql otherwise prints `BEGIN`/`SET`/`COMMIT` tags into `usage.log`), `\set ON_ERROR_STOP on`, `BEGIN READ ONLY;`, `SET LOCAL TIME ZONE 'Asia/Taipei';`.
    - `\if :{?day}` `\else` `SELECT (now()::date - 1)::text AS day \gset` `\endif` (with the zone set, `now()::date` is today in Taipei).
    - one `SELECT 'usage|' || :'day' || '|' || created || '|' || verified || '|' || wrote` over `WITH r AS (SELECT :'day'::date::timestamptz AS lo, (:'day'::date + 1)::timestamptz AS hi)`: `created` = `count(*) FROM users WHERE created_at >= lo AND created_at < hi`; `verified` = `count(*) FROM users WHERE email_verified_at IS NOT NULL AND created_at < hi`; `wrote` = `count(DISTINCT user_id)` over `SELECT user_id FROM daily_entries WHERE created_at in range UNION SELECT user_id FROM daily_entries WHERE updated_at in range UNION SELECT user_id FROM thoughts WHERE created_at in range`. Then `COMMIT;`.
  - `ops-check.mjs`: `const USAGE_LINE = /^usage\|(\d{4}-\d{2}-\d{2})\|(\d+)\|(\d+)\|(\d+)$/`; `export function checkUsage(text)` trims and drops blank lines; empty → `{ ok: false }`; any non-matching line → `{ ok: false, badLines }`; repeated dates → `{ ok: false, duplicateDays }`; else sort by date and return `{ ok: true, days, first, last, created: sum, verifiedLast, wroteLast }`. CLI: `--usage <file>` mirrors `--counts` (exit 2 without a file or on an unreadable file, print JSON, exit 1 when not ok). Update the header comment and usage line.
- [x] Run them and see them pass; then root `npm test`.
- [x] AC-15 (agent, local `-p daybook-1d-test`): build and start `docker compose -p daybook-1d-test -f deploy/compose.yaml up -d --build`; define `q() { cat scripts/usage-counts.sql | docker compose -p daybook-1d-test -f deploy/compose.yaml exec -T "$@" db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -v ON_ERROR_STOP=1 '"${DAYARG:-}"; }`, with `D=$(TZ=Asia/Taipei date +%F)`:
  - register one account through `http://127.0.0.1:4318` (Mailpit at `:8025` for the token), verify, `PUT /api/journal/$D`; `DAYARG="-v day=$D" q` prints `usage|$D|1|1|1`.
  - change that account's email and confirm it; the same run still prints `usage|$D|1|1|1`.
  - insert two other users (verified null) with one `daily_entries` row each at `'$D 23:59:59+08'` and `'<D+1> 00:00:00+08'` (`created_at` = `updated_at`); the run prints `wrote` 2, not 3; repeat with `q -e PGTZ=UTC` and `q -e PGTZ=Asia/Taipei`: same line.
  - `DAYARG="-v day=2020-01-01" q` prints `usage|2020-01-01|0|0|0`.
  - `q` with no `DAYARG` prints `usage|$(TZ=Asia/Taipei date -d yesterday +%F)|…`.
  - `docker compose -p daybook-1d-test -f deploy/compose.yaml down -v`. Record the results under "Manual checks".

### Task 6: `scripts/load-test.mjs`

**Files:**
- Create: `scripts/load-test.mjs`, `test/load-test.test.js`
- Modify: `package.json` (add `test/load-test.test.js` to the `node --test` list)

**Covers:** AC-16, AC-17 (agent, manual)
**Difficulty:** medium (timing, cookies, three fake servers)

- [x] Write the failing test `test/load-test.test.js` (AC-16). One `node:http` server on `127.0.0.1:0` per role, each recording `{ method, url, headers, body, at }`:
  - fake API: `POST /api/auth/register` → 202 (a variant answers 403); `POST /api/auth/verify` → 200 `{"id":"1",…}` with `Set-Cookie: daybook_session=s<n>; Path=/; HttpOnly` only when the body keys are exactly `token,password`, the token equals the decoded one issued for that email and the password equals that register's password, else 401 (a variant always 401); `PUT /api/journal/<date>` → 200 `{}` (a variant → 500); `GET /api/journal/<date>`, `GET /api/dashboard`, `GET /api/health` → 200.
  - fake Mailpit: `GET /api/v1/search?query=to:<email>` → `{"messages":[{"ID":"<email>"}]}` once the register arrived, else `{"messages":[]}`; `GET /api/v1/message/<ID>` → `{"Text":"Verify: http://x/verify-email#token=ab%2Bcd<n>"}` (so the decoded token is `ab+cd<n>`).
  - fake web: `GET /journal` → 200.
  - Run `node scripts/load-test.mjs --api <api> --web <web> --mailpit <mp> --origin http://127.0.0.1:4318 --rate 120 --minutes 0.05` with `spawn` (async, so the in-process servers answer). Assert:
    - each register: `origin` header equals `--origin`, `content-type` exactly `application/json`, `Object.keys(body)` exactly `name,email,password,ageConfirmed,botCheckToken`, `botCheckToken === 'XXXX.DUMMY.TOKEN.XXXX'`; `x-real-ip` values all distinct; consecutive register `at` values at least 450 ms apart;
    - each verify body has exactly `token,password`, the decoded `ab+cd<n>` token and that register's password;
    - at least one `PUT /api/journal/<Taipei date>` (`new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date())`) with `cookie` containing `daybook_session=`, `origin` and `content-type: application/json`; one `GET /api/dashboard` with the cookie; one `GET /api/health`; the fake web has one `GET /journal` with the cookie;
    - no request to `/api/auth/sign-in`;
    - exit 0, stdout JSON has keys `registers, verified, requests, statuses, healthFails, p50Ms, p95Ms` and `verified === registers`.
    - failure variants: journal PUT 500 → exit 1; verify always 401 → exit 1 and `verified` 0; register 403 → exit 1.
    - `--api https://x` → exit 2 and no fake server saw a request.
- [x] Run it and see it fail: `node --test test/load-test.test.js`.
- [x] Implement `scripts/load-test.mjs` (Node built-ins and global `fetch` only; header comment with the three commands of Behavior 7 and "never against production"):
  - Parse `--api --web --mailpit --origin --rate (50) --minutes (10) --p95-ms (1500)`; exit 2 with a usage line when `--api`, `--mailpit` or `--origin` is missing or `new URL(api).protocol === 'https:'`, before any request.
  - `run = Date.now().toString(36)`; user `i` starts at `i * 60000 / rate` ms while that is under `minutes * 60000`; `ip = 10.77.${Math.floor(i / 250)}.${i % 250 + 1}`; `password = randomBytes(15).toString('base64url')` (20 chars).
  - `timed(url, init, expected)` wraps `fetch`, records the duration and `statuses[status]++`, and counts a miss when the status is not in `expected`. Mutating requests send exactly `{ 'Content-Type': 'application/json', Origin: origin }`; every API request sends `X-Real-IP`.
  - Per user: register (expect 202) → poll Mailpit search every 250 ms for up to 30 s, then the message, `decodeURIComponent(/#token=([^\s]+)/.exec(Text)[1])` → verify (expect **200**, see Review Focus 1), keep `daybook_session` from `res.headers.getSetCookie()` and send it as `Cookie` → right away and then every 60 s until the deadline: `PUT /api/journal/<Taipei today>` `{"content":"load <i> <n>"}` (200/204), `GET /api/journal/<today>`, `GET /api/dashboard`, and `GET <web>/journal` when `--web` is set (200).
  - Every 10 s from the start until the deadline: `GET <api>/api/health`; non-200 → `healthFails++` (health is not part of the latencies).
  - Wait for all users, print `JSON.stringify({ registers, verified, requests, statuses, healthFails, p50Ms, p95Ms })` (percentiles over every API and web request, nearest-rank), and set `process.exitCode = 1` on any 5xx, any unexpected status, `verified < registers`, or `p95Ms > p95`.
- [x] Run it and see it pass; then root `npm test`.
- [x] AC-17 (agent, own machine, no other Daybook stack running): `v=load$(date +%s)`; `docker build -t daybook-api:$v apps/api` and `docker build -t daybook-web:$v apps/web`; write `~/daybook-load.env` with `DAYBOOK_VERSION=$v` and the Cloudflare test pair from `deploy/.env.example` (and nothing else); run the three commands of Behavior 7 with `--rate 50 --minutes 2`. Expect exit 0, `verified === registers`, no 5xx key in `statuses`; record `healthFails`. After `down -v`: `docker image ls --filter reference='daybook-1d-load*' -q` is empty. Then `docker image rm daybook-api:$v daybook-web:$v` and delete `~/daybook-load.env`. Record the JSON under "Manual checks".

### Task 7: Privacy text states the log rule

**Files:**
- Modify: `apps/web/features/legal/privacy-text.tsx` ("Who else sees it" list, new last `<li>`), `README.md` (`### Operations` "Logs" bullet), `docs/CODEBASE.md` (log rule sentence; full log paragraph lands in the Final Task)
- Test: `apps/web/test/legal.test.ts`, `apps/web/test/landing.test.ts` (`LEGAL_COPY`)

**Covers:** AC-10
**Difficulty:** easy

- [x] Write the failing tests:
  - `legal.test.ts` "privacy states the log rule and its size comes from compose": `render(PrivacyText, {})` contains `Server logs are built to keep out your journal text and email address.`; parse `max-size: (\d+)m` and `max-file: "(\d+)"` from `deploy/compose.prod.yaml` and assert the page contains `about ${size * files} MB`; `docs/CODEBASE.md` and `README.md` each contain the first sentence.
  - `landing.test.ts` `LEGAL_COPY`: add `"Server logs are built to keep out your journal text and email address. Each part of the service keeps at most about 30 MB of logs and overwrites the oldest lines."` (the "public copy comes only from the Copy claims table" test then fails until the text exists).
- [x] Run them and see them fail: `cd apps/web && npx tsx --test test/legal.test.ts test/landing.test.ts`.
- [x] Implement: one `<li>` with exactly that text as the last item of the "Who else sees it" `<ul>` (it is a plain string, no apostrophes, no `{}`); the same first sentence in the README `### Operations` "Logs" bullet and in the CODEBASE log-rule sentence.
- [x] Run them and see them pass; then `cd apps/web && npm test`.

### Task 8: Rulebook names `usage-counts.sql`

**Files:**
- Modify: `.claude/skills/daybook-company/rulebook.md` (Operations row, Privacy "vetted query" bullet)
- Test: `test/company.test.js`

**Covers:** AC-24
**Difficulty:** easy

- [x] Write the failing test: extend "rulebook gives Security read-only Explore agents and Operations the outside-in script and the paste-back" (`:179`) with `assert.match(row('Operations'), /usage-counts\.sql/)`, and add "privacy names usage-counts.sql as a vetted query": the `## Privacy` section of the rulebook matches `/usage-counts\.sql/`.
- [x] Run it and see it fail: `node --test test/company.test.js`.
- [x] Implement: Operations row: "…the CEO hands over the `scripts/db-counts.sql` or `scripts/usage-counts.sql` command, and the pasted output is checked in code by `ops-check.mjs --counts` or `--usage`". Privacy bullet: "The vetted queries are `scripts/db-counts.sql` (ids and counts) and `scripts/usage-counts.sql` (daily aggregates, no ids)." Keep "Never ask for any other command's output, and never for logs."
- [ ] Run it and see it pass; then root `npm test`; then run `daybook-ceo-eval` (cases from `.claude/skills/daybook-company/eval/cases.json`) and keep its result green before committing this file.

### Task 9: E2E CSP test (owner runs)

**Files:**
- Modify: `apps/web/e2e/public-pages.spec.ts` (new test after "help answers the four questions")

**Covers:** AC-20, AC-21 (existing tests rerun unchanged on the CSP stack)
**Difficulty:** medium (signed-in and signed-out contexts, both projects)

- [x] Write the test "every page sends the CSP and reports no violation":
  - `const watch = () => { (window as any).__csp = []; document.addEventListener('securitypolicyviolation', (e) => (window as any).__csp.push(e.violatedDirective)); };`
  - Signed-out: `browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } })`, `addInitScript(watch)`; for each of `/`, `/sign-in`, `/sign-up`, `/forgot-password`, `/verify-email`, `/reset-password`, `/privacy`, `/terms`, `/help`, `/no-such-page`: `const res = await page.goto(path)`; `res.headers()['content-security-policy']` contains `script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com` and `frame-src https://challenges.cloudflare.com`; after `waitForLoadState('networkidle')`, `await page.evaluate(() => (window as any).__csp.length)` is 0 (assertion message names the path).
  - Signed-in: `browser.newContext({ baseURL, storageState: process.env.DAYBOOK_E2E_STORAGE_STATE })` (the pattern at `:123`), same init script; `/dashboard`, `/journal`, `/settings`, `/account`, `/account/manage`, `/wishlist`, `/thoughts`, `/memories`, `/week`, `/year/${new Date().getFullYear()}` each have `__csp.length` 0 after `networkidle`.
  - 40 assertions per project, both projects from `playwright.config.ts`.
- [x] Check it compiles: `cd apps/web && npx tsc --noEmit`.
- [x] No app change in this task. AC-21 needs no edits: the owner reruns the listed `auth.spec.ts` and `public-pages.spec.ts` tests on the CSP stack.
- [ ] Hand AC-20 and AC-21 to the owner: full e2e on a throwaway `-p daybook-1d-test` stack (rebuild web first), once with `DAYBOOK_E2E_TURNSTILE=1` and the Cloudflare test pair, once with the keys unset. `cd apps/web && npm test` stays green.

### Task 10: Agent stack checks: private logs and additive rollback

**Files:**
- None committed (the probe migration is deleted afterwards)

**Covers:** AC-18, AC-26
**Difficulty:** hard (migration on existing rows during rollback, log privacy on a real stack)

- [x] AC-18 on `-p daybook-1d-test` (`t() { docker compose -p daybook-1d-test -f deploy/compose.yaml "$@"; }`, `t up -d --build`):
  - `t stop api`; `curl -s -o /dev/null -w '%{http_code}' 'http://127.0.0.1:4318/api/search?q=canary-1d'` is `502`; `t logs proxy` contains no `canary-1d`, no `"uri"`, no `"remote_ip"`, no `"client_ip"`. `t start api`.
  - register `canary-1d@example.test` and `canary-1d-b@example.test`; `t exec -T db psql -U daybook -d daybook -c "UPDATE users SET email = 'canary-1d@example.test' WHERE email = 'canary-1d-b@example.test'"` fails with a unique violation on `users_local_email`; `t logs db` contains no `canary-1d` and no `Key (`.
  - `t down -v`. If either check fails, fix the Caddyfile/compose change from Task 3 (not the check).
- [x] AC-26 on `-p daybook-1d-test -f deploy/compose.yaml -f deploy/compose.load.yaml` (so `DAYBOOK_VERSION` picks the image; `l() { DAYBOOK_VERSION=$V docker compose -p daybook-1d-test -f deploy/compose.yaml -f deploy/compose.load.yaml "$@"; }`):
  1. `docker build -t daybook-api:prev apps/api && docker build -t daybook-web:prev apps/web`; `V=prev l up -d --no-build`; `/api/health` 200.
  2. Add `apps/api/db/migrations/000012_rollback_probe.up.sql` (`ALTER TABLE users ADD COLUMN rollback_probe text;`) and its down; `docker build -t daybook-api:new apps/api` and `daybook-web:new`; `V=new l up -d --no-build`; migrate exits 0, health 200.
  3. Roll back per the new additive bullet: keep the migration file, `V=prev l up -d --no-build`; `l ps -a migrate` shows exit 0, api is healthy on `daybook-api:prev`, `/api/health` is 200.
  4. `l down -v`; delete both probe files; `docker image rm daybook-api:prev daybook-web:prev daybook-api:new daybook-web:new`; `git status` shows no migration file.
- [x] Record both results under "Manual checks".

### Task 11: Owner server setup and checks (owner runs, after deploy)

**Files:** none in the repo. Server-side and third-party setup only; agents never touch the live stack, its keys or its database.

**Covers:** AC-22, AC-23 (manual, owner). No automated test: the checks need the real server, Healthchecks.io, UptimeRobot and real email. AC-11/AC-12 (Task 4) and AC-16/AC-17 (Task 6) already test the scripts these steps run.
**Difficulty:** easy (owner follows a checklist)

- [ ] Alert setup (Behavior 3 owner flow, in the README **Alerts** bullet from the Final Task):
  1. Healthchecks.io: create check "ops-alert" (period 10 min, grace 5 min); keep "backup" (1 day, grace 2 h).
  2. UptimeRobot, 5-minute intervals: keyword GET monitor on `https://<host>/api/health` with `"ok":true` must exist; keyword GET monitor on the same URL with `mailNearLimit` must not exist; HTTP monitor on `https://<host>/`. Not HEAD: `/api/health` answers HEAD with 401.
  3. Add `DAYBOOK_ALERT_PING_URL=<check url>` to `~/.daybook-backup.env`.
  4. `crontab -e`: add `*/10 * * * * cd ~/daybook && . ~/.daybook-backup.env && bash scripts/ops-alert.sh >/dev/null 2>&1`.
  5. Turn on GitHub Dependabot security alerts (email).
- [ ] AC-22: on the server, `dc stop proxy`, wait for the UptimeRobot alert (≤ 10 min), `dc start proxy`; `dc stop db`, confirm `curl -s https://<host>/api/health` is `{"ok":false}` with 503 and the keyword alert fires; with db still stopped, load `/dashboard` once signed in, then `DAYBOOK_ALERT_PING_URL=<temporary check url> bash scripts/ops-alert.sh` prints `errors=` ≥ 1, `near_limit=0`, `test_keys=0`, `disk_pct=<n>`, the temporary check shows `/fail` and the email arrives; `dc start db`; delete the temporary check.
- [ ] AC-23: in a quiet window, write `~/daybook-load.env` (`DAYBOOK_VERSION=<deployed sha12>` plus the Cloudflare test pair from `deploy/.env.example`, nothing else), then run the three `daybook-1d-load` commands of Behavior 7 exactly (`up -d --no-build`, the `node:24-alpine` `load-test.mjs` run, `down -v`); while it runs, poll the live `/api/health` (stays `{"ok":true}`). Expect exit 0, p95 < 1500 ms, `verified` = `registers`; record `healthFails`. After `down -v`, `docker compose -p daybook-1d-load -f deploy/compose.yaml -f deploy/compose.load.yaml ps -a` and `docker image ls --filter reference='daybook-1d-load*' -q` are both empty.
- [ ] Record both results under "Manual checks".

### Final Task: verification and documentation

**Files:**
- Modify: `README.md` (`### Deploy`, `### Rollback`, `### Nightly backup`, `### Operations`, `### Rotation`), `docs/CODEBASE.md`, `apps/web/test/docs.test.ts`

**Covers:** AC-19 (and reruns every AC above); hands AC-22 and AC-23 to the owner through Task 11
**Difficulty:** medium

- [x] Write the failing tests in `docs.test.ts`:
  - CODEBASE key terms add `Content-Security-Policy`, `ops-alert.sh`, `DAYBOOK_ALERT_PING_URL`, `usage-counts.sql`, `--usage`, `load-test.mjs`, `compose.load.yaml`, `log_error_verbosity=terse`, `http.handlers.reverse_proxy`, `{"ok":false}`.
  - New "README runbook covers release, rollback and patching": slice each section from its `### ` heading to the next; `### Deploy` contains `two releases and 30 days`, `dc build --pull`, `ops-check.mjs`; `### Rollback` contains `--no-build` and `keep the new checkout`; `### Operations` contains `govulncheck`, `npm audit`, `golang:`, `Dependabot`, `ops-alert.sh`, `usage-counts.sql`, `daybook-1d-load`, `compose.load.yaml`. README contains none of `never touches the database`, `### Release checklist`, `### Monthly patching`, `DAYBOOK_EMAIL_DAILY_LIMIT=0`.
- [x] Run them and see them fail: `cd apps/web && npx tsx --test test/docs.test.ts`.
- [x] Implement the docs:
  - `README.md` `### Deploy`: insert new step 2 (expand-then-contract: the new API accepts the previous web build's requests; a contract step ships at least two releases and 30 days after its expand step) and renumber; step 4 both branches use `dc build --pull` (additive: `dc build --pull`, then `dc up -d`; non-additive: `dc build --pull`, `dc stop api web`, `dc up -d`); the health step becomes `node scripts/ops-check.mjs https://<host>`, sign in and save an entry (the POST catches a wrong `DAYBOOK_ORIGIN`), then watch the next ops-alert ping turn green; replace the downtime paragraph with "What visitors see" (502-504 for seconds, offline page, "Can't reach Dearo. Kept on this device, will retry"; old tabs get no code from the worker, an incompatible request shows "Not saved" and keeps the draft; Next may force a reload on a missing chunk, untested here, which is why contract steps wait; a restart resets in-memory rate limits and the mail count).
  - `### Rollback`: new **Additive migrations in the release** bullet with `keep the new checkout`, `git checkout <prev> -- deploy/Caddyfile deploy/compose.yaml deploy/compose.prod.yaml`, `DAYBOOK_VERSION=<prev>`, `dc up -d --no-build`, and `git checkout <sha> -- deploy/` before the next deploy. "No migration" and "down N" keep their text.
  - `### Nightly backup`: delete "Because `/api/health` never touches the database, the daily ping is also the check that the database is alive."
  - `### Operations`: an **Alerts** bullet (Healthchecks "ops-alert" 10 min/grace 5 min plus the existing backup check; three UptimeRobot monitors, both health ones keyword GET monitors because HEAD gets 401; `DAYBOOK_ALERT_PING_URL` in `~/.daybook-backup.env`; the `*/10` crontab line; Dependabot security alerts by email); the **Monthly** bullet becomes the five-step patching routine of Behavior 5 (restore drill; `go get -u ./... && go mod tidy` through the Docker Go image and `npm update` in both roots; bump `golang:`, runtime `alpine:`, `postgres:18.x`, `caddy`, `migrate`, `mailpit`, `sqlc` pins, `node:24-alpine` stays floating; `govulncheck@v1.1.4 ./...` through Docker and `npm audit --omit=dev` in `apps/web`; `bash scripts/ci.sh`, then Deploy) plus the urgent-advisory rule; a **Usage** bullet (the `30 16 * * *` crontab line, `-v day=` override, `node scripts/ops-check.mjs --usage <file>`, `usage.log` stays on the server); a **Load test** bullet (`~/daybook-load.env` contents, the three `daybook-1d-load` commands with `compose.load.yaml`, never the live stack, `down -v` and the two empty-listing checks).
  - `### Rotation`: ping URLs (`DAYBOOK_BACKUP_PING_URL`, `DAYBOOK_ALERT_PING_URL`) are secrets in `~/.daybook-backup.env`; rotate by regenerating the check URL in Healthchecks and editing that file.
  - `docs/CODEBASE.md`:
    - line 9: the global Caddy `log default { exclude http.log.error http.handlers.reverse_proxy }`, the `Content-Security-Policy` header and its Turnstile coupling to `privacy-text.tsx`, the `db` `log_error_verbosity=terse`/`log_min_error_statement=panic` command, and that the api turns unhealthy on a DB outage in every stack while the proxy does only in the local base stack.
    - line 31: health pings the database through `Options.DBPing` with a 1 s timeout and a 5 s shared result, 503 `{"ok":false}` with no detail or log.
    - a log-rule sentence: `redactEmails` at the four auth sites, `writeStorageError` logs only SQLSTATE/constraint or the Go type, no web `console.`, which error lines still carry raw non-request error text (purge, bot check, session lookup, push scheduler) and that a Postgres primary message can quote a value, and the 10m × 3 rotation stated in the privacy text.
    - lines 35/43: `ops-alert.sh` (`errors`, `near_limit`, `test_keys`, `disk_pct`, `logs=unreadable`) with `DAYBOOK_ALERT_PING_URL`; `usage-counts.sql` (Taipei days, read-only, `\set QUIET on`) with `ops-check.mjs --usage`; the rulebook's second vetted query.
    - line 39: root tests add `test/ops-alert.test.js` and `test/load-test.test.js`; `load-test.mjs`, `compose.load.yaml` and the throwaway `daybook-1d-load` project rule.
    - the expand-then-contract rule (two releases, 30 days) and the old-tab risk as the reason the version handshake and nonce CSP are deferred.
- [ ] Run them and see them pass, then verify everything:
  - root `npm test` (includes `apps/web` tests).
  - `docker info`, then `bash scripts/test-api.sh` (whole Go suite, vet included) and `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff` (expect no drift; no SQL query changed). Report "blocked" if Docker is down.
  - Caddy validate twice and the three `config -q`/`bash -n` checks from Task 3 and 4.
  - `cd apps/web && npm run build`, or `daybook-verify` with `{build: true}`; `bash scripts/ci.sh`.
  - `git diff --quiet main -- scripts/db-counts.sql apps/web/public/sw.js apps/web/public/offline.html apps/api/internal/auth/mail.go` exits 0; `ls apps/api/db/migrations | tail -1` is `000011_…`.
  - Then `daybook-review main...HEAD` with this plan and the spec.

## Manual checks

Record results here.

- AC-15 usage counts on `-p daybook-1d-test` (agent, Task 5). Result: pass (2026-11-18, D = 2026-11-18). Register, verify (200) and `PUT /api/journal/$D` (200) printed `usage|2026-11-18|1|1|1`. After the email change was confirmed (202, then 204) it still printed `usage|2026-11-18|1|1|1`. With the two inserted users it printed `usage|2026-11-18|3|1|2`, so wrote is 2 and not 3, and the line was identical under `-e PGTZ=UTC` and `-e PGTZ=Asia/Taipei`. `day=2026-11-19` printed `usage|2026-11-19|0|1|1`. `day=2020-01-01` printed `usage|2020-01-01|0|0|0`. With no DAYARG it printed `usage|2026-11-17|0|0|0`, which is yesterday in Taipei, under both PGTZ values. Every run printed only the `usage|` line, with no BEGIN/SET/COMMIT tags. `day=nope` stopped with a date error and exit 3. Caddy sends `Content-Security-Policy` on `/api/health`. Finished with `down -v`.
- AC-17 load test on the agent's machine (agent, Task 6): JSON and `healthFails`. Result: exit 0 on the second run, `{"registers":100,"verified":100,"requests":800,"statuses":{"200":700,"202":100},"healthFails":0,"p50Ms":4,"p95Ms":190}`, `--rate 50 --minutes 2`, no 5xx; after `down -v` the listing was empty and both images and the env file were removed. The first run exposed that `GET /api/dashboard` needs `?month=YYYY-MM` (400 without it), so the script sends it. The documented `down -v` command needs `--env-file ~/daybook-load.env` too (required `DAYBOOK_VERSION`); the compose.load.yaml header now says so, and the README Load test bullet and AC-23 text must do the same.
- AC-18 proxy and db logs carry no canary (agent, Task 10). Result: pass (2026-11-18). With api stopped, `/api/search?q=canary-1d` answered 502 and `t logs proxy` (13 lines, start-up only) had 0 hits each for `canary-1d`, `"uri"`, `"remote_ip"` and `"client_ip"`. Both canary accounts registered (202). The psql UPDATE failed with `duplicate key value violates unique constraint "users_local_email"` (exit 1; the DETAIL with the key went to the psql client only); `t logs db` holds that one ERROR line with 0 hits for `canary-1d` and `Key (`. No Task 3 fix needed. Finished with `down -v`.
- AC-26 additive rollback keeps the new checkout (agent, Task 10). Result: pass (2026-11-18). Step 1 `prev`: migrate exit 0, api `daybook-api:prev` healthy, health 200 `{"ok":true}`, schema 11. Step 2 with the `000012_rollback_probe` migration on `new`: migrate exit 0, api `daybook-api:new` healthy, health 200, schema 12, column present. Step 3 back to `prev` with the migration file kept: migrate exit 0, api `daybook-api:prev` healthy, health 200, schema stays 12 (not dirty), no ERROR lines in the api log. Step 4: `down -v`, both probe files deleted, the four images removed; `git status` shows no migration file and the latest is still `000011_…`.
- AC-20 and AC-21 e2e with and without Turnstile keys (agent, Task 9). Result: pass (2026-11-19) on a throwaway `-p daybook-1d-e2e` stack on port 4319, Mailpit on 18025, built from main. Without keys: 130 passed, 14 skipped (the 10 bot-check tests and 4 tests for one viewport only). The first run with the Cloudflare test pair and `DAYBOOK_E2E_TURNSTILE=1` failed 3 tests on both projects: "expired verification link offers a new one" expected an empty `botCheckToken`, and "stale cookie never redirects an auth page" and the CSP test timed out on `networkidle`, which never comes on the three widget pages because Turnstile's iframe keeps a `blob:` request open. No page reported a CSP violation. After the fix in `public-pages.spec.ts` (wait for the widget's token on those pages, expect the test token): 140 passed, 4 skipped; the CSP test passed in 17.7 s desktop and 17.4 s mobile. Finished with `down -v`, both images removed.
- AC-22 alerts (owner, Task 11, on the server after deploy): `dc stop proxy` raises the UptimeRobot alert within 10 min; `dc stop db` turns `/api/health` to 503 and raises the keyword alert; with db stopped, load `/dashboard` signed in, then `DAYBOOK_ALERT_PING_URL=<temporary check url> bash scripts/ops-alert.sh` prints `errors=` ≥ 1, `near_limit=0`, `test_keys=0`, `disk_pct=<n>`, the temporary check shows `/fail` and the email arrives; `dc start db`. Result: _pending_
- AC-23 load test on the server (owner, Task 11, Behavior 7 exact commands, quiet window): exit 0, p95 < 1500 ms, `verified` = `registers`, `healthFails` recorded; after `down -v`, `ps -a` and the image listing are empty, and the live `/api/health` stayed `{"ok":true}`. Result: _pending_

## Open questions (defaults are what this plan builds)

Owner answer (2026-11-18): build with these defaults ("build that"), cycle cap 20m. Every default below and in the spec is the decision.

- Verify answers 200, not 204 (Behavior 7, AC-16 "204 verify"): the load test and its fake follow the code (200 with the account JSON and cookie).
- Spec AC-24 says the rulebook's "Privacy row", but the rulebook has a `## Privacy` bullet section, not a table row: Task 8 edits and tests that section's vetted-query bullet.
- The privacy bullet goes last in the "Who else sees it" list, the only list the server logs fit; no new heading.
- `ops-alert.sh` fails the disk check when use is above `DAYBOOK_BACKUP_MAX_DISK_PCT` (`-gt`, matching `backup-postgres.sh`), so exactly 85% still pings green.
- `usage-counts.sql` sets `\set QUIET on` so the cron output holds only `usage|` lines; no change to the spec's cron line.
- All spec open questions keep their stated defaults (Healthchecks.io + UptimeRobot, enforcing CSP, accepted loss of proxy diagnostics, SQLSTATE-only storage logs, Taipei days, `verified` as a stock, `usage.log` stays on the server, 50/min for 10 min, deferred nonce CSP and version handshake). Where a later bullet below changes a default, the later bullet wins.
- Changed after the review of every default for Dearo (the spec's Open questions carry the same defaults); these override the task text above where they differ:
  - Alert channel: email plus a free phone push (UptimeRobot mobile app; Healthchecks.io through ntfy or Telegram for "ops-alert", "backup" and "monthly-patch"). Task 11 sets up both; the README Alerts bullet names both.
  - Log retention: `compose.prod.yaml`'s `x-logging` anchor becomes `driver: journald` (every service keeps `logging: *logging`); the owner adds `/etc/systemd/journald.conf.d/dearo.conf` with `MaxRetentionSec=14day` and `SystemMaxUse=500M` and restarts `systemd-journald` (Task 11, README Logs bullet). Task 7's privacy bullet becomes "Server logs are built to keep out your journal text and email address, and are deleted after 14 days." AC-8 (Task 3) pins `driver: journald` instead of the json-file sizes; AC-10 (Task 7) pins the 14-day sentence in the privacy page, `LEGAL_COPY`, README and CODEBASE instead of the MB arithmetic.
  - `node` pin: Task 3 also pins `apps/web/Dockerfile` to the exact current `node:24.x.y-alpine3.24` tag; the Final Task's patching routine drops "`node:24-alpine` stays floating".
  - Docker image updates: Task 3 adds `.github/dependabot.yml` (weekly `docker` updates for `apps/api` and `apps/web`, `docker-compose` updates for `deploy/`; drop the compose entry if GitHub rejects that ecosystem), with a failing pin in `apps/web/test/operations.test.ts` first. The README Alerts bullet says Dependabot security alerts cover Go and npm, and version-update pull requests cover the images.
  - `test_keys`: Task 4 counts Cloudflare's test secrets in the running api container's environment (`docker inspect` `.Config.Env` piped to `grep -c`, count only) instead of the start-up log line; the docker stub answers that `inspect` call from an env fixture, and the whole-log read is removed.
  - Email quota before the first public post: an owner step in Task 11 next to AC-23 compares the email plan's daily limit with the expected sign-ups and upgrades first when the post could exceed it.
  - Deferred CSP nonce and version handshake: 1e, before sign-up opens (not "or later"); the Final Task's roadmap edit says so.
  - Breach plan: the README section also names Taiwan's Personal Data Protection Act (tell affected users once the facts are known) next to the GDPR 72-hour rule.
- Added after the spec run (also in the spec's Open questions, defaults as there):
  - Breach plan: the Final Task adds a short `### Breach plan` README section next to `### Operations` (contain, assess, tell users and the data protection authority within 72 hours where GDPR applies, record), with a `docs.test.ts` pin on the heading and `72 hours`; the owner and the lawyer review it.
  - Certificate expiry alert: Task 4's `ops-alert.sh` also reads the site certificate's days left (`openssl s_client` against the `DAYBOOK_ORIGIN` host) and fails the ping under 14 days, with a failing case written first in `test/ops-alert.test.js`.
  - Deferred items: the Final Task adds the nonce-based CSP (removing `'unsafe-inline'` from `script-src`) and the version handshake to the roadmap's stage 1 section as 1e items.
  - Old app versions: accept the expand-then-contract rule and runbook text instead of an automated check until the handshake lands with 1e.
  - Load test path: accept that it skips Caddy, TLS and a full database; the AC-23 result under "Manual checks" states those three limits.
- Added after a second check against the code (also in the spec's Open questions, defaults as there):
  - Caddyfile changes do not reach the running proxy: it is a single-file bind mount, `dc up -d` does not recreate it, and `git checkout` replaces the file. Final Task: README `### Deploy` and the additive `### Rollback` bullet run `dc up -d --force-recreate proxy` when `deploy/` changed, and say a `db` config change (1d's `command:`) restarts Postgres. Task 5 also makes `ops-check.mjs` report a problem when `/` has no `content-security-policy` header, with a failing case first in `test/ops-check.test.js`. AC-22 starts with that `ops-check` run.
  - CEO files: Task 8 also updates the `SKILL.md` Operations section (usage command hand-over, `--usage` check, record totals only) and the `planning.md` routing row, adds an `eval/cases.json` usage case, and extends `test/company.test.js`; `daybook-ceo-eval` passes before commit.
  - Dependabot does not cover Docker images with security alerts: see the `.github/dependabot.yml` version updates above.
  - Monthly reminder: a third Healthchecks.io check "monthly-patch" (31 days, grace 7), pinged as the routine's last step; Task 11 creates it.
  - Proxy client IPs: Task 3 adds `http.stdlib` to the Caddy `exclude` line and AC-7 pins it.
- Added after a third check (also in the spec's Open questions, defaults as there):
  - Real Turnstile under the CSP: the Final Task's README `### Deploy` step 6 and Task 11's AC-22 add "open `/forgot-password` in a browser: the bot check appears and the console shows no Content-Security-Policy error"; on failure, roll back the Caddyfile.
  - Renewals: the Owner tasks below gain domain auto-renew and a current card on the VPS, backup storage and email accounts. No code.
- Added after a fourth check (also in the spec's Open questions, defaults as there):
  - API panics: Task 2 also sets `ErrorLog: slog.NewLogLogger(logger.Handler(), slog.LevelError)` in `newServer` (`cmd/api/main.go:107`), with a failing Go test first that a panicking handler writes one `"level":"ERROR"` line.
  - Crash loops: Task 4's `ops-alert.sh` also prints `restarted=<n>` (api, web, db and proxy that Docker restarted, `RestartCount` above 0, and that started in the last 11 minutes, from `docker inspect -f '{{.RestartCount}} {{.State.StartedAt}}'`) and fails the ping when it is not 0. A deploy recreates containers with `RestartCount` 0, so it raises no false alert. The docker stub answers `inspect`; a failing case (count 1, recent start) and a passing case (count 0, recent start) are written first.
  - Windows `bash`: Task 4's `test/ops-alert.test.js` uses Git Bash on `win32` (`C:\Program Files\Git\bin\bash.exe` or next to `git --exec-path`) and skips otherwise; it never runs WSL's `bash.exe`, which Node finds first from PowerShell.
  - Certificate check and `ops-check` CSP check: `ops-alert.sh` reads `DAYBOOK_ORIGIN` from `deploy/.env` (`cert=unknown` fails the ping); the `ops-check.mjs` CSP check uses the `/api/health` response it already fetches, and `test/ops-check.test.js` fixture servers send a CSP header so existing healthy cases stay healthy.
  - Consistency: with the certificate and restart checks, `ops-alert.sh` prints `cert_days=<n>` (or `cert=unknown`) and `restarted=<n>` as well, so AC-12's "every stdout line" pattern becomes `/^(errors|near_limit|test_keys|disk_pct|logs|cert_days|cert|restarted)=/`, the stubs add `openssl`, and AC-11 pins `DAYBOOK_ORIGIN` and `StartedAt` in the script.
  - Load-test failure path: the README Load test bullet says to record a failure, raise `pool_max_conns` in `DATABASE_URL` (for example 10) in a release and rerun once; a second failure goes to the owner before the first public post.

## Owner tasks

Agents never hold the SSH key, read production data or logs, or touch the live stack, so these stay with the owner:
- Answer or accept the Open questions above (the defaults are what this plan builds).
- Run the e2e CSP checks of Task 9 (AC-20, AC-21) on a throwaway stack, with and without the Turnstile test keys.
- After the 1d release is deployed, do the server and account setup of Task 11: the Healthchecks.io "ops-alert" check, the three UptimeRobot monitors, `DAYBOOK_ALERT_PING_URL`, the `ops-alert.sh` and `usage-counts.sql` crontab lines, and Dependabot security alerts. Then run AC-22 (alerts fire) and AC-23 (load test in a quiet window) and record the results under "Manual checks".
- Add the new Healthchecks.io and UptimeRobot accounts to the stage 1 account-security task (two-factor login, recovery codes, password manager).
- Turn on auto-renew for the domain, and keep the card on the VPS, backup storage and email accounts current (see Open questions).
- Have the lawyer review the new server-logs sentence in `/privacy` (Task 7, "deleted after 14 days") and the breach plan with the other legal drafts.
- Install the UptimeRobot app and connect Healthchecks.io to ntfy or Telegram, so alerts reach your phone as well as your email.
- On the server, add `/etc/systemd/journald.conf.d/dearo.conf` (`MaxRetentionSec=14day`, `SystemMaxUse=500M`) and restart `systemd-journald` before deploying 1d, so the privacy sentence is true from the first release.
- Before the first public post, compare the email plan's daily limit with the sign-ups the post could bring, and upgrade first if it could be exceeded.
- Paste only the output of `scripts/usage-counts.sql` (or `scripts/db-counts.sql`) when asking the CEO for usage numbers; it is checked by `ops-check.mjs --usage` / `--counts`.
