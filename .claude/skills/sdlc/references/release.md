# Release

Takes merged work from a release PR to production, and records each deploy and rollback.
Run by `/sdlc release`, by `/sdlc #<n>` on an issue at `stage:release`, and by [hotfix.md](hotfix.md) for a hotfix branch's release PR.

## Where to start

`/sdlc release` and hotfix.md start at step 1.
`/sdlc #<n>` starts where the issue's change is:

1. Run `git fetch origin --tags`, and find the issue's merged PRs as step 4 does.
2. When no release tag holds their merge commits (`git tag --contains <oid> --list 'v*'` prints nothing), start at step 1.
3. When `node scripts/sdlc-release.mjs deployed` prints a tag that holds them (`git merge-base --is-ancestor <oid> <deployed tag>` exits 0), the change is live: go to step 4's closing of shipped issues. When `deployed` exits 1 because no deploy is recorded, go on to the next rule.
4. Otherwise start at step 2 for the oldest tag that holds them (`git tag --contains <oid> --list 'v*' --sort=v:refname`), or at step 3 when that release already has its `release.env`.

## 1. Release PR ready check

Find the release PRs with `gh pr list --label "autorelease: pending" --json number,title,baseRefName`; there is at most one per branch, `main` or a `hotfix/v*` branch, and `<base>` below is its base.
When none is pending, report that nothing waits for release, and stop.
When two are pending, check each and report both; the owner chooses which to merge.
Release PRs get no CI, because events made with `GITHUB_TOKEN` start no workflows, so this check stands in for it.
Run `git fetch origin --tags`, and take the commits it releases from `git log --no-merges --format='%h %s' $(git describe --tags --abbrev=0 origin/<base>)..origin/<base>`.
Before the first tag exists, that range starts at `bootstrap-sha` in `release-please-config.json`, and the version is `1.0.0`.

The release PR is ready when every one of these holds:

- **Only release files**: `gh pr diff <n> --name-only` prints only `CHANGELOG.md`, `.release-please-manifest.json` and `version.txt`.
- **CI passed on the base**: `gh run list --workflow CI --branch <base> --limit 1 --json headSha,conclusion` shows `success` for a `headSha` equal to `git rev-parse origin/<base>`. A run for an older commit, or none, is not a pass; a run still in progress (empty `conclusion`) is waited for with `gh run watch <id>`, then checked again.
- **The version matches the commits**: the proposed version is the bump `CODING_STANDARDS.md` standard 4 gives the listed commits, the highest bump winning.
- **Every break carries `!`**: read the diff of each listed commit that touches the public API, and confirm any change that breaks old clients or data is marked `!` or has a `BREAKING CHANGE:` footer. The public API lives in:
  - `apps/api/internal/httpapi/handler.go` (`minWebContract`) and `apps/web/lib/api.ts` (`API_CONTRACT`), with the HTTP routes they guard;
  - `apps/web/lib/backup.ts`, the backup format;
  - `apps/web/lib/crypto.ts` (including the `dearo-*` encryption labels) and `apps/web/lib/vault.ts`, the encrypted data format.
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
On success, confirm `gh release view <tag> --json assets` lists `release.env`, and report its three lines from `gh release download <tag> --pattern release.env --output -`: `DAYBOOK_VERSION`, `DAYBOOK_API_DIGEST` and `DAYBOOK_WEB_DIGEST`.

A failed run means this release cannot reach the server.
Fix the cause on a branch with its own PR, and once the owner merges it, the owner reruns the images with `gh workflow run images.yml -f tag=<tag>`.
That rerun works only while the release has no `release.env`; once one is uploaded, the digests are final.

## 3. Deploy

**Gate: the owner deploys** the tag by the README Deploy steps.
When the owner asks for a guided script for those steps, invoke `mattpocock-skills:wizard`.

## 4. Record

Once the owner confirms the deploy, ask the time it happened unless it was just now, then record it:
`node scripts/sdlc-release.mjs record deploy <tag> --at <YYYY-MM-DDTHH:MMZ>` (UTC; leave out `--at` for now).
Ask the owner for the host, run `node scripts/ops-check.mjs https://<host>`, and report its result.

Then close the shipped issues.
Run `git fetch origin --tags` first, so the new tag exists locally.
For each issue in `gh issue list --label stage:release --state open --json number`:

1. Find its merged PRs: in `gh pr list --state merged --limit 200 --json number,headRefName,mergeCommit`, every PR whose `headRefName` starts with `bryznb7/<n>-`.
2. Run `git merge-base --is-ancestor <mergeCommit oid> <tag>` for each.
3. When every one exits 0, the issue shipped: `gh issue edit <n> --add-label stage:done --remove-label stage:release`, then `gh issue close <n>`.
4. When one exits 1, the issue waits for a later release: leave it at `stage:release`.
5. Any other exit is an error: stop, name the command and the issue, and wait.

## 5. Rollback

A rollback follows the README Rollback steps, which are the owner's.
Run `git fetch origin --tags`, then suggest the previous tag as its target: the newest release before the deployed one, from `node scripts/sdlc-release.mjs deployed` and `git tag --list 'v*' --sort=-v:refname`.
Once the owner confirms the rollback ran, record the tag the owner says production now runs, the same way as a deploy: `node scripts/sdlc-release.mjs record rollback <tag>`, with `--at` when it was not just now.
