# Nowment agent instructions

Nowment is a self-hosted multi-user journal: a Go API (`apps/api`) and a Next.js app (`apps/web`) on PostgreSQL, run behind Caddy by Docker Compose (`deploy/`). User-facing text says Nowment. The repository and internal identifiers keep the older name `daybook`; leave them as they are, because renaming the session cookie, the `localStorage` keys or the cache prefix signs users out or drops their drafts. The encryption labels in `apps/web/lib/crypto.ts` keep the name before that, Dearo (`dearo-kdf-v1`, `dearo-auth-v1`, `dearo-wrap-v1`, `dearo-recovery-v1`, `dearo/e1/...`), because changing one makes every journal unreadable ([ADR 0081](docs/adr/0081-product-name-is-display-text.md)).

## Context

[`docs/CODEBASE.md`](docs/CODEBASE.md) is the map of the running app, and the facts live in the area files under `docs/codebase/`. Read the map, then the area file it names for each area you change, before changing runtime behavior, authentication, storage, HTTP routes, browser flows, imports, configuration, or tests.

[`docs/adr/`](docs/adr/README.md) holds the architecture decision records: why the code is the way it is. Read the ADRs the index lists for an area before changing a decision there, and add or amend one when you make a decision a careful engineer could otherwise undo.

Source and tests are authoritative when they disagree with documentation. `docs/superpowers/` holds dated specs and plans; read them as history (some describe the removed Clerk and SQLite designs). The README "Production server" section is the server runbook.

## Workflow

- **Branch**: on `main`, cut `feature/<slug>` or `fix/<slug>` first; otherwise commit on the current branch.
- **Spec, then build**: a new feature or behaviour change starts as a spec and a plan in `docs/superpowers/`, and code starts once the owner has answered the spec's open questions. A bug starts with a failing regression test, then the root-cause fix.
- **No comments**: code carries no comments. A decision goes into an ADR, a shortcut or workaround into a GitHub issue, and anything else is deleted. `scripts/comments.mjs`, run by `npm test`, fails when a file holds more comments than `scripts/comments-baseline.json` allows and when the baseline is higher than what is left; the baseline only goes down (`node scripts/comments.mjs update`), and `/delete-comment` (`.claude/skills/delete-comment/`) clears what is left. Tool directives are not comments: shebangs, `//go:` lines, sqlc `-- name:` annotations, Dockerfile parser directives and the `sw.js` precache hash. A lint suppression counts as a comment, since it excuses the code it sits on.
- **Commit verified work**: once the verification gate is green, commit without waiting to be asked, with a Conventional Commits message whose body gives what changed, why, and the verification evidence.
- **Owner's call**: push, pull request, merge to `main`, deploy, `start.cmd` or a migration against a stack with real data, and anything on the production server. Do one only on the owner's explicit request in the conversation; otherwise list it as waiting for approval.
- **Privacy**: treat every running stack as holding real journals. Journal text, email addresses and tokens stay unread, in logs as well as the database; test against the disposable databases and throwaway Compose projects the scripts create.
- **Delegated agents**: Opus at high effort is the ceiling (never Fable); Sonnet or Haiku for mechanical, read-only work.


## Verification gate

- A change under `apps/`: `bash scripts/ci.sh` passes (`npm test`, the Go checks, sqlc drift, web production build).
- Any other change: `npm test` passes (root tests, then the web type-check, ESLint and unit tests).

GitHub Actions runs `bash scripts/ci.sh` on every pull request. Bash scripts run in Git Bash. A new worktree needs `npm --prefix apps/web ci` first. Go and sqlc run only in Docker: when `docker info` fails, report those checks as unverified and ask the owner to start Docker Desktop. `apps/api/internal/postgres/gen/` is sqlc output: change the SQL under `apps/api/db/`, then regenerate with the sqlc line in `scripts/ci.sh`, using `generate` in place of `diff`.

## Keep context current

For every code or configuration change, compare the diff with the map and those area files before finishing. Update them in the same change when the diff changes any documented architecture, contract, invariant, workflow, file responsibility, verification command, or operational requirement, at every place the fact appears. Remove obsolete statements instead of preserving history there.

Completion criterion: every changed fact is documented, every documented fact still matches the code, and the verification gate is green. Changes that do not alter a documented fact do not require a documentation-only edit.

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues on `bryznb7/Journal`, used through the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage roles, each label named after its role (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repository root. See `docs/agents/domain.md`.
