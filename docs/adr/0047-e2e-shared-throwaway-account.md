# 0047. E2E tests share one throwaway account per worker and leave it usable

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Amended: 2026-12-31, the e2e stack runs beside `nowment-self` on its own ports, and reads no settings file (issue #202).
Amended: 2026-12-31, two workers run the tests, each with an account of its own (issue #189).
Amended: 2027-01-01, tests are shared out one by one and not by file, across four shards ([0100](0100-ci-runs-only-what-a-change-can-affect.md)).

## Context

The signed-in Playwright tests of a worker, in both projects, run one after another on the storage state of one throwaway account (`DAYBOOK_E2E_STORAGE_STATE`).
Two workers on one account would overwrite each other, because `POST /api/restore` replaces the whole journal.
A test that changes the account's data or its session changes the starting point of every later test.
Signing out revokes the session it runs in, so a sign-out test run on the shared state would sign every later test out.

## Decision

`test.beforeEach` in `daybook.spec.ts` restores the synthetic backup `e2e/fixtures/daybook-backup.json` through `POST /api/restore`, which also clears version history.
`apps/web/e2e/life.spec.ts` restores the same fixture in its own `test.beforeEach`, so its test that clears the birth date with `PUT /api/settings` leaves the next test the fixture's birth date.
The version history tests (`otherDevice`) write to 2026-09-05, 2026-09-06 and 2026-09-07, which the fixture leaves empty, so each starts from a blank day with no versions.
The sign-out test signs in a session of its own in a fresh context, with the throwaway account's credentials (`DAYBOOK_E2E_EMAIL`, `DAYBOOK_E2E_PASSWORD`), and never uses the shared storage state, so its place in the file does not matter.

`scripts/e2e-ci.sh` signs up two accounts, and `apps/web/playwright.config.ts` runs one worker for each: a worker process loads the config again, so the config gives it its own session, password and journal key before any spec reads them.
A worker with no account of its own fails its tests, so a higher `--workers` cannot make two workers share one, also when the account was made by hand.
A run that writes the accessibility baseline uses one worker, because every scan rewrites the same file.

The stack has ports of its own, 24318 and 24319, so the suite runs on the PC that also runs Nowment without stopping it.
It never reads `deploy/.env` (`COMPOSE_DISABLE_ENV_FILE`), and `deploy/compose.e2e.yaml` fixes its SMTP settings to Mailpit: that file can hold a real mail account, and the sign-up mail of a test run would otherwise go out through it.

## Consequences

Two runs at once on one PC are not supported, because they share the Compose project and the ports.

The fixture must not gain rows for 2026-09-05 to 2026-09-07.
A new test that revokes sessions, changes the password or deletes data the restore does not bring back gets a session or account of its own.

## Code

- `apps/web/e2e/daybook.spec.ts`: `test.beforeEach`, `otherDevice`, test "sign-out confirms and deletes only after success"
- `apps/web/e2e/life.spec.ts`: `test.beforeEach`, test "Life in weeks without a birth date explains the view and leads to Settings and back"
- `apps/web/e2e/fixtures/daybook-backup.json`
- `scripts/e2e-ci.sh`, `deploy/compose.e2e.yaml`, `apps/web/playwright.config.ts`
- `scripts/e2e-account.mjs`
