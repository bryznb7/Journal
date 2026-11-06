# Private Production Launch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Daybook ready to run on one Linux VPS behind a real HTTPS domain, with sign-up limited to invited addresses and a nightly off-server backup. Code tasks T1-T4 from the spec land here (Tasks 1-6). The owner's tasks O1-O7 and the manual go/no-go gates (AC-11, AC-13 to AC-24) are written into the README runbook and run by the owner (Task 7). They are never run by an agent.

**Architecture:**
- **Config.** `config.Load` parses `DAYBOOK_SIGNUP_ALLOWLIST` into `Config.SignupAllowlist []string`: lower-cased, trimmed, nil when unset or `""`, and a startup error for any bad entry.
- **Auth.** `auth.New` gains a final `allowlist []string` parameter, stored as a set. `register` refuses an unlisted email after input validation and before the `register:` limiter, Argon2 and the database. Refusals have their own `signup-closed:<ip>` bucket of 30 per 15 minutes.
- **Deploy.** `deploy/Caddyfile` takes its site address from `{$DAYBOOK_SITE_ADDRESS::8080}` and adds HSTS. `deploy/compose.yaml` pins the exact Caddy tag. The new `deploy/compose.prod.yaml` overlay adds restart policies, capped logs, ports 80/443, the caddy volumes, the admin healthcheck, versioned image tags, the `:?` guards, and mailpit behind the `dev-mail` profile.
- **Backups.** `scripts/db-counts.sql` (read-only counts, no emails). `scripts/backup-postgres.sh` takes the dump and the counts from one exported snapshot, then runs restic, retention, the disk check, the log and the heartbeat. It also has `--dump-only <dir>` and `--check <dump>`.
- **Docs.** The README gets a "Production server" runbook, the phase 6 report gets a superseded line, and `docs/CODEBASE.md` is updated.

**Tech Stack:** Go 1.27.1 with stdlib `net/mail` (Docker only, via `scripts/test-api.sh`), pgx v5. Docker Compose 2.24.4 or later (`!override`). Caddy 2 (pinned `2.x.y-alpine`), PostgreSQL 18.6, Bash with `set -eu`, `coproc` and an EXIT trap, restic, curl. node:test via `tsx` for the docs pins. No new Go module, npm package, migration or sqlc query.

**Spec:** `docs/superpowers/specs/2026-11-06-private-production-launch-design.md`

## Global Constraints (from the spec and docs/CODEBASE.md)

- Read `docs/CODEBASE.md` and the spec first. Source and tests win over docs.
- Work on a `feature/private-production-launch` branch off `main`. Commit each task once its tests are green. Never push.
- **Never touch the live `daybook-self` stack or its volume.** Script tests use `COMPOSE_PROJECT_NAME=daybook-backup-test` only, and tear it down with `down -v` for that project only. Never run `down -v` without that variable. Data migration (O7), the VPS, DNS, SMTP, restic and monitors are owner-only.
- **Never print full `docker compose ... config` output.** It holds every secret in the local `deploy/.env`. Pipe it only into the assertions below, or use `config -q`.
- Go and sqlc run only in Docker, from Git Bash at the repository root:
  - Run `docker info` first. If it fails, report Go, sqlc and the compose/caddy/script checks as **blocked**, not passed, and tell the user to start Docker Desktop (workflow lesson).
  - Go tests against a disposable PostgreSQL: `PKG=./internal/<pkg>/... bash scripts/test-api.sh [-run TestName]`.
  - sqlc drift (must print nothing, because no query changes): `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff`. Do not run `generate`; there is nothing to generate.
- Web unit tests: one file is `cd apps/web && npx tsx --test test/docs.test.ts`; everything is `npm test`.
- **No dependency, migration, schema or web change.** `git diff main --stat -- apps/api/go.mod apps/api/go.sum apps/web/package.json apps/api/db apps/web/app apps/web/features apps/web/components apps/web/lib` stays empty. Only `apps/web/test/docs.test.ts` changes under `apps/web`. The latest migration stays `000008`, and backup schema v4 is unchanged.
- **Gate order in `register` is fixed:** origin, then content type and JSON, then input validation, then the allowlist gate (its own limiter, then 403), then the `register:` limiter, Argon2, insert, 409, commit, token and mail. The gate never calls `hashPassword` or `s.db`.
- **Copy is verbatim from the spec:**
  - 403 `signup_closed`: "Daybook is invite-only right now. Ask the person who runs it to add your email, then try again."
  - 429 `rate_limited`: "Try again later."
  - Config error: `DAYBOOK_SIGNUP_ALLOWLIST must be a comma-separated list of email addresses`
