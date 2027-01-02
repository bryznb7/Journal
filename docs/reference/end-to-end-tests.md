# End-to-end tests

Use this page to look up how `scripts/e2e-ci.sh` builds its stack, what the specs share, and which tests need extra settings.
To run them, follow [Run the end-to-end tests](../how-to/run-the-end-to-end-tests.md).

## The stack

- `scripts/e2e-ci.sh` is the end-to-end gate: it starts Compose project `nowment-e2e` from `deploy/compose.yaml` and `deploy/compose.e2e.yaml` (`up --build --wait`, with `NOWMENT_ORIGIN=http://localhost:24318`, so passkeys are on, and `NOWMENT_CONTACT_EMAIL=help@example.test`), signs up two fresh accounts, one for each Playwright worker, with `scripts/e2e-account.mjs` (derive the auth secret from the email and password as the browser does, register and verify with it through the Mailpit link, then set up the journal keys with the three default thought types sealed; loopback origins only; it writes the ignored `apps/web/.auth/e2e-0.json` and `e2e-1.json` storage states, and each account's email, password, id and raw journal key for the specs), runs every Playwright test in both projects with `NOWMENT_E2E_BASE_URL` set to the origin without a trailing slash (the specs send it as the `Origin` header), prints the api, web and proxy logs on failure, and removes the project and its volumes.
- `deploy/compose.e2e.yaml` publishes the app on port 24318 and the Mailpit inbox on 24319, so the run and the `nowment-self` stack share no port, and fixes the SMTP settings to Mailpit.
  The script also sets `COMPOSE_DISABLE_ENV_FILE` and unsets `COMPOSE_ENV_FILES`, because Compose otherwise reads `deploy/.env`, where a local stack can keep real SMTP settings.
- Both Playwright projects use `channel: "chromium"`, the full Chromium in its headless mode, because the default headless shell reports `Notification.permission` as `denied` whatever a test grants; `playwright install chromium` downloads both.
  The reminder tests in `nowment.spec.ts` therefore use the browser's own permission: a fresh context is undecided, `grantPermissions(["notifications"])` allows and `grantPermissions([])` blocks.
- Extra arguments go to `playwright test`; the Turnstile tests stay skipped because the stack has no site key.
- With `NOWMENT_E2E_RELEASE_ENV` naming a `release.env` file, it adds `deploy/compose.release.yaml`, which runs the api and web `ghcr.io` images by tag and digest and cannot build, and starts the stack with `up -d --wait`, without `--build`.
  It first checks the file holds exactly `NOWMENT_VERSION` (12 hex characters), `NOWMENT_API_DIGEST` and `NOWMENT_WEB_DIGEST` (`sha256:` and 64 hex characters), each once and nothing else, and otherwise exits 1 naming the line number, never the value; it reads the file rather than sourcing it.
- `NOWMENT_E2E_ACCOUNTS` lists one `KEY=VALUE` file per account, which `e2e-account.mjs --env-out` appends to and the script deletes at the end; `playwright.config.ts` starts one worker for each and loads that worker's file, so two workers never change the same journal ([ADR 0047](../adr/0047-e2e-shared-throwaway-account.md)).
  Playwright shares out whole files per project, so the tests of one file still run in order in one worker.

## Helpers the specs share

- The journal key in a browser lives only in IndexedDB, which a storage state does not carry, so `apps/web/e2e/journal.ts` gives the specs a `test` whose `page` first opens `/offline.html` and stores the key there under the account's id, as an unlock does.
- The same module seals what the specs send or mock with the app's own `lib/vault.ts` and `lib/backup.ts`: `restoreBackup` restores `e2e/fixtures/nowment-backup.json` (or a variant) as a sealed backup, `saveDay` and `readDay` write and read a day as another device would, `sealMemories` and `sealWishes` seal mocked responses, `openSealed` opens a captured request body, and `authSecret` derives the password a direct API sign-in sends; writes carry `X-Nowment-Contract`.
- Every spec takes its `test` from `apps/web/e2e/browser.ts` (or from `journal.ts`, which builds on it), whose browser turns conditional passkey mediation off in every context, so only the "Sign in with a passkey" button starts a passkey sign-in: otherwise every `/sign-in` load would spend one of the 50 passkey begins the API allows an IP address in 15 minutes, which `passkeys.spec.ts` needs.
- The test "loading /sign-in spends none of the passkey begin limit" in `public-pages.spec.ts` checks it in the browser, and `apps/web/test/e2e-browser.test.ts` fails when another e2e file takes `test` from `@playwright/test`.
- A spec that compares a date with what the app shows reads the day around the navigation that shows it, never once at the start of the test, so a run across midnight cannot fail: `daysDuring` in `apps/web/e2e/today.ts` returns the day before and after an action (one or two days) and `oneOf` matches either, or the spec reads the app's own day from a link it renders (`pathDay`), as the Life in weeks test does with "Open today’s page"; `apps/web/test/e2e-today.test.ts` pins the helpers and the specs that use them.

## Passkeys

- No e2e test covers the autofill sign-in: `apps/web/test/passkeys.test.ts` runs its helpers and checks by source match how the sign-in page uses them.
- The passkey test meets the unlock screen after its passkey sign-in and unlocks with the password, which covers the unlock form.
- `apps/web/e2e/passkeys.spec.ts` adds a passkey through Chrome's virtual authenticator (the DevTools protocol's `WebAuthn` domain), signs out, signs in with "Sign in with a passkey" and removes it; it needs the same two variables and skips on an IP-address base URL such as the local default `http://127.0.0.1:4318` (ADR 0071).
  It deletes the throwaway account's passkeys before and after, signing in with the auth secret derived from the password to do so.

