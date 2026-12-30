# Release

Takes merged work from a release PR to production, and records each deploy and rollback.
Run by `/sdlc release`, by `/sdlc #<n>` on an issue at `stage:release`, and by [hotfix.md](hotfix.md) for a hotfix branch's release PR.

## Where to start

`/sdlc release` and hotfix.md start at step 1.
`/sdlc #<n>` starts where the issue's change is:

1. Run `git fetch origin --tags`, and find the issue's merged PRs as step 4 does; when none is found, ask the owner which PR shipped it, and stop.
2. When no release tag holds their merge commits (`git tag --contains <oid> --list 'v*'` prints nothing), start at step 1.
3. When `node scripts/sdlc-release.mjs deployed` prints a tag that holds them (`git merge-base --is-ancestor <oid> <deployed tag>` exits 0), the change is live: go to step 4's closing of shipped issues. When `deployed` exits 1 because no deploy is recorded, go on to the next rule.
4. Otherwise start at step 2 for the oldest tag that holds them (`git tag --contains <oid> --list 'v*' --sort=v:refname`), or at step 3 when that release already has its `release.env`.

## 1. Release PR ready check

Find the release PRs with `gh pr list --label "autorelease: pending" --json number,title,baseRefName`; there is at most one per branch, `main` or a `hotfix/v*` branch, and `<base>` below is its base.
When none is pending, report that nothing waits for release, and stop.
When two are pending, check each and report both; the owner chooses which to merge.
Release PRs get no CI, because events made with `GITHUB_TOKEN` start no workflows, so this check stands in for it.
Run `git fetch origin --tags`, and take the commits it releases from `git log --no-merges --format='%h %s' $(git describe --tags --abbrev=0 --match 'v*' origin/<base>)..origin/<base>`.
Before the first tag exists, that range starts at `bootstrap-sha` in `release-please-config.json`, and the version is `1.0.0`.

The release PR is ready when every one of these holds:

- **Only release files**: `gh pr diff <n> --name-only` prints only `CHANGELOG.md`, `.release-please-manifest.json` and `version.txt`.
- **CI passed on the base**: `gh run list --workflow CI --branch <base> --event push --limit 1 --json headSha,conclusion` shows `success` for a `headSha` equal to `git rev-parse origin/<base>`. A run for an older commit, or none, is not a pass; a run still in progress (empty `conclusion`) is waited for with `gh run watch <id>`, then checked again. That run skips `e2e` when the same app files passed it on a pull request; the release runs it again before the images are built.
- **The version matches the commits**: the proposed version is the bump `CODING_STANDARDS.md` standard 4 gives the listed commits, the highest bump winning, and a hotfix release PR proposes exactly its branch's version, `X.Y.Z` for `hotfix/vX.Y.Z`. When the version disagrees, the PR is not ready: stop, and report to the owner the proposed and the expected version with the commits involved.
- **No merge-back is pending** (base `main` only): after `git fetch --prune origin`, `git branch -r --no-merged origin/main 'origin/hotfix/*'` prints nothing. A branch it prints is a hotfix whose merge-back PR has not merged ([hotfix.md](hotfix.md) step 4), so `main`'s release would leave that fix out: the PR is not ready, and the report names each such branch.
- **Every break carries `!`**: read the diff of each listed commit that touches the public API, and confirm any change that breaks old clients or data is marked `!` or has a `BREAKING CHANGE:` footer. The public API lives in:
  - `apps/api/internal/httpapi/handler.go` (`minWebContract`) and `apps/web/lib/api.ts` (`API_CONTRACT`), with the HTTP routes they guard;
  - `apps/web/lib/backup.ts`, the backup format;
  - `apps/web/lib/crypto.ts` (including the `dearo-*` encryption labels) and `apps/web/lib/vault.ts`, the encrypted data format.
- **Privacy-impact changes are complete**: for each issue in `gh issue list --label stage:release --label privacy-impact --state open --json number`, find its merged PRs as step 4 does. When none of them changes the files [privacy.md](privacy.md) names under "Before release", the release PR is not ready: name the issue and the files it left unchanged.
- **Unattended merges are read**: when a listed commit comes from a ticket that an [unattended run](unattended.md) merged, the owner has confirmed reading the files its morning report, on the ticket's parent, lists for them. Until then the release PR is not ready: name the files.
- **Google Play follow-ups are named**:
  - a listed commit that changes what people see in the app needs new store screenshots (`npm --prefix apps/web run build`, then `node scripts/store-assets.mjs`), the owner's call;
  - a change to the name, icons, `start_url` or theme colours in `apps/web/app/manifest.ts`, or to `apps/web/app/.well-known/assetlinks.json/` or `apps/web/app/delete-account/`, touches the Play listing.
  Say "no Play follow-ups" when none applies.

