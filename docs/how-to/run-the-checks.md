# Run the checks

Use this guide to check a change before you push it.
What each step covers is in [Local gate](../reference/local-gate.md).

## Steps

1. In a new clone or worktree, install the web app's packages with `npm --prefix apps/web install`, or with `npm --prefix apps/web ci` to keep the lockfile as it is.
2. Run `npm test` from the repository root.
   This is enough for a change that touches neither `apps/` nor the docs.
   On Windows, start Docker Desktop first: the tests that start many Bash and git processes then run in a Linux container, which is far faster.
   To run them in Git Bash instead, set `NOWMENT_TEST_NATIVE=1`.
   For a change to the docs, start Docker Desktop and run `bash scripts/prose.sh` too, because CI checks their writing style.
3. For a change under `apps/`, start Docker Desktop and run `bash scripts/ci.sh` from Git Bash.
   It runs `npm test` too, so step 2 is only the quick first look.
4. To run one part alone:
   - `bash scripts/test-api.sh` for the Go checks;
   - `bash scripts/prose.sh` for the writing style of the docs;
   - `npm --prefix apps/web run build` for the production frontend.
5. For a change that people can see, [run the end-to-end tests](run-the-end-to-end-tests.md) as well.

To run the fast gate before every push, set `git config core.hooksPath .githooks` once in the clone.
