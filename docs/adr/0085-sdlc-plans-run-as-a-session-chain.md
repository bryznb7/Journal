# 0085. The SDLC plans left after Plan 2 run as a session chain that merges on the owner's label

Status: Accepted.
Recorded: 2026-12-22.
Related: [0082](0082-changes-go-through-sdlc.md), [0084](0084-releases-are-semver-images-deployed-by-digest.md).
Spec: `docs/superpowers/specs/2026-12-21-nowment-sdlc-design.md`; the plan list is Plan 1's "Scope of this plan".

## Context

Plans 3 (quality checks), 4 (the wider lifecycle) and 5 (documentation) remain, each larger than one conversation holds well.
The owner asked for them to run unattended until done, each plan in a new session handing over to the next, with every mistake fixed before the next plan starts.
`/sdlc` cannot run them: its large path, which keeps plans in issues and runs sessions, is what Plan 4 builds.
Merging was the owner's alone, so a chain would stop at every PR.
Professional teams gate a merge on a review by someone other than the author and on passing checks, not on who presses the button; a merge queue then merges.
GitHub Free gives a private repository no branch protection, required reviews or auto-merge, and the agent works through the owner's own `gh` login, so GitHub cannot tell the agent from the owner, and the owner cannot approve the agent's PRs.

## Decision

The plans run through the `plan-chain` skill, one session per plan, each in its own Orca worktree started by the session before.
The state passes through one GitHub issue: its body holds the owner's instruction and standing answers, and each session ends with one handoff comment.
A session writes its plan, waits for the owner's `plan-go` label on the draft PR unless the owner waived that gate, builds it with subagents, runs up to 3 review and fix waves, and passes `ci.sh` or `npm test` and the PR's checks.
It then asks for review at one commit and merges its own PR with a merge commit only when the owner's `approved` label is on it, the PR's head is that commit, and every check passed; before any later push it removes the label.
The chain stops and notifies the owner when Docker is down, the month's Actions minutes pass 75% of the allowance or cannot be read, a finding survives 3 fix waves, or only owner tasks remain; Plan 4 also waits for the owner to record that Plan 1's pilots ran.
Everything else that is the owner's stays the owner's: the release PR, other PRs, deploys, `main`, production, and creating repositories.

## Consequences

The `approved` label holds by discipline, not by GitHub: the agent could add it under the owner's login, so the skill forbids it, and a separate machine account for the agent would make the owner's approval a real GitHub review.
The owner still reviews each plan and each PR; the chain removes only the waiting between them.
Each plan costs Actions minutes for its PR runs and the main push, and the budget check stops the chain before the month's allowance is spent.
Plan 3's N-1 compatibility job needs a released image, so it stays unverified until the owner releases and deploys `v1.0.0`.

## Code

- `.claude/skills/plan-chain/SKILL.md`: the session steps, the merge conditions, waiting, stopping and the never list.
- `AGENTS.md` "Owner's calls": the merge exception.
- `scripts/sdlc-labels.mjs`: the `plan-go` and `approved` labels.
