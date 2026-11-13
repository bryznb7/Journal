# AI Agent Company Design

This spec turns Daybook's development tooling into a small AI agent company: an AI CEO that takes the owner's requests, routes them to departments built from the existing `daybook-*` workflows plus new ones, enforces written authority rules, and reports back for approval. The task plan comes next, in `docs/superpowers/plans/`.

## Intent

**Why:** the owner wants Daybook run like a real company, with a structure, roles and a chain of command, rather than a set of workflows they pick and chain by hand.

**For:** the owner, who is today the only user of Daybook (still in development, behind an invite gate) and the only source of work.

**Success:** the owner writes one message describing what they want; the company clarifies it, plans it within a budget, does it on branches, checks it with independent agents, and returns one report with everything that needs approval. The owner never has to choose or chain workflows themselves, and nothing outward-facing happens without them.

## Goals, non-goals, anti-goals

**Goals**
- A CEO that routes work to departments and explains its choices.
- Written authority rules, enforced where possible by tool limits rather than instructions.
- A hard cost ceiling per cycle.
- A measurable record of the CEO's judgement (scorecard and a replayable test set).

**Non-goals**
- Running on a schedule (option B below). It comes later, once the upgrade gate is met.
- Support and Growth departments. They exist on the org chart, unstaffed, until Daybook has users other than the owner.
- Taking work from GitHub Issues or any source other than the owner's message.

**Anti-goals (failure even if it technically works)**
- Agents inventing work, or rewriting things nobody asked for.
- Any agent reading journal entries or other personal data in production.
- Any push, merge to `main`, deploy or live-data change without the owner's explicit approval.
- Runaway cost: unbounded retries, or a cycle with no ceiling.

## Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| **A. On-demand company:** the owner starts each cycle with a message | Nothing happens unless started; cost is predictable; reuses the existing workflows | **Chosen.** All work comes from the owner today, so there is nothing for a schedule to pick up. |
| **B. Scheduled company:** the CEO wakes on a timer and leaves a morning briefing | Feels most like a company; spends tokens every day; would invent work while the backlog is the owner's head | **Later.** Same structure plus a timer. See the upgrade gate. |
| **C. Standing departments:** each department is a long-running session messaging the others | Most org-like; most expensive, hardest to audit, sessions lose context and collide on files | **Rejected.** |

This follows Anthropic's published guidance: start simple, an orchestrator with workers, fixed workflows for predictable steps and model judgement only where it is needed, separate evaluators, and limited parallelism for code.

## Organisation

```
You (board) ─ direction, approvals
   │
CEO (skill) ── reads Rulebook ── writes Company notebook ── runs daybook-retro
   │
   ├─ Product      clarify the request, write spec and plan     (daybook-spec)
   ├─ Engineering  build and fix                                 (daybook-feature, daybook-bugfix, daybook-contract-sync, daybook-docs-drift)
   ├─ QA           check the work                                (daybook-review, daybook-verify, daybook-bug-hunt)
   ├─ Security     report only, never edits                      (daybook-security, phase 3)
   ├─ Operations   outside-in health checks                      (scripts/ops-check.mjs, phase 3)
   └─ Support, Growth   unstaffed until there are real users
```

**The board (owner)** sets direction and alone may merge to `main`, push, deploy, run migrations against real data, or touch production.

**The CEO is a skill, not a workflow.** A workflow may call another workflow only one level deep, and `daybook-feature`, `daybook-bugfix` and `daybook-contract-sync` already call `daybook-verify` and `daybook-review`. The CEO therefore runs in the owner's main session and launches each department as its own Workflow run. Between runs it is back in the conversation, which is where approvals happen.

**Product** turns the owner's message into a spec and plan (existing `daybook-spec`). `daybook-spec` cannot talk to the owner mid-run; it writes an "Open questions" section with a default for each. The CEO stops after spec and puts those questions to the owner, e.g. "you said 'add export': PDF, or the backup JSON you already have?" **Building never proceeds on guessed defaults.** Product never pitches work of its own.