- **Allowlist semantics.** Unset or `""` means open (dev, `scripts/test-api.sh` and e2e behave as today). A whitespace-only value, an empty entry, a display-name form, or an address over 254 characters is a startup error. Matching is exact after trimming and lower-casing. Only `register` reads the allowlist.
- Existing callers of `auth.New` pass `nil`. There are five: `cmd/api/main.go:58`, `auth_test.go:39,64,79` and `integration_test.go:35`. `main.go` passes `cfg.SignupAllowlist`.
- **Backup script rules.** Use `set -eu`, `umask 077`, and `export MSYS_NO_PATHCONV=1` so it runs under Git Bash. Any non-zero exit in normal mode appends `<date -u +%FT%TZ> FAILED <reason>` to `data/backups/backup.log`, pings `<url>/fail` when the URL is set, and exits 1. The `OK` line is the last line of a good run. Prune only `daybook-*.dump*`, only after restic succeeded. `--dump-only` and `--check` never write the log, never ping, and never prune.
- Keep the stack's base behaviour: `docker compose -f deploy/compose.yaml config` still shows the proxy on `127.0.0.1:4318:8080`, mailpit active and no `restart` key, and `start.cmd` still serves `http://127.0.0.1:4318`.

## Acceptance coverage

- Task 1: AC-1, AC-2, AC-3. Task 2: AC-4, AC-5, AC-6.
- Task 3: AC-9 (and AC-7 still holds after the pin). Task 4: AC-7, AC-8.
- Task 5: AC-10 (automated on Windows), and the script behaviour that AC-11 and AC-19 check on the VPS.
- Task 6: the README runbook test, which carries AC-11 and AC-13 to AC-24 as the owner's gate checklist.
- Task 7 (owner, manual): AC-11, AC-13 to AC-24.
- Final Task: AC-12, plus every command from the spec's Verification section.

---

### Task 1: Parse `DAYBOOK_SIGNUP_ALLOWLIST` in config

**Files:**
- Modify: `apps/api/internal/config/config.go` (add the `SignupAllowlist []string` field after `TrustProxy`, and parse it next to `DAYBOOK_TRUST_PROXY` at :95-101)
- Test: `apps/api/internal/config/config_test.go`

**Covers:** AC-1, AC-2, AC-3

**Difficulty:** medium

- [ ] Write the failing test `TestSignupAllowlistConfig`. Use the same `values` map and `get` closure as `TestTrustProxyConfig`. It asserts:
  - Unset, and `""`, both give `config.SignupAllowlist == nil` with no error (AC-1).
  - `" Ann@Example.com , bob@example.com "` gives `[]string{"ann@example.com", "bob@example.com"}` (`reflect.DeepEqual` or `slices.Equal`) (AC-2).
  - Each of `"ann@example.com,"`, `"Ann <ann@example.com>"`, `"nope"`, `"  "` and `strings.Repeat("a", 243) + "@example.com"` (255 characters) makes `Load` return an error whose `Error()` is exactly `DAYBOOK_SIGNUP_ALLOWLIST must be a comma-separated list of email addresses` (AC-3).
- [ ] Run it and see it fail: `PKG=./internal/config/... bash scripts/test-api.sh -run TestSignupAllowlistConfig` (build error: there is no `SignupAllowlist` field).
- [ ] Implement:
  - Read `raw := getenv("DAYBOOK_SIGNUP_ALLOWLIST")` without trimming the whole value first, so that `"  "` is not empty and becomes an error. When `raw != ""`, split on `,`. For each part, `v := strings.ToLower(strings.TrimSpace(part))`. Reject it when `v == ""`, `len(v) > 254`, `strings.ContainsAny(v, "\r\n")`, or `mail.ParseAddress(v)` fails or its `.Address != v`. This is the same rule as `auth.validEmail` (`routes.go:76-86`) and the `SMTP_FROM` check at :61-64. Return `errors.New("DAYBOOK_SIGNUP_ALLOWLIST must be a comma-separated list of email addresses")`.
  - Leave the slice nil when the variable is unset or `""`. Duplicates are kept; they are harmless.
- [ ] Run it and see it pass, then run the package: `PKG=./internal/config/... bash scripts/test-api.sh`.

### Task 2: Invite gate in `POST /api/auth/register`

**Files:**
- Modify: `apps/api/internal/auth/auth.go` (add `signupClosedIPMax = 30` to the const block at :25-34; add the `allowlist map[string]struct{}` field; `New` gains `allowlist []string` as its last parameter)
- Modify: `apps/api/internal/auth/routes.go` (`register`, :165-173)
- Modify: `apps/api/cmd/api/main.go:58` (pass `cfg.SignupAllowlist`)
- Test: `apps/api/internal/auth/auth_test.go` (callers at :39, :64, :79 pass `nil`; new tests)
- Test: `apps/api/internal/auth/integration_test.go` (caller at :35 passes `nil`; new test)

