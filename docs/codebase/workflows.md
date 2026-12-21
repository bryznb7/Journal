# The development lifecycle, operations checks and comment removal

## The development lifecycle

Every change goes through the `sdlc` skill (`.claude/skills/sdlc/SKILL.md`, `/sdlc <request>`, `/sdlc #<issue>` or `/sdlc` alone), which ADR 0082 records.
It is user-invoked only, and it follows Matt Pocock's skills from the `mattpocock-skills` plugin, pinned at version 1.3.1: it reads the ones a person must start and invokes the others.
A run starts with the checks in `references/preflight.md`: the installed plugin version from `~/.claude/plugins/installed_plugins.json` and the skills the paths use, `docs/agents/issue-tracker.md` from `/setup-matt-pocock-skills`, a clean working tree, `gh auth status`, and one branch per change, cut from `origin/main` unless the current branch is fresh.
`references/sizing.md` proposes one of seven sizes, and the owner approves it; the tiny, small and bug paths are built, and the large, incident, improve and deps paths say that Plan 4 adds them and stop.
The paths share `references/verify.md` (`scripts/ci.sh`, and `scripts/e2e-ci.sh` with a screenshot for visible changes, each reported passed, failed or unverified), `references/review.md` (Matt's `code-review` against `CODING_STANDARDS.md`, the `claude-security` scan for security-relevant diffs, and an "Owner reads this diff" mark for encryption, sign-in, sessions, migrations and `deploy/`) and `references/pr.md` (push, a body from Matt's `pr` with a rollback line, and ready only when `gh pr checks` shows every check passed).
The state of issue-based work lives in GitHub labels: `node scripts/sdlc-labels.mjs` prints the `gh label create --force` command for each of the 27 labels (`stage:*`, `size:*`, `p1` to `p3`, `privacy-impact` and the seven triage roles), and `--apply` runs them.
`docs/agents/` holds the settings Matt's skills read: the GitHub issue tracker, the triage label names and the single-context domain docs.

## Operations checks

`node scripts/ops-check.mjs <url>` uses Node built-ins to `GET` the public `/api/health` 3 times (each with a 10 s deadline for the whole request), read the TLS certificate and make one unauthenticated `GET /` that reads only its `Content-Security-Policy` header (the body is discarded), and prints JSON with `problems` when any try is unhealthy or fails, any healthy try reports `mailNearLimit` (today's email count is at 80% of `DAYBOOK_EMAIL_DAILY_LIMIT`), the median is over 1500 ms, the certificate has under 14 days, or the health response carries no `Content-Security-Policy` header (a Caddyfile change that never reached the running proxy; it prints `csp` in the JSON), or that page header is missing, its `script-src` lacks `'nonce-` or contains `'unsafe-inline'` (it prints `pageCsp`: `ok`, `missing`, `no-nonce` or `unsafe-inline`, beside `csp`); exit is 1 when there are any problems, 2 on bad usage.
For inside checks the owner runs `scripts/db-counts.sql`, and the pasted output is validated by `ops-check.mjs --counts <file>`, which rejects any line outside the script's format without printing it, and a paste without exactly one migration line and one of each global line, and otherwise returns only totals.
The second vetted query is `scripts/usage-counts.sql`: the owner pastes its cron output, and `ops-check.mjs --usage <file>` validates each `usage|` line in the same way and returns a single summary: the number of days, the first and last day, `created` summed over all days, and `verifiedLast` and `wroteLast` from the last day only (no per-day rows).

## Comment removal

The `delete-comment` skill (`.claude/skills/delete-comment/SKILL.md`, `/delete-comment [paths]`) clears the comments left in the baseline: it classifies each one, moves decisions into `docs/adr/`, files an issue for each excuse, deletes the rest and lowers `scripts/comments-baseline.json`.
For a sweep across areas it gives disjoint file sets to parallel agents, with the skill as their brief, and merges their ADR and issue drafts itself.
