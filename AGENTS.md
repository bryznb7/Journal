# Dearo agent instructions

Dearo is a self-hosted multi-user journal: a Go API (`apps/api`) and a Next.js app (`apps/web`) on PostgreSQL, run behind Caddy by Docker Compose (`deploy/`). User-facing text says Dearo. The repository, the workflows and internal identifiers keep the older name `daybook`; leave them as they are, because renaming the session cookie, the `localStorage` keys or the cache prefix signs users out or drops their drafts.

## Context

[`docs/CODEBASE.md`](docs/CODEBASE.md) describes the running app. Read the section your change touches before editing. The file is long, with one paragraph per line, and a whole-file read can be cut off before the last section, so open it by heading:

- `## Runtime`: the Compose stack, Caddy and CSP, web pages and shell, autosave drafts, the installable app and service worker, the API process.
- `## Accounts and security`: sign-up, verification, sessions, rate limits, the bot check, email.
- `## Product API and storage`: routes, migrations, release compatibility, backup and restore, the storage cap, the server scripts.
- `## Verification`: every check command, the `daybook-*` workflows, the `daybook-company` skill and its dashboard.

Source and tests are authoritative when they disagree with it. `docs/superpowers/` holds dated specs and plans; read them as history (some describe the removed Clerk and SQLite designs). The README "Production server" section is the server runbook.

## Workflow

- **Branch**: on `main`, cut `feature/<slug>` or `fix/<slug>` first; otherwise commit on the current branch.
- **Spec, then build**: a new feature or behaviour change starts as a spec and a plan in `docs/superpowers/`, and code starts once the owner has answered the spec's open questions. A bug starts with a failing regression test, then the root-cause fix.
- **Commit verified work**: once the verification gate is green, commit without waiting to be asked, with a Conventional Commits message whose body gives what changed, why, and the verification evidence.
- **Owner's call**: push, pull request, merge to `main`, deploy, `start.cmd` or a migration against a stack with real data, and anything on the production server. Do one only on the owner's explicit request in the conversation; otherwise list it as waiting for approval.
- **Privacy**: treat every running stack as holding real journals. Journal text, email addresses and tokens stay unread, in logs as well as the database; test against the disposable databases and throwaway Compose projects the scripts create.
- **Delegated agents**: Opus at high effort is the ceiling (never Fable); Sonnet or Haiku for mechanical, read-only work.

`.claude/workflows/daybook-*.js` implement this process, and the `daybook-company` skill routes an owner request through them: `.claude/skills/daybook-company/planning.md` maps request types to workflows, and `rulebook.md` beside it lists who may do what.

## Verification gate

- A change under `apps/`: `bash scripts/ci.sh` passes (`npm test`, Go vet and tests, sqlc drift, web production build).
- Any other change: `npm test` passes.

Bash scripts run in Git Bash. A new worktree needs `npm --prefix apps/web ci` first. Go and sqlc run only in Docker: when `docker info` fails, report those checks as unverified and ask the owner to start Docker Desktop. `apps/api/internal/postgres/gen/` is sqlc output: change the SQL under `apps/api/db/`, then regenerate with the sqlc line in `scripts/ci.sh`, using `generate` in place of `diff`. Inside a `daybook-*` workflow run, its `daybook-verify` stage is this gate.

## Keep context current

For every code or configuration change, compare the diff with `docs/CODEBASE.md` before finishing. Update that document in the same change when the diff changes any documented architecture, contract, invariant, workflow, file responsibility, verification command, or operational requirement, at every place the fact appears. Remove obsolete statements instead of preserving history there.

Completion criterion: every changed fact is documented, every documented fact still matches the code, and the verification gate is green. Changes that do not alter a documented fact do not require a documentation-only edit.
