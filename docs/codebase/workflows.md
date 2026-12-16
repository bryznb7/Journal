# Workflows and operations checks

## Spec, feature and bugfix

The verification commands are described in [`testing.md`](testing.md).
`.claude/workflows/` holds Claude Code workflows that use these commands.
`daybook-spec` judges three competing approaches, then writes a reviewed spec to `docs/superpowers/specs/` and a task plan to `docs/superpowers/plans/`; `daybook-feature` accepts that plan as `{plan}`.
After the plan, `daybook-spec` starts a fresh agent each round that asks "Is there something we missed?" and fixes the spec and plan, until a round finds nothing or `{gapRounds}` (default 5) runs out; the result reports `gapsPerRound` and `gapsDry`.
With `{feature: true}` and no gaps left it then runs `daybook-feature` on the plan as a nested run, forwarding `commit: false`, `retro: false` and the remaining `maxAgents`; without `feature` it stops so the owner can review the open questions.
`daybook-feature` and `daybook-bugfix` change code and call `daybook-verify` and `daybook-review`.
They refuse to start when the working tree has uncommitted changes, apart from the lessons file and, for a plan run, the plan and spec files; pass `{allowDirty: true}` to override.
When the checks are green they commit the change, provided no review finding rated critical or high is left unverified; bugfix also requires that no confirmed critical or high review finding is open.
The commit goes on the current branch, or on a new `feature/<slug>` or `fix/<slug>` branch when the current one is `main` or `master`.
They never push, amend, or bypass hooks, and they never commit when `{commit: false}` or `allowDirty` is set.
Run concurrent code-changing workflows in separate git worktrees under the ignored `.worktrees/`.

## Audits, lessons and retro

`daybook-contract-sync`, `daybook-docs-drift`, and `daybook-bug-hunt` audit the whole tree and edit only with `fix`, except bug-hunt, which never edits.
Agents launched through the `ask` helper first read `.claude/workflow-lessons.md`; `plain` agents and the retro agent do not.
Each run ends with a retro agent that records lessons only when the run's numbers show a problem; pass `{retro: false}` to skip it; feature, bugfix and contract-sync forward it to their nested verify and review runs.
`daybook-retro` consolidates the lessons and returns proposed script edits without applying them.

## Model tiers and difficulty

Each workflow pins every agent's model and effort in a `TIERS` table keyed by agent-label prefix, and a label with no tier throws instead of inheriting the session settings.
Work is rated easy, medium or hard, and the rating goes into the label so it selects the tier.
Bugfix and spec rate the whole request with a triage agent, or take `{difficulty}`.
Feature rates each plan step, verify rates each failure, review rates the diff, and bug-hunt rates each area.
An easy bugfix investigates only the likely layer and moves up one level if nothing solid turns up; an easy spec skips the approach comparison and two of the four critics.
When an attempt fails, the workflow retries one tier higher, up to the `opus`/`high` ceiling that no tier exceeds, on: a blocked feature step, verify's last fix round, and bugfix's third repro attempt.

## Agent cap

Every workflow accepts `{maxAgents}`: the shared tier helper counts each agent it starts and, at the cap, starts no more, so a run stops between agents.
Nested runs get the remaining allowance and report back, every result carries `agentsUsed`, and a run that hit the cap carries `capped: {limit, used, skipped, stoppedAt}` (the phase where it stopped) and skips its retro; a capped bug-hunt never reports `endedDry` and lists candidates it could not fully judge in `unjudged`.
Likewise, a review finding missing any skeptic vote, and a docs-drift claim or contract-sync mismatch whose verifier never ran (agent cap or a dead agent), is returned under `unverified` instead of being counted as refuted.
Without `maxAgents` there is no cap; the retro agent never counts toward it.

## Security review and agent types

`daybook-security` is report only: with `{range}` a scope agent lists the changed files (none stops the run) and the script maps them to fixed areas by path prefix (auth, tenant, http, web, deploy, scripts), sending files in no area to an `other` finder; without a range it sweeps every area, or those in `{areas}`, and a range whose touched areas are all filtered out returns `skipped`.
One finder per area applies every security lens; an area whose finder failed or was capped is listed in `missedAreas`.
Nearby duplicates keep the most severe candidate, each candidate gets three votes (exploitable, reach, mitigated) and is kept on 2 of 3, and a candidate missing a vote is returned under `unverified`.
The finder and verifier agents of `daybook-review`, `daybook-bug-hunt` and `daybook-security` run as the built-in `Explore` agent type, which has no Edit or Write tool but still has Bash and does not receive CLAUDE.md files.
Project agent types in `.claude/agents/` do not load in the desktop app's sessions, so none are used.

## Operations checks

`node scripts/ops-check.mjs <url>` uses Node built-ins to `GET` the public `/api/health` 3 times (each with a 10 s deadline for the whole request), read the TLS certificate and make one unauthenticated `GET /` that reads only its `Content-Security-Policy` header (the body is discarded), and prints JSON with `problems` when any try is unhealthy or fails, any healthy try reports `mailNearLimit` (today's email count is at 80% of `DAYBOOK_EMAIL_DAILY_LIMIT`), the median is over 1500 ms, the certificate has under 14 days, or the health response carries no `Content-Security-Policy` header (a Caddyfile change that never reached the running proxy; it prints `csp` in the JSON), or that page header is missing, its `script-src` lacks `'nonce-` or contains `'unsafe-inline'` (it prints `pageCsp`: `ok`, `missing`, `no-nonce` or `unsafe-inline`, beside `csp`); exit is 1 when there are any problems, 2 on bad usage.
For inside checks the owner runs `scripts/db-counts.sql`, and the pasted output is validated by `ops-check.mjs --counts <file>`, which rejects any line outside the script's format without printing it, and a paste without exactly one migration line and one of each global line, and otherwise returns only totals.
The second vetted query is `scripts/usage-counts.sql`: the owner pastes its cron output, and `ops-check.mjs --usage <file>` validates each `usage|` line in the same way and returns a single summary: the number of days, the first and last day, `created` summed over all days, and `verifiedLast` and `wroteLast` from the last day only (no per-day rows).

## Comment removal

The `delete-comment` skill (`.claude/skills/delete-comment/SKILL.md`, `/delete-comment [paths]`) clears the comments left in the baseline: it classifies each one, moves decisions into `docs/adr/`, files an issue for each excuse, deletes the rest and lowers `scripts/comments-baseline.json`.
For a sweep across areas it gives disjoint file sets to parallel agents, with the skill as their brief, and merges their ADR and issue drafts itself.
