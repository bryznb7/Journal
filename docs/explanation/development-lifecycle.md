# How a change travels

Nowment has one owner and is built mostly by agents.
An agent can write a change quickly, so the slow and careful part is deciding what to build, checking it, and choosing when it reaches people.
The lifecycle puts the owner at those points and leaves the rest to run.

For what each path does step by step, read [Lifecycle paths](../reference/lifecycle-paths.md); for the scripts and labels, [Lifecycle scripts and labels](../reference/lifecycle-scripts-and-labels.md).

## One door for every change

Every change starts with `/sdlc`, and only the owner can start it ([ADR 0082](../adr/0082-changes-go-through-sdlc.md)).
The first thing it settles is size, because a wording change and a new feature do not deserve the same ceremony.
A small change gets a short interview and a plan; a large one gets requirements, a design, a spec and tickets, each a chance to notice a mistake while it is still cheap.

## Where the owner decides

A gate is a stop where the run waits for the owner.
The gates sit where a wrong turn costs the most: the size, the plan or spec, every merge and every deploy.
Building, testing and opening a pull request need no gate, because each can be undone.

## Why the state is in GitHub

A session can end at any moment, and the next one starts with no memory of it.
So the stage of a change is a label on its issue and its decisions are comments there, and any later session can go on from them.

## The plan chain

The lifecycle itself had to be built before it could carry changes, so its last three plans ran as a chain of sessions with rules of their own ([ADR 0085](../adr/0085-sdlc-plans-run-as-a-session-chain.md)).
The `plan-chain` skill (`.claude/skills/plan-chain/SKILL.md`, `/plan-chain #<chain issue>`, user-invoked only) builds the SDLC plans left after Plan 2 (3 `quality`, 4 `lifecycle`, 5 `docs`), one session each, which ADR 0085 records.
A session reads the chain issue's body and newest handoff comment, checks Docker, that the previous plan's PR merged, the month's Actions minutes (`gh api users/bryznb7/settings/billing/usage`, under 75% of the allowance) and, before Plan 4, the owner's `pilots: done`; writes the plan to `docs/superpowers/plans/` in a draft PR and waits for the owner's `plan-go` label unless waived; builds it with subagents; runs up to 3 review and fix waves; passes `ci.sh` or `npm test` and the PR checks; asks for review at one commit and merges with `gh pr merge --merge --match-head-commit` only when the `approved` label was added after that request, the `ci`, `e2e` and `security` checks passed, and the PR leaves the chain's own rules untouched; then waits for `main`'s CI on the merge commit.
Its one handoff comment on the chain issue is edited at every step change, so a dead session leaves its state, and a session resumes another's plan only when that handoff is `stopped` or the owner says the old session is closed.
It then posts its handoff and starts the next plan's session with `orca worktree create ... --surface terminal --prompt "/plan-chain #<chain issue>"`; it stops, sets the handoff to `stopped` and sends a push notification when a check fails, a finding survives 3 waves, `main`'s CI fails, a wait passes 7 days, or only owner tasks remain.

## The move of the docs

The move of the docs into the four kinds (ADR 0083) is tracked in parent issue #147, with one sub-issue per page or item (#148 to #161).
