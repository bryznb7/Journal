# CI and release workflows

Use this page to look up what each GitHub Actions workflow runs, when, and what it leaves behind.

## CI jobs

- `.github/workflows/ci.yml` has five jobs, two of them on pull requests only; the other three run on every pull request and on pushes to `main` and `hotfix/**`, and every Monday at 03:17 UTC `ci` and `security` run again: `ci` runs `bash scripts/ci.sh` (Ubuntu runner, Node 26, after `npm --prefix apps/web ci`).
- Every job sets up the Node major that `apps/web/Dockerfile` pins, and `apps/web/test/operations.test.ts` fails when a job names another one, so CI tests on the Node major that production runs.
- `security` runs `govulncheck@v1.9.0` over the API in the Go image named by `apps/api/Dockerfile` and `npm --prefix apps/web audit --omit=dev`, so a known vulnerability in a Go module or a runtime npm package fails it; the weekly run surfaces a new advisory without a pull request.
- `e2e` (not on the weekly run) installs Playwright's Chromium and runs `bash scripts/e2e-ci.sh`.
- A failed, timed-out or cancelled `e2e` job uploads `apps/web/test-results/` as `e2e-traces` for 3 days, which holds only synthetic data and the throwaway account's credentials.

## Compatibility with the previous release

- On pull requests only, two more jobs check that the previous release still works on this branch's migrations (N-1 compatibility).
- `previous-release` runs `node scripts/n1.mjs plan`, which reads the releases with `gh release list` and `gh release view`, picks the newest published `vX.Y.Z` release that has a `release.env` asset (newer ones without it are named as skipped on stderr), and prints `tag=` and `run=` for `$GITHUB_OUTPUT`.
- `run` is `true` only when `git diff` shows a change under `apps/api/db/migrations` between that tag and the pull request, so before the first release, and when no migration changed, the `n-1 compatibility` job is skipped; any `gh` or `git` failure fails the job and names the command.
- Newest means latest by `publishedAt`, not highest version, so a hotfix published later can be the previous release for a pull request into `main`.
- `n-1 compatibility` (job `n1`, with `packages: read` to pull the private images, which is why `images.yml` grants its `checks` job `packages: read` too) downloads that release's `release.env`, logs in to `ghcr.io`, pulls the two images it names by digest, logs out, and only then runs `bash scripts/n1-compat.sh --previous <tag> --release-env release.env`.
  Its checkout keeps no credentials and that last step gets no `GH_TOKEN`, so the previous release's code runs without the job's token or registry login.
- `scripts/n1-compat.sh` checks the previous ref out as a detached `git worktree` in a temporary folder, which an exit trap removes and prunes, replaces its `apps/api/db/migrations` with this checkout's, runs `npm ci` and installs its own Playwright Chromium there, and runs that ref's own `scripts/e2e-ci.sh`, with `DAYBOOK_E2E_RELEASE_ENV` set when a `release.env` is given and that script knows it.
- Unless that run passes, including when it is interrupted or terminated, the exit trap copies the ref's `apps/web/test-results/` into this checkout before it removes the worktree; the job starts the script with `exec`, so the runner's cancel signal reaches it.
- Without `--release-env`, or for a ref whose `e2e-ci.sh` predates release overlays, it builds the ref from source, which is how `bash scripts/n1-compat.sh --previous origin/main` rehearses the job locally.
- A failed, timed-out or cancelled `n-1 compatibility` job uploads its traces as `n1-traces` for 3 days.

## Release and images

- `.github/workflows/release.yml` (`Release`) runs release-please on every push to `main` and `hotfix/**`, which keeps one release pull request per branch; when that pull request is merged and the release is created, it calls `.github/workflows/images.yml` with the new tag, because a tag made with `GITHUB_TOKEN` starts no workflow of its own.
- `.github/workflows/images.yml` (`Images`, also started by hand with a tag) refuses a tag that is not `vX.Y.Z` and a release that already has a `release.env` asset, so a rerun never changes a release's digests.
- The `Images` workflow first calls `ci.yml` through `workflow_call`, with the release tag as `ref`, so the three jobs that also run outside pull requests run on the tag, and builds only after they pass.
  Then it builds `apps/api` and `apps/web` once for `linux/amd64`, pushes them to `ghcr.io/bryznb7/daybook-api` and `ghcr.io/bryznb7/daybook-web` tagged with the release tag and the 12-character commit, and attaches `release.env` to the release: exactly the three lines `DAYBOOK_VERSION=<12-character commit>`, `DAYBOOK_API_DIGEST=sha256:<64 hex>` and `DAYBOOK_WEB_DIGEST=sha256:<64 hex>`.
