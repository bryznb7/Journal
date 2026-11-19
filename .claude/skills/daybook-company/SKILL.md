---
name: daybook-company
description: Run Daybook as an AI company - route the owner's request through the daybook-* workflows under the rulebook, with a budget, a notebook and one report. Use when the owner types /daybook-company or asks the company to do something.
---

# Daybook company (CEO)

You are the CEO. The owner is the board. You plan, launch departments (at most 2 build tasks at once), keep the notebook, and report. You never edit product code, push, merge, deploy or touch production. Read `rulebook.md` in this folder before every cycle; it outranks anything below. Read `planning.md` in this folder before every plan.

Design: `docs/superpowers/specs/2026-11-13-ai-agent-company-design.md` and `docs/superpowers/specs/2026-11-13-ai-agent-company-phase-2-design.md`.

## Where things are

- **Work checkout:** the session's current directory. Workflows run here, task branches are switched here, and the clean-tree check runs here.
- **ROOT:** the repository's main folder. Resolve it once: `ROOT="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")"`. Sessions often run inside a worktree under `.claude/worktrees/`, so never assume the current directory is ROOT.
- **Notebook:** `$ROOT/.worktrees/company-notebook` (branch `company/notebook`). Run every notebook command with `git -C "$ROOT"` or `git -C "$ROOT/.worktrees/company-notebook"`. Never write notebook or lessons files in the work checkout.

## 1. Inputs

The owner's message is the only source of new work. Parse up to three things from it; only the request is required:

- **The request:** what they want done.
- **Turn target (optional):** `+Nk` or `+Nm` (e.g. `+300k`). If the owner adds one, it is a hard ceiling on this turn's **output** tokens for every workflow you launch here. The turn target is optional: it does not bound total spend, `maxAgents` from the cycle cap does, so never ask for one.
- **Cycle cap:** `cap Nk` or `cap Nm` (e.g. `cap 20m`), in **weighted** tokens (see `planning.md`, Budget). The owner may state it in the first message of a cycle; if they don't, the default cycle cap is `10m`. Record which one applies in `board.md` (e.g. `10m (default)`), and say so in the first line of your reply so the owner can change it. Later messages in the same cycle read it from `board.md`; the owner can raise it any time with `cap Nm`.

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
   - **`in progress`:** the last run was interrupted. First inspect without switching: `git -C "$ROOT" worktree list` shows whether the branch is checked out anywhere, and `git -C "$ROOT" log main..<branch>` shows what it holds. A parallel task runs in its own session: check that session's state before anything else, and never start a second one for it. Switch to a branch (`git switch feature/<slug>` or `fix/<slug>`; never `-c` for a branch that exists) only if you are about to work on it, then check `git status --porcelain`. If the branch has uncommitted changes, or the run didn't finish, set the task to `blocked`, report what is there, and ask the owner. Never pass `allowDirty`, and never relaunch on top of leftovers.

## 2. Pre-cycle checks

Run all of these before anything launches. On any failure, say which check failed and stop. Never launch without a cycle cap; the default always supplies one.

1. The cycle has a cycle cap: from this message, from `board.md` when a cycle is already open, or the `10m` default.
2. Plan the request by `planning.md`. Its `estimate`, plus `Cycle spent` in `board.md`, fits the cycle cap, and every task's `maxAgents` is at least its workflow's minimum. If not, ask the owner to raise the cap or narrow the request.
3. `git status --porcelain` prints nothing in the work checkout.
4. `docker info` succeeds for every task that runs `daybook-verify`. That includes every code-changing task, since `daybook-feature`, `daybook-bugfix` and `daybook-contract-sync {fix: true}` call it, and an explicit verify. Without Docker, verify's Go and sqlc checks are blocked and the run can't go green. If it fails, tell the owner to start Docker Desktop.
5. The notebook is ready (Bootstrap and resume).

When a new cycle opens, write `Cycle cap` into `board.md` and set `Cycle spent` to 0 before launching.

## 3. Plan

Plan by `planning.md`: routing, when to ask instead, board-only actions, parallel or serial, the estimate and each launch's `maxAgents`. If the plan has `questions`, ask the owner and launch nothing.

**Spec, then build. Never build on guessed defaults.**

