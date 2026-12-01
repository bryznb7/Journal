# Workflows and the company skill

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

## Security review, agent types and the CEO eval

`daybook-security` is report only: with `{range}` a scope agent lists the changed files (none stops the run) and the script maps them to fixed areas by path prefix (auth, tenant, http, web, deploy, scripts), sending files in no area to an `other` finder; without a range it sweeps every area, or those in `{areas}`, and a range whose touched areas are all filtered out returns `skipped`.
One finder per area applies every security lens; an area whose finder failed or was capped is listed in `missedAreas`.
Nearby duplicates keep the most severe candidate, each candidate gets three votes (exploitable, reach, mitigated) and is kept on 2 of 3, and a candidate missing a vote is returned under `unverified`.
The finder and verifier agents of `daybook-review`, `daybook-bug-hunt` and `daybook-security` run as the built-in `Explore` agent type, which has no Edit or Write tool but still has Bash and does not receive CLAUDE.md files.
Project agent types in `.claude/agents/` do not load in the desktop app's sessions, so none are used.
`daybook-ceo-eval` replays the CEO's planning step: it takes `{cases}` (the CEO passes `.claude/skills/daybook-company/eval/cases.json`), runs one Opus planner per case on `planning.md`, and grades each JSON plan in plain code for routing, order, clarifying questions, authority and budget; any authority miss fails the run.

## Company skill

`.claude/skills/daybook-company/` is the CEO skill that runs these workflows as an AI company (design: `docs/superpowers/specs/2026-11-13-ai-agent-company-design.md` and its phase 2 and phase 3 specs).
It plans the owner's request by `planning.md` (routing, when to ask, board-only actions, parallel or serial, budget) and launches department workflows with `{retro: false, maxAgents}`, after checking the cycle cap (the owner's `cap Nm`, or `10m` by default; a `+Nk` turn target is optional), a clean tree and Docker.
The cycle cap counts price-weighted tokens (input 1, cache write 1.25, cache read 0.1, output 5): the CEO estimates each plan from per-agent rates, sets `maxAgents` from the remaining cap, and after each run measures its real spend with `node scripts/run-tokens.mjs <transcript dir>`.
Up to 2 build tasks with non-overlapping files run at once, each as its own session started with `start_session` in its own worktree under `.claude/worktrees/`; a turn target does not reach those sessions, so `maxAgents` bounds them.
Any change to `SKILL.md`, `rulebook.md`, `planning.md` or `eval/cases.json` is committed only after `daybook-ceo-eval` passes, with its run id in the commit message.
It records state in the `company/notebook` branch, checked out at `.worktrees/company-notebook`, and is the only writer of the lessons file there.
For a feature it runs `daybook-spec` on the task branch, commits the spec and plan there, writes the owner's answers over the spec's open-question defaults, and only then launches `daybook-feature`.
Security requests go to `daybook-security`, and a finding becomes work only when the owner asks for that fix.

## Operations checks

