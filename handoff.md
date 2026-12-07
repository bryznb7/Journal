# Dearo handoff

Last updated: 2026-12-07 by the orchestrator session on branch `ccr-e413a133-dgosfv` (draft PR #98 into `main`).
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

| Commit | Change | Issues |
|---|---|---|
| fix(api): `\x0b` in blank-entry SQL | `E'\v'` is the letter v before PostgreSQL 18; entries of only "v" counted as blank | |
| build(deps): no PostgreSQL major bumps | Dependabot #92 (18 to 19) would have left production unable to start its database; ADR 0068 | |
| perf(api): index search and On this day | Migration 000014 (`pg_trgm`, stored `search_vector`, GIN); search 0.9 s to 4 ms on a 10-year account; ADR 0063 | #60 #62 #66 |
| fix(api,web): version previews | Version history no longer sends 20 full texts (up to 80 MiB); previews plus one full text on demand; old route kept for old tabs; ADR 0064 | #72 |
| fix(api): lease reminder claims | Migration 000015 `reminder_claims`: crash-safe leases, every claimed time remembered, bounded send pool | #63 #64 #65 |
| fix(auth): privacy memory promise | Limiter pruned by ticker, email-change budget keyed by HMAC, unbiased recovery codes, migration 000016 persisted mail count, shared legal-value check; ADR 0066 | #90 #56 #58 #57 #61 |
| perf(api): storage counter | Migration 000017 trigger-kept `users.storage_bytes`; capped saves 3x faster at the cap; ADR 0067 | #71 #70 #69 |

### In flight

Agents work in git worktrees under `.claude/worktrees/` and are merged into the session branch by the orchestrator after review:
- Journal import (ADR 0069), print / PDF export (ADR 0070), passkeys (migration 000018, ADR 0071), Life in weeks (ADR 0072).
- An end-to-end run plus UX audit of every screen (report only), and an adversarial review of the merged reliability work.

### Backlog after this pass

- Code quality (open issues): lint suppressions #74 #76 #78 #79 #80 #81 #82, test quality #84 #85 #86 #95 #73 #67 #68, `goalsInProgress` parameter #75, real HTTP 404 for invalid params under signed-in routes #77.
- Deferred on purpose: #59 (rate-limit counters in PostgreSQL) matters only with several API replicas, and the roadmap runs one; #87 #88 #89 are tooling.
- Open Dependabot pull requests: #92 must be closed, not merged (ADR 0068); #27 (Node 24 to 26) needs a CI run and the matching `.github/workflows/ci.yml` node version before merging.
- `apps/web/DESIGN.md` still describes the Open Planner design, not the shipped Day Leaf design.
- `company/board.md` (the agent company notebook snapshot) is stale since 2026-11-14.

## Waiting for the owner

- Merge PR #98 to `main`, deploy, and run its migrations (000014 to 000018, all additive; README "Rollback" lists which downs are safe).
- Close Dependabot #92; decide #27.
- Stage 0 and 1 server work and gates (README "Production server"), legal review, store accounts.

## How to verify

With Docker (the owner's machine and CI): `bash scripts/ci.sh` runs `npm test`, the Go checks against PostgreSQL 18 in Docker, the sqlc drift check and the web build; `bash scripts/e2e-ci.sh` runs the Playwright suite against a throwaway Compose project.
Without Docker (cloud sessions): PostgreSQL 16 from the OS packages, Go via `GOTOOLCHAIN=go1.27.4`, sqlc 1.31.1 from `go install`, and golang-migrate through `go run`; the orchestrator's helper scripts for this live outside the repository (`/var/tmp/daybook-bin/` in its container) and mirror `scripts/test-api.sh` minus the Docker parts.
Since the `\x0b` fix, the whole Go suite also passes on PostgreSQL 16.
