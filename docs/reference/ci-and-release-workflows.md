# CI and release workflows

Use this page to look up what each GitHub Actions workflow runs, when, and what it leaves behind.

## CI jobs

- `.github/workflows/ci.yml` runs on every pull request, on pushes to `main` and `hotfix/**`, every Monday at 03:17 UTC, and for a release tag.
- Its six jobs are `plan`, `ci`, `security`, `e2e`, `n-1 compatibility` and `result`; `plan` decides whether `e2e` and `n-1 compatibility` run, and the other four always run (ADR 0100).
- `ci` runs `bash scripts/ci.sh --part <part>` on four runners at once, one for each of `checks`, `scripts`, `web` and `go` (Ubuntu, Node 26; `checks` and `web` first run `npm --prefix apps/web ci`), and a part that fails does not stop the others ([ADR 0103](../adr/0103-the-gate-runs-in-four-parts-at-once.md)).
- Every job sets up the Node major that `apps/web/Dockerfile` pins, and `apps/web/test/operations.test.ts` fails when a job names another one, so CI tests on the Node major that production runs.
- `security` runs `govulncheck@v1.9.0` over the API in the Go image named by `apps/api/Dockerfile` and `npm --prefix apps/web audit --omit=dev`, so a known vulnerability in a Go module or a runtime npm package fails it; the weekly run surfaces a new advisory without a pull request.
- `e2e`, when the plan does not skip it, runs as six shards at once, each on a runner and a stack of its own: it builds the stack's images with `bash scripts/e2e-ci.sh images` while it installs the packages and Playwright's Chromium, and then runs `bash scripts/e2e-ci.sh --shard=<n>/6`, which finds the images built.
  It leaves out Playwright's `--with-deps`: the runner image already has every library Chromium needs, so that option only fetched nine font packages, and a slow package mirror once held a run up for 5 minutes.
- A failed, timed-out or cancelled `e2e` shard uploads `apps/web/test-results/` as `e2e-traces-<n>` for 3 days, which holds only synthetic data and the throwaway accounts' credentials.

## What runs and what is skipped

`plan` runs `node scripts/ci-plan.mjs plan`, which prints a notice for each skipped job and writes every decision with its reason to the run summary.

| Event | `e2e` | `n-1 compatibility` |
| --- | --- | --- |
| Pull request that changes only paths on the skip list | skipped | skipped |
| Any other pull request | runs | runs when the migrations differ from the previous release's and these inputs have not passed yet |
| Push to `main` | skipped when the same app files passed it on a pull request, otherwise runs | skipped |
| Push to `hotfix/**` | runs | skipped |
| Weekly run | skipped | skipped |
| Release tag | runs | skipped |

- The skip list is `skipFolders` and `skipFiles` in `scripts/ci-plan.mjs`, and every Markdown file at the root; a path that is not on it runs everything.
- When the plan cannot list the changed files or look up an earlier pass, the job runs; when `plan` fails, `e2e` still runs and `result` fails.
- The app files are every tracked file that is not on the skip list, compared by path, mode and content.
- On a pull request, `result` uploads the artifact `e2e-passed-<app files>` once every `e2e` shard has passed, and `n-1 compatibility` uploads `n1-passed-<inputs>`, each one line long and kept for 30 days.
- Only a record from this repository's own `pull_request` run of `ci.yml`, in which that job, or every shard of it, succeeded, counts as an earlier pass.
- `result` runs `node scripts/ci-plan.mjs result` after every other job, and its log and summary list each job as passed, failed, cancelled or skipped with the reason.
- On a pull request, the last line of `result` is `may merge: yes` or `may merge: no`; a failed or cancelled job, a failed plan, or a skip that the plan did not decide makes it `no` and fails the job.
- The `go` part of `ci` restores the Go module and build caches for the same `go.sum`, API Dockerfile and `scripts/test-api.sh`, which the first push to `main` that lacks them saves; a release does not use them.
  When none match exactly it starts from the newest older ones, because Go reuses a cached result only when its inputs are the same.

## Compatibility with the previous release

