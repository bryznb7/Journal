# 0052. Workflow scripts are self-contained and written to the Workflow runtime's contract

Status: Retired 2026-12-21: the `.claude/workflows/` scripts and `test/workflows.test.js` were removed, so the code named below no longer exists.
Recorded: 2026-12-01, from code comments.

## Context

Each `.claude/workflows/daybook-*.js` file is a Claude Code Workflow script: it exports `meta`, and the runtime runs the rest of the file with `agent`, `parallel`, `pipeline`, `phase`, `log`, `workflow` and `args` in scope.
The runtime reads `meta` as metadata only; it is not a variable inside the script, so a `meta.name` reference in the body throws when the workflow runs.
In `parallel` and `pipeline`, a thunk or stage that throws resolves to `null` instead of rejecting the whole call.
Nested workflows are loaded by `{ scriptPath }`, because the name registry can hold a stale copy of a script.
The scripts import nothing: each carries its own copy of the shared helpers.

## Decision

A script that needs its own name repeats it as `const WORKFLOW = '<name>'`, equal to `meta.name`, and the body never references `meta`.
Every script carries the same tier helper block (`tier`, `MAX_AGENTS`, `tiered`, `nestedCap`, `counted`, `plain`), and every script that uses lessons carries the same lessons and retro block (`LESSONS`, `ask`, `retro`), byte for byte.
`daybook-retro` carries no lessons or retro block, because it consolidates the lessons file itself.
`test/workflows.test.js` runs every script against stub agents that mirror the runtime:
`runWorkflow` renames `export const meta` so a stray `meta.` reference throws there too, and its `parallel` and `pipeline` stubs resolve a throwing thunk or stage to `null`.
The test `the helper blocks copied into each workflow stay identical` compares the copied blocks, starting at the code tokens `const tier = label` and `const LESSONS = `, and fails when a marker is missing, so the comparison never collapses to empty strings.

## Consequences

A helper change is made in every script at once, or the identity test fails.
A change in the runtime's behaviour (what `meta` exposes, how a throwing thunk resolves, how nested workflows load) must be mirrored in the stubs in `runWorkflow`, or the stub tests stop saying anything about real runs.
Code that turns an agent failure into "no verdict" relies on how a throwing thunk resolves; see the ADR on audit workflows that never report a silent all-clear.

## Code

- `.claude/workflows/daybook-*.js`: `WORKFLOW`, `tier`, `MAX_AGENTS`, `tiered`, `nestedCap`, `counted`, `plain`, `LESSONS`, `ask`, `retro`
- `test/workflows.test.js`: `runWorkflow`, `NO_LESSONS`, test `the helper blocks copied into each workflow stay identical`, test `nested workflows load by path, because the name registry can hold a stale copy`