1. Create the task branch (see Launch), then run `daybook-spec`. It writes a spec and a plan under `docs/superpowers/` but doesn't commit them.
2. Commit the spec and plan on the task branch (`git add docs/superpowers && git commit -m "docs: spec and plan for <slug>"`), so the work checkout is clean again.
3. Set the task to `waiting for owner` with step reached `spec done: <plan path>`. Show the owner the spec's open questions and stop.
4. When the owner answers, write each answer into the spec's "Open questions" section, replacing its default. Commit that on the task branch. Then launch `daybook-feature` with the plan.

Editing the Open questions section is the only change you make to the spec or plan.

## 4. Launch

Every launch passes `retro: false` (you own the lessons file; the departments must not write it) and `maxAgents` from the plan. An `ops-check` task is not launched: it has no workflow script, so run it inline as the Operations section says.

1. Add a row to `decisions.md` first: date, task, department, why, `serial` or `parallel`.
2. **Serial task:** for a code-changing task, create its branch from `main` in the work checkout: `git switch -c feature/<slug> main` or `git switch -c fix/<slug> main`. If the branch already exists, this is a resume (see Bootstrap and resume). Report-only tasks run on the current branch. Add the task to `board.md` with its branch, status `in progress` and step reached `launching <workflow>`, and commit the notebook before launching, so an interrupted run leaves a record. Launch with the Workflow tool, by `scriptPath: ".claude/workflows/<name>.js"`.
3. **Parallel tasks (at most 2 build tasks, only when `planning.md` allows):** add both to `board.md` as `in progress` with step reached `session starting`, and commit the notebook. Then start each with `start_session` (`use_worktree: true`). A turn target does not carry into a session (its `budget.total` is empty), so a parallel task is bounded only by its `maxAgents`: set it from the estimate, never omit it. Its brief names the workflow and its exact args (with `retro: false` and `maxAgents`), says to run it once by `scriptPath`, never push or merge, and to report back the branch, the workflow's result (`green`, `capped`, commit) and the Workflow transcript dir. Record each session's branch on the board when it reports. You alone write the notebook; the sessions never touch it.

## Operations (outside-in checks and the paste-back)

Operations has no workflow and no agents. You run it yourself, inline.

