# Dearo handoff

Last updated: 2026-12-08 by the orchestrator session. This pass merged to `main` as PR #98, followed by Dependabot #100 to #103; the branch `ccr-e413a133-dgosfv` now carries only the Node 26 change.
This file is the entry point for whoever takes the project next: what Dearo is, where it stands, what is in flight, what only the owner can do, and how to verify work.
Facts about the running code live in `docs/CODEBASE.md` and `docs/codebase/*.md`; reasons live in `docs/adr/`. When this file and those disagree, they win; fix this file.

## What Dearo is

A self-hosted, multi-user private journal: one page a day (Markdown, autosave, offline drafts, version history), quick "thoughts" with tags, goals, Home, week and year review, memories / On this day, search, Web Push reminders, two-factor sign-in, export and restore.
Go API (`apps/api`) and Next.js 16 web app (`apps/web`) on PostgreSQL 18, behind Caddy, run by Docker Compose (`deploy/`).
Public name Dearo; internal identifiers keep `daybook` on purpose (cookie, `localStorage` keys, cache prefix: renaming them signs people out or drops drafts).
Read `AGENTS.md` first: no code comments (ratchet), spec then build, failing test first for bugs, docs kept current, owner-only actions.

## Product direction (owner decisions)

- Launch roadmap: `docs/superpowers/specs/2026-11-17-public-launch-roadmap-design.md`: private server (stage 0), public web (1), Google Play as a TWA (2), App Store via Capacitor with native push (3). Free; English only; no social features.
- Privacy promise: private from other users and outsiders; no end-to-end or app-level encryption (the key would sit on the same server); the privacy text says the operator can technically read entries.
- Chosen 2026-12-07 for launch, after competitor research (`docs/superpowers/reports/2026-12-07-competitive-landscape.md`): journal import (Day One, Journey, Markdown folders, Dearo backups), print / save as PDF for a date range, passkey sign-in, and building the Life in weeks view. Not chosen now: mood check-in, photos, idle app lock, encryption at rest.

## Where the project stands

Code for stages 0 and 1 is built (invite-only and open sign-up, Turnstile bot check, SMTP, legal and help pages, nonce CSP, version handshake, monitoring scripts, backups, load test, Play prerequisites).
What remains for launch is mostly owner work on the server: README "Production server" steps O1 to O7 and the go/no-go gates AC-11 to AC-24, the lawyer's review of the legal text, then `DAYBOOK_LEGAL_STATUS=final`.

### Done in this pass (on `ccr-e413a133-dgosfv`, verified)