## Public pages, headers and offline

- `apps/web/e2e/old-names.spec.ts` seeds a browser with the cookie, storage keys, key database and cache of before the rename (ADR 0098), then checks that the sign-in, the unlocked state, the draft and the theme survive, that signing out clears both sets of names, and that the offline page finds today's draft.
- `apps/web/e2e/public-pages.spec.ts` is the signed-out check; its legal-page mailto assertion runs only when `NOWMENT_E2E_EXPECT_CONTACT` is set to the address the server under test was given.
- `scripts/e2e-ci.sh` turns every registered feature flag on (`NOWMENT_FLAGS` from `node scripts/flags.mjs all`), so the e2e run sees each flag only on, and sets `NOWMENT_NOTICE` to a sample sentence that the test "the signed-out landing page shows the site notice in both themes" expects through `NOWMENT_E2E_EXPECT_NOTICE`, with a screenshot in the light and the dark theme.
- The e2e test "every page sends one nonce CSP and reports no violation" in `public-pages.spec.ts` checks exactly one nonce policy and no `securitypolicyviolation` event on public pages, and on signed-in pages when `NOWMENT_E2E_STORAGE_STATE` is set; other tests there cover the 404 pages, the nonce changing per load and the dark theme on `offline.html`, and `nowment.spec.ts` covers the `storage_full` and `client_outdated` save states and the Reload button.
  These tests run through Caddy on a throwaway stack with the production build: in CI through `scripts/e2e-ci.sh`, and by hand against a local stack.
- `apps/web/test/service-worker.test.ts` covers `sw.js`; the offline behaviour also needs [a check by hand](../how-to/check-by-hand.md#offline-page).

## Accessibility scan

- `apps/web/e2e/a11y.spec.ts` runs axe with the WCAG 2.0 to 2.2 A and AA rules over the pages listed in `apps/web/e2e/a11y-routes.ts`, signed out and signed in, in both projects and in the light and the dark theme.
  It also scans the dialogs, menus and forms listed as `SURFACES` in that file, each opened on its page by the spec's `OPEN` entry of the same name; a surface that only one project shows names it in `only`.
  One page load serves both themes: the restored appearance is "system", and the scan switches the emulated colour scheme and checks that the page followed.
- The scan first restores the synthetic backup, so the pages hold the same content whatever ran before it, and saves one day twice so its version history has something to show.
- Each scan first checks the page's heading and final path, so a redirect to sign-in or a lock screen fails instead of being scanned.
- An existing thought is scanned under the key `/thoughts/:id` and the missing-thought page under `/thoughts/missing`.
- `apps/web/e2e/a11y-baseline.json` holds the violating node count per project, theme, page, open surface and rule (`mobile dark /dashboard + account menu`; a light key names no theme), and is empty when nothing has a violation.
- A higher or new count fails with the rule, its help text and up to three selectors, and a lower count fails until the baseline is lowered.
- `NOWMENT_A11Y_WRITE_BASELINE=1 bash scripts/e2e-ci.sh a11y.spec.ts` writes the counts instead of comparing, with one worker, and each scan then fails so that a write run never counts as a pass; with `CI` set, a write run fails before scanning.
- `apps/web/test/a11y-routes.test.ts` fails when a `page.goto` call with a literal or template path in a spec opens a page the scan does not list (paths held in variables, as in loops, are not checked), and when a count is higher than at the merge base of `HEAD` and `origin/main`; when it cannot read that copy it prints `not compared:` with the reason.

## Tests that need a setting

- The bot check e2e test in `apps/web/e2e/auth.spec.ts` runs only when `NOWMENT_E2E_TURNSTILE=1`, meaning the app under test has the Cloudflare test site key `1x00000000000000000000AA`.
- With that flag `public-pages.spec.ts` waits for the widget's token instead of network idle on `/sign-up`, `/forgot-password` and `/verify-email`, because Turnstile's iframe keeps a request open, and expects the test key's fixed token in the resend body.
- The sign-out e2e test runs only when `NOWMENT_E2E_EMAIL` and `NOWMENT_E2E_PASSWORD` are set.
- `apps/web` Playwright tests require a running local app, a signed-in storage state in an ignored file, and explicit restore opt-in; see its Playwright config.

## Shell and loading

- `apps/web/e2e/instant.spec.ts` checks that signed-in hard loads shift their layout by less than 0.05, that each save of today updates Home and the Journal mark without another read, that a Home load asks for each API path once, that the shell frame paints while `GET /api/auth/me` is held and a 503 keeps it without signing out, that no signed-in page preloads a stylesheet it has not applied once its heading shows (checked in the browser, because the page renders only after the journal key loads), and that the first-run welcome leaves at least six ruled lines with the longest daily question showing (ADR 0073).
- `apps/web/e2e/pages-ahead.spec.ts` checks that the tabs and the previous day open while every request is held, that they are fetched only after the first load and hold the same bytes for a signed-out visitor, that data saver turns this off, that unsent text is sent before the editor goes, that the Journal tab follows the day past midnight, that a page is kept for an hour, that a page file that failed costs only a full page load, that a tap on a quiet connection keeps the editor until the server answers, and that a lost session, a sign-out, an outdated page and a dead or silent connection end where they should (ADR 0115).
- `apps/web/e2e/kept-pages.spec.ts` checks that a day and Home seen before show while every read is held, cannot be written on until it answers and do not move or take focus then, that a change from a second browser replaces them, that a draft, a person's own change, a sign-out or account change in another tab, a 401, a lock and a restore never show the old text, that nothing is stored, and that a failed check says so (ADR 0117).