- On pull requests, `n-1 compatibility` checks that the previous release still works on this branch's migrations.
- `plan` in `scripts/n1.mjs`, which the `plan` job calls, reads the releases with `gh release list` and `gh release view`, picks the newest published `vX.Y.Z` release that has a `release.env` asset (newer ones without it are named as skipped in the reason).
- The job runs only when `git diff` shows a change under `apps/api/db/migrations` between that tag and the pull request, so it is skipped before the first release and when no migration changed; any `gh` or `git` failure there fails `plan` and names the command.
- It is also skipped when the previous release's commit, `apps/api/db/migrations`, `ci.yml`, `scripts/n1-compat.sh`, `scripts/n1.mjs` and `scripts/ci-plan.mjs` are all the same as in a run that passed.
- Newest means latest by `publishedAt`, not highest version, so a hotfix published later can be the previous release for a pull request into `main`.
- `n-1 compatibility` (job `n1`, with `packages: read` to pull the private images, which is why `images.yml` grants its `checks` job `packages: read` too) downloads that release's `release.env`, logs in to `ghcr.io`, pulls by digest the two images that `node scripts/n1.mjs images release.env` prints, logs out, and only then runs `bash scripts/n1-compat.sh --previous <tag> --release-env release.env`.
  `n1.mjs images` reads a release under the names it was published with, `daybook-*` images with `DAYBOOK_*` keys up to v1.0.3 and `nowment-*` images with `NOWMENT_*` keys after it, and fails, naming the line and never the value, unless the file holds exactly one valid version and two valid digests in one of the two forms.
  Its checkout keeps no credentials and that last step gets no `GH_TOKEN`, so the previous release's code runs without the job's token or registry login.
- `scripts/n1-compat.sh` checks the previous ref out as a detached `git worktree` in a temporary folder, which an exit trap removes and prunes, replaces its `apps/api/db/migrations` with this checkout's, runs `npm ci` and installs its own Playwright Chromium there, and runs that ref's own `scripts/e2e-ci.sh`, with `NOWMENT_E2E_RELEASE_ENV`, and its old name `DAYBOOK_E2E_RELEASE_ENV` for v1.0.3 and earlier, set when a `release.env` is given and that script knows it.
- Unless that run passes, including when it is interrupted or terminated, the exit trap copies the ref's `apps/web/test-results/` into this checkout before it removes the worktree; the job starts the script with `exec`, so the runner's cancel signal reaches it.
- Without `--release-env`, or for a ref whose `e2e-ci.sh` predates release overlays, it builds the ref from source, which is how `bash scripts/n1-compat.sh --previous origin/main` rehearses the job locally.
- A failed, timed-out or cancelled `n-1 compatibility` job uploads its traces as `n1-traces` for 3 days.

## Release and images

- `.github/workflows/release.yml` (`Release`) runs release-please on every push to `main` and `hotfix/**`, which keeps one release pull request per branch; when that pull request is merged and the release is created, it calls `.github/workflows/images.yml` with the new tag, because a tag made with `GITHUB_TOKEN` starts no workflow of its own.
- `.github/workflows/images.yml` (`Images`, also started by hand with a tag) refuses a tag that is not `vX.Y.Z` and a release that already has a `release.env` asset, so a rerun never changes a release's digests.
  A run started by hand takes its workflow from `main`, so for a hotfix of v1.0.3 or earlier start it with `--ref hotfix/vX.Y.Z`: the workflow on `main` publishes the new names, which those releases' Compose files do not read.
- The `Images` workflow first calls `ci.yml` through `workflow_call`, with the release tag as `ref`, so `ci`, `security` and `e2e` run on the tag, and builds only after they pass.
  `images.yml` and `release.yml` grant that call `actions: read`, which `plan` asks for.
  Then it builds `apps/api` and `apps/web` once for `linux/amd64`, pushes them to `ghcr.io/bryznb7/nowment-api` and `ghcr.io/bryznb7/nowment-web` tagged with the release tag and the 12-character commit, and attaches `release.env` to the release: exactly the three lines `NOWMENT_VERSION=<12-character commit>`, `NOWMENT_API_DIGEST=sha256:<64 hex>` and `NOWMENT_WEB_DIGEST=sha256:<64 hex>`.