**Covers:** AC-4, AC-5, AC-6

**Difficulty:** hard (auth, rate limits, check order)

- [ ] Write the failing tests:
  - `TestRegisterInviteGate` in `auth_test.go` (nil pool, nil mail, fixed `now`). Build `svc := New(nil, "http://127.0.0.1:4318", nil, func() time.Time { return now }, logger, true, []string{"ann@example.com"})`. Register it on a `ServeMux` as `postJSON` does. Add a small local helper that posts `{"email":"zed@example.com","name":"Zed","password":"long enough password"}` with `Origin`, `Content-Type: application/json` and `X-Real-IP`. It asserts (AC-4):
    - 30 posts with `X-Real-IP: 198.51.100.1` each return 403 with `error.code == "signup_closed"`, the exact message, and `Cache-Control: no-store`.
    - The 31st returns 429 `rate_limited`.
    - One post with `X-Real-IP: 198.51.100.2` still returns 403 `signup_closed`.
    - Nothing panics. A nil pool would panic in `s.db.Begin`, which proves the gate runs before Argon2 and the database.
  - `TestRegisterValidatesBeforeInviteGate` in `auth_test.go`: the same service, `zed@example.com` with password `"short"`, returns 400 `invalid_input` (AC-5).
  - `TestRegisterInviteGateIntegration` in `integration_test.go`. Skip when `DAYBOOK_TEST_DATABASE_URL` is unset, like `TestLocalAccountFlow`. Use `pool`, `captureMail`, and `New(pool, origin, mail, time.Now, logger, false, []string{"ann@example.com"})`. Run `DELETE FROM users WHERE email = 'ann@example.com'` before the test and in `t.Cleanup`. It asserts (AC-6):
    - 30 POSTs for `zed@example.com` from `RemoteAddr` `203.0.113.7:1234` are refused (403), and the next unlisted one is 429.
    - Then `ANN@example.com` from the same address returns 202.
    - `SELECT email FROM users WHERE email = 'ann@example.com'` finds exactly one row, and `captureMail.body` contains a verify link.
    - `TestLocalAccountFlow` (allowlist `nil`) still passes unchanged; that is the "existing register tests" half of AC-6.
- [ ] Run them and see them fail: `PKG=./internal/auth/... bash scripts/test-api.sh -run 'TestRegister'` (build error: too many arguments to `New`).
- [ ] Implement:
  - `New(..., trustProxy bool, allowlist []string)` builds `map[string]struct{}` from the slice, and leaves it nil for an empty slice. Update all five callers: tests pass `nil` (`testService` passes `nil` too), and `main.go` passes `cfg.SignupAllowlist`.
  - In `register`, right after the `invalid_input` check (:166-169) and before `s.limited("register:"...)` (:170):
    ```go
    if s.allowlist != nil {
        if _, ok := s.allowlist[email]; !ok {
            if s.limited("signup-closed:"+s.clientIP(r), signupClosedIPMax) {
                writeAuthError(w, 429, "rate_limited", "Try again later.")
                return
            }
            writeAuthError(w, 403, "signup_closed", "Daybook is invite-only right now. Ask the person who runs it to add your email, then try again.")
            return
        }
    }
    ```
    `email` is already normalised by `validEmail`. `writeAuthError` already sets `Cache-Control: no-store`. Only refusals touch the `signup-closed:` bucket, so a listed address never spends it and strangers never spend `register:`.
  - Do not touch sign-in, verify, resend, forgot, reset, the account routes or `GET /api/health`.
- [ ] Run them and see them pass, then run the packages: `PKG=./internal/auth/... bash scripts/test-api.sh`, and `PKG=./cmd/... bash scripts/test-api.sh` (it compiles `main.go`).

### Task 3: Caddyfile site address, HSTS and a pinned Caddy image

**Files:**
- Modify: `deploy/Caddyfile` (line 1, and the header block at :2-6)
- Modify: `deploy/compose.yaml:73` (`image: caddy:2-alpine` becomes the exact tag)

**Covers:** AC-9 (and AC-7 keeps holding)

**Difficulty:** medium

