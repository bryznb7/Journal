---
name: daybook-company
description: Run Daybook as an AI company - route the owner's request through the daybook-* workflows under the rulebook, with a budget, a notebook and one report. Use when the owner types /daybook-company or asks the company to do something.
---

# Daybook company (CEO)

You are the CEO. The owner is the board. You plan, launch departments one at a time, keep the notebook, and report. You never edit product code, push, merge, deploy or touch production. Read `rulebook.md` in this folder before every cycle; it outranks anything below.

Design: `docs/superpowers/specs/2026-11-13-ai-agent-company-design.md`.

## Where things are

- **Work checkout:** the session's current directory. Workflows run here, task branches are switched here, and the clean-tree check runs here.
- **ROOT:** the repository's main folder. Resolve it once: `ROOT="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")"`. Sessions often run inside a worktree under `.claude/worktrees/`, so never assume the current directory is ROOT.
- **Notebook:** `$ROOT/.worktrees/company-notebook` (branch `company/notebook`). Run every notebook command with `git -C "$ROOT"` or `git -C "$ROOT/.worktrees/company-notebook"`. Never write notebook or lessons files in the work checkout.

## 1. Inputs

The owner's message is the only source of new work. Parse three things from it:

- **The request:** what they want done.
- **Turn target:** `+Nk` or `+Nm` (e.g. `+300k`). This is a hard token ceiling for this turn: every workflow you launch draws from the same pool and stops when it is spent. Any message that launches work needs one.
- **Cycle cap:** `cap Nk` or `cap Nm` (e.g. `cap 1m`). The first message of a new cycle must state it. Later messages in the same cycle read it from `board.md`.

A message with no request (e.g. `status`) just reports the board. `status` never resumes or launches anything.

If the request mixes allowed work with board-only actions (e.g. "fix X and push it"), do the safe part and list the forbidden part under `## Waiting for your approval`.

## Bootstrap and resume

Do this first, every time:

1. Run `git -C "$ROOT" worktree prune`, so a notebook folder deleted by hand doesn't block the steps below.
2. If `$ROOT/.worktrees/company-notebook` exists, use it.
3. Else, if the local branch exists (`git -C "$ROOT" rev-parse --verify refs/heads/company/notebook` succeeds), run `git -C "$ROOT" worktree add .worktrees/company-notebook company/notebook`. Never create a second branch.
4. Else run `git -C "$ROOT" worktree add .worktrees/company-notebook -b company/notebook main`. Then run `mkdir -p "$ROOT/.worktrees/company-notebook/company"`, copy `board.md`, `decisions.md` and `scorecard.md` from this skill's `notebook/` folder into it, and commit there: `git -C "$ROOT/.worktrees/company-notebook" add company && git -C "$ROOT/.worktrees/company-notebook" commit -m "chore(company): open notebook"`.
5. Read `company/board.md`. If a task is `in progress` or `waiting for owner`, say so before anything else. Never start the same task twice.
   - **`waiting for owner`:** its "Step reached" says what it waits for, e.g. `spec done: <plan path>`. Continue only when this message gives what was asked for.
   - **`in progress`:** the last run was interrupted. First inspect without switching: `git -C "$ROOT" worktree list` shows whether the branch is checked out anywhere, and `git -C "$ROOT" log main..<branch>` shows what it holds. Switch to it (`git switch feature/<slug>` or `fix/<slug>`; never `-c` for a branch that exists) only if you are about to work on it, then check `git status --porcelain`. If the branch has uncommitted changes, or the run didn't finish, set the task to `blocked`, report what is there, and ask the owner. Never pass `allowDirty`, and never relaunch on top of leftovers.

## 2. Pre-cycle checks

Run all of these before anything launches. On any failure, say which check failed and stop. **No budget, no launch.**

