# 0122. The agent tooling is scored by replaying the failures it caused

Status: Accepted.
Recorded: 2027-01-01.
Related: [0082](0082-changes-go-through-sdlc.md), [0100](0100-ci-runs-only-what-a-change-can-affect.md).

## Context

`AGENTS.md`, the skills and the scripts steer every agent session, but a change to them was judged by reading it.
A review of 78 sessions from November and December 2026, and of the pull requests since, found the same failures again and again: a check handed to the owner because Docker was stopped, a branch cut from an old local `main`, two branches with the same migration or ADR number, a flaky test rerun and never filed, a rename that ruled itself exempt from the security review.
`test/skills.test.js` checks that a sentence is present, not that an agent acts on it.

## Decision

`evals/` holds one case for each recurring failure and replays it with the real Claude Code command in a throwaway clone.
The clone has the tooling of the checkout, a bare repository as its `origin`, and stand-ins for `gh`, `docker`, `python` and `npm`, so nothing reaches GitHub or a running stack.
A case is graded by the state of the repository and the recorded calls, and by a model only for what a message says.
A change to the tooling is compared with an earlier run of the same cases, at least three runs each.

Where a script can do what a sentence asks, the script does it: `scripts/docker-up.sh` starts Docker for the gate, and `scripts/next-number.mjs` finds a number that no branch on GitHub holds.

The evals are no part of `npm test` or CI, because each run uses the owner's plan limits and its result varies.

## Consequences

An instruction that changes no score can be removed, and a new one can show that it works.
Scores compare only within one model and one `evals/base-commit`, and a small difference between a few runs is noise.
The simulated computer is Linux, so failures that come from Windows line endings or paths are not covered.
A simulated agent runs commands as the user who starts the evals, held back by permission rules and a hook, not by a sandbox.
Several cases pass with the current model and stay as guards.

## Code

- `evals/run.mjs`: the command; `evals/README.md` says how to use it.
- `evals/cases/`: the cases, each with the incidents it comes from.
- `evals/machine/`: the simulated computer and the system prompt.
- `evals/lib/`: the clone, the call of Claude Code, and the grading.
- `scripts/docker-up.sh` and `scripts/next-number.mjs`, with `test/docker-up.test.js` and `test/next-number.test.js`.
