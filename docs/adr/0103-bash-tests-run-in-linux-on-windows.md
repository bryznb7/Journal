# 0103. On Windows, the tests that drive Bash and git run in a Linux container

Status: Accepted.
Recorded: 2027-01-01.
Related: [0087](0087-quality-checks-ratchet-against-main.md), [0100](0100-ci-runs-only-what-a-change-can-affect.md).

## Context

`npm test` runs before every commit and, through the pre-push hook, before every push.
Five of its files start hundreds of short `bash` and `git` processes.
On the owner's PC a process start waits its turn: on 2027-01-01 one `git --version` took 134 ms, and 24 started together took 108 ms each, so running more tests at once does not help.
The root tests took 384 seconds there and 19 in CI.

## Decision

`test/linux.mjs` runs `backup-postgres`, `ci-plan`, `coverage`, `n1` and `ops-alert` in a Linux container when the computer runs Windows and Docker answers.
The image is the full Node image, because those tests need Bash and git, pinned by digest.
The container has no network, mounts the repository read-only and keeps its temporary files in memory.
A worktree's `.git` file names a Windows path, so the container gets one that names the mounted git folder.

Anywhere else, without Docker, or when Docker cannot start the container, the same files run as before.
`NOWMENT_TEST_NATIVE=1` asks for that on Windows too.
The PowerShell and `start.cmd` tests stay on Windows, because they test what only Windows runs.

## Consequences

The five files take 8 seconds instead of most of 384, with the same 133 tests.
The scripts they test run on Linux, on the server and in CI, so the container is closer to where they run.
`scripts/e2e-ci.sh` and `scripts/n1-compat.sh` also run in Git Bash on the PC, and a fault that only Git Bash shows is now found by running them or with `NOWMENT_TEST_NATIVE=1`.
The first run downloads the image, about 1.7 GB unpacked.
`test/linux.test.js` fails when a root test file is run by neither `package.json` nor the container, or by both.

## Code

- `test/linux.mjs` and `test/linux.test.js`.
- `package.json`: the `test` script.