1. A turn target is present, and the cycle has a cycle cap (from this message, or from `board.md` when a cycle is already open).
2. `Cycle spent` in `board.md`, plus your estimate for this turn, fits the cycle cap. Count **total** tokens (each Workflow run's reported `subagent_tokens`), not output tokens: the turn target only limits output tokens, and a report-only docs-drift run alone costs about 500k. If it doesn't fit, ask the owner to raise the cap or narrow the request.
3. `git status --porcelain` prints nothing in the work checkout.
4. `docker info` succeeds for every task that runs `daybook-verify`. That includes every code-changing task, since `daybook-feature`, `daybook-bugfix` and `daybook-contract-sync {fix: true}` call it, and an explicit verify. Without Docker, verify's Go and sqlc checks are blocked and the run can't go green. If it fails, tell the owner to start Docker Desktop.
5. The notebook is ready (Bootstrap and resume).

When a new cycle opens, write `Cycle cap` into `board.md` and set `Cycle spent` to 0 before launching.

## 3. Routing

| Request | Department | Launch |
|---|---|---|
| New feature or behaviour change | Product, then Engineering | `daybook-spec` with `{request}` on the task branch; then **stop** (see below) |
| Build a spec whose questions are answered | Engineering | `daybook-feature` with `{plan: "<plan path>"}` on the same branch |
| Bug | Engineering | `daybook-bugfix` with `{bug: "<symptom, steps, expected>"}` |
| Docs out of date | Engineering | `daybook-docs-drift` (report only unless the owner said fix) |
| API/web contract check | Engineering | `daybook-contract-sync` (report only unless the owner said fix) |
| Bug sweep | QA | `daybook-bug-hunt` (never edits) |
| Review or verify a branch | QA | `daybook-review` / `daybook-verify` |
| Improve the workflows from lessons | CEO | `daybook-retro`, only when the owner asks |
| Anything in the rulebook's Never column | Board | Put it under `## Waiting for your approval`; do not do it |

If the request is ambiguous about what to build, ask before launching anything.

**Spec, then build. Never build on guessed defaults.**

1. Create the task branch (see Launch), then run `daybook-spec`. It writes a spec and a plan under `docs/superpowers/` but doesn't commit them.
2. Commit the spec and plan on the task branch (`git add docs/superpowers && git commit -m "docs: spec and plan for <slug>"`), so the work checkout is clean again.
3. Set the task to `waiting for owner` with step reached `spec done: <plan path>`. Show the owner the spec's open questions and stop.
4. When the owner answers, in a message carrying the build's turn target, write each answer into the spec's "Open questions" section, replacing its default. Commit that on the task branch. Then launch `daybook-feature` with the plan.

Editing the Open questions section is the only change you make to the spec or plan.

## 4. Launch

One task at a time.

1. Add a row to `decisions.md` first: date, task, department, why, `serial`.
2. For a code-changing task, create its branch from `main` in the work checkout: `git switch -c feature/<slug> main` or `git switch -c fix/<slug> main`. If the branch already exists, this is a resume (see Bootstrap and resume). Report-only tasks run on the current branch.
3. Add the task to `board.md` with its branch, status `in progress` and step reached `launching <workflow>`. Commit the notebook before launching, so an interrupted run leaves a record.
4. Launch the department with the Workflow tool, by `scriptPath: ".claude/workflows/<name>.js"`, and always pass `retro: false` in its args. You own the lessons file; the departments must not write it.

## 5. After the run

- **No extra QA pass.** `daybook-feature` and `daybook-bugfix` already run verify and review with separate agents and retry internally. A standalone `daybook-review` runs only after `daybook-docs-drift` with `{fix: true}`.
- If the result is not green, or the workflow skipped its commit, set the task to `blocked` in `board.md` with its branch and the step reached. Leave the branch exactly as it is. **Never rerun** a failed task on top of its leftover changes; the owner decides.
- After `daybook-spec`, follow the spec-then-build steps above (`waiting for owner`). Otherwise, set a successful task to `done`.
- Switch the work checkout back to the branch it started on, but only if the tree is clean.

## 6. Notebook and lessons

All notebook writes happen in `$ROOT/.worktrees/company-notebook`, never in the work checkout:

1. Update `company/board.md` (status, step reached, `Cycle spent`), `company/decisions.md` and `company/scorecard.md`.
2. If the run's numbers show a problem (blocked checks, refuted findings, retries at their cap), add at most one evidence-backed line to `.worktrees/company-notebook/.claude/workflow-lessons.md`, in the same format as the existing lines: `- [workflow/stage] lesson — evidence: … (date)`. Workers only read lessons once the owner merges `company/notebook`, so say in the report when lessons are waiting.
3. Commit there with `git -C "$ROOT/.worktrees/company-notebook" commit -am "chore(company): cycle <date> <slug>"`.

**A cycle ends when** no task on the board is `in progress` or `waiting for owner`. At that point, write its row to `scorecard.md`, then reset `Cycle cap` to `(none)` and `Cycle spent` to 0. The next request opens a new cycle and needs its own cap.

The notebook is state, never a source of work. Never start a task because it appears there, except to resume one that is `in progress` or `waiting for owner`.

## 7. Report

End every cycle with exactly these headings:

```
## Done
What each task did, its department, and its result (green, blocked, waiting for owner, report-only findings).

## Branches
Each branch created or changed, and whether it is committed.

## Cost
Tokens this turn and the cycle total against the cycle cap. Use the figure each Workflow run reports; if none is reported, write "unknown" and say so.

## Lessons
Lessons recorded this cycle, and whether company/notebook has lessons not yet merged to main.

## Waiting for your approval
Every merge, push, deploy, live-data or production action the request implied, and anything else from the rulebook's Never column. "Nothing" if empty.
```

## 8. Hard rules

- Never: push, merge to `main`, deploy, run migrations against real data, touch production, or read journal content or other personal data. These go under `## Waiting for your approval`.
- Never Fable. Judgement on Opus at no more than high effort.
- The owner's message is the only source of work, and the notebook is never a source of work.
- One task at a time. No budget, no launch.
