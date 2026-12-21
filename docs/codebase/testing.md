# Verification

This file says how to run each check and which checks need a manual step; what a test asserts is in the test itself.

## Local gate and CI

`.github/workflows/ci.yml` has three jobs, run on every pull request, on pushes to `main` and every Monday at 03:17 UTC: `ci` runs `bash scripts/ci.sh` (Ubuntu runner, Node 24, after `npm --prefix apps/web ci`).
`security` runs `govulncheck@v1.9.0` over the API in the Go image named by `apps/api/Dockerfile` and `npm --prefix apps/web audit --omit=dev`, so a known vulnerability in a Go module or a runtime npm package fails it; the weekly run surfaces a new advisory without a pull request.
`e2e` (not on the weekly run) installs Playwright's Chromium and runs `bash scripts/e2e-ci.sh`.
The same script is the local gate.
It runs `npm test`, then (with Docker) `scripts/test-api.sh`, the sqlc drift check and the web production build, stopping at the first failure, and `--fast` runs only `npm test`.
`.githooks/pre-push` runs the fast gate before every push once a clone has `git config core.hooksPath .githooks`.
Run `npm --prefix apps/web install`, then `npm test` from the repository root.
Root tests cover `scripts/ops-check.mjs` (`test/ops-check.test.js`, against a local HTTPS server with the test-only self-signed localhost certificate in `test/fixtures/ops-check/`, including the landing page's nonce CSP cases), `scripts/ops-alert.sh` (`test/ops-alert.test.js`, with Git Bash on Windows, against a stub `docker` and `openssl` on the `PATH`), `scripts/backup-postgres.sh` (`test/backup-postgres.test.js`, the same way, with stub `docker`, `restic`, `curl` and `df`: the `OK` line, the `media.tar` copy in the restic backup and the prune of a good run, the `FAILED` line, `/fail` ping and kept aged dump when the config or the restic copy fails, and `FAILED media` with no partial file, no restic copy and the aged dump kept when the media copy fails), `scripts/load-test.mjs` (`test/load-test.test.js`, against a fake API), the Play listing images in `store/google-play/` and `scripts/store-assets.mjs` (`test/store-assets.test.js`: file names, PNG sizes, and that the script answers every `/api` request itself), and the web checks.
`test/comments.test.js` runs first and enforces ADR 0001: code carries no comments.
`scripts/comments.mjs` finds the comments in every tracked or untracked-but-not-ignored code file (Go, TypeScript and JavaScript through the TypeScript parser, SQL, shell, YAML including `run:` blocks, CSS, Dockerfiles, the Caddyfile, PowerShell, `.cmd`, HTML and the ignore files), skipping generated Go and tool directives.
The test fails when a file holds more comments than `scripts/comments-baseline.json` allows, a file with no entry allowing none, and when an entry is higher than what is left.
`node scripts/comments.mjs list [paths]` prints them, `stats` totals them, and `update` lowers the baseline to what is left and never raises it; `/delete-comment` clears them.
`npm --prefix apps/web test` runs `typecheck` (`next typegen && tsc --noEmit`, so the route types are fresh and a type error fails without a build), then `lint` (`eslint . --max-warnings 0`; `apps/web/eslint.config.mjs` is Next's `core-web-vitals` and `typescript` configs with no rule overrides), then the unit tests (`tsx --import ./test/css-modules.mjs --test test/*.test.ts`; the import hook loads each `*.module.css` as an object that maps every class to its own name, so components with CSS modules render in tests).
ESLint runs with no baseline: every rule applies to all of `apps/web`.
`apps/web/test/media.test.ts` covers `lib/media.ts` and `lib/zip-writer.ts` with a real journal key, a stub API client and a stub file fetcher: the ids, owners, sizes and file names, the recorder types, the audio checks, the sealed upload parts and that they open only for their id and account, a zip that `lib/zip.ts` reads back, and the photos and audio archive.
`apps/web/test/place.test.ts` covers `lib/place.ts` with a real journal key, a stub API client and a stub `Geolocation`: the rounding, the checks of a typed and a stored place, the text, line and map link, a place that opens only for its day or for thoughts, the sealed client's place routes, `savePlace`, the `locate` options and messages, and that the place code holds no address but OpenStreetMap's and no `fetch` or `watchPosition`.
`backup.test.ts`, `local-search.test.ts`, `markdown-export.test.ts` and `print.test.ts` also cover places in the plain backup, search, the Markdown export and print.
`apps/web/test/offline-shell.test.ts` fails when `AppShell` renders a component that calls `useDaybook()` outside its unlocked page without `context &&` in front of it.
No line in `apps/web` suppresses a rule: code that trips one is reshaped instead (ADR 0038 has the render rules, ADR 0033 the full page loads), and a suppression would count against the comments baseline, which allows none there.
Browser-only values use `useClientValue` (`components/use-client-value.ts`, `useSyncExternalStore` with a server snapshot), and per-load state is cleared with `useResetOn` (`components/use-reset-on.ts`) in the render that starts the load, not in the effect.
Run `npm --prefix apps/web run build` for the production frontend.

## Load test

`scripts/load-test.mjs` is the pre-launch load test: it registers users (50 a minute for 10 minutes by default) with a random 32-byte auth secret as the password, verifies each through Mailpit, sets up its journal keys with random envelopes (`POST /api/encryption/setup`), and keeps them writing random envelopes and reading, checking for 5xx responses, p95 latency and a live `/api/health`.
It needs a stack with Cloudflare's Turnstile test keys, because every sign-up sends the test pair's dummy token `XXXX.DUMMY.TOKEN.XXXX`, and a Mailpit to read the verification links.
It prints one JSON line `{registers,verified,requests,statuses,healthFails,p50Ms,p95Ms}` and exits 0 when no request answered 5xx or an unexpected status, every health check passed, every registered user verified and set up keys, and p95 is within `--p95-ms` (default 1500), 1 when a check failed and 2 on bad arguments.
It runs only against the throwaway Compose project `daybook-1d-load`, never the live stack: `deploy/compose.load.yaml` overlays the api and web images with `pull_policy: never`, and it also resets `proxy` and `mailpit` to `ports: !reset []` (Compose 2.24 or later), so the overlay publishes no ports; the README **Load test** bullet holds the three commands (`up -d --no-build` and `down -v`, both with `--env-file ~/daybook-load.env`, around the `node:24-alpine` run).
It skips Caddy, TLS and a full database.

`scripts/store-assets.mjs` regenerates the Play listing images: it runs `next start` from the production build on `127.0.0.1:4319`, answers every `/api/*` request with invented demo data, blocks the service worker, and writes five 1080x1920 phone screenshots and the 1024x500 feature graphic; run it after `npm --prefix apps/web run build`, by hand, when the app's look changes.
It loads Playwright through `apps/web`'s `@playwright/test`, so it needs Chromium from `npx --prefix apps/web playwright install chromium`.

## Go checks

Run the Go checks from Git Bash with `bash scripts/test-api.sh`; it needs only Docker, not a host Go install.
The script starts a disposable PostgreSQL from the Compose image (tmpfs, internal network), waits for `pg_isready -h 127.0.0.1` (the image's temporary init server answers only on the socket, so a socket check passes too early) and creates one database, migrated with Compose's migrate image (`up`, then `down 1`, then `up` again, so the newest down file is exercised), for `DAYBOOK_TEST_DATABASE_URL` (the store tests and the local account flow).
A second database, `daybook_rollback`, is migrated `up`, given one local account, rolled back with `goto 5`, which must be refused while the account exists (credentials and tables intact); after the account is removed `goto 5` must succeed, restore `NOT NULL` and leave version `5`, and `up` runs again, so the older down files run against a real `users` row.
The refused `goto 5` has already run `000007`'s down and leaves the database marked dirty, so the script runs `force 6` (the schema is at version 6) before the second `goto 5`.
It then runs staticcheck (`honnef.co/go/tools` pinned to `v0.8.2` in the script and bumped by hand, since Dependabot does not see it; ST1005 is off because the API's error strings are its user-facing messages; it runs before the tests' network is cut, because `go run` fetches it), `go vet` and every Go test with the Go image from `apps/api/Dockerfile`, fails if any database test skipped, and removes the containers on exit.
Go modules download first on Docker's default network; `go vet` and the tests then run on the internal network, with no internet access.
`PKG` limits the packages, and extra arguments pass through to `go test`.
The photo and audio tests write to temporary directories: `internal/media/media_test.go` checks the validators and `media.Files`, `httpapi/media_routes_test.go` the routes against a fake store (upload, refusals, the size limit before reading, `media_full`, no overwrite, the encryption gate, filters and delete, and 503 without a directory), and `postgres/media_test.go` the counter, the cap, tenant scoping, the thought cascade, the lists and the sweep against the test database.
The place tests are `httpapi/place_routes_test.go` (both routes against fake stores: set, clear, the `invalid_place` bodies, an invalid date, a missing thought and the Origin check) and `postgres/place_test.go` (a place on an empty day that does not count as written, text saves and thought edits keeping the place, `updated_at` unchanged, the storage counter and tenant scoping); `TestProductWritesNeedEncryption` includes both routes.
`MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff` checks generated code.
Build with `go build ./cmd/api` and Go 1.27.5.

## Web unit and end-to-end tests

`scripts/e2e-ci.sh` is the end-to-end gate: it starts Compose project `daybook-e2e` from `deploy/compose.yaml` (`up --build --wait`, with `DAYBOOK_ORIGIN=http://localhost:4318`, so passkeys are on, and `DAYBOOK_CONTACT_EMAIL=help@example.test`), refuses to run while the `daybook-self` stack holds the ports, signs up a fresh account with `scripts/e2e-account.mjs` (derive the auth secret from the email and password as the browser does, register and verify with it through the Mailpit link, then set up the journal keys with the three default thought types sealed; loopback origins only; it writes the ignored `apps/web/.auth/e2e.json` storage state, and the account's email, password, id and raw journal key for the specs), runs every Playwright test in both projects with `DAYBOOK_E2E_BASE_URL` set to the origin without a trailing slash (the specs send it as the `Origin` header), prints the api, web and proxy logs on failure, and removes the project and its volumes.
Extra arguments go to `playwright test`; the Turnstile tests stay skipped because the stack has no site key.
Run locally, it needs Docker, Node, `npm --prefix apps/web ci` and `npx --prefix apps/web playwright install --with-deps chromium`.
`e2e-ci.sh` sources the `KEY=VALUE` file that `e2e-account.mjs --env-out` appends to, so the generated password stays hex, with no spaces.
The journal key in a browser lives only in IndexedDB, which a storage state does not carry, so `apps/web/e2e/journal.ts` gives the specs a `test` whose `page` first opens `/offline.html` and stores the key there under the account's id, as an unlock does.
The same module seals what the specs send or mock with the app's own `lib/vault.ts` and `lib/backup.ts`: `restoreBackup` restores `fixtures/daybook-backup.json` (or a variant) as a sealed backup, `saveDay` and `readDay` write and read a day as another device would, `sealMemories` and `sealWishes` seal mocked responses, `openSealed` opens a captured request body, and `authSecret` derives the password a direct API sign-in sends; writes carry `X-Daybook-Contract`.
The passkey test meets the unlock screen after its passkey sign-in and unlocks with the password, which covers the unlock form.

`apps/web/e2e/public-pages.spec.ts` is the signed-out check; its legal-page mailto assertion runs only when `DAYBOOK_E2E_EXPECT_CONTACT` is set to the address the server under test was given.
`apps/web/test/service-worker.test.ts` covers `sw.js`; the offline behaviour also needs a manual check on the rebuilt image (DevTools Offline reload of `/dashboard`, `docker compose stop web` reload, `curl -I http://127.0.0.1:4318/sw.js`).
Push delivery is checked manually on real devices over HTTPS.
The print view's paper (margins, page numbers, page breaks and the saved PDF) is checked by hand in the browser's print preview; `daybook.spec.ts` checks the print view on screen and under emulated print media, with `window.print` stubbed.
The e2e test "every page sends one nonce CSP and reports no violation" in `public-pages.spec.ts` checks exactly one nonce policy and no `securitypolicyviolation` event on public pages, and on signed-in pages when `DAYBOOK_E2E_STORAGE_STATE` is set; other tests there cover the 404 pages, the nonce changing per load and the dark theme on `offline.html`, and `daybook.spec.ts` covers the `storage_full` and `client_outdated` save states and the Reload button.
They run through Caddy on a throwaway stack with the production build: in CI through `scripts/e2e-ci.sh`, and by hand against a local stack.
A spec that compares a date with what the app shows reads the day around the navigation that shows it, never once at the start of the test, so a run across midnight cannot fail: `daysDuring` in `apps/web/e2e/today.ts` returns the day before and after an action (one or two days) and `oneOf` matches either, or the spec reads the app's own day from a link it renders (`pathDay`), as the Life in weeks test does with "Open today’s page"; `apps/web/test/e2e-today.test.ts` pins the helpers and the specs that use them.
The bot check e2e test in `apps/web/e2e/auth.spec.ts` runs only when `DAYBOOK_E2E_TURNSTILE=1`, meaning the app under test has the Cloudflare test site key `1x00000000000000000000AA`.
With that flag `public-pages.spec.ts` waits for the widget's token instead of network idle on `/sign-up`, `/forgot-password` and `/verify-email`, because Turnstile's iframe keeps a request open, and expects the test key's fixed token in the resend body.
The sign-out e2e test runs only when `DAYBOOK_E2E_EMAIL` and `DAYBOOK_E2E_PASSWORD` are set.
`apps/web/e2e/passkeys.spec.ts` adds a passkey through Chrome's virtual authenticator (the DevTools protocol's `WebAuthn` domain), signs out, signs in with "Sign in with a passkey" and removes it, with conditional mediation turned off so only the button can sign in; it needs the same two variables and skips on an IP-address base URL such as the local default `http://127.0.0.1:4318` (ADR 0071).
It deletes the throwaway account's passkeys before and after, signing in with the auth secret derived from the password to do so.
`apps/web/e2e/instant.spec.ts` checks that signed-in hard loads shift their layout by less than 0.05, that each save of today updates Home and the Journal mark without another read, that a Home load asks for each API path once, that the shell frame paints while `GET /api/auth/me` is held and a 503 keeps it without signing out, that no signed-in page preloads a stylesheet it has not applied once its heading shows (checked in the browser, because the page renders only after the journal key loads), and that the first-run welcome leaves at least six ruled lines with the longest daily question showing (ADR 0073).
`apps/web` Playwright tests require a running local app, a signed-in storage state in an ignored file, and explicit restore opt-in; see its Playwright config.

## Deployment and script checks

`docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml config -q` must pass with the four overlay variables set (`DAYBOOK_SIGNUP_ALLOWLIST=open` counts) and fail with `DAYBOOK_SIGNUP_ALLOWLIST=` or `POSTGRES_PASSWORD=` empty.
`caddy validate` runs on `deploy/Caddyfile` both with the default address and with `-e DAYBOOK_SITE_ADDRESS=https://daybook.example.test`.
Run `bash -n scripts/backup-postgres.sh`, and exercise `--dump-only` then `--check` against a throwaway project such as `daybook-backup-test` (kill the insert loop with `kill -9` in Git Bash, then `down -v`).
`scripts/test-api.sh` also fails when `gofmt` would change a Go file, and prints the Docker command that formats them; it reads each file with carriage returns removed, because `core.autocrlf` gives a Windows checkout CRLF and plain `gofmt -l` would flag every file.
`.gitattributes` checks out `*.sh` and `.githooks/*` with LF, because Bash fails on CRLF scripts and `core.autocrlf` would convert them on a Windows checkout.
It also checks out the API shape fixtures in `apps/api/internal/httpapi/testdata/shapes/` with LF, because `TestResponseShapes` compares their bytes with what the API writes.
