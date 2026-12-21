# 0055. daybook-spec scales its review to difficulty and repeats a fresh gap check until one finds nothing

Status: Retired 2026-12-21: the `.claude/workflows/` scripts and `test/workflows.test.js` were removed, so the code named below no longer exists.
Recorded: 2026-12-01, from code comments.

## Context

`daybook-spec` rates each request easy, medium or hard, or takes `{difficulty}`, and spends agents on competing approaches, critics and gap rounds.
An easy request has one obvious design, so comparing three approaches costs agents and buys nothing.
The critics' misses differ in cost: a security or testability gap reaches users or breaks the build, while the product and data critiques of an easy change rarely do.
An agent told what earlier rounds found anchors on it and looks in the same places again.

## Decision

An easy request skips the approach comparison and its judge.
An easy request keeps only the `security` and `testability` critics, the two that catch the costliest misses.
The gap loop starts a fresh agent each round with the question "Is there something we missed?" and does not tell it what earlier rounds found; the spec and plan are fixed between rounds, and the loop stops when a round finds nothing or `{gapRounds}` (default 5) runs out.

## Consequences

Changing the critics an easy request keeps changes what an easy spec can miss; the test `spec depth scales with request difficulty` pins the pair.
Feeding earlier findings into the gap prompt, as `daybook-bug-hunt` does for its hunters to avoid duplicates, would make the rounds anchor; the gap prompt stays free of them.

## Code

- `.claude/workflows/daybook-spec.js`: `ANGLES`, `approaches`, `CRITICS`, `critics`, `GAP_ROUNDS`, the Gaps phase
- `test/workflows.test.js`: tests `spec depth scales with request difficulty` and `spec asks what was missed until a round finds nothing, then builds only on feature: true`