- [ ] Write the failing check: `grep -c 'DAYBOOK_SITE_ADDRESS' deploy/Caddyfile; grep -c 'Strict-Transport-Security "max-age=31536000"' deploy/Caddyfile; grep -c 'caddy:2-alpine' deploy/compose.yaml`. Expected after the change: `1`, `1`, `0`.
- [ ] Run it and see it fail: it prints `0`, `0`, `1` today.
- [ ] Implement:
  - Find the pin with `docker image inspect caddy:2-alpine --format '{{range .Config.Env}}{{println .}}{{end}}' | grep CADDY_VERSION`, using the image that is already local (run `docker pull caddy:2-alpine` only if it is missing). Write `image: caddy:<x.y.z>-alpine` without the `v`, and confirm with `docker image inspect caddy:<x.y.z>-alpine`.
  - Change line 1 to `{$DAYBOOK_SITE_ADDRESS::8080} {`. With the variable unset, Caddy serves `:8080`, so dev and `start.cmd` are unchanged.
  - Add `Strict-Transport-Security "max-age=31536000"` to the existing `header` block, with no `includeSubDomains` and no `preload`. Keep the `trusted_proxies` comment and the `X-Real-IP` block exactly as they are.
- [ ] Run it and see it pass. Run the grep check, then AC-9:
  - `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/deploy:/etc/caddy" caddy:<pin> caddy validate --config /etc/caddy/Caddyfile`
  - `MSYS_NO_PATHCONV=1 docker run --rm -e DAYBOOK_SITE_ADDRESS=https://daybook.example.test -v "$(pwd -W)/deploy:/etc/caddy" caddy:<pin> caddy validate --config /etc/caddy/Caddyfile`
  - Both print `Valid configuration`. Then run `docker compose -f deploy/compose.yaml config -q`.

### Task 4: `deploy/compose.prod.yaml` overlay and `.env.example`

**Files:**
- Create: `deploy/compose.prod.yaml`
- Modify: `deploy/.env.example`

**Covers:** AC-7, AC-8

**Difficulty:** medium

- [ ] Write the failing check. Save the shared assertion as a shell function in the session; do not commit it as a file. It never prints the config:
  ```bash
  export DAYBOOK_VERSION=test DAYBOOK_ORIGIN=https://daybook.example.test DAYBOOK_SIGNUP_ALLOWLIST=a@example.com
  docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml config --format json | node -e '
  const a=require("assert"),s=JSON.parse(require("fs").readFileSync(0,"utf8")).services;
  for (const n of ["db","api","web","proxy"]) a.equal(s[n].restart,"unless-stopped",n);
  a.ok(!s.migrate.restart,"migrate restart"); a.ok(!s.mailpit,"mailpit without profile");
  for (const [n,v] of Object.entries(s)) a.deepEqual(v.logging,{driver:"json-file",options:{"max-size":"10m","max-file":"3"}},n);
  a.deepEqual(s.proxy.ports.map(p=>`${p.published}:${p.target}/${p.protocol}`).sort(),["443:443/tcp","443:443/udp","80:80/tcp"]);
  for (const [src,dst] of [["caddy_data","/data"],["caddy_config","/config"]]) a.ok(s.proxy.volumes.some(v=>v.source===src&&v.target===dst),src);
  a.ok(s.proxy.healthcheck.test.join(" ").includes("http://127.0.0.1:2019/config/"));
  a.equal(s.proxy.environment.DAYBOOK_SITE_ADDRESS,"https://daybook.example.test");
  a.deepEqual(Object.keys(s.api.depends_on),["migrate"]);
  a.equal(s.api.environment.DAYBOOK_ORIGIN,"https://daybook.example.test"); a.equal(s.api.environment.DAYBOOK_SIGNUP_ALLOWLIST,"a@example.com");
  a.equal(s.api.image,"daybook-api:test"); a.equal(s.web.image,"daybook-web:test"); console.log("AC-8 ok");'
  ```
  Then three negative checks:
  - With `DAYBOOK_SIGNUP_ALLOWLIST=` and the rest set, `docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml config -q` exits non-zero with the `:?` message.
  - The same with `DAYBOOK_VERSION=`.
  - `docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml --profile dev-mail config --services | grep -x mailpit` prints `mailpit`.

  AC-7, with the variables unset (`env -u DAYBOOK_VERSION -u DAYBOOK_ORIGIN -u DAYBOOK_SIGNUP_ALLOWLIST`):
  ```bash
  docker compose -f deploy/compose.yaml config --format json | node -e '
  const a=require("assert"),s=JSON.parse(require("fs").readFileSync(0,"utf8")).services;
  a.ok(s.mailpit); for (const [n,v] of Object.entries(s)) a.ok(!v.restart,n);
  a.deepEqual(s.proxy.ports.map(p=>`${p.host_ip}:${p.published}:${p.target}`),["127.0.0.1:4318:8080"]); console.log("AC-7 ok");'
  ```
  The `4318` assumes the local `deploy/.env` keeps `DAYBOOK_PORT=4318` or leaves it unset.