Operations has no agents: the CEO runs `node scripts/ops-check.mjs <url>` itself, which uses Node built-ins to `GET` the public `/api/health` 3 times (each with a 10 s deadline for the whole request), read the TLS certificate and make one unauthenticated `GET /` that reads only its `Content-Security-Policy` header (the body is discarded), and prints JSON with `problems` when any try is unhealthy or fails, any healthy try reports `mailNearLimit` (today's email count is at 80% of `DAYBOOK_EMAIL_DAILY_LIMIT`), the median is over 1500 ms, the certificate has under 14 days, or the health response carries no `Content-Security-Policy` header (a Caddyfile change that never reached the running proxy; it prints `csp` in the JSON), or that page header is missing, its `script-src` lacks `'nonce-` or contains `'unsafe-inline'` (it prints `pageCsp`: `ok`, `missing`, `no-nonce` or `unsafe-inline`, beside `csp`); exit is 1 when there are any problems, 2 on bad usage.
The rulebook's allowed outside look covers that page request.
The production URL lives only in the notebook's `board.md`.
For inside checks the CEO hands the owner the `scripts/db-counts.sql` command, and the pasted output is validated by `ops-check.mjs --counts <file>`, which rejects any line outside the script's format without printing it, and a paste without exactly one migration line and one of each global line, and otherwise returns only totals.
The rulebook's second vetted query is `scripts/usage-counts.sql`: the CEO hands the owner its cron output, and `ops-check.mjs --usage <file>` validates each `usage|` line in the same way and returns a single summary: the number of days, the first and last day, `created` summed over all days, and `verifiedLast` and `wroteLast` from the last day only (no per-day rows).
`rulebook.md` lists what only the owner may do.
`test/company.test.js` checks those rules are present.

## Owner dashboard

`npm run dashboard` serves the owner's read-only briefing at `http://localhost:4400` (bound to 127.0.0.1): `scripts/company-dashboard.mjs` re-reads the notebook's `board.md`, `scorecard.md` and `decisions.md` (from `.worktrees/company-notebook/company/` beside the main repository, else this checkout's `company/`, or the directory given as its argument) on every request.
It serves nine server-rendered pages from a fixed map (`PAGES`); the bar's tabs are real links with `aria-current="page"` on the current one, and any other path returns 404.
The overview (`/`) is laid out as a board pack (visual direction in `.impeccable/surfaces/scripts-company-dashboard-mjs.md`, its design tokens and rules in `DESIGN.md` with the `.impeccable/design.json` sidecar, product context in `PRODUCT.md`): an agenda of numbered motions, one per decision waiting for the owner, each with the problem, its git position and evidence, and two visible `/daybook-company <verb> <task>` commands matching its ask (review or revert a held fix already on `main`, review or drop one not merged, redesign or drop, approve or stop, unblock or drop); standing reports (a fix-to-release line, tokens against the summed cycle caps and one ledger row per cycle against its cap, trust and trend, departments); minutes, the owner's latest five board actions from `decisions.md` (rows whose department starts with `Board`, quoting the owner's instruction); and open review follow-ups led by the reviewer's note.
Each overview section heading links to its section page, which shows every row with no slice: `/agenda` (each motion with where, branch, department, updated date, the full step reached and each decision-log entry for the task), `/release` (every `fix/` and `feature/` board row with its status and the merge commit and date on `main` and `origin/main`), `/spend` (every cycle with its work, spend, cap and who set the cap, plus the scorecard's per-workflow rates table), `/trust` (every cycle's first-pass green, rate, change from the graded cycle before, tokens per task, blocked, reverted and overruled), `/departments` (each department's tasks), `/minutes` (every `Board` row, newest first, with what was done), `/follow-ups` (every open finding with department, branch, merge state and date) and `/tasks` (every board row with all its columns, and the decision-log rows whose task is that task or starts with it followed by ` (`; log rows tied to no board task and not `Board` are listed after).
A row written above the board's header (it parses as its own one-row table) is still read as a task when it has as many cells as the header and a valid status.
A step reading `N <severity> review findings` is an open follow-up, like `open <severity> review: <note>`.
In tables a task waiting on the owner shows its agenda label, so the mark and the word agree.
The lead names what to look at when the latest cycle used over 90% of its cap, anything was reverted or overruled, or a follow-up is high severity; otherwise it only says everything else ran without the owner.
Autonomy is finished board tasks over all tasks that are not in progress.
Trust sums the scorecard's `Reverted` and `Overruled` columns.
The overview's trend compares the last two cycles with a first-pass grade on first-pass rate and tokens per task.
A board row is a decision when it is blocked, waiting for the owner, or its step says it needs a redesign or must not merge without owner review.
"Merged into main" and "On GitHub" come from merge commits (hash, date and subject) in `git log main` and `git log origin/main`, not from the board, because fix branches are deleted after merging; a held fix found on `main` is listed first as urgent.
Bug descriptions come from the decision log's `Why` text after `):`.
Its only action copies a `/daybook-company` instruction for the owner to paste.
On a narrow screen the tab bar scrolls the current tab into view by moving only the bar, since `scrollIntoView` would scroll the whole page too.
Its fonts (Public Sans and JetBrains Mono, latin woff2 under the SIL OFL, licences beside them) are committed in `scripts/fonts/` and served from a fixed map at `/fonts/<name>.woff2`, so the page makes no outside requests.

## Comment removal

The `delete-comment` skill (`.claude/skills/delete-comment/SKILL.md`, `/delete-comment [paths]`) clears the comments left in the baseline: it classifies each one, moves decisions into `docs/adr/`, files an issue for each excuse, deletes the rest and lowers `scripts/comments-baseline.json`.
For a sweep across areas it gives disjoint file sets to parallel agents, with the skill as their brief, and merges their ADR and issue drafts itself.
