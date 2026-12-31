# Run the end-to-end tests

Use this guide to run the Playwright tests against a throwaway stack.
The script creates the stack and its accounts, and removes them afterward; never point the tests at a stack with real journals.
What the tests cover is in [End-to-end tests](../reference/end-to-end-tests.md).

## Before you start

- Start Docker, and have Node installed.
- Run `npm --prefix apps/web ci`, then `npx --prefix apps/web playwright install --with-deps chromium`.
- Ports 24318 and 24319 must be free.
  Your own stack uses other ports, so leave it running.
- Run one copy of the script at a time: a second one takes over the first one's stack and removes it at the end.

To only look at a change, use the `run-nowment` skill (`.claude/skills/run-nowment/SKILL.md`) instead.

## Steps

1. Run `bash scripts/e2e-ci.sh`.
   To run one spec, add its name, such as `bash scripts/e2e-ci.sh a11y.spec.ts`.
2. When a test fails, read the api, web and proxy logs the script prints, and the traces under `apps/web/test-results/`.

## Lower the accessibility baseline

After you fix a violation, the scan fails until its count is lowered.
Run `NOWMENT_A11Y_WRITE_BASELINE=1 bash scripts/e2e-ci.sh a11y.spec.ts`, which writes the new counts and fails on purpose, then run the scan again without the setting.