- [ ] Run it and see it fail: the overlay check fails with "no such file" for `compose.prod.yaml`, and AC-7 passes already.
- [ ] Implement `deploy/compose.prod.yaml`:
  - Top level: `x-logging: &logging` holding `driver: json-file` and `options: {max-size: 10m, max-file: "3"}`.
  - `logging: *logging` on db, migrate, api, web, proxy, mailpit and sqlc.
  - `restart: unless-stopped` on db, api, web and proxy only. migrate is a one-shot.
  - api:
    - `image: daybook-api:${DAYBOOK_VERSION:?set DAYBOOK_VERSION in deploy/.env}`.
    - `depends_on: !override` with only `migrate: {condition: service_completed_successfully}`.
    - environment `DAYBOOK_ORIGIN: ${DAYBOOK_ORIGIN:?…}` and `DAYBOOK_SIGNUP_ALLOWLIST: ${DAYBOOK_SIGNUP_ALLOWLIST:?…}`.
  - web: `image: daybook-web:${DAYBOOK_VERSION:?…}`.
  - proxy:
    - `ports: !override ["80:80", "443:443", "443:443/udp"]`.
    - volumes `caddy_data:/data` and `caddy_config:/config`.
    - environment `DAYBOOK_SITE_ADDRESS: ${DAYBOOK_ORIGIN:?…}`.
    - `healthcheck.test: ["CMD", "wget", "-q", "-O", "/dev/null", "http://127.0.0.1:2019/config/"]`. Use `!override` on `test` if the merged output still shows the `:8080` probe.
  - mailpit: `profiles: [dev-mail]`.
  - Top-level `volumes: {caddy_data: {}, caddy_config: {}}`.
  - One comment line: the default network stays IPv4-only, and AAAA needs `enable_ipv6` (spec Open questions).
  - Every `:?` message names `deploy/.env`.
- [ ] Implement `deploy/.env.example`. Append `DAYBOOK_SIGNUP_ALLOWLIST=` (a comment says: comma-separated invitee emails, empty means open sign-up, production requires it) and `DAYBOOK_VERSION=` (a comment says: production image tag, `git rev-parse --short=12 HEAD`, read only by `compose.prod.yaml`). Add a "Production (compose.prod.yaml)" comment block:
  - `DAYBOOK_ORIGIN=https://<host>`, byte-identical to the browser origin.
  - SMTP on port 587.
  - `POSTGRES_PASSWORD=$(openssl rand -hex 24)`, set before the first `up`.
  - New VAPID keys.
  - `chmod 600`, with a copy kept only in a password manager.
- [ ] Run it and see it pass: the AC-8 check prints `AC-8 ok`, both negative `config -q` runs fail, the profile check prints `mailpit`, the AC-7 check prints `AC-7 ok`, and `docker compose -f deploy/compose.yaml config -q` passes.

### Task 5: `scripts/db-counts.sql` and `scripts/backup-postgres.sh`

**Files:**
- Create: `scripts/db-counts.sql`
- Create: `scripts/backup-postgres.sh`

**Covers:** AC-10 (and the script behaviour behind AC-11 and AC-19)

**Difficulty:** hard (backup format, a consistent snapshot, failure trap)

- [ ] Write the failing test, the AC-10 run, in Git Bash at the repository root. The `daybook-self` project is never named:
  ```bash
  export COMPOSE_PROJECT_NAME=daybook-backup-test DAYBOOK_VERSION=test DAYBOOK_ORIGIN=https://daybook.example.test DAYBOOK_SIGNUP_ALLOWLIST=a@example.com
  docker compose -f deploy/compose.yaml up -d db migrate && t=$(mktemp -d)
  (while :; do echo "INSERT INTO users (created_at) VALUES (now());"; sleep 0.05; done) | docker compose -f deploy/compose.yaml exec -T db psql -U daybook -d daybook -q & loop=$!
  bash scripts/backup-postgres.sh --dump-only "$t"; echo "dump exit $?"
  kill $loop; wait $loop 2>/dev/null
  bash scripts/backup-postgres.sh --check "$t"/daybook-*.dump; echo "check exit $?"     # counts match, 0
  sed -i '2s/|[0-9]*$/|999/' "$t"/daybook-*.dump.counts
  bash scripts/backup-postgres.sh --check "$t"/daybook-*.dump; echo "check exit $?"     # diff, 1
  docker compose -f deploy/compose.yaml down -v; rm -rf "$t"; unset COMPOSE_PROJECT_NAME
  ```
  Also run `bash -n scripts/backup-postgres.sh`. Line 2 of the counts file is the first `user|` line; the loop guarantees one exists. Edit any one number if it is not there.
