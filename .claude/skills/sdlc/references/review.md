# Review

1. **Code review**: invoke `mattpocock-skills:code-review` against the point this branch forked from `main` (`git merge-base main HEAD`). Its Standards axis reads `CODING_STANDARDS.md`; its Spec axis reads the plan or issue the change came from.
2. **Security review**, when the diff touches sign-in, two-factor, passkeys, encryption, sessions, storage, HTTP routes, migrations or `deploy/`: invoke `claude-security:claude-security` to scan this branch's changes.
3. **Fix** every confirmed finding above low, then run [verify.md](verify.md) again. List the low findings in the pull request body.
4. **Owner reads the diff** when it touches encryption, sign-in, sessions, migrations or `deploy/`: mark the pull request "Owner reads this diff" and list those files, because every other review here is an agent reviewing code an agent wrote.

## Where those areas live

Find the files by reading `docs/CODEBASE.md` and the area file it names, then matching the diff (`git diff --name-only $(git merge-base main HEAD)`):

- sign-in, two-factor, passkeys, sessions: `docs/codebase/accounts.md`
- encryption in the browser: `docs/codebase/web.md`; encryption routes and envelopes, storage, HTTP routes, migrations: `docs/codebase/api.md`
- `deploy/`: the folder itself, and `docs/codebase/operations.md`
