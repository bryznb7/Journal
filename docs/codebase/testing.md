# Verification

## Local gate and CI

`.github/workflows/ci.yml` runs `bash scripts/ci.sh` on every pull request and on pushes to `main` (Ubuntu runner, Node 24, after `npm --prefix apps/web ci`; on a pull request it first fetches `main` as a local branch, because `test/ops-check.test.js` compares `scripts/db-counts.sql` with it).
The same script is the local gate.
It runs `npm test`, then (with Docker) `scripts/test-api.sh`, the sqlc drift check and the web production build, stopping at the first failure, and `--fast` runs only `npm test`.
`.githooks/pre-push` runs the fast gate before every push once a clone has `git config core.hooksPath .githooks`.
Run `npm --prefix apps/web install`, then `npm test` from the repository root.
Root tests cover the `.claude/workflows/` scripts, the `daybook-company` skill's rules and eval cases (including the AC-34 pin that `ops-check` may read only the response headers of an unauthenticated `GET /`), `scripts/run-tokens.mjs` (`test/run-tokens.test.js`, on fixture transcripts in `test/fixtures/run-tokens/`), `scripts/ops-check.mjs` (`test/ops-check.test.js`, against a local HTTPS server with the test-only self-signed localhost certificate in `test/fixtures/ops-check/`, including the landing page's nonce CSP cases), `scripts/company-dashboard.mjs` (`test/company-dashboard.test.js`, on inline notebook tables, plus every route over HTTP from a temporary notebook), `scripts/ops-alert.sh` (`test/ops-alert.test.js`, with Git Bash on Windows, against a stub `docker` and `openssl` on the `PATH`), `scripts/load-test.mjs` (`test/load-test.test.js`, against a fake API), and the web checks.
`npm --prefix apps/web test` runs `typecheck` (`next typegen && tsc --noEmit`, so the route types are fresh and a type error fails without a build), then `lint` (`eslint . --max-warnings 0`; `apps/web/eslint.config.mjs` is Next's `core-web-vitals` and `typescript` configs with no rule overrides), then the unit tests.
`apps/web/eslint-suppressions.json` is ESLint's baseline of the violations that predate the linter, in three rules (`react-hooks/set-state-in-effect`, `react-hooks/refs`, `@next/next/no-html-link-for-pages`): the rules stay on, so a new violation fails, and fixing a recorded one fails with unused suppressions until `npx eslint . --prune-suppressions` is run in `apps/web`.
Never add to that file for new code.
Run `npm --prefix apps/web run build` for the production frontend.

## Load test and workflow tests

`scripts/load-test.mjs` is the pre-launch load test: it registers users (50 a minute for 10 minutes by default), verifies each through Mailpit and keeps them writing and reading, checking for 5xx responses, p95 latency and a live `/api/health`.
It runs only against the throwaway Compose project `daybook-1d-load`, never the live stack: `deploy/compose.load.yaml` overlays the api and web images with `pull_policy: never`, and it also resets `proxy` and `mailpit` to `ports: !reset []` (Compose 2.24 or later), so the overlay publishes no ports, and its header holds the three commands (`up -d --no-build`, the `node:24-alpine` run, `down -v`, each with `--env-file ~/daybook-load.env`).
It skips Caddy, TLS and a full database.
`test/workflows.test.js` runs each workflow against stub agents, using no real agents or tokens, and checks control flow, model tiers, difficulty routing, the clean-tree guard, the agent cap, the `daybook-ceo-eval` grader, and that the helper code copied into each script stays identical.

## Go checks

Run the Go checks from Git Bash with `bash scripts/test-api.sh`; it needs only Docker, not a host Go install.
The script starts a disposable PostgreSQL from the Compose image (tmpfs, internal network) and creates one database, migrated with Compose's migrate image (`up`, then `down 1`, then `up` again, so the newest down file is exercised), for `DAYBOOK_TEST_DATABASE_URL` (the store tests and the local account flow).
A second database, `daybook_rollback`, is migrated `up`, given one local account, rolled back with `goto 5`, which must be refused while the account exists (credentials and tables intact); after the account is removed `goto 5` must succeed, restore `NOT NULL` and leave version `5`, and `up` runs again, so the older down files run against a real `users` row.
It then runs staticcheck (`honnef.co/go/tools` pinned to `v0.8.2` in the script and bumped by hand, since Dependabot does not see it; ST1005 is off because the API's error strings are its user-facing messages; it runs before the tests' network is cut, because `go run` fetches it), `go vet` and every Go test with the Go image from `apps/api/Dockerfile`, fails if any database test skipped, and removes the containers on exit.
`PKG` limits the packages, and extra arguments pass through to `go test`.
`MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff` checks generated code.
Build with `go build ./cmd/api` and Go 1.27.1.

## Web unit and end-to-end tests

`apps/web/e2e/public-pages.spec.ts` is the signed-out check; its legal-page mailto assertion runs only when `DAYBOOK_E2E_EXPECT_CONTACT` is set to the address the server under test was given.
`apps/web/test/service-worker.test.ts` covers `sw.js`; `cleanup.test.ts`, `dashboard-stats.test.ts`, `home-view.test.ts`, `page-head.test.ts` and `pages.test.ts` cover the redesign's helpers and markup; the offline behaviour also needs a manual check on the rebuilt image (DevTools Offline reload of `/dashboard`, `docker compose stop web` reload, `curl -I http://127.0.0.1:4318/sw.js`).
Push delivery is checked manually on real devices over HTTPS.
`apps/web/test/operations.test.ts` pins Caddy's `?` default CSP and log exclude, the load overlay's port reset and (the AC-27 parity test) that `scripts/storage-bytes.sql` repeats the five `storage.sql` subqueries and leaves `db-counts.sql` unchanged, `apps/web/test/proxy.test.ts` pins the nonce CSP and walks `public/` against the proxy matcher, `docs.test.ts` pins the rollback order (the proxy is recreated before the web) and the storage command, and `test/load-test.test.js` pins the contract header and the p95 exit code, the Compose log settings, the Dockerfile pin, `dependabot.yml` and the log rule.
The e2e test "every page sends one nonce CSP and reports no violation" in `public-pages.spec.ts` checks exactly one nonce policy and no `securitypolicyviolation` event on public pages, and on signed-in pages when `DAYBOOK_E2E_STORAGE_STATE` is set; other tests there cover the 404 pages, the nonce changing per load and the dark theme on `offline.html`, and `daybook.spec.ts` covers the `storage_full` and `client_outdated` save states and the Reload button.
They run through Caddy on a throwaway stack with the production build, an owner step.
The bot check e2e test in `apps/web/e2e/auth.spec.ts` runs only when `DAYBOOK_E2E_TURNSTILE=1`, meaning the app under test has the Cloudflare test site key `1x00000000000000000000AA`.
With that flag `public-pages.spec.ts` waits for the widget's token instead of network idle on `/sign-up`, `/forgot-password` and `/verify-email`, because Turnstile's iframe keeps a request open, and expects the test key's fixed token in the resend body.
The sign-out e2e test runs only when `DAYBOOK_E2E_EMAIL` and `DAYBOOK_E2E_PASSWORD` are set.
`apps/web` Playwright tests require a running local app, a signed-in storage state in an ignored file, and explicit restore opt-in; see its Playwright config.

## Deployment and script checks

`docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml config -q` must pass with the three overlay variables set (`DAYBOOK_SIGNUP_ALLOWLIST=open` counts) and fail with `DAYBOOK_SIGNUP_ALLOWLIST=` empty.
`caddy validate` runs on `deploy/Caddyfile` both with the default address and with `-e DAYBOOK_SITE_ADDRESS=https://daybook.example.test`.
Run `bash -n scripts/backup-postgres.sh`, and exercise `--dump-only` then `--check` against a throwaway project such as `daybook-backup-test` (kill the insert loop with `kill -9` in Git Bash, then `down -v`).
`scripts/test-api.sh` also fails when `gofmt` would change a Go file, and prints the Docker command that formats them; it reads each file with carriage returns removed, because `core.autocrlf` gives a Windows checkout CRLF and plain `gofmt -l` would flag every file.
