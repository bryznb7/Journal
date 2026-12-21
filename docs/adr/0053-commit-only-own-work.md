# 0053. Code-changing workflows commit only verified work they can prove is their own

Status: Retired 2026-12-21: the `.claude/workflows/` scripts and `test/workflows.test.js` were removed, so the code named below no longer exists.
Recorded: 2026-12-01, from code comments.

## Context

`daybook-feature` and `daybook-bugfix` change code and then commit it without asking, on a `feature/` or `fix/` branch when the current one is `main` or `master`, never pushing, amending or bypassing hooks.
Their commit step stages every path `git status` lists, so anything else in the working tree would be committed under the run's message.
Two code-changing runs on one checkout mix their diffs, and verify then blames one run for the other's changes.
`daybook-spec` reports its plan path as an absolute Windows path, while `git status` reports repo-relative paths with forward slashes.

## Decision

Each run starts with a clean-tree guard: a cheap `clean-check` agent only lists the paths `git status --porcelain --untracked-files=all` reports, and the script, not the agent, decides whether the tree is clean.
The guard tolerates only the lessons file and, for a plan run, the plan and the files under `docs/superpowers/specs/`.
The plan path is normalised before the comparison: backslashes become slashes and everything before `docs/superpowers/plans/` is dropped.
Because the guard proves every change belongs to the run, the commit step may stage all of them; `allowDirty` voids that proof, so a run with `allowDirty` never commits.
`daybook-bugfix` reports review findings without fixing them, so a confirmed critical or high finding blocks its commit.
`daybook-feature` fixes every confirmed finding above low before it commits, so only an unverified critical or high finding blocks it.
Concurrent code-changing runs each use their own git worktree.

## Consequences

A run started on a dirty tree is refused with the dirty paths listed, and runs no other agent, not even the retro.
A new path the guard must tolerate goes into `allowed` in `daybook-feature` or the filter in `daybook-bugfix`, never into the agent's prompt.
With `allowDirty` the owner commits by hand.

## Code

- `.claude/workflows/daybook-feature.js`: `planPath`, `allowed`, the Preflight phase, `commitPrompt`, `commit`
- `.claude/workflows/daybook-bugfix.js`: the Preflight phase, `commitPrompt`, `blocking`, `unverifiedSevere`, `commit`
- `test/workflows.test.js`: `guardCases`, `ABSOLUTE_PLAN`, `cleanStart`, `commitCalls`
