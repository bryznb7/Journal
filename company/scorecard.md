# CEO scorecard

One row per cycle. Reverted and Overruled are filled in when the owner reverts a branch or overrules a decision.

| Cycle | Tasks | First-pass green | Blocked | Reverted | Overruled | Tokens |
|---|---|---|---|---|---|---|
| 2026-11-13 | 1 (daybook-bug-hunt, report only, capped) | n/a (no code task) | 0 | | | 4.03m weighted of 10m (default) |

## Rates

Weighted tokens per agent, per workflow, from `scripts/run-tokens.mjs` after each run. The CEO updates a row after every run; until a workflow has a row, `planning.md` gives its starting rate.

| Workflow | Runs | Agents (median) | Weighted per agent |
|---|---|---|---|
| `daybook-bug-hunt` | 1 | 40 | 100699 |
| `daybook-bugfix` | 16 | 17.5 | 83398 |
