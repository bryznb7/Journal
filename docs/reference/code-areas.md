# Code areas

Use this page to find the pages that hold the facts of the code you are about to change.
It divides the code into six areas.
The `bug-hunt` and `docs-drift` sweeps read the same list: each area gets its own finder, and the name in the second column sweeps that area alone.

| Area | Sweep name | Read it when your work touches |
| --- | --- | --- |
| [Web app](#web-app) | `web` | `apps/web`: pages, the shell, encryption in the browser and the journal key, photos and audio in the browser, places in the browser, search, autosave and drafts, Markdown reading, the landing page and its site notice, feature flags (`apps/web/lib/flags.json`), appearance, the installable app |
| [Accounts and security](#accounts-and-security) | `accounts` | sign-up, sign-in, sessions and signed-in devices, two-factor sign-in, passkeys, passwords and the auth secret, journal keys and password resets, rate limits, the bot check, email links, mail sending |
| [API and storage](#api-and-storage) | `api` | product routes, encryption routes and envelopes, photo and audio routes and files, place routes, reminders, queries, migrations, release order, backup and restore, journal import, the storage cap |
| [Operations](#operations) | `operations` | `deploy/`, settings, the volumes, the proxy and its headers, logs, the backup (with `media.tar`), alert and usage scripts, the Google Play settings |
| [Verification](#verification) | `testing` | tests, `scripts/ci.sh`, `scripts/test-api.sh`, the CI workflow, the linters, the secret scan, coverage floors, accessibility scan and N-1 job |
| [Development workflow](#development-workflow) | `workflows` | the `/sdlc` development lifecycle with its large, incident, deps, improve and measures paths, its release stage and hotfix route, `scripts/sdlc-labels.mjs`, `scripts/sdlc-release.mjs` and `scripts/sdlc-measures.mjs`, `scripts/flags.mjs`, `docs/agents/`, the `bug-hunt` and `docs-drift` sweeps, the `delete-comment` skill, `scripts/ops-check.mjs` |

Every page under `docs/tutorials/`, `docs/how-to/`, `docs/reference/` and `docs/explanation/` is listed under at least one area, which `apps/web/test/docs.test.ts` checks.

## Web app

Code:

- `apps/web/app/`, `apps/web/components/` and `apps/web/features/`: the routes, the shell and the screens.
- `apps/web/lib/`: encryption, drafts, search, import, dates and the other helpers, with the flag registry `apps/web/lib/flags.json`.
- `apps/web/public/`: the service worker, the offline page, icons and fonts.
- `apps/web/proxy.ts` and `apps/web/next.config.ts`: the page security headers, the 404 answers of signed-in routes and the redirects.
- `apps/web/DESIGN.md`: how the app looks.

Pages:

- [App shell](app-shell.md)
- [Home page](home-page.md)
- [Year, week and life reviews](reviews.md)
- [Journal page](journal-page.md)
- [Autosave and version history](autosave-and-version-history.md)
- [Memories page](memories-page.md)
- [Thoughts page](thoughts-page.md)
- [Goals page](goals-page.md)
- [Search](search.md)
- [Settings page](settings-page.md)
- [Account panes](account-panes.md)
- [Auth forms](auth-forms.md)
- [Encryption in the app](encryption-in-the-app.md)
- [Photos and audio in the app](photos-and-audio-in-the-app.md)
- [Places in the app](places-in-the-app.md)
- [Journal import in the app](journal-import-in-the-app.md)
- [Markdown](markdown.md)
- [Print view](print-view.md)
- [Public pages](public-pages.md)
- [Legal pages](legal-pages.md)
- [Design tokens](design-tokens.md)
- [Installed app and service worker](installed-app.md)
- [What Nowment is, and why some names say daybook](../explanation/what-nowment-is.md)
- [Writing without a connection](../explanation/offline-writing-and-drafts.md)
- [Why a stale session looks signed in](../explanation/stale-sessions.md)

## Accounts and security

Code:

- `apps/api/internal/auth/`: accounts, sessions, signed-in devices, two-factor sign-in, passkeys, journal keys and resets, rate limits, the bot check and mail.
- `apps/api/internal/config/`: the sign-up list, the Turnstile keys, the mail settings and the legal values the api checks at start.
- `apps/web/lib/crypto.ts` and `apps/web/lib/journal-keys.ts`: the auth secret and the wrapped keys the browser sends.
- `apps/web/lib/passkeys.ts`, `apps/web/lib/two-factor.ts` and `apps/web/lib/sessions.ts`: the browser's helpers for the account routes.

Pages:

- [Account data and routes](account-data-and-routes.md)
- [HTTP API](openapi.yaml)
- [Sign-in and sessions](sign-in-and-sessions.md)
- [Rate limits](rate-limits.md)
- [Journal keys and password resets](journal-keys-and-password-resets.md)
- [Two-factor sign-in](two-factor-sign-in.md)
- [Passkeys](passkeys.md)
- [Sign-up and the bot check](sign-up-and-bot-check.md)
- [Account email](account-email.md)
- [Why sign-in works this way](../explanation/sign-in-and-journal-keys.md)
- [Send real email from a local stack](../how-to/send-real-email-from-a-local-stack.md)

## API and storage

The sign-in, session and account side of the API is the [accounts area](#accounts-and-security).

Code:

- `apps/api/cmd/api/`: start-up, settings and background jobs.
- `apps/api/internal/httpapi/`: the product routes and the request conventions.
- `apps/api/internal/oldnames/`: the old cookie and header names the API still accepts.
- `apps/api/internal/postgres/`: storage, tenant scoping, the storage cap and the counters, with the sqlc output in `apps/api/internal/postgres/gen/`.
- `apps/api/internal/envelope/`, `apps/api/internal/media/`, `apps/api/internal/reminder/` and `apps/api/internal/push/`: envelopes, photo and audio files, and reminders.
- `apps/api/internal/daily/`, `apps/api/internal/thoughts/`, `apps/api/internal/wishlist/`, `apps/api/internal/settings/` and `apps/api/internal/encryption/`: the rules of a day, a thought, a goal, the settings and the encryption state.
- `apps/api/internal/backup/`, `apps/api/internal/journalimport/` and `apps/api/internal/readmodels/`: backups, imports, and the read models of the dashboard, memories and reviews.
- `apps/api/db/`: migrations and queries.

Pages:

- [HTTP API](openapi.yaml)
- [API process and jobs](api-process-and-jobs.md)
- [Product routes](product-routes.md)
- [Reminders](reminders.md)
- [Request conventions](request-conventions.md)
- [Encryption and envelopes](encryption-and-envelopes.md)
- [Photos and audio in the API](photos-and-audio-in-the-api.md)
- [Places in the API](places-in-the-api.md)
- [Migrations](migrations.md)
- [Database schema](database-schema.md)
- [Backup and restore in the API](backup-and-restore-in-the-api.md)
- [Journal import in the API](journal-import-in-the-api.md)
- [Storage cap](storage-cap.md)
- [How releases stay compatible](../explanation/compatible-releases.md)
- [Add a migration](../how-to/add-a-migration.md)

## Operations

The production runbook (launch, go/no-go gates, deploy, rollback, restore, backup, rotation) is the how-to pages listed here and in the README "Production server" section.

Code:

- `deploy/`: the Compose files, the Caddyfile and `deploy/.env.example`.
- `start.cmd`: starts the local stack.
- `scripts/move-to-nowment.ps1` and `scripts/move-compare.sql`: the data move to the Nowment names on a Windows PC.
- `scripts/backup-postgres.sh`, `scripts/backup-postgres.ps1`, `scripts/db-counts.sql`, `scripts/ops-alert.sh`, `scripts/storage-bytes.sql` and `scripts/usage-counts.sql`: backups, alerts and counts.
- `apps/web/proxy.ts`: the page security headers.
- `apps/api/internal/auth/mail.go`: the daily mail count.
- `.github/dependabot.yml`: version updates.

Pages:

- [Compose stack](compose-stack.md)
- [Settings](settings.md)
- [Security headers and logs](security-headers-and-logs.md)
- [Server scripts](server-scripts.md)
- [Backups](backups.md)
- [Production settings edge cases](production-settings-edge-cases.md)
- [Personal data register](personal-data.md)
- [Why the stack and proxy are arranged this way](../explanation/stack-and-proxy.md)
- [Why Nowment is built this way](../explanation/architecture.md)
- [Back up the local database](../how-to/back-up-the-local-database.md)
- [Move the PC to the Nowment names](../how-to/move-the-pc-to-the-nowment-names.md)
- [Launch the production server](../how-to/launch-the-production-server.md)
- [Migrate the PC data to the server](../how-to/migrate-the-pc-data-to-the-server.md)
- [Deploy a release](../how-to/deploy-a-release.md)
- [Roll back a release](../how-to/roll-back-a-release.md)
- [Restore production](../how-to/restore-production.md)
- [Retire a production machine](../how-to/retire-a-production-machine.md)
- [Run the restore drill](../how-to/run-the-restore-drill.md)
- [Operate the server](../how-to/operate-the-server.md)
- [Respond to a breach](../how-to/respond-to-a-breach.md)
- [Rotate secrets](../how-to/rotate-secrets.md)
- [Invite someone](../how-to/invite-someone.md)
- [Publish on Google Play](../how-to/publish-on-google-play.md)
- [Run the local stack](../how-to/run-the-local-stack.md)
- [Set up Nowment locally](../tutorials/set-up-nowment-locally.md)

## Verification

What a test asserts is in the test itself.

Code:

- `test/`: the tests of the scripts, the skills and the docs.
- `apps/web/test/` and `apps/web/e2e/`: the web unit tests and the end-to-end tests.
- `scripts/ci.sh`, `scripts/test-api.sh`, `scripts/coverage.mjs`, `scripts/comments.mjs`, `scripts/docs-check.mjs`, `scripts/prose.sh`, `scripts/schema-doc.sh`, `scripts/schema-doc.sql` and `scripts/docker-up.sh`: the gate, its checks, and the script that starts Docker for them.
- `scripts/next-number.mjs`: the next migration or ADR number that no branch holds.
- `scripts/ci-plan.mjs`: which CI jobs run, and whether a pull request may merge.
- `scripts/e2e-ci.sh`, `scripts/e2e-account.mjs`, `scripts/n1.mjs`, `scripts/n1-compat.sh` and `scripts/load-test.mjs`: the runs against a throwaway stack.
- `scripts/store-assets.mjs`: the Google Play images.
- `.github/workflows/` and `.githooks/pre-push`: CI, releases and the pre-push hook.

Pages:

- [CI and release workflows](ci-and-release-workflows.md)
- [Local gate](local-gate.md)
- [Script and docs tests](script-and-docs-tests.md)
- [Web unit tests](web-tests.md)
- [Go checks](go-checks.md)
- [End-to-end tests](end-to-end-tests.md)
- [Load test](load-test.md)
- [Run the checks](../how-to/run-the-checks.md)
- [Run the end-to-end tests](../how-to/run-the-end-to-end-tests.md)
- [Check by hand what no test covers](../how-to/check-by-hand.md)
- [Regenerate the Play listing images](../how-to/regenerate-the-play-listing-images.md)

## Development workflow

Code:

- `.claude/skills/`: the `sdlc`, `bug-hunt`, `docs-drift` and `delete-comment` skills, and `run-nowment`, which runs the app on its own throwaway stack and drives it in a browser.
- `scripts/sdlc-labels.mjs`, `scripts/sdlc-release.mjs`, `scripts/sdlc-measures.mjs` and `scripts/flags.mjs`: labels, the deploy log, the monthly measures and feature flags.
- `scripts/ops-check.mjs`: the checks from outside the server.
- `docs/agents/`: the settings Matt's skills read.
- `evals/`: replays of recurring agent failures that score `AGENTS.md`, the skills and the scripts (`evals/README.md`).

Pages:

- [Lifecycle paths](lifecycle-paths.md)
- [Lifecycle scripts and labels](lifecycle-scripts-and-labels.md)
- [Operations checks](operations-checks.md)
- [Sweeps and comment removal](sweeps-and-comment-removal.md)
- [How a change travels](../explanation/development-lifecycle.md)
- [Check the server from outside](../how-to/check-the-server-from-outside.md)
- [Run a sweep](../how-to/run-a-sweep.md)
