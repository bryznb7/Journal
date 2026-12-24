# Daybook codebase context

This document is the map of the current running app, and the facts live in the area files under `docs/codebase/` and the pages they link.
An area file with a Code section is an index: its facts have moved to the pages it lists ([ADR 0083](adr/0083-documentation-is-code-in-four-kinds.md)).
Source and tests are authoritative when they disagree with these files.
Specs, plans and reports under `docs/superpowers/` are history, the former Clerk and SQLite migration work among them; they are not the active architecture.
Each sentence in these files sits on its own line, which `apps/web/test/docs.test.ts` checks: it renders the same and keeps diffs and merges small.

## The app

Nowment is a self-hosted multi-user journal application.
The product name is Nowment (`PRODUCT_NAME` in `apps/web/lib/brand.ts`), but internal names keep `daybook` on purpose: the `daybook_session` cookie (renaming signs every user out), the `daybook:*` `localStorage` keys (renaming drops unsent drafts), the `daybook-` service worker cache prefix (renaming strands old caches), the `daybook-keys` IndexedDB database (renaming locks every device until the password is typed again), the Compose project and containers, the `DAYBOOK_*` settings, and `useDaybook`/`DaybookContext`.
Users can write daily entries, thoughts, and goals (the `wishlist` in code and routes); browse dashboard, calendar, memories, and search; choose appearance, a per-device text size and a birth date, from which Life in weeks draws their weeks; export or restore their own content; and import past writing from Day One, Journey, Markdown or text files, or a Nowment backup.
Users can also set a daily reminder: an opt-in push notification, one per account, sent when the day has no entry yet.
Users can add photos and audio clips to a day or a thought, up to 1 GiB per account, and download them all as a zip.
Users can also give a day or a thought one place: a typed name, a position the browser finds once on request, or both, with a link to OpenStreetMap and no map or geocoder in the app.
The journal is end-to-end encrypted: the browser seals every entry, version, thought, thought type, goal text and place with a journal key that only the password or the recovery key unlocks, so the server stores and backs up only envelopes, and search runs in the browser.
Photos and audio are sealed with the same key, kept as files on the `daybook-media` volume with one database row each, and backed up as ciphertext.

## Where the facts live

| Area file or page | Read it when your work touches |
| --- | --- |
| [`docs/codebase/web.md`](codebase/web.md), an index of its pages | `apps/web`: pages, the shell, encryption in the browser and the journal key, photos and audio in the browser, places in the browser, search, autosave and drafts, Markdown reading, the landing page and its site notice, feature flags (`apps/web/lib/flags.json`), appearance, the installable app |
| [`docs/codebase/accounts.md`](codebase/accounts.md), an index of its pages | sign-up, sign-in, sessions and signed-in devices, two-factor sign-in, passkeys, passwords and the auth secret, journal keys and password resets, rate limits, the bot check, email links, mail sending |
| [`docs/codebase/api.md`](codebase/api.md), an index of its pages | product routes, encryption routes and envelopes, photo and audio routes and files, place routes, reminders, queries, migrations, release order, backup and restore, journal import, the storage cap |
| [`docs/codebase/operations.md`](codebase/operations.md), an index of its pages | `deploy/`, settings, the volumes, the proxy and its headers, logs, the backup (with `media.tar`), alert and usage scripts, the Google Play settings |
| [`docs/codebase/testing.md`](codebase/testing.md), an index of its pages | tests, `scripts/ci.sh`, `scripts/test-api.sh`, the CI workflow, the linters, the secret scan, coverage floors, accessibility scan and N-1 job |
| [`docs/codebase/workflows.md`](codebase/workflows.md), an index of its pages | the `/sdlc` development lifecycle with its large, incident, deps, improve and measures paths, its release stage and hotfix route, the `plan-chain` skill, `scripts/sdlc-labels.mjs`, `scripts/sdlc-release.mjs` and `scripts/sdlc-measures.mjs`, `scripts/flags.mjs`, `docs/agents/`, the `bug-hunt` and `docs-drift` sweeps, the `delete-comment` skill, `scripts/ops-check.mjs` |
| [`docs/tutorials/`](tutorials/README.md) | the first run of Nowment on a Windows computer |
| [`docs/how-to/`](how-to/README.md) | developer tasks, and operator tasks on the production server and the owner's PC: backup, launch, deploy, rollback, restore, operations, breaches, secrets, invitations and Google Play |
| [`docs/reference/`](reference/README.md) | facts to look up: the pages of the areas already moved out of `docs/codebase/`, backups and settings edge cases, and personal data: the register `docs/reference/personal-data.md` (what is held, why, where, who can read it, how long, how it is deleted, the outside parties and the known differences with the public texts), which a `privacy-impact` change updates by `.claude/skills/sdlc/references/privacy.md` |
| [`docs/explanation/`](explanation/README.md) | why the parts are where they are: the C4 context and container diagrams and the end-to-end encryption boundary, in `docs/explanation/architecture.md` |
| [`SECURITY.md`](../SECURITY.md) | how a vulnerability is reported, which release is supported, and `/.well-known/security.txt` |

How the web app looks (the Day Leaf tokens, type, layout, components, focus, motion, dark mode and print) is recorded in [`apps/web/DESIGN.md`](../apps/web/DESIGN.md); read it, with [Design tokens](reference/design-tokens.md) and the reference page of the screen, before changing a screen's design.

## Decisions

Code carries no comments; `scripts/comments.mjs` enforces it with a ratchet (see [Script and docs tests](reference/script-and-docs-tests.md#comments)).
The reasons behind the code live in the architecture decision records under [`docs/adr/`](adr/README.md), and known shortcuts live in GitHub issues.
Read the ADRs for an area before changing a decision there.

## Before you finish

Before finishing any code or configuration change, compare its diff with these files and update changed facts.
The verification gate in `AGENTS.md` must pass.