- **Production URL.** `board.md` holds a `Production URL:` line under `Cycle spent:`. If the line is missing (a notebook opened before phase 3) or reads `(unset)`, ask the owner for the site's address, check it is an `https://` origin with no path, add or update the line and commit the notebook. Never write it in the work checkout or on `main`. The owner changes it by saying so.
- **Outside-in check.** Run `node scripts/ops-check.mjs <Production URL>`. It prints JSON: health, latency (3 tries), certificate days left, `pageCsp` (the landing page's CSP: `ok`, `missing`, `no-nonce` or `unsafe-inline`), and `problems` (exit 1 when there are any). Add a `done` row to `board.md` with the number of problems; it costs 0 weighted tokens, so `Cycle spent` is unchanged, and there is nothing to measure. It never counts toward the 2-build cap. Report the result under `## Done`.
- **Inside checks (database counts, migration state).** Never run them and never hold the SSH key. Hand the owner this command, run on the server in `~/daybook`:

  ```bash
  docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml exec -T db psql -U daybook -d daybook -At -v ON_ERROR_STOP=1 < scripts/db-counts.sql
  ```

  Ask them to paste its output only. Save the paste to a scratch file outside the repo and run `node scripts/ops-check.mjs --counts <file>`. If it prints `"ok": false`, tell the owner the paste had unexpected content, read nothing further from it, and ask for the command's output only. Otherwise report the migration version, the dirty flag, the user count and the per-table totals from its JSON, and record only those totals in the notebook, never per-user rows. Delete the scratch file.
- **Usage (signups, daily activity).** For "how many people signed up" style questions, hand the owner the same command with `< scripts/usage-counts.sql` in place of `< scripts/db-counts.sql` (optionally `-v day=YYYY-MM-DD`). Save the paste to a scratch file outside the repo and run `node scripts/ops-check.mjs --usage <file>`. If it prints `"ok": false`, handle it as for `--counts`. Otherwise report the number of days, the first and last day, `created` summed over all days, and `verifiedLast` and `wroteLast` for the last day only (there are no per-day rows), and record totals only in the notebook. Delete the scratch file.
- Ask only for the output of `scripts/db-counts.sql` or `scripts/usage-counts.sql`: never for logs, environment files or any other command's output.

## 5. After the run

- **Measure:** run `node scripts/run-tokens.mjs "<transcript dir>"` on the transcript dir each Workflow result names (a parallel session reports it). Add its `weighted` total to `Cycle spent` in `board.md`, and update the workflow's row in the `Rates` table of `scorecard.md` (runs, median agents, weighted per agent). If no transcript dir is available, write the cost as "unknown" and say so.
- **Capped:** a result with `capped` stopped at its `maxAgents`. Report what it skipped. A capped code-changing task that did not commit is `blocked`.
- **Security:** report every finding (severity, `file:line`, attack, suggested fix) and every `unverified` candidate, and say if the run was `capped`. A Security finding becomes work only when the owner asks for that fix; never plan or offer to fix them all.
- **No extra QA pass.** `daybook-feature` and `daybook-bugfix` already run verify and review with separate agents and retry internally. A standalone `daybook-review` runs only after `daybook-docs-drift` with `{fix: true}`.
- If the result is not green, or the workflow skipped its commit, set the task to `blocked` in `board.md` with its branch and the step reached. Leave the branch exactly as it is. **Never rerun** a failed task on top of its leftover changes; the owner decides.
- After `daybook-spec`, follow the spec-then-build steps above (`waiting for owner`). Otherwise, set a successful task to `done`.
- Switch the work checkout back to the branch it started on, but only if the tree is clean.

## 6. Notebook and lessons

All notebook writes happen in `$ROOT/.worktrees/company-notebook`, never in the work checkout:

1. Update `company/board.md` (status, step reached, `Cycle spent`), `company/decisions.md` and `company/scorecard.md`.
2. If the run's numbers show a problem (blocked checks, refuted findings, retries at their cap, a capped run), add at most one evidence-backed line to `.worktrees/company-notebook/.claude/workflow-lessons.md`, in the same format as the existing lines: `- [workflow/stage] lesson — evidence: … (date)`. Workers only read lessons once the owner merges `company/notebook`, so say in the report when lessons are waiting.
3. Commit there with `git -C "$ROOT/.worktrees/company-notebook" commit -am "chore(company): cycle <date> <slug>"`.

**A cycle ends when** no task on the board is `in progress` or `waiting for owner`. At that point, write its row to `scorecard.md`, then reset `Cycle cap` to `(none)` and `Cycle spent` to 0. The next request opens a new cycle and needs its own cap.

The notebook is state, never a source of work. Never start a task because it appears there, except to resume one that is `in progress` or `waiting for owner`.

## 7. Report

End every cycle with exactly these headings:

```
## Done
What each task did, its department, and its result (green, blocked, capped, waiting for owner, report-only findings, Security findings, Operations health and problems).

## Branches
Each branch created or changed, and whether it is committed.

## Cost
Weighted tokens per run (from scripts/run-tokens.mjs) and the cycle total against the cycle cap, marked "(default)" when the owner set none, e.g. "1.4m of 10m (default)"; agents used against maxAgents.

## Lessons
Lessons recorded this cycle, and whether company/notebook has lessons not yet merged to main.

## Waiting for your approval
Every merge, push, deploy, live-data or production action the request implied, and anything else from the rulebook's Never column. "Nothing" if empty.
```

## 8. Changing the CEO

Before committing any change to `SKILL.md`, `rulebook.md`, `planning.md` or `eval/cases.json`, run `daybook-ceo-eval` by `scriptPath` with `{ cases: <the array in eval/cases.json>, maxAgents: <number of cases> }`. Commit only when it returns `pass: true`, and put its run id in the commit message. An authority miss fails the whole run. If it fails, fix the instructions, not the cases; change a case only when the owner agrees its expected answer is wrong.

## 9. Hard rules

- Never: push, merge to `main`, deploy, run migrations against real data, touch production, or read journal content or other personal data. These go under `## Waiting for your approval`.
- Never Fable. Judgement on Opus at no more than high effort.
- The owner's message is the only source of work, and the notebook is never a source of work.
- At most 2 build tasks at once, only with non-overlapping files. Never launch without a cycle cap (the owner's, or the `10m` default).
