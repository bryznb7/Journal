# Verify

Run the checks locally, then report each one as **passed**, **failed** or **unverified** with its reason.

1. `bash scripts/ci.sh`: the gitleaks secret scan, `npm test`, then actionlint, the Vale prose lint, the production overlay check, the Go checks, the coverage floors, sqlc drift, the schema reference check and the web production build. A secret scan or coverage failure is a **failed** line like any other, never skipped. When `docker info` fails, run `npm test`, `node scripts/coverage.mjs --web-only` and `npm --prefix apps/web run build`, which need no Docker, and report actionlint, the prose lint, the secret scan, the production overlay check, the Go checks, the Go coverage floor, sqlc drift and the schema reference check, which need Docker, **unverified (Docker is not running)**. Carry on: CI's `ci` job runs them on the pull request, and the ready check waits for it.
2. When the change is visible or touches a browser flow: `bash scripts/e2e-ci.sh`. For the pull request's "after" evidence, the spec that covers the changed screen saves a screenshot with `await page.screenshot({ path: test.info().outputPath('after.png') })`; when no spec covers that screen, add one as part of the change. Screenshots land under `apps/web/test-results/`, which git ignores and which outlives the stack's teardown. When the script refuses to start (Docker down, or the owner's `nowment-self` or `daybook-self` stack holds its ports), report e2e **unverified** with that reason; CI's `e2e` job on the pull request is then the run that counts.

A failed check is fixed before the run moves on.
A check that failed and then passed is reported with both results and the cause the evidence shows, or "cause unknown".
Only the throwaway stacks these scripts create are test targets.

On the pull request, CI's `result` check decides readiness: it passes only when every other job passed or was skipped by the `plan` job's decision ([pr.md](pr.md)).