| Change | Why | Issues, ADR |
|---|---|---|
| fix(api): `\x0b` in blank-entry SQL | `E'\v'` is the letter v before PostgreSQL 18; entries of only "v" counted as blank | ADR 0019 |
| build(deps): no PostgreSQL major bumps | Dependabot #92 (18 to 19) would have left production unable to start its database | ADR 0068 |
| perf(api): index search and On this day | Migration 000014 (`pg_trgm`, stored `search_vector`, GIN); search 0.9 s to 4 ms on a 10-year account | #60 #62 #66, ADR 0063 |
| fix(api,web): version previews | Version history no longer sends 20 full texts (up to 80 MiB); previews plus one full text on demand | #72, ADR 0064 |
| fix(api): lease reminder claims | Migration 000015 `reminder_claims`: crash-safe leases, every claimed time remembered, bounded send pool; the claim skips an account locked by a delete or a write instead of waiting | #63 #64 #65, ADR 0026 |
| fix(auth): privacy memory promise | Limiter pruned by ticker, email-change budget keyed by HMAC, unbiased recovery codes, migration 000016 persisted mail count, shared legal-value check | #90 #56 #58 #57 #61, ADR 0066 |
| perf(api): storage counter | Migration 000017 trigger-kept `users.storage_bytes`; capped saves 3x faster at the cap | #71 #70 #69, ADR 0067 |
| feat: Life in weeks | `/life` draws the weeks of a life from the birth date and the written days (`GET /api/review/written-days`) | ADR 0072 |
| feat(web): print or save as PDF | Settings > Print or save as PDF and `/print?from=&to=`, laid out by the browser from the journal-only read; "Print this year" on the year review | ADR 0070 |
| feat(auth): passkeys | Migration 000018; sign in with a passkey (also skips the two-factor code), add, rename and remove in Security; off on an IP-address origin | ADR 0071 |
| fix(auth): password change or reset removes passkeys | A passkey added by an intruder no longer survives the owner's reset; lock order fixed (a passkey sign-in during a password change deadlocked; a registration could outlive it) | ADR 0071, 0004 |
| feat: journal import | Settings > Import reads Day One, Journey, Markdown or text files and Dearo backups in the browser and sends only dated text to `POST /api/import` (preview, then skip, add below or replace); no migration | ADR 0069 |
| test(e2e): CI stack on `localhost` | `scripts/e2e-ci.sh` now uses `http://localhost:4318`, so the passkey e2e test runs in CI; its cleanup now finds the Compose file after the `cd` | ADR 0071 |
| fix: cross-screen correctness (U2) | Real 404s for bad signed-in route params, goal end date three months on, default thought types for new accounts, a past year's own months in the year review, This week kept out of Other days, thought tags once and a real thought not-found, landing wording while legal is draft, cancelled requests answer 499 and log nothing, e2e reads today around each navigation | #77, ADR 0074, 0017 |
| fix(import): review findings (R3) | An import committed up to 5000 days in one transaction and held the account lock for 11 to 74 s, so the person's own saves answered 503 `busy`; it now commits in chunks of at most 250 days and 256 KiB. Journey HTML converts in linear time without deep recursion; a zip entry's buffer grows as bytes arrive instead of allocating its declared size; entries dated tomorrow (written in a zone ahead) are kept, as the server allows | ADR 0069, 0020 |
| fix(web): instant shell, settled regions (U1) | The app frame paints from the server HTML before the session check (no user data until it passes; a 503 keeps the frame with Retry); Home follows each save without a re-read; regions appear once their first read finishes, so layout shift is 0 on every page measured (Home on a phone was 0.24); the welcome card's Start writing focuses the editor; the 404 page's CSS loads only on a 404 | ADR 0073 |
| fix(web): Life in weeks readout | The readout follows the row last hovered or moved to, so a resting pointer no longer hides the keyboard's row | ADR 0072 |
| test: test-quality batch (A6a) | Explicit content types in the httpapi helper, LF-pinned shape fixtures, contract versions checked together, AuthPage and autosave tests without suppressions, JSX text read with the TypeScript parser, theme blocks found by brace depth; #75 and #84 were already fixed by earlier commits | #67 #68 #73 #81 #82 #85 #86, #75 #84 |
| fix(web): reads give up after 30 s | An API-client read, the shell's session check and the account check before an autosave retry fail after `READ_WAIT_MS` with no answer, so Retry appears instead of a region or frame that never settles | ADR 0073 |
| fix(web): passkey autofill asks only while seen | The sign-in page starts and renews its conditional passkey request only while the tab is visible, so background sign-in tabs on a shared address cannot use up the 50-per-IP `passkey-begin:` limit | ADR 0071 |
| refactor(web): no lint suppressions left (A6b) | Account boundaries leave through `fullPageLoad`; the theme bootstrap is a nonced inline script in `head` (one request fewer, offline cache `daybook-static-v10`); a thought save returns `{ thought, created }` instead of writing refs from render; Settings and the reminder card cancel loads per run; verify-email reads its fragment during render. `grep eslint-disable apps/web` finds nothing; comment baseline 13 to 2 | #74 #76 #78 #79 #80, ADR 0033 0035 0036 0038 0039 |
| fix(web): trailing tags in linear time (R4) | The independent review of Life, Print, U1, U2, A6b and the small fixes found one defect: a titled thought holding a long unbroken token (a pasted data URL or key) froze the Thoughts list for minutes per render, because the trailing-tag regex was quadratic; the rest of that work checked out | |
| fix(web): design and accessibility finish (U3) | Controls named by their visible text, heading order and an "Account" region (axe on 39 screens, both themes, phone and desktop: 0 name, heading, region and landmark findings, from 98 before); search fits a phone with clean snippets and a Close button on touch; icons centred in buttons; History at every width and the segmented Write/Read switch; "goal" for a wishlist entry everywhere in the web app; the public footer pinned on short pages; the offline page drawn in Day Leaf with its fonts precached (`daybook-static-v11`); `apps/web/DESIGN.md` rewritten from the shipped CSS | ADR 0075, 0036 |
| build(web): Node 26 | The web image and all three CI jobs move from Node 24 to 26 together, and `operations.test.ts` now fails whenever the image's Node major and CI's `node-version` differ; Dependabot's #27 and #99 changed only the Dockerfile and were closed | |