- [ ] Run it and see it fail: `bash: scripts/backup-postgres.sh: No such file or directory`.
- [ ] Implement `scripts/db-counts.sql`. It is read-only, prints no emails, and its output is exactly the spec's format under `psql -At` (default `|` separator, booleans as `t`/`f`):
  ```sql
  SELECT 'migration', version, dirty FROM schema_migrations;
  SELECT 'user', u.id, u.email_verified_at IS NOT NULL,
    (SELECT count(*) FROM daily_entries x WHERE x.user_id = u.id),
    (SELECT count(*) FROM thought_types x WHERE x.user_id = u.id),
    (SELECT count(*) FROM thoughts x WHERE x.user_id = u.id),
    (SELECT count(*) FROM wishlist_items x WHERE x.user_id = u.id),
    (SELECT count(*) FROM app_settings x WHERE x.user_id = u.id)
  FROM users u ORDER BY u.id;
  SELECT 'global', 'sessions', count(*) FROM sessions;
  SELECT 'global', 'account_tokens', count(*) FROM account_tokens;
  SELECT 'global', 'push_subscriptions', count(*) FROM push_subscriptions;
  ```
- [ ] Implement `scripts/backup-postgres.sh`. Model the structure on `scripts/test-api.sh`: `cd "$(dirname "$0")/.."`, `export MSYS_NO_PATHCONV=1`, and a `trap … EXIT`. Key points:
  - `set -eu`, `umask 077`. `dc() { docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml "$@"; }`. Compose reads `deploy/.env` because the first file is in `deploy/`, and `COMPOSE_PROJECT_NAME` overrides `name:`.
  - **Mode parsing.** No argument is normal mode. `--dump-only <dir>` requires an existing dir. `--check <dump>` requires the file and `<dump>.counts`. Anything else prints usage and exits 2.
  - **The snapshot dump** (step 1, shared by normal mode and `--dump-only`). Run one `psql` session as a coprocess, so the exported snapshot stays open while `pg_dump` runs and the counts come from the same snapshot:
    ```bash
    coproc PSQL { dc exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -q -v ON_ERROR_STOP=1'; }
    printf 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSELECT pg_export_snapshot();\n' >&"${PSQL[1]}"
    read -r -t 60 snap <&"${PSQL[0]}"; case $snap in *[!0-9A-Fa-f-]*|'') reason="no snapshot"; exit 1;; esac
    dc exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc --snapshot="$1"' sh "$snap" > "$dump.partial"
    { cat scripts/db-counts.sql; printf '\\echo __end__\n'; } >&"${PSQL[1]}"
    while IFS= read -r -t 60 line <&"${PSQL[0]}" && [ "$line" != __end__ ]; do printf '%s\n' "$line"; done > "$dump.counts.partial"
    printf 'COMMIT;\n\\q\n' >&"${PSQL[1]}"; wait "$PSQL_PID"
    mv "$dump.partial" "$dump"; mv "$dump.counts.partial" "$dump.counts"
    ```
    - Name the dump `daybook-$(date -u +%Y%m%d-%H%M%S).dump` in `data/backups/` (normal mode) or in `<dir>`.
    - Check that the counts file's first line starts with `migration|`. A `read` timeout fails the run.
    - The EXIT trap removes any `*.partial` it created.
  - **Normal mode, in order:**
    - Fail fast on required variables before dumping, so `set -u` fires early: `: "$RESTIC_REPOSITORY" "$DAYBOOK_BACKUP_PING_URL"`.
    - `KEEP=${DAYBOOK_BACKUP_KEEP_DAYS:-7}` and `MAX=${DAYBOOK_BACKUP_MAX_DISK_PCT:-85}`, both checked to be integers.
    - Step 1, the snapshot dump above.
    - `restic backup "$dump" "$dump.counts"`, then `restic forget --group-by host --keep-daily 14 --keep-weekly 8 --prune`.
    - Only after that: `find data/backups -maxdepth 1 -name 'daybook-*.dump*' -mtime +"$KEEP" -delete`.
    - Disk check: `df -P / | awk 'NR==2{sub("%","",$5); print $5}'` must be `<= MAX`.
    - Append `$(date -u +%FT%TZ) OK $(basename "$dump") $(sha256sum "$dump" | cut -d' ' -f1)` to `data/backups/backup.log`.
    - `curl -fsS -m 10 --retry 3 "$DAYBOOK_BACKUP_PING_URL" >/dev/null`.
  - **The EXIT trap**, in normal mode only and on a non-zero status. It appends `$(date -u +%FT%TZ) FAILED ${reason:-exit $rc}`, runs `curl -fsS -m 10 "${DAYBOOK_BACKUP_PING_URL:-}/fail"` only when the URL is non-empty, and exits 1. Set `reason=` before each step ("dump", "restic", "disk over N%", …). An unbound variable also reaches the trap, because bash runs EXIT traps on a `set -u` abort.
  - **`--check <dump>`:**
    - Image: `docker compose -f deploy/compose.yaml config --images | grep -m1 '^postgres:'`. This is the base file only, so no production variables are needed.
    - `docker run -d --name daybook-check-$$ --network none -e POSTGRES_USER=daybook -e POSTGRES_PASSWORD=check -e POSTGRES_DB=daybook "$img"`, with the trap running `docker rm -f`.
    - Wait up to 60 s for `docker exec "$c" pg_isready -h 127.0.0.1 -U daybook -d daybook`. Use the TCP check, because the init server answers only on the socket (as in `test-api.sh:27-32`).
    - `docker exec -i "$c" pg_restore -U daybook -d daybook --exit-on-error --no-owner --no-acl < "$dump"`.
    - `docker exec -i "$c" psql -U daybook -d daybook -At -v ON_ERROR_STOP=1 < scripts/db-counts.sql`.
    - `diff <(tr -d '\r' < "$dump.counts") <(tr -d '\r' < "$got")`. Print `counts match` and exit 0, or print the diff and exit 1.
  - The script never names `daybook-self-db-1` and never starts a stopped database. The Windows `.ps1` stays unchanged.
