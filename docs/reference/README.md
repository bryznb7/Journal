# Reference

Each page here lists facts to look up, not steps to follow.

## Find your way

- [Code areas](code-areas.md): the six areas of the code, and the pages that hold the facts of each.

## Web app

- [App shell](app-shell.md): the session check, the sidebar, the account menu, dates, dialogs and feature flags.
- [Home page](home-page.md): what Home shows, in which order, and where its numbers come from.
- [Year, week and life reviews](reviews.md): the year in review, the week review and Life in weeks.
- [Journal page](journal-page.md): the editor, the days navigation, the margin and the version history dialog.
- [Autosave and version history](autosave-and-version-history.md): drafts, save states, and when a version is copied.
- [Memories page](memories-page.md): a date's memories and the "Other days" timeline.
- [Thoughts page](thoughts-page.md): the list, its filters, the quick capture and the editor.
- [Goals page](goals-page.md): how goals are listed, moved forward, finished and edited.
- [Search](search.md): what the search window finds, and how tags and filters work.
- [Settings page](settings-page.md): the layout, when a setting saves, and the daily reminder.
- [Account panes](account-panes.md): the Security and Signed-in devices panes.
- [Auth forms](auth-forms.md): sign-up, sign-in, verification and reset forms.
- [Encryption in the app](encryption-in-the-app.md): what seals and opens the journal, and the key screens.
- [Photos and audio in the app](photos-and-audio-in-the-app.md): adding, sealing, showing and downloading them.
- [Places in the app](places-in-the-app.md): building, sealing and showing a place.
- [Journal import in the app](journal-import-in-the-app.md): the files the Import pane reads and how it sends them.
- [Markdown](markdown.md): which Markdown is read, and where it shows as plain text.
- [Print view](print-view.md): choosing the days, the view and the paper.
- [Public pages](public-pages.md): the landing page, Help, account deletion, the 404 pages and the well-known files.
- [Legal pages](legal-pages.md): how the privacy and terms pages are built, and the facts they state.
- [Design tokens](design-tokens.md): colours, type, shared primitives and themes.
- [Installed app and service worker](installed-app.md): the manifest, the service worker and the offline page.

## Accounts and security

- [Account data and routes](account-data-and-routes.md): where account data is stored, the account routes and their body limits.
- [Sign-in and sessions](sign-in-and-sessions.md): how a password sign-in is checked, what a session holds and what ends it.
- [Rate limits](rate-limits.md): how often the account routes can be called.
- [Journal keys and password resets](journal-keys-and-password-resets.md): how the wrapped journal keys are stored and replaced.
- [Two-factor sign-in](two-factor-sign-in.md): authenticator codes and recovery codes.
- [Passkeys](passkeys.md): how passkeys are stored, added, used and removed.
- [Sign-up and the bot check](sign-up-and-bot-check.md): who may register, and what the bot check answers.
- [Account email](account-email.md): verification, reset and email-change links, and how mail is sent.

## API and storage

- [HTTP API](openapi.yaml): every route as an OpenAPI 3.1 document, with its parameters, bodies, answers and whether it needs a session.
- [API process and jobs](api-process-and-jobs.md): what the API starts, which package owns what, and the background jobs.
- [Product routes](product-routes.md): health, the private routes, memories, reviews and version history.
- [Reminders](reminders.md): when a reminder is sent, and how the scheduler claims and retries it.
- [Request conventions](request-conventions.md): request headers, response shape fixtures and the version handshake.
- [Encryption and envelopes](encryption-and-envelopes.md): what an envelope is, the write gate and the encryption routes.
- [Photos and audio in the API](photos-and-audio-in-the-api.md): files, limits and routes for photos and audio.
- [Places in the API](places-in-the-api.md): how a place is stored and set.
- [Migrations](migrations.md): what each migration adds and what its down file loses.
- [Database schema](database-schema.md): every table, column, constraint, index, trigger and function, generated from the migrations.
- [Backup and restore in the API](backup-and-restore-in-the-api.md): the per-account backup, restore, and the limit on heavy reads.
- [Journal import in the API](journal-import-in-the-api.md): what `POST /api/import` accepts and writes.
- [Storage cap](storage-cap.md): how much text an account can store, and how it is counted.

## Operations

- [Compose stack](compose-stack.md): the containers, images, volumes and ports, locally and in production.
- [Settings](settings.md): what each setting does, which service reads it, and what an empty or wrong value does.
- [Security headers and logs](security-headers-and-logs.md): the headers each response carries and what the logs may hold.
- [Server scripts](server-scripts.md): what the backup, alert, storage and usage scripts read and print.
- [Backups](backups.md): what `scripts/backup-postgres.sh` does in a nightly run and in a `--check` run on the server, and what `scripts/backup-postgres.ps1` does on a Windows PC.
- [Production settings edge cases](production-settings-edge-cases.md): how the invite list, backups and time zones behave at their edges.
- [Operations checks](operations-checks.md): what `scripts/ops-check.mjs` checks, prints and refuses.
- [Personal data register](personal-data.md): each kind of personal data Nowment keeps, why, where, who can read it, for how long, and how it is deleted.

## Verification

- [CI and release workflows](ci-and-release-workflows.md): what each GitHub Actions workflow runs and leaves behind.
- [Local gate](local-gate.md): what `scripts/ci.sh` and the pre-push hook run, and what each step fails on.
- [Script and docs tests](script-and-docs-tests.md): the tests under `test/`, and how docs and comments are checked.
- [Web unit tests](web-tests.md): what `npm --prefix apps/web test` runs.
- [Go checks](go-checks.md): what `scripts/test-api.sh` runs and on which databases.
- [End-to-end tests](end-to-end-tests.md): the throwaway stack, the shared helpers and the accessibility scan.
- [Load test](load-test.md): what `scripts/load-test.mjs` does and how it reports.

## Development workflow

- [Lifecycle paths](lifecycle-paths.md): what each `/sdlc` path does, which file it follows and which gates it has.
- [Lifecycle scripts and labels](lifecycle-scripts-and-labels.md): the scripts behind `/sdlc` and the GitHub labels.
- [Sweeps and comment removal](sweeps-and-comment-removal.md): what `bug-hunt`, `docs-drift` and `delete-comment` read and report.