Research behind the feature choices: `docs/superpowers/reports/2026-12-07-competitive-landscape.md`.

### Backlog after this pass

- A product decision: an unsaved draft of a thought deleted on another device stays listed under "Unsaved writing on this device" but its link shows "Thought not found.", so the text can be neither read nor discarded there (it was unreachable before this pass too); options are showing the draft with "Discard draft" or offering "Save as a new thought".
- The year review's day squares are 22 px, under axe's 24 px touch-target size on phones; larger squares would break the two-months-per-row layout, and every day is also reachable from the journal's calendar and Previous/Next day.
- Ideas not started: an email when a passkey is added; the high-value-soon list in the competitive report (photos, opt-in encryption at rest, mood check-in, templates).
- Deferred on purpose: #59 (rate-limit counters in PostgreSQL) matters only with several API replicas, and the roadmap runs one; #87 #88 #89 are tooling.
- `company/board.md` (the agent company notebook snapshot) is stale since 2026-11-14.

## Waiting for the owner

- Confirm the wording and design calls made in this pass: "The import stopped." when an import fails part-way; "goal" for a wishlist entry in the web app and the privacy text (the API's own error messages still say "wishlist item"); the search placeholder "Search entries, thoughts, goals" and its touch-screen Close button; about 165 KB of fonts cached for the offline page (its colour tokens are a copy of `globals.css`); Formatting and History wrapping under Write/Read at 360 px; and the U2 calls (404s for bad signed-in params, a new goal ending three months on, Gratitude, Idea and Question for new accounts, a past year's own months, Other days from seven days back, the memories and thought-not-found copy, 499 for cancelled requests). The app icon is still the 3x3 grid.
- Deploy `main` (PR #98 and Dependabot #100 to #103 are merged) and run migrations 000014 to 000018 (all additive; README "Rollback" lists which downs are safe). Before 000014 on a large journal, check its size as README Deploy step 5 says. Rolling 000018 back deletes every passkey.
- #95 (a rendered test of the thought editor's first save) needs a DOM for the unit tests: approve a dev dependency such as `happy-dom` or `jsdom`; the planned test (export `ShellContext`, render `ThoughtEditorPage` with Next's router contexts and a fake `api`, assert the single route replace, Discard draft and the 404).
- Passkeys need a domain-name origin: on the server that is the public HTTPS origin; a local `start.cmd` stack on `127.0.0.1` shows no passkey controls.
- Stage 0 and 1 server work and gates (README "Production server" O1 to O7, AC-11 to AC-24), the lawyer's review of the legal text (it now also covers import and passkeys), store accounts.

## How to verify

With Docker (the owner's machine and CI): `bash scripts/ci.sh` runs `npm test`, the Go checks against PostgreSQL 18 in Docker, the sqlc drift check and the web build; `bash scripts/e2e-ci.sh` runs the Playwright suite against a throwaway Compose project on `http://localhost:4318`.
Without Docker (cloud sessions): PostgreSQL 16 from the OS packages, Go via `GOTOOLCHAIN=go1.27.4`, sqlc 1.31.1 from `go install`, and golang-migrate through `go run`; the orchestrator's helper scripts for this live outside the repository (`/var/tmp/daybook-bin/` in its container, with a README) and mirror `scripts/test-api.sh` minus the Docker parts.
Since the `\x0b` fix, the whole Go suite also passes on PostgreSQL 16.
govulncheck cannot reach vuln.go.dev from the cloud container; the CI `security` job runs it.
