# Hotfix route

Used when the owner wants a fix in production at once, ahead of anything `main` holds unreleased.
Every deploy stays a tagged release: a hotfix is released as the next PATCH from a `hotfix/vX.Y.Z` branch cut from the deployed tag, then merged back to `main`.

## 1. Route

Run `node scripts/sdlc-release.mjs route`.

- **`main`**: `main` holds no unreleased production change, so the fix follows its path to `main` and ships through the next release PR ([release.md](release.md)). The rest of this file does not apply.
- **`hotfix/vX.Y.Z`**: when `git ls-remote --exit-code --heads origin hotfix/vX.Y.Z` finds the branch, reuse it: `git fetch origin hotfix/vX.Y.Z`. Otherwise create and push it from the deployed tag (`node scripts/sdlc-release.mjs deployed`): `git push origin <deployed tag>:refs/heads/hotfix/vX.Y.Z`.
- **No deploy recorded yet**: ask the owner which tag production runs and when it was deployed, record it with `node scripts/sdlc-release.mjs record deploy <tag> --at <YYYY-MM-DDTHH:MMZ>`, then run `route` again. Until the first release from the registry is deployed, production runs an untagged commit, so there is no tag to record or to cut a hotfix branch from: the fix follows its path to `main` and ships through the next release PR, as for **`main`** above.
- **The next patch tag already exists**, or any other error: stop, show the message, and ask the owner.

## 2. Build the fix

The change's branch, `bryznb7/<issue>-<slug>`, starts from the hotfix branch: while it holds no commits, re-point it with `git switch -C bryznb7/<issue>-<slug> origin/hotfix/vX.Y.Z`.
Build, verify, commit and review it by its path, with `origin/hotfix/vX.Y.Z` as the review's fixed point in place of `origin/main`.
Its PR uses `--base hotfix/vX.Y.Z` ([pr.md](pr.md)): `gh pr create --base hotfix/vX.Y.Z --title "<Conventional Commits title>" --body-file -`.
The owner merges it.

## 3. Release

release-please opens a release PR against `hotfix/vX.Y.Z`.
Release it with [release.md](release.md), whose ready check, images, deploy gate and record apply unchanged.

## 4. Merge back

Once the hotfix is deployed and recorded, bring it to `main` through a merge-back branch:

1. `git fetch origin`, `git switch -c bryznb7/merge-back-vX.Y.Z origin/hotfix/vX.Y.Z`, then `git merge --no-ff --no-commit origin/main`.
2. Resolve each conflict:
   - `.release-please-manifest.json` and `version.txt` keep the higher version;
   - `CHANGELOG.md` keeps every version's section, newest first.
3. Run [verify.md](verify.md), then commit the merge with a `chore:` message.
4. Open the PR to `main` by [pr.md](pr.md), with a `chore:` title, and a body that tells the owner to merge it with **Create a merge commit**, never squash.

The owner merges the merge-back PR with a merge commit, so the hotfix tag becomes an ancestor of `main`: `route`'s `<deployed tag>..origin/main` range and release-please's history both rely on it.
That merge commit's message is not a Conventional Commits message, so it releases nothing by itself; the hotfix's `fix:` may appear again in `main`'s next changelog.

The merge always runs this way, from `main` into the merge-back branch.
Never merge `main` into the hotfix branch: release-please would then release `main`'s unreleased work from it as a PATCH.

Until the merge-back PR merges, the next `main` release is blocked: [release.md](release.md)'s ready check finds `hotfix/vX.Y.Z` not merged into `main`, and holds back `main`'s release PR.
After the owner merges the merge-back PR, propose deleting `hotfix/vX.Y.Z`; deleting it is the owner's call.
