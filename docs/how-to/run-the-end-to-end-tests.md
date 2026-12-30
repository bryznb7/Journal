# Run the end-to-end tests

Use this guide to run the Playwright tests against a throwaway stack.
The script creates the stack and its account, and removes both afterward; never point the tests at a stack with real journals.
What the tests cover is in [End-to-end tests](../reference/end-to-end-tests.md).

## Before you start

- Start Docker, and have Node installed.
- Run `npm --prefix apps/web ci`, then `npx --prefix apps/web playwright install --with-deps chromium`.
- Ports 4318 and 8025 must be free.
  The script refuses to start while the `nowment-self` or `daybook-self` stack runs, and stopping that stack is up to its owner.
  To only look at a change while that stack runs, use the `run-nowment` skill (`.claude/skills/run-nowment/SKILL.md`), which has its own ports.

## Steps

1. Run `bash scripts/e2e-ci.sh`.
   To run one spec, add its name, such as `bash scripts/e2e-ci.sh a11y.spec.ts`.
2. When a test fails, read the api, web and proxy logs the script prints, and the traces under `apps/web/test-results/`.

## Lower the accessibility baseline

After you fix a violation, the scan fails until its count is lowered.
Run `NOWMENT_A11Y_WRITE_BASELINE=1 bash scripts/e2e-ci.sh a11y.spec.ts`, which writes the new counts and fails on purpose, then run the scan again without the setting.
