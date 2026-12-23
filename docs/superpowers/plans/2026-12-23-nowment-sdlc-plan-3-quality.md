# Nowment SDLC, Plan 3: quality checks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the checks the SDLC design asks for on every change: the docs link and path check, fixtures proving old journals still decrypt, gitleaks over the whole history, coverage floors for Go and the web unit tests, an axe accessibility scan with a baseline that only goes down, and an N-1 compatibility job, and fix the flaky mobile e2e test (#120).

**Architecture:** Fast, local checks go into `npm test` (docs links and paths, decrypt fixtures, the a11y route list) or `scripts/ci.sh` (gitleaks and coverage, which need Docker or the Go run). The axe scan is one more Playwright spec in the existing e2e run. The N-1 job is new in `ci.yml`: it finds the newest release that has a `release.env`, and only when migrations changed since that release, runs that release's api and web images and its own e2e suite against this branch's migrations. Every ratchet file (coverage floors, a11y baseline) is compared with its copy on `origin/main`, so a PR cannot loosen it.

**Tech Stack:** Node 22+ `node:test` and its built-in coverage (`--experimental-test-coverage`, which maps tsx output back to `.ts`), Go `-coverprofile`, gitleaks in Docker, `@axe-core/playwright`, GitHub Actions, Docker Compose, Bash in Git Bash.

**Spec:** `docs/superpowers/specs/2026-12-21-nowment-sdlc-design.md`: sections Gap fillers (coverage, docs check, decrypt fixtures, secret scanning), The seven additions items 2 and 3, Accessibility, Merge protection, Documentation ("Checks in CI").

## Scope of this plan

Plan 1's "Scope of this plan" defines this plan as quality checks: gitleaks, the decrypt fixtures, the N-1 compatibility job, the axe scan and its baseline, coverage reporting, and the docs link and path checks. The chain issue (#121) adds #120, the flaky mobile e2e test.

**Where this plan lives.** As Plan 2 explains under "Where this plan lives": the execution skills read a plan from a file, and `/sdlc`'s large path only arrives in Plan 4.

**Not in this plan:**

- The Markdown linter from the design's "Checks in CI". Turning it on means reformatting most existing docs, which the Diátaxis move in Plan 5 rewrites anyway; it goes with that move (ruling R4).
- Plan 1 and Plan 2 deferred findings; Plan 4 and 5 scope.
- `AGENTS.md`'s Verification gate line, which lists what `ci.sh` runs. It stays true without the new steps, and this PR leaves `AGENTS.md` untouched so the chain may merge it (ADR 0085).

## Rulings

Provisional decisions the owner can overturn at the plan gate; each says what a wrong guess costs.

- **R1. Failed e2e tests upload their trace.** `e2e-ci.sh` drops `--trace off`, so the config's `retain-on-failure` applies, and `ci.yml` uploads `apps/web/test-results/` only when the job fails, kept 3 days. A trace holds synthetic text and the throwaway account's password and journal key, for a stack that is deleted at the end of the run. #120 could not be diagnosed because no trace existed. If wrong: one line in each file goes back.
- **R2. N-1 runs only when migrations changed since the previous release**, and is skipped (not passed) before the first release and when nothing changed. A skipped check counts as "not failed" at the merge gate, and the PR body names why it skipped. If no migration changed, the previous release runs on the schema it shipped with, so there is nothing to test; running it anyway costs about 10 Actions minutes per PR. If wrong: drop the `run` condition.
- **R3. gitleaks runs inside `ci.sh`, not as its own job**, so it runs locally before every push and in the `ci` job, whose checkout fetches full history. A separate job would cost at least one more billed minute per run. The design lists "gitleaks" as its own check name; here it is a step of `ci`. If wrong: move the step into its own job.
- **R4. The Markdown linter waits for Plan 5** (see Not in this plan). If wrong: Plan 5 adds it anyway; nothing here blocks it.
- **R5. The coverage floor is the measured total rounded down to a whole percent**, per suite (Go statements, web lines). Web coverage counts only files the unit tests load, which overstates it; the floor exists to catch drops, not to describe the codebase. If wrong: change the numbers in `coverage-floor.json`.

## Global Constraints

