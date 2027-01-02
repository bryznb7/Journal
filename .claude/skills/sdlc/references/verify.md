# Verify

Run the checks locally, then report each one as **passed**, **failed** or **unverified** with its reason.

1. **Stage the change**: `git add` each file of the change by name, moved and deleted files too, until `git status --porcelain --untracked-files=all` prints no `??` or ` D` line. Some checks list files with `git ls-files`, so they pass over a new file that is not staged. An untracked file that is not part of the change is never staged: remove it when this run created it, otherwise ask the owner. Each time verify runs, and when a file is added or changed after this step, such as a new spec in step 3 or the fix of a failed check, start here again.
2. **Run the checks** of every tier the change touches, the tiers of the [verification gate](../../../../AGENTS.md#verification-gate):
   - A change under `apps/`: `bash scripts/ci.sh`, which covers the other two tiers.
   - A change to the docs (`docs/`, and the root pages `scripts/prose.sh` reads): `npm test` and `bash scripts/prose.sh`.
   - Any other change: `npm test`.

   `scripts/ci.sh` runs the gitleaks secret scan, `npm test`, then actionlint, the Vale prose lint, the production overlay check, the Go checks, the coverage floors, sqlc drift, the schema reference check and the web production build.
   A secret scan or coverage failure is a **failed** line like any other, never skipped.
   For a change outside `apps/`, report each `scripts/ci.sh` check outside its tier as **unverified (left to CI's `ci` job)**.
   When `docker info` fails, run `bash scripts/docker-up.sh`, which starts Docker and waits for it. Only when that script fails, a change under `apps/` runs `npm test`, `node scripts/coverage.mjs --web-only` and `npm --prefix apps/web run build`, which need no Docker, and a change to the docs runs `npm test`. Report the checks of the tier that need Docker as **unverified (Docker did not start)**: the prose lint, and for `apps/` also actionlint, the secret scan, the production overlay check, the Go checks, the Go coverage floor, sqlc drift and the schema reference check.
   Carry on after an unverified check: CI's `ci` job runs them all on the pull request, and the ready check waits for it.
3. **Visible changes**: when the change is visible or touches a browser flow, run `bash scripts/e2e-ci.sh`. For the pull request's "after" evidence, the spec that covers the changed screen saves a screenshot with `await page.screenshot({ path: test.info().outputPath('after.png') })`; when no spec covers that screen, add one as part of the change. Screenshots land under `apps/web/test-results/`, which git ignores and which outlives the stack's teardown. The script runs beside the owner's `nowment-self` stack, on its own project and ports; run one copy at a time, because a second one takes over the first one's stack. When it cannot start (`bash scripts/docker-up.sh` fails), report e2e **unverified** with that reason; CI's `e2e` job on the pull request is then the run that counts.
4. **Previous release**: when the change touches `apps/api/db/migrations`, `.github/workflows/ci.yml`, `scripts/n1-compat.sh`, `scripts/n1.mjs` or `scripts/ci-plan.mjs`, report `n-1 compatibility` as **unverified (left to CI)**. CI's job of that name runs the previous release against this branch's migrations, and the `plan` job decides whether it is needed. Do not run it locally, except on a throwaway project that the mandate of an [unattended run](unattended.md) names.

A failed check is fixed before the run moves on.
A check that failed and then passed is reported with both results and the cause the evidence shows, or "cause unknown".
Only the throwaway stacks these scripts create are test targets.

On the pull request, CI's `result` check decides readiness: it passes only when every other job passed or was skipped by the `plan` job's decision ([pr.md](pr.md)).