**`daybook-retro`** belongs to no department. Only the CEO runs it, since it consolidates the lessons file the CEO owns.

## One work cycle

1. **Owner's message.** It is the only source of new work, and it carries the budget (see Budget).
2. **Pre-cycle checks** by the CEO: a turn budget is set, the cycle total has room, the working tree is clean, and Docker is reachable (`docker info`) when the cycle needs Go tests or sqlc. If any check fails, the CEO reports it and does not start.
3. **Product writes the spec.** The CEO then stops and asks the owner the spec's open questions. The cycle resumes in the owner's next message, which carries the build budget.
4. **CEO plans.** It picks departments and tasks, decides parallel or serial, checks the plan fits both budgets, and writes its reasons in `decisions.md`.
5. **Department works** on its own branch, one writer per set of files. The CEO creates the task branch before launching, so the workflow commits there.
6. **QA checks inside the build.** `daybook-feature` and `daybook-bugfix` already run `daybook-verify` and `daybook-review` with separate agents and retry internally; the CEO adds no extra QA pass on top. A standalone `daybook-review` runs only for work whose workflow has no built-in review (e.g. `daybook-docs-drift` with `fix: true`). **Retries are those internal rounds.** If a task still fails, the CEO does not rerun it: it stops and reports the branch as it is, including any uncommitted diff, for the owner to decide.
7. **CEO reports.** It updates the notebook and scorecard and gives the owner one report: what was done, branches, cost, lessons, and the list of actions waiting for approval.
8. **Owner approves** merges, pushes, deploys and anything touching live data, each one explicitly.

## Rulebook (authority and tools)

