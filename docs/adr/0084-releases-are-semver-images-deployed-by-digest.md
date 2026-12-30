# 0084. Releases are SemVer tags from release-please, deployed as registry images by digest

Status: Accepted.
Recorded: 2026-12-21.
Amended: 2026-12-29, `main` does not repeat e2e for app files that passed it ([0100](0100-ci-runs-only-what-a-change-can-affect.md)).
Amended: 2026-12-30, the images are `nowment-api` and `nowment-web`, and `release.env` holds `NOWMENT_*` keys ([0098](0098-internal-names-are-nowment.md)).
Related: [0068](0068-postgres-major-upgrades-by-hand.md), [0079](0079-home-deploy-pulls.md), [0082](0082-changes-go-through-sdlc.md).
Spec: `docs/superpowers/specs/2026-12-21-nowment-sdlc-design.md`, sections Releases, Incidents (step 2), Measuring the lifecycle (the deploy log) and Merge protection.

## Context

A deploy built the api and web images on the server from a checked-out commit, so production ran images built outside CI, and a rollback depended on old images still being on the server.
No version named a release: `DAYBOOK_VERSION` was a 12-character commit hash, and a rollback target was a commit someone remembered.
The repository is private on GitHub Free, which offers no branch protection, rulesets or required checks.
Events made with `GITHUB_TOKEN` start no workflow runs, so a release PR that release-please opens gets no CI, and a tag it creates triggers nothing.
Two builds of the same commit give different image digests.

## Decision

Versions follow Semantic Versioning 2.0.0, derived from Conventional Commits by the bump table in `CODING_STANDARDS.md` standard 4: `feat` is MINOR, `fix` and `perf` are PATCH, `!` after the type or a `BREAKING CHANGE:` footer is MAJOR, and every other type releases nothing.
MAJOR means a break in the public API, which is the HTTP API with its web contract number (`minWebContract`, `API_CONTRACT`), the backup format, and the encrypted data format; the database schema is internal.
Dependabot commits carry `fix(deps)`, `build(deps-dev)` or `ci(deps)`, so a dependency update that changes what production runs releases, and a development or workflow update does not.
release-please runs on pushes to `main` and `hotfix/**` and keeps one release PR per branch, starting at `v1.0.0` because Nowment already has users.
Its `bootstrap-sha` is the commit production runs, so the first changelog lists only what production lacks; the value committed now is provisional until the owner confirms that commit.
The owner's merge of a release PR is the release gate.
A release PR is judged by its diff, which must hold only `CHANGELOG.md`, `.release-please-manifest.json` and `version.txt`, and by the base branch's CI run on its head commit, because the release PR itself gets no checks.
`ci.yml` runs on every push to `hotfix/**` as well as `main`, so that base-branch run exists for a hotfix too.
Because the tag cannot start a workflow, `release.yml` calls `images.yml` as a reusable workflow when release-please reports a release.
`images.yml` first calls `ci.yml` on the tag (`workflow_call`, input `ref`), and builds only after those jobs pass.
`ci.yml`'s concurrency group includes `github.workflow`, which is the caller's name when it is called, so the release checks never cancel, or get cancelled by, the push-triggered CI run of the same commit.
The api and web images are built once, for `linux/amd64`, and pushed to `ghcr.io/bryznb7/daybook-api` and `ghcr.io/bryznb7/daybook-web` with the version and short-commit tags and an `org.opencontainers.image.source` label that links them to the repository.
The digests are recorded once, in a `release.env` asset on the release holding `DAYBOOK_VERSION` (the 12-character commit) and the two digests, checked for that exact shape before upload and never uploaded with `--clobber`.
`images.yml` runs one build per tag at a time, and refuses to build when `gh release view` fails or the release already has `release.env`, because builds are not reproducible and a rebuild would change what a rollback to that version runs.
`deploy/compose.prod.yaml` and `deploy/compose.load.yaml` name each app image as `ghcr.io/...:${DAYBOOK_VERSION}@${digest}`, with `build: !reset null`, `pull_policy: missing` and every variable required, so the server cannot build and will not start without the digests.
The server pulls by digest only, never by tag, because a rerun of the build can move a tag before `release.env` exists.
A rollback redeploys the `release.env` digests of the newest release production ran that is older than the current one, which the deploy log names.
Until a second registry release is deployed, the image built on the server before the registry is kept, because that version has no `release.env` to roll back to.
When `main` holds unreleased releasable work, a hotfix branch `hotfix/vX.Y.Z` is cut from the deployed tag and released from there as the next PATCH.
It returns to `main` through its own merge-back branch, which merges `main` into a copy of the hotfix, never `main` into `hotfix/*`, because release-please would then ship `main`'s unreleased work as a PATCH.
The merge-back PR is merged with a merge commit, never squash, so the hotfix tag becomes an ancestor of `main`, which both the route's `<deployed tag>..origin/main` range and release-please's history rely on.
Until it merges, the release ready check holds back `main`'s release PR, because a `hotfix/*` branch not merged into `main` would leave its fix out of `main`'s release.
Deploys and rollbacks are recorded as GitHub Deployments in the environment `production`, with `kind` and `deployed_at` in the payload, so the log lives beside the tags and needs no store of its own.
`scripts/sdlc-release.mjs` writes those records only from a valid tag, kind and past UTC time, reads back only `vX.Y.Z` refs, and its `route` refuses to guess the deployed tag when no deploy is recorded.
`semantic-release` was rejected because it publishes on every push to `main`, which skips the owner's release gate.

