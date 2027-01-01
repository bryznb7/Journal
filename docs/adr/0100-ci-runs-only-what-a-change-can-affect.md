# 0100. CI runs only what a change can affect

Status: Accepted.
Recorded: 2026-12-29.
Amended: 2026-12-31, e2e runs with two Playwright workers (issue #189).
Amended: 2027-01-01, e2e runs as four shards, because the repository is public and its minutes are free.
Related: [0082](0082-changes-go-through-sdlc.md), [0084](0084-releases-are-semver-images-deployed-by-digest.md), [0087](0087-quality-checks-ratchet-against-main.md).

## Context

From 1 to 29 December 2026, CI used about 2,640 billed minutes of the plan's 3,000 a month, and e2e used about 1,600 of them.
Every pull request ran every job, and `main` ran e2e again after each merge.
Of 51 merges, 37 had exactly the inputs that the pull request's last passing e2e run had tested, and 7 pull requests changed nothing that e2e or n-1 compatibility can see.
The n-1 job takes only the migrations from a pull request, yet it ran for 15 to 18 minutes on each one while a release waited.
GitHub shows a skipped job in the same list as a passed one, and counts a skipped required check as a pass.

## Decision

The `plan` job decides, with `scripts/ci-plan.mjs`, whether `e2e` and `n-1 compatibility` run, and gives a reason for each.
`ci` and `security` run on every event.

A pull request skips both jobs only when every changed file is on a list of paths that cannot affect the running app.
The list names what may skip and never what must run, so a new or forgotten path runs everything.
Nothing under `apps/` is on it, because the e2e specs read fixtures from `apps/web/test/` and `apps/api/`.
Both sides of a moved file count, so moving a file out of the app is a change to the app.

A push to `main` skips `e2e` when every file that can affect the app is the same as in a version that passed on a pull request.
Those are the tracked files that are not on the list, by path, mode and content, so merging a docs change does not test an unchanged app again.
The whole git tree would be stricter, but no run tests the tree of a docs change, so `main` would run `e2e` after each one.
`n-1 compatibility` is skipped when its exact inputs passed on a pull request: the previous release's commit, the migrations folder, and the workflow and scripts that run it.
The job's own `npm ci` and Playwright install only prepare the runner, so the web lockfile is not one of those inputs.
A passing job records itself as an artifact named after its inputs, kept 30 days.
The plan accepts a record only from this repository's own `pull_request` run of `ci.yml` whose job succeeded, never from a fork.
Artifacts hold the record because a cache saved on a pull request cannot be read from `main`.
An earlier failure with the same inputs does not cancel a pass, as with any rerun.

When the plan cannot tell, it runs the job: a checkout that is not a merge commit, a failed diff, a failed lookup or an unknown event.
When the plan itself fails, `e2e` still runs.
A release always runs `e2e`, before its images are built, and does not read the Go cache.
`plan` and `result` check out the commit that holds the workflow and not the release tag, so images can still be built for a tag older than these scripts.

The `result` job always runs and is the one answer to whether a pull request may merge.
It fails when a job failed or was cancelled, when the plan failed, and when a job was skipped without the plan's decision.
It uses `always()`, because a `result` skipped by a cancelled run would count as a pass.

The `ci` job keeps the Go module and build caches between runs, saved only from `main`.
The tests still run every time, with `-count=1`.

`e2e` runs two Playwright workers in one job, each on an account of its own ([0047](0047-e2e-shared-throwaway-account.md)).
On the CI runner the 354 tests took 6.5, 6.3 and 6.6 minutes in three runs in a row, where one worker took 11.7, and the job took a little over 8 minutes where it took 14.
None of the three had a failed or flaky test.

`e2e` runs as four shards, each on its own runner with its own stack and accounts.
Shards were left out at first, because each repeats the setup and the repository was private, so they cost billed minutes.
It is public now, and standard runners are free for public repositories.
Playwright shares out single tests and not whole files (`fullyParallel`), because `nowment.spec.ts` holds too many of them for the shards to come out even.
That is safe because each worker has an account of its own and the specs restore the journal before each test.
A shard passes alone, so the `result` job records the e2e pass once every shard has passed, and the plan accepts a record only when every shard of that run succeeded.

These were measured and left out:

- Caching Playwright's browser would save less than 0.4 minutes a job, which the rounding to whole minutes hides.
- Caching Docker layers for e2e would save about 0.8 minutes a job and need more actions.
- A merge queue does the work of the e2e record, but GitHub offers it for private repositories only on its Enterprise plan.

## Consequences

`plan` and `result` each cost a billed minute a run.
Compiling the Go checks took 89 seconds without the cache and 14 with it, on a PC limited to two processors.
A change to `ci.yml` or to one of the n-1 scripts runs n-1 again.
If the repository becomes private again, the shards cost about 9 more billed minutes a run than one job.
A flaky failure on `main` that a repeat run would have shown is now seen only on pull requests and releases.
`main` has no required checks, so `result` informs the merge and does not block it.
Release pull requests get no CI, so making `result` a required check would block them.

## Code

- `scripts/ci-plan.mjs`: `skipFolders`, `skipFiles`, `decide`, `jobPassed` and `verdict`; `scripts/n1.mjs`: `plan`.
- `.github/workflows/ci.yml`: the jobs `plan`, `e2e`, `n1` and `result`, and the Go cache steps of `ci`.
- `.github/workflows/images.yml` and `.github/workflows/release.yml`: `actions: read`, which `plan` needs to read the records.
- `scripts/test-api.sh`: `DAYBOOK_GO_CACHE`.
- `test/ci-plan.test.js`.
