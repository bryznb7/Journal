# Lifecycle scripts and labels

Use this page to look up what the scripts behind `/sdlc` print, how they exit, and which GitHub labels hold the state.

## Labels

- The state of issue-based work lives in GitHub labels: `node scripts/sdlc-labels.mjs` prints the `gh label create --force` command for each of the 29 labels (`stage:*`, `size:*`, `p1` to `p3`, the plan chain's `plan-go` and `approved`, `privacy-impact` and the seven triage roles), and `--apply` runs them.

## Flags

- `node scripts/flags.mjs all` prints every registered flag name, comma-separated, which `scripts/e2e-ci.sh` passes as `DAYBOOK_FLAGS` so the e2e stack turns every flag on; `stale [--today YYYY-MM-DD]` prints each flag older than 60 days with its issue; `check` prints each entry whose name, `since` date, `issue` number or `on` value is invalid, and exits 1 when there is one; bad usage exits 2.

## Deploy log

- `node scripts/sdlc-release.mjs record <deploy|rollback> <vX.Y.Z> [--at <time>]` records a deploy or rollback as a GitHub Deployment to the `production` environment with a success status, refusing a malformed tag, kind or time and a time more than 5 minutes ahead; `deployed` prints the tag production runs, `previous` prints the tag it ran before that (the newest successful record with an older version than the current one, so never the release a rollback replaced; the rollback suggestion), and `route` prints `main` or `hotfix/vX.Y.Z`; each exits 1 and names the command when `gh` or `git` fails or the deploy log holds a ref that is not a `vX.Y.Z` tag, `deployed` and `route` also exit 1 when no deploy is recorded, `previous` when no older tag is recorded, and `route` when the next patch tag already exists; when the status of a new record fails, `record` names the deployment it created.

## Measures

- `node scripts/sdlc-measures.mjs report --month YYYY-MM [--uptime <pct>]` prints the month's DORA measures and the error budget of the 99.5% SLO, reading only GitHub metadata: the deploy log, the `size:incident` issues' creation times and the pull requests merged to `main`, each shipped by the oldest tag that holds its merge commit and counted only when that tag is recorded; a deploy fails when the next record is a rollback or an incident opens before it, a measure with no data reads `none yet`, and the command exits 2 on bad usage and 1, naming the command, when `gh` or `git` fails.
  Its lead time leaves out what the log's first deploy record shipped, because what production ran before it is unknown.
- Recovery time runs from an incident issue's creation to the first deploy or rollback record after it, a rework deploy is the first deploy after an incident opened, and the rework rate reads `none yet` until a first incident issue exists.
