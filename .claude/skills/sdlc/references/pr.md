# Pull request

Pushing and opening a pull request from any branch other than `main` is pre-approved.

1. **Push** the branch: when `git branch --show-current` prints `main`, stop, because pushing to `main` is the owner's alone. Otherwise `git push -u origin HEAD`.
2. **Write the body** with `mattpocock-skills:pr` (the smallest visual of the change, before and after evidence, one-way or two-way door, blast radius), and add:
   - **Verify**: each check from [verify.md](verify.md) as passed, failed or unverified, with reasons.
   - **Rollback**: one of no migration, additive migration, or non-additive migration, with the matching step from [Roll back a release](../../../../docs/how-to/roll-back-a-release.md#roll-back).
   - **Owner reads this diff** and its file list, and **security review not run** with its reason, when [review.md](review.md) set them.
   - `Refs #<n>` on a line of its own, when there is an issue: the issue stays open until its release and deploy, and [release.md](release.md) closes it only through that exact line or the issue's branch name.
3. **Open it**, passing the body on standard input so no file is left in the repository: `gh pr create --base <base> --title "<Conventional Commits title>" --body-file -`. The base is `main`, or `hotfix/vX.Y.Z` on the hotfix route ([hotfix.md](hotfix.md)).
4. **Ready check**: wait for CI, then read `gh pr checks <number>`: `ci`, `security`, `e2e`, `previous-release`, and `n-1 compatibility` when it runs. A failed `previous-release` is a failed check: `n-1 compatibility` is then skipped because of it, which is not an ordinary skip. Report a skipped `n-1 compatibility` as skipped, never as passed, with the reason the `previous-release` job logged. Tell the owner the pull request is ready to merge only when every check passed, a skipped `n-1 compatibility` aside; otherwise name each failed or pending check, fix failures on the branch, and check again. One exception: for an incident fix the owner decided to merge early ([incident.md](incident.md) step 4), report a pending `e2e` as unverified instead of waiting for it.
5. **Hand over**: the owner merges. When the owner confirms the merge and the body carries a `Refs #<n>` line, set issue `<n>` to `stage:release` (`gh issue edit <n> --add-label stage:release --remove-label stage:review`).
