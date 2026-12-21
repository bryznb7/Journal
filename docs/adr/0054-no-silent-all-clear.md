# 0054. Audit workflows report what they could not check, never a silent all-clear

Status: Retired 2026-12-21: the `.claude/workflows/` scripts and `test/workflows.test.js` were removed, so the code named below no longer exists.
Recorded: 2026-12-01, from code comments.

## Context

`daybook-contract-sync`, `daybook-docs-drift`, `daybook-review`, `daybook-security` and `daybook-bug-hunt` ask finder agents for candidates and verifier agents for verdicts.
Any agent can fail to answer: it dies, returns nothing, or is never started because the run reached its `maxAgents` cap, in which case `tiered` throws synchronously.
A missing answer looks like an empty one, and an empty result reads as "nothing wrong", so the obvious code turns a check that never ran into an all-clear.
In `parallel`, a thunk that throws resolves to `null`, which the scripts filter out together with refuted items.

## Decision

A verifier that never ran leaves its item listed under `unverified`: never dropped, never counted as refuted.
In `daybook-contract-sync` and `daybook-docs-drift` the verifier call is wrapped as `Promise.resolve().then(() => ask(...)).catch(() => null)`, so a synchronous cap throw or a rejected call becomes "no verdict" for that item instead of a thrown thunk that `parallel` would turn into a dropped item.
`daybook-review` marks a finding `unverified` when any skeptic vote is missing, rather than deciding it on fewer skeptics, and `daybook-security` does the same for a candidate missing any of its three votes.
Empty discovery stops the run with an error instead of reporting an all-clear: `route discovery failed` in `daybook-contract-sync`, `no sections found` in `daybook-docs-drift`, and `no changed files in <range>` in a `daybook-security` diff.
`daybook-security` maps paths to fixed areas by prefix in plain code, so a sweep always covers the same ground and no agent decides which files are reviewed.
Unless `{areas}` limits the run, changed files in no area (`go.mod`, Dockerfiles, the root `package.json`, docs) go to an `other` finder, so a dependency bump is never skipped.
A `daybook-security` area whose finder died or was capped is listed in `missedAreas`, never reported as clean.
A capped `daybook-bug-hunt` never reports `endedDry` and lists the candidates it could not fully judge in `unjudged`.

## Consequences

Callers read `unverified`, `missedAreas` and `unjudged`, not only `confirmed` or `findings`; `daybook-feature` and `daybook-bugfix` refuse to commit past an unverified critical or high review finding.
Simplifying the verifier wrapper to `ask(...).then(...)` silently drops items on a capped run.
A new audit workflow or security area keeps the same rule: it says what went unchecked.

## Code

- `.claude/workflows/daybook-contract-sync.js`: the verify stage of `results`, `unverified`
- `.claude/workflows/daybook-docs-drift.js`: the verify stage of `results`, `unverified`
- `.claude/workflows/daybook-review.js`: `unverified`, `survives`
- `.claude/workflows/daybook-security.js`: `AREAS`, `OTHER`, `inArea`, `missedAreas`, `unverified`
- `.claude/workflows/daybook-bug-hunt.js`: `unjudged`, `endedDry`
- `test/workflows.test.js`: `EMPTY_DISCOVERY_ERRORS`, `noVerdict`, the `unverified` and `security` tests
