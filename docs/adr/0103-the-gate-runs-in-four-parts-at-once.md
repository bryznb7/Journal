# 0103. The gate runs in four parts at once in CI

Status: Accepted.
Recorded: 2027-01-01.
Related: [0087](0087-quality-checks-ratchet-against-main.md), [0100](0100-ci-runs-only-what-a-change-can-affect.md).

## Context

The `ci` job ran every step of `scripts/ci.sh` one after another on one runner, and took about 4 minutes.
It set the length of every run that skips e2e: docs and tooling pull requests, and most pushes to `main`.
In run 52941572455 the web tests took 50 seconds, the Windows script tests 53, the Go checks 88, and everything else about 50, and none of them needs another's result.

## Decision

`scripts/ci.sh` holds four parts: `checks`, `scripts`, `web` and `go`.
Without an argument it runs all four in turn, so the local gate stays one command with the same checks.
CI runs one part on each of four runners with `--part`.
The whole gate is the list of parts, so a step cannot be in the gate and missing from CI, and `test/ci-plan.test.js` fails when the workflow and the script name different parts.
A failed part does not cancel the others, so one run shows every failure.

`checks` holds the many short steps, because a runner of its own would cost each of them more in setup than it saves.

## Consequences

The repository is public, so standard runners cost nothing.
If it becomes private again, this costs about 2 more billed minutes a run, because each part rounds up to a whole minute.
One run uses more of the account's concurrent jobs.
An older tag's `scripts/ci.sh` has no `--part`, so to build images for a tag from before this change, start the `Images` workflow with `--ref <tag>`, which uses that tag's own workflow.

## Code

- `scripts/ci.sh`: `parts` and the `part_*` functions; `scripts/coverage.mjs`: `--go-only`.
- `.github/workflows/ci.yml`: the job `ci`.
- `package.json`: `test:root` and `test:windows`.
- `test/ci-plan.test.js`.
