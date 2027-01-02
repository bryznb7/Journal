# Review

Review reads committed work: commit before this stage.
When the change has an issue, set it to `stage:review` (`gh issue edit <n> --add-label stage:review --remove-label stage:build`).

1. **Code review**: invoke `mattpocock-skills:code-review` with the fixed point `$(git merge-base origin/main HEAD)` and, as the spec, the path of the plan or diagnosis the path saved. Its Standards axis reads `CODING_STANDARDS.md`.
2. **Security review**, when the diff touches sign-in, two-factor, passkeys, sessions, encryption, storage, HTTP routes, migrations or `deploy/`, and always when the issue has `privacy-impact`: invoke `claude-security:claude-security` to scan this branch's changes. It asks the owner to confirm its cost first; that answer is a gate, which the mandate of an [unattended run](unattended.md) can give ahead of time. When the scan cannot run (the plugin is missing, the owner declines, or the Workflow tool is unavailable), report **security review not run** with the reason, and mark the pull request "Owner reads this diff".
3. **Fix** every confirmed finding above low, commit, then run [verify.md](verify.md) again. When a commit made after the security scan changes the areas step 2 names, scan the commits it has not read, under step 2's gate. File the low findings together as one issue (`gh issue create --label needs-triage`), because a list in a merged pull request is never read again, and name that issue in the pull request body.
4. **Owner reads the diff** when it touches encryption, sign-in, sessions, migrations or `deploy/`, or a file that defines a ratchet or a check's scope (the coverage flags in the `test` script of `apps/web/package.json`, `coverage-floor.json`, `apps/web/e2e/a11y-routes.ts`, `apps/web/e2e/a11y.spec.ts`, `apps/web/e2e/a11y-baseline.json`, `scripts/comments-baseline.json`, `test/old-names.json`, `.gitleaks.toml`, `.gitleaksignore`, `scripts/n1.mjs`, `scripts/ci-plan.mjs`, `scripts/ci.sh`, `scripts/coverage.mjs`, `.github/workflows/ci.yml`): mark the pull request "Owner reads this diff" and list those files, because every other review here is an agent reviewing code an agent wrote.

## Where those areas live

Find the files by reading `docs/reference/code-areas.md` and the pages it lists for the area, then matching the diff (`git diff --name-only $(git merge-base origin/main HEAD)`):

- sign-in, two-factor, passkeys, sessions: the section Accounts and security
- encryption in the browser: the section Web app; encryption routes and envelopes, storage, HTTP routes, migrations: the section API and storage
- `deploy/`: the folder itself, and the section Operations
