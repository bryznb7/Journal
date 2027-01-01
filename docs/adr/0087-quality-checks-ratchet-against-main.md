# 0087. Quality checks run on every change and ratchet against main

Status: Accepted.
Recorded: 2026-12-23.
Amended: 2026-12-24, the accessibility scan covers the dark theme and open dialogs, menus and forms, and the e2e projects run on full Chromium (issues #83 and #125).
Amended: 2026-12-29, the N-1 job is also skipped for a change that cannot affect the running app, and when its exact inputs already passed ([0100](0100-ci-runs-only-what-a-change-can-affect.md)).
Amended: 2026-12-30, the secret scan runs first, and before every push it scans the new commits.
Related: [0001](0001-code-carries-no-comments.md), [0084](0084-releases-are-semver-images-deployed-by-digest.md), [0085](0085-sdlc-plans-run-as-a-session-chain.md).
Spec: [the SDLC design](../superpowers/specs/2026-12-21-nowment-sdlc-design.md), sections Gap fillers, The seven additions (items 2 and 3), Accessibility, Merge protection and Documentation.

## Context

The design's Gap fillers ask for reported coverage with a floor that only goes up, a check that the paths named in the docs exist, a test that old journals still decrypt, and secret scanning.
Its Accessibility section asks for an axe scan in the e2e run with a baseline that only goes down, and its rollback plan asks for proof that the previous release still runs on a new schema.
GitHub Free gives a private repository no secret scanning and no required checks.
Agents write the commits, so a check that an agent can loosen or regenerate in the same change proves little.

## Decision

`npm test` checks that relative links in the maintained docs resolve and that paths named in the codebase docs exist, opens the decrypt fixtures, and checks the accessibility scan's page list and baseline.
`scripts/ci.sh` scans the git history with gitleaks and holds the coverage floors, and `--fast`, which the pre-push hook runs, checks only the web floor and scans only the commits that no tag or remote-tracking ref holds yet.
The scan runs before the other steps, because a finding means rewriting a commit, which is easy only until it is pushed or built on.
The e2e run scans pages, and the dialogs, menus and forms opened on them, with axe against WCAG 2.0 to 2.2 levels A and AA, in the light and the dark theme.
Both Playwright projects run on `channel: "chromium"`, the full browser in its headless mode, because the default headless shell reports `Notification.permission` as `denied` whatever a test grants, so the reminder card could only be tested against an override.
On pull requests, the `n-1 compatibility` job runs the previous release against this branch's migrations.
The two ratchet files, `coverage-floor.json` and `apps/web/e2e/a11y-baseline.json`, are compared with their copy at `git merge-base HEAD origin/main`, not at the tip of `main`, so a branch that is behind is not failed for a ratchet `main` tightened since.
When that copy cannot be read, the check prints `not compared:` with the reason instead of passing silently.
Each floor starts from that suite's measured total rounded down to a whole percent; the web floor is then one point lower, because Windows measures about 1.3 points below Linux.
The decrypt fixture is pinned by its SHA-256 and never regenerated, because a fixture sealed again by today's code proves nothing about old journals.
It also pins the sign-in secret derived from the password, and `.gitattributes` marks it `-text` so its hash is the same on every operating system.
A new encryption format adds its own fixture.
gitleaks runs as a step of `scripts/ci.sh` rather than as its own job, which would cost at least one more billed minute on each run.
It scans `HEAD`, the tags and the remote-tracking refs, not `--all` or every local branch, because other sessions' local branches and the stash are not this change's.
It redacts what it finds, and fails on a shallow clone, on an error while reading history and when it scanned no commit.
`.gitleaks.toml` extends the default rules with allowlists that name one rule and one file each.
The N-1 job picks, among the published `vX.Y.Z` releases that have a `release.env`, the newest by `publishedAt`, so a hotfix published later can be the previous release for a pull request into `main`.
It runs only when the migrations differ from that release's, and it is skipped, never passed, when they do not or before the first release.
It runs that release's own e2e suite on its api and web images, and builds the release from source when its scripts predate the release overlay.
The job pulls those images and logs out of the registry before it starts the previous release's code, which gets no token.
A failed, timed-out or cancelled e2e run uploads its traces as `e2e-traces-desktop` or `e2e-traces-mobile`, and such an N-1 run as `n1-traces`, both kept 3 days.
A test run from the pre-push hook inherited `GIT_DIR` and could rewrite the real repository, so `scripts/coverage.mjs`, `scripts/n1.mjs`, `test/coverage.test.js`, `test/n1.test.js` and `apps/web/test/a11y-routes.test.ts` run git with every `GIT_*` variable stripped and the working directory set.
`scripts/n1-compat.sh` and `.githooks/pre-push` unset git's local environment variables, those `git rev-parse --local-env-vars` lists.
The Markdown linter the design lists waits for the move to Diátaxis pages, which rewrites most of the docs it would reformat.

## Consequences

While `main` holds a migration that the previous release lacks, the N-1 job takes about 18 more Actions minutes each time its inputs change (ADR 0100).
The N-1 path that pulls release images is unverified until `v1.0.0` is released.
Web coverage counts only the files the unit tests load, so it shows drops and overstates how much of the app is tested.
The accessibility scan sees only the listed pages and surfaces, not every state a page can reach, and a scanner catches only part of WCAG, so the design's quarterly manual pass stays.
The baseline started empty, with no violation on any scanned page in either project.
A trace holds synthetic text and the throwaway accounts' credentials and journal key, for a stack that is deleted when the run ends.
Without Docker, or in a clone without the hook, the secret scan does not run before a push, so it first sees a commit on a full local run or in CI.
A change that has to loosen a ratchet fails these checks, and only the owner can decide to merge it anyway.

## Code

- `scripts/docs-check.mjs` and `test/docs-paths.test.js`.
- `apps/web/test/decrypt-fixtures.test.ts`, `apps/web/test/fixtures/crypto/e1.json` and `.gitattributes`.
- `scripts/ci.sh`: the "secret scan (gitleaks)" and "coverage" steps.
- `.gitleaks.toml` and `.gitleaksignore`.
- `scripts/coverage.mjs`, `coverage-floor.json`, `scripts/test-api.sh`, the `test` script in `apps/web/package.json` and `test/coverage.test.js`.
- `.githooks/pre-push`.
- `apps/web/e2e/a11y.spec.ts`, `apps/web/e2e/a11y-routes.ts`, `apps/web/e2e/a11y-baseline.json` and `apps/web/test/a11y-routes.test.ts`.
- `apps/web/playwright.config.ts` and the reminder tests in `apps/web/e2e/daybook.spec.ts`.
- `scripts/n1.mjs`, `scripts/n1-compat.sh`, `deploy/compose.release.yaml`, `scripts/e2e-ci.sh` and `test/n1.test.js`.
- `.github/workflows/ci.yml`: the jobs `e2e`, `plan` and `n1`; `.github/workflows/images.yml`: the `checks` job's `packages: read`.
- `apps/web/test/operations.test.ts`: "ci.sh scans the whole git history for secrets, redacted" and "the e2e release overlay runs only the release images by digest".
