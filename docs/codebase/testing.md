# Verification

This index names the code of the verification area and the pages that say what each check covers and how to run it.
What a test asserts is in the test itself.

## Code

- `test/`: the tests of the scripts, the skills and the docs.
- `apps/web/test/` and `apps/web/e2e/`: the web unit tests and the end-to-end tests.
- `scripts/ci.sh`, `scripts/test-api.sh`, `scripts/coverage.mjs`, `scripts/comments.mjs`, `scripts/docs-check.mjs`, `scripts/schema-doc.sh` and `scripts/schema-doc.sql`: the gate and its checks.
- `scripts/e2e-ci.sh`, `scripts/e2e-account.mjs`, `scripts/n1.mjs`, `scripts/n1-compat.sh` and `scripts/load-test.mjs`: the runs against a throwaway stack.
- `scripts/store-assets.mjs`: the Google Play images.
- `.github/workflows/` and `.githooks/pre-push`: CI, releases and the pre-push hook.

## Pages

- [CI and release workflows](../reference/ci-and-release-workflows.md)
- [Local gate](../reference/local-gate.md)
- [Script and docs tests](../reference/script-and-docs-tests.md)
- [Web unit tests](../reference/web-tests.md)
- [Go checks](../reference/go-checks.md)
- [End-to-end tests](../reference/end-to-end-tests.md)
- [Load test](../reference/load-test.md)
- [Run the checks](../how-to/run-the-checks.md)
- [Run the end-to-end tests](../how-to/run-the-end-to-end-tests.md)
- [Check by hand what no test covers](../how-to/check-by-hand.md)
- [Regenerate the Play listing images](../how-to/regenerate-the-play-listing-images.md)
