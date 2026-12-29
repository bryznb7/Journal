# 0101. One mandate lets a large change run unattended

Status: Accepted.
Recorded: 2026-12-30.
Related: [0082](0082-changes-go-through-sdlc.md), [0090](0090-wider-lifecycle-tickets-flags-and-measures.md), [0100](0100-ci-runs-only-what-a-change-can-affect.md).

## Context

ADR 0082 has the owner merge every pull request, so a large change stops at each ticket until the owner is back, even when its checks and reviews have passed.
For issue #177 the owner approved in advance that the coordinating session merges its four tickets under written conditions, and then asked for that way of working in the skill, starting without another command.
Preparing that run showed what a promise made too early costs.
The coordinator had said the merges would probably happen overnight before it read the Actions usage: 46 minutes were left, and one full pull request with its run on `main` needs 55 to 57.
Because no ticket could merge, every ticket behind it waited too, until the owner was asked again.
Claude Code's safety check refused to delete throwaway stacks whose names the owner had not approved.

## Decision

The owner can answer some gates of a large change once, ahead of time.
That answer is the mandate: it is asked in the same question as the ticket breakdown, recorded in the owner's words on the parent issue, and ends with the run.
It can cover the cost of the security scans, the named throwaway projects the tests may delete, an early start on a blocked ticket, and merging the pull requests of the named tickets.
What the owner does not grant stays at the gate where ADR 0082 put it.

The coordinator checks the PC, GitHub and the Actions minutes before it asks, so the question promises only what can happen.
It merges a ticket only when the branch holds the current `main`, verify passed, the reviews left no confirmed finding above low, CI's `result` check passed on that commit, and nothing waits for the owner.
A ticket that needs the owner is parked with its question, and the others go on.

Releases, deploys, data moves, stacks with real data, deleting the only copy of data, repository settings and every other pull request stay the owner's, whatever a mandate says.

GitHub's auto-merge was left out: it waits for required checks, `main` has none, and it cannot tell whether the reviews are done or a question is open.

## Consequences

Code that no person has read can reach `main`, though not production: the files marked "Owner reads this diff" are read together before the release, which the release stage checks.
The conditions are prose, so keeping them depends on the coordinator, and GitHub does not enforce them.
The mandate is a comment on the parent, so a session that is cut off can go on under it, and the morning report posted there ends it.
A ticket still parked at the end, for example because the minutes ran out, needs the owner's merge or a new mandate.
A run needs Orca, because outside it the owner starts a session for each ticket.
No run had reached the merge step when this was recorded, so that step is untried.

## Code

- `.claude/skills/sdlc/references/unattended.md`: the run, from its readiness checks to the morning report.
- `.claude/skills/sdlc/SKILL.md` (Gates), and `large.md` (Tickets, Build), `review.md` (Security review), `pr.md` (Hand over) and `release.md` (Release PR ready check) under `.claude/skills/sdlc/references/`: where the mandate applies.
- `AGENTS.md`: Owner's calls.
- `test/skills.test.js`: the order of the steps, what always stays the owner's, and that no other page of the skill merges.