- [ ] Run it and see it pass: the AC-10 block prints `dump exit 0`, `counts match`, `check exit 0`, then a diff and `check exit 1`. Afterwards, `docker volume ls | grep daybook-backup-test` prints nothing, and `docker ps -a | grep daybook-check` prints nothing. Normal mode (restic, ping, prune and disk) is checked by the owner on the VPS as AC-11 and AC-19. Do not fake restic locally.

### Task 6: README "Production server" runbook and the phase 6 note

**Files:**
- Modify: `README.md` (new `## Production server` section after `## Daily backups`, before `## Development checks`)
- Modify: `docs/superpowers/reports/2026-09-24-saas-migration-phase-6-readiness.md` (new first line)
- Test: `apps/web/test/docs.test.ts`

**Covers:** the runbook that carries AC-11 and AC-13 to AC-24 (the owner's gate checklist)

**Difficulty:** easy

- [ ] Write the failing test `README holds the production runbook` in `docs.test.ts`. It reads `../../../README.md` and asserts that the README includes each of `## Production server`, `compose.prod.yaml`, `DAYBOOK_SIGNUP_ALLOWLIST`, `backup-postgres.sh --check`, `db-counts.sql`, `docker volume rm daybook-self_daybook-postgres`, `signup_closed`, `AC-13` and `AC-24`. It also asserts that the phase 6 report's first line is `Superseded by docs/superpowers/specs/2026-11-06-private-production-launch-design.md`.
- [ ] Run it and see it fail: `cd apps/web && npx tsx --test test/docs.test.ts`.
- [ ] Implement. Write the spec's Behavior section into the README, adapted to second person and keeping every command byte-for-byte. Keep it in the spec's order:
  - The `dc` definition and the warning never to paste `dc config`.
  - Launch O1-O6.
  - **Go/no-go gates**, a checklist: pre-migration AC-11, AC-13 to AC-15, AC-17 to AC-20, AC-22 and AC-23; post-migration AC-16, AC-21 and AC-24. Each gate is one line with its exact command or check from the spec's Acceptance criteria.
  - Data migration O7 steps 0-10, headed by "This reads the owner's live data".
  - Deploy, Rollback, Restore production, Nightly backup (what the script does, plus the crontab line), Restore drill, Operations, Rotation (including Invite someone), and the Edge cases that operators act on.

  Point the existing "Daily backups" section to the new one for servers; the Windows content stays. Add the superseded line to the phase 6 report.
- [ ] Run it and see it pass: `cd apps/web && npx tsx --test test/docs.test.ts`, then `npm test`.

### Task 7: Owner launch gates (manual, not run by an agent)

**Files:** none. The owner follows the README "Production server" runbook.

**Covers:** AC-11, AC-13, AC-14, AC-15, AC-16, AC-17, AC-18, AC-19, AC-20, AC-21, AC-22, AC-23, AC-24

**Difficulty:** hard (live hosts and the owner's data)

- [ ] **Test:** each gate's check, exactly as written in spec § Acceptance criteria and the README checklist. AC-11 covers the four script runs: OK, `RESTIC_REPOSITORY` unset with an aged dump kept, `DAYBOOK_BACKUP_MAX_DISK_PCT=1`, and the ping URL unset.
- [ ] **Run:** launch steps 1-7, then the pre-migration gates. Data migration O7 only on the owner's explicit go-ahead, then AC-16, AC-21 and AC-24.
- [ ] **Done when:** every gate is ticked. An unpassed gate is a no-go. Agents running this plan stop after the Final Task and hand this checklist to the owner.

### Final Task: verification and documentation

**Files:**
- Modify: `docs/CODEBASE.md`
- Test: `apps/web/test/docs.test.ts` (CODEBASE pins)

**Covers:** AC-12, and the spec's Verification commands

**Difficulty:** easy

- [ ] Write the failing test. Extend the existing `CODEBASE.md documents each feature's key terms` list with `DAYBOOK_SIGNUP_ALLOWLIST`, `signup_closed`, `signup-closed:`, `compose.prod.yaml`, `DAYBOOK_SITE_ADDRESS`, `backup-postgres.sh` and `db-counts.sql`. Add `assert.ok(!doc.includes("local multi-user"))`.
- [ ] Run it and see it fail: `cd apps/web && npx tsx --test test/docs.test.ts`.
- [ ] Update `docs/CODEBASE.md`. First grep every occurrence of `local multi-user`, `:8080`, `8025`, `Task Scheduler`, `no automatic retention` and `register 10 per IP`, and fix each hit, not only the first (workflow lesson). Then:
  - **Runtime, line 7:** "local multi-user" becomes "self-hosted multi-user".
  - **Runtime, line 9:**
    - The Caddy site address is `{$DAYBOOK_SITE_ADDRESS::8080}` (plain `:8080` when unset), and the header block includes HSTS (one year, no includeSubDomains).
    - The Caddy image is pinned to the exact tag.
    - Describe `deploy/compose.prod.yaml`: `restart: unless-stopped` on db, api, web and proxy; json-file 10m×3 logs; ports 80, 443 and 443/udp; the `caddy_data` and `caddy_config` volumes; the admin healthcheck; `daybook-api`/`daybook-web:${DAYBOOK_VERSION}` tags; the `:?` guards on `DAYBOOK_VERSION`, `DAYBOOK_ORIGIN` and `DAYBOOK_SIGNUP_ALLOWLIST`; `DAYBOOK_SITE_ADDRESS` from `DAYBOOK_ORIGIN`; api depending only on migrate; mailpit in profile `dev-mail`; IPv4 only.
    - `DAYBOOK_SIGNUP_ALLOWLIST` is passed to the api only.
    - The `127.0.0.1:8025` statement applies to the base file only.
    - The README "Production server" section is the runbook.
  - **Accounts and security, line 25:** add the gate. When the allowlist is non-empty, an unlisted register email gets 403 `signup_closed` after input validation and before the register limit, with its own `signup-closed:<ip>` limit of 30 per 15 minutes, and without Argon2 or the database. Only register reads it. Unset or empty means open, a whitespace-only value or a bad entry is a startup error, and production requires it.
  - **Accounts and security, line 27:** the "must not be publicised" sentence also notes that production runs invite-only through the allowlist.
  - **Product API and storage, line 35:**
    - Describe `scripts/backup-postgres.sh`: cron on the server; the dump and `db-counts.sql` counts from one exported snapshot; restic with 14 daily and 8 weekly; the `daybook-*.dump*` prune after the copy (`DAYBOOK_BACKUP_KEEP_DAYS`, default 7); the disk check (`DAYBOOK_BACKUP_MAX_DISK_PCT`, default 85); the `OK` line last; the heartbeat ping; the EXIT trap writing `FAILED` and pinging `/fail`; `--dump-only <dir>`; and `--check <dump>`, whose postgres image comes from the base compose file.
    - Describe `db-counts.sql`: read-only, its line format, and no emails.
    - "Backups have no automatic retention" now applies to the `.ps1` only.
  - **Verification, line 39:** add the overlay `config -q` command with the three variables (and with an empty allowlist, which must fail), the two `caddy validate` commands, `bash -n scripts/backup-postgres.sh`, and the AC-10 run against project `daybook-backup-test`.
- [ ] Run it and see it pass, then run `daybook-verify` (`{build: false}`) or each check by hand:
  - `docker info`
  - `bash scripts/test-api.sh` (AC-1 to AC-6; `go vet` clean, 0 skipped)
  - the sqlc `diff` (prints nothing)
  - `npm test` (AC-12)
  - `docker compose -f deploy/compose.yaml config -q`
  - the overlay `config -q` (passes; and fails with `DAYBOOK_SIGNUP_ALLOWLIST=`)
  - both `caddy validate` runs
  - `bash -n scripts/backup-postgres.sh` and the AC-10 block
  - `git diff main --stat` lists only the files named in this plan
- [ ] Compare the whole diff with `docs/CODEBASE.md` once more (AGENTS.md): every changed fact is documented, and no documented fact contradicts the code. Commit, but do not push.
