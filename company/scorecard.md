# CEO scorecard

One row per cycle. Reverted and Overruled are filled in when the owner reverts a branch or overrules a decision.

| Cycle | Tasks | First-pass green | Blocked | Reverted | Overruled | Tokens |
|---|---|---|---|---|---|---|
| 2026-11-13 | 1 (daybook-bug-hunt, report only, capped) | n/a (no code task) | 0 | | | 4.03m weighted of 10m (default) |
| 2026-11-13 fix-all | 16 (daybook-bugfix) | 14 of 16 | 2 (auth-unverified-squatter, http-body-timeouts) | | | 23.10m weighted of 24m (owner) |
| 2026-11-13 timeouts-rerun | 1 (daybook-bugfix rerun) | 1 of 1 | 0 | | | 1.23m weighted of 10m (default) |
| 2026-11-13 review-followups | 2 (daybook-bugfix on 9, 13) | 2 of 2 | 0 | | | 3.46m weighted of 10m (default) |
| 2026-11-13 renumber | 1 (daybook-bugfix, capped) | 0 of 1 (committed by owner request) | 0 | | | 1.19m weighted of 10m (default) |
| 2026-11-14 midnight-rebuild | 1 (daybook-bugfix) | 1 of 1 | 0 | | | 1.84m weighted of 10m (default) |

## Rates

Weighted tokens per agent, per workflow, from `scripts/run-tokens.mjs` after each run. The CEO updates a row after every run; until a workflow has a row, `planning.md` gives its starting rate.

| Workflow | Runs | Agents (median) | Weighted per agent |
|---|---|---|---|
| `daybook-bug-hunt` | 1 | 40 | 100699 |
| `daybook-bugfix` | 21 | 18 | 84451 |