- Code carries no comments: `scripts/comments.mjs` counts them in `.mjs`, `.js`, shell and YAML, and new files are allowed none (ADR 0001). TOML (`.gitleaks.toml`) is not counted; keep it free of comments anyway.
- Every sentence in `docs/CODEBASE.md` and `docs/codebase/*.md` sits on its own line (`apps/web/test/docs.test.ts`).
- ADRs use the sections Context, Decision, Consequences and Code, one sentence per line, and get a row in `docs/adr/README.md`; the next number was `0086`; this plan's ADR became `0087` because PR #123 took `0086` first.
- The encryption labels in `apps/web/lib/crypto.ts` never change (ADR 0081); this plan reads them and never edits `crypto.ts`.
- Privacy: fixtures use an invented key, invented email (`fixture@example.test`) and invented text. gitleaks always runs with `--redact`; when it finds something, read only the rule, file and commit, never the matched value. Nothing reads `deploy/.env`.
- Never edit `.claude/skills/plan-chain/`, `AGENTS.md` or `docs/adr/0085-*` in this plan.
- Delegated agents run at Opus high effort at most, never Fable; Sonnet or Haiku for mechanical, read-only work.
- Verification gate: `bash scripts/ci.sh` for any task touching `.github/`, `deploy/`, `scripts/` or `apps/`; `npm test` for docs-only tasks. A new worktree needs `npm --prefix apps/web ci` first. e2e tasks also run `bash scripts/e2e-ci.sh` (it refuses while `daybook-self` runs: then report e2e unverified and let CI's run count).
- Commit types: nothing here changes what production runs, so `test`, `ci`, `chore(sdlc)` and `docs` only. End with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Commit by path: `git add -- <paths>`, then `git commit -m "..." -- <paths>`.
- Pin every new Docker image and npm package to an exact version, looked up when the task runs (`docker pull`, `npm view`), as `ci.sh` pins actionlint.

## Review Focus

1. **A loosened ratchet**: a PR lowers `coverage-floor.json` or raises a count in `apps/web/e2e/a11y-baseline.json`. The check compares with `origin/main`'s copy and fails; when `origin/main` is missing it prints `not compared: origin/main is missing` rather than staying silent (Tasks 5 and 6).
2. **A regenerated decrypt fixture**: someone re-seals the fixture with today's code, which would prove nothing. The test pins the fixture file's SHA-256 (Task 3).
3. **A coverage report that did not come from this run**: a stale `coverage.out` from a `PKG=` subset run, or a missing lcov file. `coverage.mjs` refuses and exits 1 (Task 5).
4. **gitleaks in an Orca worktree**, where `.git` is a file pointing outside the mounted folder. The step mounts the common git directory, and Task 4 proves it by running in this worktree (Task 4).
5. **A previous release with no `release.env`** (its images run failed). The N-1 plan skips it, names it, and uses the newest release that has one (Task 7).

---

### Task 0 (owner): answers the plan needs

- [ ] **Step 1:** Accept or overturn rulings R1 to R5 at the plan gate (PR comments or the session).
- [ ] **Step 2:** If Task 4 finds a real secret in the history, the owner rotates it; the agent only names the rule, file and commit.

---

### Task 1: The flaky mobile notices test (#120)

**Files:**
- Modify: `apps/web/e2e/daybook.spec.ts` (the test "offline, conflict and unsaved writing notices fit the phone width")
- Modify: `scripts/e2e-ci.sh` (drop `--trace off`)
- Modify: `.github/workflows/ci.yml` (job `e2e`: an upload step)

- [ ] **Step 1: Reproduce and time it.** `bash scripts/e2e-ci.sh --project mobile -g "notices fit the phone width" --repeat-each 15`. Record each run's duration and any failure's step. If none fail, record the slowest run and which `expect` took longest (use `--reporter=list` and the trace of a forced slow run).
- [ ] **Step 2: Split the test in two**: "offline, conflict and unsaved writing notices fit the phone width on a journal day" (up to `context.setOffline(false)` and the saved status) and "offline and unsaved writing notices fit the phone width on a new thought" (seeding its own unsaved draft so the shell notice shows). Replace any wait on time with a wait on the condition the next step needs (the saved status, the offline label). Keep every `fits()` check.
- [ ] **Step 3: Verify.** The same `--repeat-each 15` command (with a `-g` matching both): 30 of 30 pass, and each test's slowest run is under 15 s.
- [ ] **Step 4: Traces on failure (R1).** In `e2e-ci.sh`, remove `--trace off`. In `ci.yml`'s `e2e` job, add after the run step: `actions/upload-artifact@v<current major>` with `if: failure()`, `name: e2e-traces`, `path: apps/web/test-results/`, `retention-days: 3`, `if-no-files-found: ignore`.
- [ ] **Step 5: Gate.** `bash scripts/ci.sh` passes (actionlint reads the new step).
- [ ] **Step 6: Commit** `test(e2e): split the phone notices test and keep traces of failed runs` with the three paths, body `Refs #120`.

---

### Task 2: Docs links and named paths exist

**Files:**
- Create: `scripts/docs-check.mjs`, `test/docs-paths.test.js`
- Modify: `package.json` (`scripts.test`: add the test after `test/skills.test.js`)
- Modify: whatever docs the first run proves wrong

**Interfaces:**
- Produces: `export function markdownLinks(text: string): string[]` and `export function namedPaths(text: string): string[]` in `scripts/docs-check.mjs`; both skip fenced code blocks.

- [ ] **Step 1: Write the failing tests** in `test/docs-paths.test.js`:

```js
test('markdownLinks finds relative links and skips code, URLs and mail', () => {
  const md = '[a](docs/x.md) [b](../y.md#part) [c](https://e.test) [d](mailto:a@e.test) `[e](z.md)`\n```\n[f](w.md)\n```';
  assert.deepEqual(markdownLinks(md), ['docs/x.md', '../y.md#part']);
});
test('namedPaths finds backticked repo paths, not routes or globs', () => {
  assert.deepEqual(namedPaths('`scripts/ci.sh` `lib/crypto.ts` `/api/health` `apps/web/e2e/` `*.md` `npm test`'), ['scripts/ci.sh', 'lib/crypto.ts', 'apps/web/e2e/']);
});
test('every relative link in the maintained docs resolves, anchors included', ...);
test('every path named in the codebase docs exists', ...);
```

  - Maintained docs: `README.md`, `AGENTS.md`, `CODING_STANDARDS.md`, `docs/**/*.md` except `docs/superpowers/` (history). `.claude/skills/` is already checked by `test/skills.test.js`.
  - A link resolves when its target exists relative to the linking file; a `#fragment` must match a heading of the target (or the same file) by GitHub's slug rule: lower case, drop everything but letters, digits, spaces and `-`, spaces to `-`, and a `-1`, `-2` suffix for repeats.
  - Paths are checked in `docs/CODEBASE.md` and `docs/codebase/*.md`. A path exists when it resolves from the repo root, `apps/web/`, `apps/api/` or `apps/api/db/`. Its failure message names the doc, the line and the path.

- [ ] **Step 2: Run them.** `node --test test/docs-paths.test.js`: the two helper tests FAIL (module missing).
- [ ] **Step 3: Implement** `scripts/docs-check.mjs` (pure helpers, no CLI).
- [ ] **Step 4: Run again.** The helper tests pass. For each failure the doc tests report, fix the doc to name what the code has now (read the code; never delete a sentence just to pass). If a token is not a path (a route, a package name), tighten `namedPaths`, and add the case to its test.
- [ ] **Step 5: Gate.** `npm test` exits 0.
- [ ] **Step 6: Commit** `test(docs): check that doc links resolve and named paths exist`, with the fixed docs.

---

### Task 3: Old journals still decrypt

**Files:**
- Create: `apps/web/test/fixtures/crypto/e1.json`
- Create: `apps/web/test/decrypt-fixtures.test.ts`

**Interfaces:**
- Consumes: `deriveSecrets`, `unwrapJournalKey`, `parseRecoveryKey`, `recoveryWrapKey`, `importJournalKey`, `aad`, `open`, `openFile` from `lib/crypto.ts`; the place sealer and opener in `lib/place.ts`.
- Produces: the fixture shape, one file per envelope format (today `e1`):

```json
{ "format": "e1", "email": "fixture@example.test", "password": "<invented>", "userId": 4242,
  "recoveryKey": "<formatted>", "wrapped": { "password": "e1.…", "recovery": "e1.…" },
  "fields": { "<Field>": { "scope": "<scope or null>", "sealed": "e1.…", "plain": "<invented text>" } },
  "files": { "media": { "sealed": "<base64url>", "plainSha256": "<hex>" }, "media-thumb": { "…": "…" } } }
```

- [ ] **Step 1: Make the fixture once** with a throwaway script run from `apps/web` (not committed): an invented password, a random journal key and recovery key, `wrapForBoth`, one `seal` per `Field` in `lib/crypto.ts` (journal and journal-excerpt with scope `2026-09-01`; place with the scopes `lib/place.ts` uses, through its sealer), and `sealFile` over 64 fixed bytes for `media` and `media-thumb`. The plain texts are invented and include non-ASCII (`Tagebuch ü 日記 🌱`).
- [ ] **Step 2: Write the tests** in `decrypt-fixtures.test.ts`:

```ts
test("the e1 fixture is the one committed, never regenerated", () => {
  assert.equal(sha256(readFileSync(FIXTURE)), "<the hex of the committed file>");
});
test("an e1 journal still opens with the password", async () => {
  const { wrapKey } = await deriveSecrets(f.email, f.password);
  const key = await importJournalKey(await unwrapJournalKey(f.wrapped.password, wrapKey));
  for (const [field, v] of Object.entries(f.fields)) assert.equal(await open(key, aad(f.userId, field as Field, v.scope ?? undefined), v.sealed), v.plain, field);
});
test("an e1 journal still opens with the recovery key", ...);
test("e1 photo and audio bytes still open", ...);
test("the fixture covers every field the code seals", () => {
  assert.deepEqual(Object.keys(f.fields).sort(), [...FIELDS].sort());
});
```

  `deriveSecrets` runs at the real 600,000 iterations, on purpose: the fixture proves the production KDF. `FIELDS` is read from the `Field` union in the text of `lib/crypto.ts`, as `crypto-labels.test.ts` reads labels, so `crypto.ts` does not change.

- [ ] **Step 3: Run.** `npm --prefix apps/web test`: all pass. Then prove the test bites: change one character of one `sealed` value locally, run, see `DecryptError`, restore.
- [ ] **Step 4: Gate.** `bash scripts/ci.sh` passes.
- [ ] **Step 5: Commit** `test(crypto): pin sealed e1 fixtures so old journals keep opening`.

---

### Task 4: gitleaks over the whole history

**Files:**
- Modify: `scripts/ci.sh` (a step after actionlint)
- Modify: `.github/workflows/ci.yml` (job `ci`: `fetch-depth: 0`)
- Create, only if needed: `.gitleaksignore`, `.gitleaks.toml`
- Modify: `apps/web/test/operations.test.ts` (one test)

- [ ] **Step 1: Write the failing test** in `operations.test.ts`:

```ts
test("ci.sh scans the whole git history for secrets, redacted", () => {
  const ci = root("scripts/ci.sh");
  assert.match(ci, /step "secret scan \(gitleaks\)"/);
  assert.match(ci, /ghcr\.io\/gitleaks\/gitleaks:v\d+\.\d+\.\d+/);
  for (const s of ["--redact", "--log-opts=--all", "git rev-parse --git-common-dir"]) assert.ok(ci.includes(s), s);
  assert.match(root(".github/workflows/ci.yml"), /fetch-depth: 0/);
});
```

- [ ] **Step 2: Run it.** `npm --prefix apps/web test` → FAIL.
- [ ] **Step 3: Implement the step.** Mount the repo read-only at `/repo` and the common git directory (`git rev-parse --git-common-dir`, made absolute, `pwd -W` on Windows) read-only at `/gitdir`; run `gitleaks git /gitdir --log-opts=--all --redact --no-banner --exit-code 1`, plus `--gitleaks-ignore-path /repo/.gitleaksignore` (and `--config /repo/.gitleaks.toml`) when those files exist. Add `safe.directory` through `GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_0`/`GIT_CONFIG_VALUE_0` if git refuses the mounted folder's owner. Print the number of commits scanned.
- [ ] **Step 4: First run and triage.** `bash scripts/ci.sh` in this worktree. For each finding, read only its rule, file, line and commit:
  - an invented or public test value (Turnstile test keys, example VAPID keys, fixtures): add its fingerprint to `.gitleaksignore`, or, when one file holds many, a path allowlist in `.gitleaks.toml`;
  - anything that could be real: stop the task, list it in the handoff as an owner task (rotation, Task 0 Step 2), and allowlist nothing for it.
- [ ] **Step 5: Prove it bites.** Commit a fake AWS-style key (`AKIA` + 16 capitals) on a scratch branch, run the step, see it fail with the value redacted, delete the scratch branch.
- [ ] **Step 6: Gate.** `bash scripts/ci.sh` passes.
- [ ] **Step 7: Commit** `ci: scan the whole git history for secrets with gitleaks`.

---

### Task 5: Coverage floors for Go and the web unit tests

**Files:**
- Create: `scripts/coverage.mjs`, `test/coverage.test.js`, `coverage-floor.json`
- Modify: `scripts/test-api.sh`, `apps/web/package.json` (`test` script), `scripts/ci.sh`, `.gitignore`, `package.json` (`scripts.test`)

**Interfaces:**
- Produces:
  - `export function goPercent(profile: string): number`: covered statements over all statements of a `mode: set` profile, merging repeated blocks.
  - `export function lcovPercent(lcov: string): number`: sum of `LH` over sum of `LF`.
  - `export function compareFloor(floor: {go?: number, web?: number}, mainFloor: object | null): string[]`: the problems; a value lower than `mainFloor`'s is one.
  - CLI `node scripts/coverage.mjs [--web-only]`: reads `apps/api/coverage.out` and `apps/web/coverage/lcov.info`, prints `coverage: go 61.4% (floor 61), web 69.6% (floor 69)`, exits 1 when a report is missing, older than `COVERAGE_SINCE` (see Step 3), below its floor, or the floor is lower than `origin/main`'s (`git show origin/main:coverage-floor.json`; a missing file or ref prints `not compared: …`).

- [ ] **Step 1: Write the failing tests:**

```js
test('goPercent weighs statements and merges repeated blocks', () => {
  assert.equal(goPercent('mode: set\na.go:1.1,2.2 3 1\na.go:3.1,4.2 1 0\na.go:1.1,2.2 3 0\n'), 75);
});
test('lcovPercent sums lines hit over lines found', () => {
  assert.equal(lcovPercent('SF:a.ts\nLF:10\nLH:7\nend_of_record\nSF:b.ts\nLF:10\nLH:3\nend_of_record\n'), 50);
});
test('a floor may rise but never fall below main', () => {
  assert.deepEqual(compareFloor({ go: 60, web: 70 }, { go: 60, web: 69 }), []);
  assert.match(compareFloor({ go: 59, web: 70 }, { go: 60, web: 70 })[0], /go floor 59 is below main's 60/);
  assert.deepEqual(compareFloor({ go: 60 }, null), []);
});
```

- [ ] **Step 2: Run them.** `node --test test/coverage.test.js` → FAIL.
- [ ] **Step 3: Implement.**
  - `test-api.sh`: before tests, delete `apps/api/coverage.out`; when `packages` is `./...`, add `-coverprofile=coverage.out` to `go test`. A subset run leaves no profile, so the floor is never checked against one.
  - `apps/web/package.json` `test`: add `--experimental-test-coverage --test-coverage-exclude='test/**' --test-reporter=spec --test-reporter-destination=stdout --test-reporter=lcov --test-reporter-destination=coverage/lcov.info`.
  - `ci.sh`: record the start time (epoch seconds) as `COVERAGE_SINCE` before `npm test`; after the Go step, `step "coverage"` runs `node scripts/coverage.mjs`; in `--fast` mode, `node scripts/coverage.mjs --web-only` before its exit. The script refuses a report older than `COVERAGE_SINCE`.
  - `.gitignore`: `apps/api/coverage.out`, `apps/web/coverage/`.
- [ ] **Step 4: Measure and set floors (R5).** Run `bash scripts/ci.sh`; write `coverage-floor.json` as `{ "go": <floor of measured>, "web": <floor of measured> }`; run again: it passes and prints both lines.
- [ ] **Step 5: Prove it bites.** Set the web floor to 100 locally: the step fails naming web; restore.
- [ ] **Step 6: Gate and commit.** `bash scripts/ci.sh` passes. Commit `ci: report coverage for Go and the web unit tests and hold a floor`.

---

### Task 6: The axe scan and its baseline

**Files:**
- Modify: `apps/web/package.json`, `apps/web/package-lock.json` (devDependency `@axe-core/playwright`, exact version)
- Create: `apps/web/e2e/a11y-routes.ts`, `apps/web/e2e/a11y.spec.ts`, `apps/web/e2e/a11y-baseline.json`
- Create: `apps/web/test/a11y-routes.test.ts`

**Interfaces:**
- Produces:
  - `export const PUBLIC_ROUTES: string[]` and `export const SIGNED_IN_ROUTES: string[]` in `a11y-routes.ts`, as concrete paths (a fixed date such as `/journal/2026-09-02`, never today).
  - `export function routePattern(path: string): string`: dates become `:date`, numeric ids `:id`, a template `${…}` becomes `:param`, a query string is dropped.
  - Baseline: `{ "<project> <route>": { "<axe rule id>": <violating node count> } }`, keys sorted, zero counts omitted.

- [ ] **Step 1: Write the failing unit tests** in `apps/web/test/a11y-routes.test.ts`:

```ts
test("routePattern folds dates, ids and templates", () => {
  assert.equal(routePattern("/journal/2026-09-02"), "/journal/:date");
  assert.equal(routePattern("/thoughts/17"), "/thoughts/:id");
  assert.equal(routePattern("/journal/${today}"), "/journal/:param");
  assert.equal(routePattern("/print?from=2026-01-01"), "/print");
});
test("the scan visits every page the e2e specs visit", () => {
  const scanned = new Set([...PUBLIC_ROUTES, ...SIGNED_IN_ROUTES].map(routePattern));
  for (const [file, path] of gotoPaths()) assert.ok(covers(scanned, routePattern(path)), `${file}: ${path}`);
});
test("the baseline only goes down against main", () => { ... });
```

  `gotoPaths()` reads every `apps/web/e2e/*.spec.ts` for `page.goto(` string or template literals starting with `/`. `covers` treats `:param` as matching `:date` or `:id` in the same position. The baseline test compares each count with `git show origin/main:apps/web/e2e/a11y-baseline.json` (a missing file or ref skips the comparison with a logged `not compared`): no new key, no higher count.

- [ ] **Step 2: Run them.** `npm --prefix apps/web test` → FAIL (module missing).
- [ ] **Step 3: Implement** `a11y-routes.ts` from the routes under `app/` and the spec paths, then `a11y.spec.ts`:
  - public routes with `test.use({ storageState: { cookies: [], origins: [] } })`, signed-in routes with the `test` from `./journal`;
  - for each route: `goto`, wait for its main heading, then `new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()`;
  - compare each rule's node count with the baseline under `"<project> <route>"`: higher or new fails, listing rule id, help text and the first three selectors (no page text); lower fails with "lower the baseline to N";
  - `DAYBOOK_A11Y_WRITE_BASELINE=1` writes the counts instead of comparing (the one way to create or lower the file).
- [ ] **Step 4: Record the baseline.** `DAYBOOK_A11Y_WRITE_BASELINE=1 bash scripts/e2e-ci.sh a11y.spec.ts`, then `bash scripts/e2e-ci.sh a11y.spec.ts` passes. A violation that is a one-line fix (a missing label, a contrast token) is fixed now and the baseline lowered; the rest stay, listed in the handoff as deferred.
- [ ] **Step 5: Gate.** `bash scripts/ci.sh` and the full `bash scripts/e2e-ci.sh` pass.
- [ ] **Step 6: Commit** `test(a11y): scan every visited page with axe against a baseline that only goes down`. A fix to app code goes in its own `fix(web):` commit, since it changes what users get.

---

### Task 7: The N-1 compatibility job

**Files:**
- Create: `deploy/compose.release.yaml`, `scripts/n1.mjs`, `scripts/n1-compat.sh`, `test/n1.test.js`
- Modify: `scripts/e2e-ci.sh`, `.github/workflows/ci.yml`, `package.json` (`scripts.test`), `apps/web/test/operations.test.ts`

**Interfaces:**
- Produces:
  - `deploy/compose.release.yaml`: `api` and `web` with `image: ghcr.io/bryznb7/daybook-<app>:${DAYBOOK_VERSION:?…}@${DAYBOOK_<APP>_DIGEST:?…}`, `build: !reset null`, `pull_policy: missing`; nothing else.
  - `e2e-ci.sh`: when `DAYBOOK_E2E_RELEASE_ENV` names a file, it accepts exactly the three `release.env` keys (`DAYBOOK_VERSION` 12 hex, two `sha256:` + 64 hex digests; anything else exits 1), adds `-f deploy/compose.release.yaml`, and starts with `up -d --wait` without `--build`.
  - `scripts/n1.mjs`: `export function pickPrevious(releases: Array<{ tagName, isDraft, isPrerelease, publishedAt, hasReleaseEnv }>): { tag: string | null, skipped: string[] }` (newest published `vX.Y.Z` with `release.env`; newer ones without it are in `skipped`). CLI `node scripts/n1.mjs plan` prints `tag=<tag>` and `run=<true|false>` for `$GITHUB_OUTPUT`, `run` true only when `git diff --quiet <tag> HEAD -- apps/api/db/migrations` reports a change; reasons go to stderr. Every `gh` or `git` failure exits 1 naming the command.
  - `scripts/n1-compat.sh --previous <ref> [--release-env <file>]`: adds a detached `git worktree` of `<ref>` in a temp folder (removed in an EXIT trap), replaces its `apps/api/db/migrations` with this checkout's, runs `npm --prefix <it>/apps/web ci`, then `bash <it>/scripts/e2e-ci.sh` with `DAYBOOK_E2E_RELEASE_ENV` set when given. When `<ref>`'s `e2e-ci.sh` does not know `DAYBOOK_E2E_RELEASE_ENV`, it prints `building <ref> from source: it predates release overlays` and runs without it.

- [ ] **Step 1: Write the failing tests** in `test/n1.test.js`:

```js
test('pickPrevious takes the newest published release that has release.env', () => {
  const r = (tagName, publishedAt, more = {}) => ({ tagName, publishedAt, isDraft: false, isPrerelease: false, hasReleaseEnv: true, ...more });
  assert.deepEqual(pickPrevious([r('v1.1.0', '2027-01-02T00:00:00Z', { hasReleaseEnv: false }), r('v1.0.0', '2027-01-01T00:00:00Z')]), { tag: 'v1.0.0', skipped: ['v1.1.0'] });
  assert.equal(pickPrevious([r('v2.0.0', '2027-02-01T00:00:00Z', { isDraft: true })]).tag, null);
  assert.deepEqual(pickPrevious([]), { tag: null, skipped: [] });
});
test('the n-1 job runs the previous release only when migrations changed', () => {
  const ci = text('.github/workflows/ci.yml');
  assert.match(ci, /node scripts\/n1\.mjs plan >> "\$GITHUB_OUTPUT"/);
  assert.match(ci, /if: needs\.previous-release\.outputs\.run == 'true'/);
  assert.match(ci, /packages: read/);
  assert.match(ci, /bash scripts\/n1-compat\.sh --previous/);
});
```

  And in `operations.test.ts`: `compose.release.yaml` names both `ghcr.io` images by `${DAYBOOK_VERSION:?` and digest, with `build: !reset null`; `e2e-ci.sh` mentions `DAYBOOK_E2E_RELEASE_ENV` and `compose.release.yaml`.

- [ ] **Step 2: Run them** → FAIL.
- [ ] **Step 3: Implement** per Interfaces. In `ci.yml`:
  - Job `previous-release` (`if: github.event_name == 'pull_request'`, checkout with `fetch-depth: 0`, `GH_TOKEN: ${{ github.token }}`) runs `node scripts/n1.mjs plan >> "$GITHUB_OUTPUT"`, which reads `gh release list --json tagName,isDraft,isPrerelease,publishedAt` and `gh release view <tag> --json assets`.
  - Job `n1`, `name: n-1 compatibility`, `needs: previous-release`, the `if:` above, `permissions: contents: read, packages: read`, `timeout-minutes: 30`: checkout with `fetch-depth: 0`, setup-node 24 with the npm cache, `npx --prefix apps/web playwright install --with-deps chromium`, `docker/login-action` to `ghcr.io` with `github.actor` and `secrets.GITHUB_TOKEN`, `gh release download "$TAG" -p release.env`, then `bash scripts/n1-compat.sh --previous "$TAG" --release-env release.env`. Inputs go through `env:`, never inline in `run:`.
- [ ] **Step 4: Verify locally.**
  - `node --test test/n1.test.js` passes; `node scripts/n1.mjs plan` prints `tag=` and `run=false` with "no release yet" on stderr (no release exists today).
  - Rehearse the source path: `bash scripts/n1-compat.sh --previous origin/main` passes (main's code on this branch's migrations, built from source).
  - The release-image path stays **unverified** until `v1.0.0` exists (ADR 0085); say so in the PR and the handoff.
- [ ] **Step 5: Gate.** `bash scripts/ci.sh` passes (actionlint, the overlay test).
- [ ] **Step 6: Commit** `ci: run the previous release against new migrations when they change`.

---

### Task 8: Docs, ADR 0087 and the skill's check list

**Files:**
- Create: `docs/adr/0087-quality-checks-ratchet-against-main.md`
- Modify: `docs/adr/README.md`, `docs/codebase/testing.md`, `docs/CODEBASE.md` (the `testing.md` row, if it lists checks), `CODING_STANDARDS.md` ("Enforced by checks, not by review"), `.claude/skills/sdlc/references/verify.md`, `.claude/skills/sdlc/references/pr.md`

- [ ] **Step 1: ADR 0087** "Quality checks run on every change and ratchet against main". Link the design spec and ADR 0085.
  - **Context:** the design's Gap fillers and Accessibility sections; GitHub Free has no secret scanning on a private repo; agents write the commits.
  - **Decision:** each check and where it runs (`npm test`, `ci.sh`, e2e, the `n-1 compatibility` job); ratchet files compared with `origin/main`; the decrypt fixture pinned by hash and never regenerated, a new format adding its own fixture; gitleaks over all history with redaction, as a `ci.sh` step (R3); N-1 only when migrations changed, skipped before the first release (R2); traces of failed e2e runs kept 3 days (R1); the Markdown linter deferred to the Diátaxis move (R4).
  - **Consequences:** about 10 Actions minutes for each PR that changes a migration; web coverage counts only loaded files (R5); the N-1 release path is unverified until `v1.0.0`; a scanner catches only part of WCAG, so the design's quarterly manual pass stays.
  - **Code:** every file Tasks 1 to 7 created.
- [ ] **Step 2: Area file and standards.** `testing.md`: each new check, one sentence per line, replacing "`--trace off`" wherever it appears. `CODING_STANDARDS.md`: add lines for gitleaks, coverage floors, the a11y baseline, the docs path check and the decrypt fixtures.
- [ ] **Step 3: The skill.** `verify.md`: `ci.sh` now includes gitleaks and coverage; a failure there is a failed line, never skipped. `pr.md`: the checks to read are `ci`, `security`, `e2e`, and `n-1 compatibility` when it runs; a skipped `n-1 compatibility` is reported as skipped with its reason.
- [ ] **Step 4: Gate.** `npm test` exits 0 (the docs tests from Task 2 now also check these files).
- [ ] **Step 5: Commit** `docs: record the quality checks (ADR 0086)` with these paths.

---

### Task 9: Full gate and the PR

- [ ] **Step 1:** `bash scripts/ci.sh` → `ci: all checks passed`, with the coverage line. `bash scripts/e2e-ci.sh` → all pass. Report any Docker or e2e line as unverified with its reason if it could not run.
- [ ] **Step 2:** Push; update the draft PR body (shaped by `mattpocock-skills:pr`): the checks added, rulings R1 to R5, "owner reads this diff" for `deploy/compose.release.yaml`, `scripts/e2e-ci.sh` and `.github/workflows/ci.yml`, Rollback: no migration, `Refs #120`, and the unverified N-1 release path.