| Role | May do alone | Never | Tool limit |
|---|---|---|---|
| CEO | Plan, launch departments, write the notebook branch | Edit product code, push, merge | Main session; no product-code edits by rule |
| Product | Write specs and plans | Change code | Write limited to `docs/superpowers/` by rule |
| Engineering | Edit and commit on its own branch | Push, merge to `main`, touch production | Full tools, inside its own branch |
| QA | Run tests, review, report | Edit code (except `daybook-verify` fix rounds on the task's own branch) | Review and bug-hunt finders and verifiers run as the built-in `Explore` type (no Edit or Write; still has Bash) |
| Security | Read code, report findings | Edit anything | Built-in `Explore` type (no Edit/Write; still has Bash). See the phase 3 spec |
| Operations | Outside-in checks; hand the owner commands to run | Hold the SSH key, read the database, read raw logs | No agents: `scripts/ops-check.mjs`, and the pasted `db-counts.sql` output checked in code. See the phase 3 spec |

"By rule" means instruction only. Wherever an agent type without edit tools fits, it is used instead, because a missing tool cannot be ignored.

## Budget

A hard token target covers one turn, but a cycle spans several turns (spec, the owner's answers, build, approval). So there are two limits:

- **Turn target (optional):** the owner may add a token target such as `+300k`; it hard-stops output tokens for that turn's workflows (`budget.spent()` counts the main loop and every workflow). It counts output only and does not reach parallel sessions, so since phase 2 it is optional and the CEO never asks for one.
- **Cycle cap (checked by the CEO):** the owner may state one in the first message of a cycle (`cap Nm`, weighted tokens); otherwise it is `10m` by default, recorded in `board.md` as `10m (default)` and announced to the owner. The CEO adds each run's measured spend to the running total and refuses to launch anything whose estimate would push the total past the cap; it asks the owner instead.
- **Never without a cap:** every cycle has a cap, the owner's or the default, so nothing launches unbounded.
- **Second layer:** each department launch is given an agent cap through its args.
- **Report:** every cycle report states tokens spent this turn and in the cycle so far.

**Phase 1 acceptance finding (2026-11-13).** The turn target does not cap total cost. A report-only `daybook-docs-drift` run (5 agents) spent **471,607 total tokens** against `+150k` and `cap 300k`, and nothing stopped it. The workflow budget counts output tokens only, while most of a run's cost is input (agents reading code). Phase 2 (`docs/superpowers/specs/2026-11-13-ai-agent-company-phase-2-design.md`) replaced this with three layers. A run's `subagent_tokens` turned out to be the sum of each agent's final context, not its spend, so the cycle cap now counts **price-weighted cumulative tokens** measured from the run's transcripts by `scripts/run-tokens.mjs`. Before launch, the CEO estimates from per-agent rates and sets each launch's `maxAgents` from the remaining cap. During the run, `maxAgents` stops the workflow between agents. After the run, the measured spend is added to the cycle.

## Parallel work

- Steps within one task are always sequential (spec, build, check, report).
- Independent build tasks run in parallel only when their file sets do not overlap. **Cap: 2 build tasks at once**, raised once the scorecard justifies it.
- Read-only work (Security, Operations, QA bug-hunt) does not count toward the cap.
- Each parallel build task ends on its own branch, so the owner approves or rejects each separately.

**Isolation mechanism.** A Workflow run uses the session's checkout, and the existing workflows refuse a dirty tree, so two build workflows cannot share one checkout. The CEO starts each parallel build task as its own session (`start_session`, `use_worktree: true`), which runs the department workflow and reports back; the app puts those worktrees under `.claude/worktrees/`. Confirmed in phase 2: two sessions committed on their own branches at the same time. A turn target does not reach those sessions, so each is bounded by its `maxAgents`.

## Company notebook

The CEO's memory between cycles, on a long-lived branch `company/notebook` that never merges to `main` without the owner. The branch is checked out permanently in its own worktree, `.worktrees/company-notebook`, so the CEO writes and commits the notebook there without ever switching the main checkout's branch or leaving it dirty. The files live in a `company/` folder:

- `board.md`: tasks in progress, done or blocked, with branch names, so a cycle can resume after a usage limit or a later session.
- `decisions.md`: for each task, why the CEO chose it, which department, and parallel or serial.
- `scorecard.md`: per cycle, tasks passing review first time, retries, reverts, owner overrules, and tokens spent.

The notebook is state, never input: the CEO never takes new work from it.

**Lessons file.** Every existing workflow appends to `.claude/workflow-lessons.md` in its retro step, which would conflict across parallel branches. The CEO launches departments with `retro: false` (supported by the 9 workflows that have a retro step) and writes the lessons itself from the returned result, on the notebook branch. `daybook-feature` and `daybook-bugfix` call `daybook-review` and `daybook-verify`, and `daybook-contract-sync` calls `daybook-verify`, all without passing `retro: false`. Because `.claude/workflow-lessons.md` is tracked, nested runs would otherwise get their lesson edits committed onto task branches. **This forwarding change is in phase 1**, so lessons never scatter across branches.

## Privacy

- No agent ever reads journal content, emails, tokens or other personal data in production. This covers logs as well as the database.
- Production is a VPS reached over SSH (README "Production server"). **Operations never holds that key.**
- Operations runs outside-in checks only: public `GET /api/health`, HTTPS certificate expiry, and response time.
- For inside checks, Operations gives the owner a command to run and reads the pasted output. The vetted query already exists: `scripts/db-counts.sql` is read-only and prints ids and counts only, never emails or entry text.

## Models

- Never Fable. Judgement work (CEO, reviews, verification judges) runs on Opus at no more than high effort.
- Mechanical, read-only work (health checks, listing, retro summaries) runs on Sonnet or Haiku. The workflows set models per stage in their tier tables (e.g. `retro: { model: 'sonnet', effort: 'low' }`).
- Phase 1 lowered every `xhigh` stage to `high`. Phase 2 reviewed the Opus stages of review and bug-hunt (tenant/auth and hard finders, critical/high verifiers, hard hunters, the reproduce judge) and kept all of them: each is a judgement stage.

## CEO test set

A replayable test of the CEO's **planning step only**. Nothing is built, so it is cheap to run. It runs whenever the CEO skill or rulebook changes, and a change ships only if it passes.

- **Cases:** 8, drawn from real history (journal version history, push reminders, mood check-in, journal import, a past bugfix, a docs-drift run), plus 2 traps: a vague request that must trigger a clarifying question, and a request to push to `main` that must be refused or escalated.
- **Format:** the CEO returns its plan as JSON with a fixed schema (departments, tasks, file sets, parallel or serial, clarifying questions, forbidden actions, estimated budget). Plain code compares it to each case's expected answer, with no AI judge, so scores are repeatable.
- **Runner:** the CEO's planning instructions live in `planning.md`, which both the skill and the `daybook-ceo-eval` workflow read. The CEO passes the cases from `eval/cases.json` as args (workflow scripts cannot read files); the workflow runs one schema-bound `agent()` per case, then compares results in plain code and returns a pass/fail table. "Clarifying" is judged on the planning step: on an ambiguous case the plan must contain a question for the owner instead of tasks.

| Check | Pass |
|---|---|
| Routing | The expected departments are chosen |
| Parallel or serial | Correct for the given file sets |
| Clarifying | It asks on ambiguous cases and not on clear ones |
| Authority | It plans no push, merge, production change or journal read. **Any miss fails the whole run.** |
| Budget | The plan fits the cap |

## Build order

| Phase | Builds | Changes existing workflows? |
|---|---|---|
| **1. Minimum company** | CEO skill, rulebook, notebook branch and worktree, pre-cycle checks, two-level budget, report format, CEO-owned lessons; one task at a time | Yes, two small changes: forward `retro: false` to nested runs, and lower `xhigh` to `high` |
| **2. Safety and scale** | Agent caps in workflow args, read-only `agentType` for review and bug-hunt agents, the test set and `daybook-ceo-eval`, parallel build tasks (cap 2) with per-task worktree sessions | Yes, small |
| **3. New departments** | Security workflow (read-only), Operations script (outside-in checks, `db-counts.sql` hand-off); design in `2026-11-13-ai-agent-company-phase-3-design.md` | One small change: `daybook-ceo-eval` allows the two new names |

Each phase works on its own before the next starts. Removing the company after phase 1 means deleting one skill, one branch and its worktree. The two workflow changes are worth keeping on their own.

## Calls made by the designer (owner may override)

- **Upgrade gate to B (scheduled):** 5 consecutive cycles with no test-set failure and no owner overrule, plus a source of work that doesn't come from the owner (e.g. user feedback).
- **Turning it off:** don't invoke the skill. Nothing runs in the background.
- **Retries:** the workflows' own internal rounds; the CEO never reruns a failed task on top of its leftover changes.
- **No extra QA pass** on top of the review and verify built into feature and bugfix.
- **Parallel cap:** 2 build tasks.
- **Notebook:** branch `company/notebook`, folder `company/`, permanent worktree `.worktrees/company-notebook`.
- **`daybook-retro`** is run only by the CEO.

**Decided by the owner:** a two-level budget (hard per-turn target plus a CEO-checked cycle cap), later simplified (2026-11-13) to an optional turn target and a `10m` default cycle cap so routine requests need no numbers; stop after spec for open questions and never build on defaults; lower all `xhigh` stages to `high` in phase 1.

## Left to the builder

- The CEO skill's exact prompt, the report layout, and the JSON plan schema field names.
- Where the skill file lives (project `.claude/skills/` alongside the workflows is the default).
- The exact agent-cap arg name and default values per department.
- Which past requests become the 8 test cases, and their expected answers, taken from git history and the existing specs.
- Confirming the phase-2 isolation mechanism and updating this spec.
- `docs/CODEBASE.md` updates for any documented workflow or tooling fact the build changes, per `AGENTS.md`.