## Consequences

Each release runs CI twice on its commit, once for the push to `main` and once in the images workflow.
A fix PR into a hotfix branch runs CI on `pull_request`, and the merged commit runs it again on the push to the hotfix branch, where e2e always runs; `main` can skip it (ADR 0100).
Those runs spend Actions minutes: GitHub Free gives private repositories 2,000 Linux minutes a month, reported as a $12 pool from 2026-10-28, which GitHub's docs did not yet confirm on 2026-12-21.
Container registry storage and bandwidth are free today, with at least a month's notice before that changes; if GitHub starts billing them, prune old versions with `actions/delete-package-versions`, keeping those a rollback may need.
A hotfix's fix can appear again in `main`'s next changelog.
The server needs a personal access token (classic) with `read:packages` to pull the private images.
A failed images run can be repeated only while the release has no `release.env`; after that its digests are final.
A flaky or infrastructure failure is repeated with `gh run rerun <id> --failed`, or by dispatching `images.yml` for the same tag.
A dispatch takes its workflow files from `main` but checks out the tag, so a merged fix to a workflow file reaches the tag through a dispatch, and a merged fix to the tagged code never does.
A failure in the tagged code (a test, a Dockerfile, the app) is fixed and shipped as the next PATCH release, and the failed tag is never deployed.
Nothing on GitHub Free stops a release PR from being merged before its ready check, so the gate holds by the owner's discipline, as in ADR 0082.
A wrong `bootstrap-sha` gives the first release a wrong changelog, so it must be confirmed before the first release PR is merged.
The deploy log is only as complete as the deploys the owner confirms to `/sdlc`.

## Code

- `release-please-config.json` (`bootstrap-sha`, `changelog-sections`) and `.release-please-manifest.json`.
- `.github/workflows/release.yml`: the jobs `release-please` and `images`.
- `.github/workflows/images.yml`: the jobs `checks` and `build`, with its tag, existing-release and `release.env` checks.
- `.github/workflows/ci.yml`: the `hotfix/**` push trigger, the `workflow_call` input `ref` and the `concurrency` group.
- `.github/dependabot.yml`: each ecosystem's `commit-message` prefix.
- `deploy/compose.prod.yaml` and `deploy/compose.load.yaml`: the `api` and `web` services.
- `scripts/ci.sh`: the "production overlay" step.
- `scripts/sdlc-release.mjs`: `releasable`, `route`, `deploymentInput`, `deployedTag`, `previousTag`, `recordedTag`, `postRecord`.
- `.claude/skills/sdlc/references/release.md` and `.claude/skills/sdlc/references/hotfix.md`: the release stage and the hotfix route.
- `docs/how-to/deploy-a-release.md` and `docs/how-to/roll-back-a-release.md`.
- `CODING_STANDARDS.md`: standard 4.
- `test/release.test.js`, `test/sdlc-release.test.js`, and `apps/web/test/operations.test.ts`: "production runs the release images by digest and cannot build".
