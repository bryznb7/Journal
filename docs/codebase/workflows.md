# Development lifecycle, operations checks and sweeps

This index names the code of the workflows area and the pages that hold its facts.

## Code

- `.claude/skills/`: the `sdlc`, `plan-chain`, `bug-hunt`, `docs-drift` and `delete-comment` skills.
- `scripts/sdlc-labels.mjs`, `scripts/sdlc-release.mjs`, `scripts/sdlc-measures.mjs` and `scripts/flags.mjs`: labels, the deploy log, the monthly measures and feature flags.
- `scripts/ops-check.mjs`: the checks from outside the server.
- `docs/agents/`: the settings Matt's skills read.

## Pages

- [Lifecycle paths](../reference/lifecycle-paths.md)
- [Lifecycle scripts and labels](../reference/lifecycle-scripts-and-labels.md)
- [Operations checks](../reference/operations-checks.md)
- [Sweeps and comment removal](../reference/sweeps-and-comment-removal.md)
- [How a change travels](../explanation/development-lifecycle.md)
- [Check the server from outside](../how-to/check-the-server-from-outside.md)
- [Run a sweep](../how-to/run-a-sweep.md)