Report the release PR ready, or name each check that fails and why.
**Gate: the owner merges the release PR.**

## 2. Images

The merge tags `vX.Y.Z` and starts the `Release` workflow on the merge commit: `gh pr view <n> --json mergeCommit` for the release PR, or `git rev-list -n 1 <tag>` when resuming from a tag.
Find that run with `gh run list --workflow Release --commit <sha> --json databaseId,status,conclusion`; when it lists no run yet, wait a minute and check again.
Then `gh run watch <id> --exit-status`.
Report the `checks` and `build` jobs by name with their results (`gh run view <id> --json jobs`).
On success, confirm `gh release view <tag> --json assets` lists `release.env`, and report its three lines from `gh release download <tag> --pattern release.env --output -`: `NOWMENT_VERSION`, `NOWMENT_API_DIGEST` and `NOWMENT_WEB_DIGEST`.

A failed run means this release cannot reach the server.
Read the failed job's log (`gh run view <id> --log-failed`), and propose the way out that fits its cause:

- **A flaky or infrastructure failure** (a timeout, a registry or runner error): the owner reruns the failed jobs with `gh run rerun <id> --failed`, or dispatches the images for the same tag with `gh workflow run images.yml -f tag=<tag>`.
- **A fault in a workflow file**: fix it on a branch with its own PR; once the owner merges it, the owner dispatches the images for the same tag. A dispatch takes its workflow files from `main` but checks out the tag, so only a workflow fix reaches the tag this way.
- **A fault in the tagged code** (a test, a Dockerfile, the app): fix it on a branch with its own PR, and ship the fix as the next PATCH release. The failed tag is never deployed.

A rerun or a dispatch works only while the release has no `release.env`; once one is uploaded, the digests are final.

## 3. Deploy

**Gate: the owner deploys** the tag where `PRODUCT.md` says production runs: on the Windows PC by [Update to a new release](../../../../docs/how-to/run-the-local-stack.md#update-to-a-new-release), on a Linux server by the [Deploy](../../../../docs/how-to/deploy-a-release.md) steps.
When the owner asks for a guided script for those steps, invoke `mattpocock-skills:wizard`.

## 4. Record

Once the owner confirms the deploy, ask the time it happened unless it was just now, then record it:
`node scripts/sdlc-release.mjs record deploy <tag> --at <YYYY-MM-DDTHH:MMZ>` (UTC; leave out `--at` for now).
On a Linux server, ask the owner for the host, run `node scripts/ops-check.mjs https://<host>`, and report its result.
On the PC, which that script cannot check, ask the owner for the result of the update's last step, and report it as the owner's check.

Then close the shipped issues.
Run `git fetch origin --tags` first, so the new tag exists locally.
In `gh issue list --label stage:release --state open --json number,labels`, skip any labelled `size:incident`: it stays at `stage:release`, and [incident.md](incident.md) closes it after its postmortem.
For each of the others:

1. Find the merged PRs that ship it: `gh pr list --state merged --limit 200 --json number,headRefName,mergeCommit,body --jq '.[] | select(((.body // "") | test("(?m)^Refs #<n>\\r?$")) or (.headRefName | startswith("bryznb7/<n>-"))) | {number, oid: .mergeCommit.oid}'`. A PR ships the issue only when its body has a line that is exactly `Refs #<n>`, which [pr.md](pr.md) writes, or its branch is named for the issue; a PR that only mentions `#<n>` in its text does not count, and `gh pr list --search` is never used here, because it matches any text. Run it in Git Bash: Windows PowerShell strips its inner quotes.
2. When none is found, never close the issue: leave it at `stage:release`, and ask the owner which PR shipped it.
3. Run `git merge-base --is-ancestor <mergeCommit oid> <tag>` for each.
4. When every one exits 0, the issue shipped: `gh issue edit <n> --add-label stage:done --remove-label stage:release`, then `gh issue close <n>`.
5. When one exits 1, the issue waits for a later release: leave it at `stage:release`.
6. Any other exit is an error: stop, name the command and the issue, and wait.

## 5. Rollback

A rollback follows the [Rollback](../../../../docs/how-to/roll-back-a-release.md) steps, which are the owner's.
Suggest as its target the newest release production ran that is older than the current one, which `node scripts/sdlc-release.mjs previous` prints from the deploy log; when it exits 1, ask the owner which tag to roll back to.
The target must have a `release.env` asset (`gh release view <tag> --json assets`): a release without one cannot be pulled by digest, so tell the owner instead of suggesting it, apart from the [Rollback](../../../../docs/how-to/roll-back-a-release.md#choose-the-previous-version) exception for the version deployed before the registry.
The owner chooses the target.
Once the owner confirms the rollback ran, record the tag the owner says production now runs, the same way as a deploy: `node scripts/sdlc-release.mjs record rollback <tag>`, with `--at` when it was not just now.
