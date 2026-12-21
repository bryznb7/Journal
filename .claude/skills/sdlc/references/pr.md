# Pull request

Pushing and opening a pull request from any branch other than `main` is pre-approved.

1. **Push** the branch: `git push -u origin HEAD`.
2. **Write the body** with `mattpocock-skills:pr` (the smallest visual of the change, before and after evidence, one-way or two-way door, blast radius), and add:
   - **Verify**: each check from [verify.md](verify.md) as passed, failed or unverified, with reasons.
   - **Rollback**: one of no migration, additive migration, or non-additive migration, with the matching step from the README Rollback section.
   - **Owner reads this diff** and its file list, when [review.md](review.md) set it.
   - The issue it closes (`Closes #<n>`), when there is one.
3. **Open it**: `gh pr create --base main --title "<Conventional Commits title>" --body-file <file>`.
4. **Ready check**: wait for CI, then read `gh pr checks <number>`. Tell the owner the pull request is ready to merge only when every check passed; otherwise name each failed or pending check, fix failures on the branch, and check again.
5. **Hand over**: the owner merges. When the change has an issue, set it to `stage:release` (`gh issue edit <n> --add-label stage:release --remove-label stage:build`).
