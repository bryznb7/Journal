# 0082. Changes go through /sdlc, built on Matt Pocock's skills

Status: Accepted; amended by [0085](0085-sdlc-plans-run-as-a-session-chain.md) for the SDLC Plans 3 to 5, retired 2026-12-25 once they were done.
Recorded: 2026-12-21.
Amended: 2026-12-29, CI's `result` check says whether a pull request is ready ([0100](0100-ci-runs-only-what-a-change-can-affect.md)).
Amended: 2026-12-30, the owner can approve the merges of a large change's tickets ahead of time ([0101](0101-one-mandate-lets-a-large-change-run-unattended.md)).
Related: [0001](0001-code-carries-no-comments.md), [0083](0083-documentation-is-code-in-four-kinds.md); retires the process of [0052](0052-runtime-contract.md) to [0055](0055-spec-review-depth.md).
Spec: `docs/superpowers/specs/2026-12-21-nowment-sdlc-design.md`.

## Context

The `daybook-*` Workflow scripts were removed on 2026-12-21, leaving no defined way for a change to travel from request to production.
The owner wants a lifecycle that follows professional practice, to maintain Nowment now and to improve the whole codebase afterwards.
Matt Pocock's skills (the `mattpocock-skills` plugin) already define the steps: interview, spec, tickets, test-first build, two-axis review, pull request and retro.
Several of those skills can only be started by a person, and a skill that only a person can start must not start another.
The repository is private on the GitHub Free plan, which offers no branch protection or required checks.

## Decision

Every change goes through one user-invoked skill, `/sdlc`, which sizes it (tiny, small, large, bug, improve, deps, incident) and runs only the steps that size needs.
`/sdlc` reads Matt's user-invoked skills from the installed plugin and follows them, and invokes the model-invoked ones directly; it forks none of them.
The plugin version is pinned at 1.3.1, and `/sdlc` stops when the installed version differs, so a plugin update is accepted on purpose.
The state of issue-based work lives in GitHub labels (`stage:*`, `size:*`, `p1` to `p3`, `privacy-impact`), defined in one script.
The owner approves the size and the plan of a change, merges every pull request, or approves the merges of a large change's tickets ahead of time, and owns every release and deploy; pushing and opening a pull request from any branch other than `main` is pre-approved.
Merge-on-green is held by `/sdlc`, which calls a pull request ready only when CI's `result` check passed, so when every job passed or was skipped by the plan, and by merging only such pull requests.
Script-based orchestration (the retired approach) and a mix of a skill with Workflow scripts were both rejected: the first needed its own test harness and was hard to repair, and the second meant two systems to maintain.

## Consequences

The steps are prose, so how faithfully a run follows them depends on the model; a slip that repeats becomes a deterministic check or a `CODING_STANDARDS.md` entry through `/retro`.
A plugin update stops every run until the owner accepts it, which costs a step but means no run changes behaviour silently.
GitHub does not enforce merge-on-green on this plan, so a red pull request can still be merged by hand; upgrading to GitHub Pro would close that gap without other changes.
The paths are built in stages: tiny, small and bug first, then the rest after two pilot runs.

## Code

- `.claude/skills/sdlc/SKILL.md` and `.claude/skills/sdlc/references/`: the skill and its paths.
- `scripts/sdlc-labels.mjs`: `LABELS`, `labelArgs`.
- `test/sdlc-labels.test.js`, `test/skills.test.js`: the label set, and the skill files' structure and agreement with it.
- `CODING_STANDARDS.md`: what the review's Standards axis applies.
