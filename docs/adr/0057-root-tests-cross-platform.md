# 0057. Root tests run on the owner's Windows checkout as well as on Linux CI

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

The owner runs the root tests on Windows with Git Bash, and GitHub Actions runs `bash scripts/ci.sh` on Linux.
With `core.autocrlf`, a Windows checkout gives text files CRLF line endings, so a regex or `indexOf` written with `\n` misses on Windows only.
On Windows the first `bash.exe` Node finds is WSL's, and only Git Bash runs the repository's scripts.
Linux runs a stub command from `PATH` only when it has the executable bit, which Windows ignores.

## Decision

Root tests that read checked-in text replace CRLF with LF before matching: `source` in `test/workflows.test.js` and `read` in `test/company.test.js`.
`test/ops-alert.test.js` and `test/backup-postgres.test.js` look for Git Bash explicitly on Windows (`C:\Program Files\Git\bin\bash.exe`, or `bin/bash.exe` three levels above `git --exec-path`), use `bash` from `PATH` elsewhere, and skip when neither is found.
Their stub commands are written with mode `0o755`.

## Consequences

A new root test that reads checked-in text normalises line endings the same way; `.gitattributes` pins LF only for shell scripts, the offline pages and the git hooks.
Removing the normalisation, the Git Bash lookup or the file mode passes on one platform and fails on the other.

## Code

- `test/workflows.test.js`: `source`
- `test/company.test.js`: `read`
- `test/ops-alert.test.js`: `findBash`, `run`
- `test/backup-postgres.test.js`: `findBash`, `run`
