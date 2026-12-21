# Nowment SDLC, Plan 2: release engineering Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship Nowment as Semantic Versioning releases cut by release-please, built once into images on GitHub Container Registry, deployed by digest with no build on the server, recorded in a deploy log, with a hotfix route for when `main` holds unreleased changes.

**Architecture:** release-please runs on pushes to `main` and `hotfix/**`, and keeps one release PR per branch. When the owner merges it, the same workflow calls a reusable images workflow, because a tag made with `GITHUB_TOKEN` cannot start another workflow. That workflow first runs the existing CI jobs on the tag, then builds the api and web images once, pushes them to `ghcr.io`, and attaches a `release.env` asset holding the version and the two digests. The server pulls those digests through `deploy/compose.prod.yaml`, which can no longer build. `/sdlc` gains a release stage and a hotfix route, and records each deploy and rollback as a GitHub Deployment through a small tested script.

**Tech Stack:** GitHub Actions (`googleapis/release-please-action` v5, the `docker/*` actions), GitHub Container Registry, Docker Compose 2.24+, Node 22+ ES modules with `node:test`, the `gh` CLI, actionlint.

**Spec:** `docs/superpowers/specs/2026-12-21-nowment-sdlc-design.md`: sections Releases, Incidents (step 2), Measuring the lifecycle (the deploy log only), Merge protection.

## Scope of this plan

Plan 1's "Scope of this plan" defines this plan as release engineering: release-please and `v1.0.0`, build-once images to GitHub Container Registry, the new Deploy and Rollback steps, and the deploy log. The owner added hotfix releases (Incidents step 2), the merge protection that releases need, and one deferred Plan 1 finding: `tiny.md` suggests `docs:` and `style:`, which never release.

**Where this plan lives.** ADR 0082 moved specs into GitHub issues, and Plan 1 said it would be the last plan written under `docs/superpowers/`. This plan is saved here anyway, as `docs/superpowers/plans/2026-12-21-nowment-sdlc-plan-2-release.md`, because the execution skills (subagent-driven-development, executing-plans) read a plan from a file, and `/sdlc`'s large path, which keeps plans in issues, only arrives in Plan 4 (owner's decision, 2026-12-21).

**Not in this plan:**

- Plan 1's pilots (Tasks 7 and 8) have not run yet; the owner chose to start Plan 2 first. This plan changes skill files the pilots will exercise, so the pilots run on the result.
- Plan 1 findings left for later: preflight step 5.4 treats a branch whose PR is already merged as fresh and would reuse it; `sdlc-labels.mjs --apply` fails silently when `gh` is missing; `CODING_STANDARDS.md` standard 1 is narrower than the old "keep context current" rule, and standards 5, 7 and 9 lack a Why or Source line; `testing.md` says the label test "pins colours" but it checks only the hex format; ADR 0082 should say that the dirty-tree (0053) and no-silent-all-clear (0054) rules are kept. (This plan's own script fails loudly when `gh` is missing, and Task 5 tests that.)
- Plan 3: gitleaks and the N-1 compatibility job (which will run the previous release's api image from `ghcr.io`, named by its `release.env`).
- Plan 4: the incident path (it calls the hotfix route built here), the SLO, the DORA report (it reads the deploy log built here), `/sdlc deps`.

## Global Constraints

- Code carries no comments: `scripts/comments.mjs` counts them in `.mjs`, `.js`, shell and YAML (including `.github/workflows/`), and new files are allowed none (ADR 0001).
- Every sentence in `docs/CODEBASE.md` and `docs/codebase/*.md` sits on its own line (`apps/web/test/docs.test.ts`).
- ADRs use the sections Context, Decision, Consequences and Code, one sentence per line, and get a row in `docs/adr/README.md`; the next number is `0084`.
- User-facing text says Nowment; identifiers keep `daybook`. The images are `ghcr.io/bryznb7/daybook-api` and `ghcr.io/bryznb7/daybook-web` (registry names must be lower case).
- Privacy: no task reads `deploy/.env` beyond the one `DAYBOOK_VERSION` line the owner reads in Task 0; never paste `dc config` output (it prints every secret).
- Delegated agents run at Opus high effort at most, never Fable; Sonnet or Haiku for mechanical, read-only work.
- Verification gate: `bash scripts/ci.sh` for any task that touches `.github/`, `deploy/`, `scripts/` or `apps/`; `npm test` for tasks that touch only docs or skill files. A new worktree needs `npm --prefix apps/web ci` first. When `docker info` fails, report the Docker steps as unverified and ask the owner to start Docker Desktop.
- Commit types follow the rule Task 1 writes: `feat`, `fix` and `perf` only for what changes production (the images, `deploy/`, scripts the server runs, migrations); `ci` for workflows and release config, `chore(sdlc)` for skills and their scripts, `docs` and `test` as named. End with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Commit by path: `git add -- <paths>`, then `git commit -m "..." -- <paths>`.
- Pre-approved: pushing this branch and opening its PR. The owner's alone: merging any PR (including release PRs), creating or deleting a repository, changing repository settings, creating tokens, anything on the production server, and deploying.
- GitHub limits, checked 2026-12-21 (re-confirmed by the owner in Task 0):
  - Container registry: GitHub's billing docs say storage and bandwidth are currently free, with at least one month's notice before that changes. Other package types on Free get 500 MB of storage and 1 GB of transfer a month.
  - Actions: 2,000 Linux minutes a month for private repositories on Free. Blog posts say this became a $12 dollar pool on 2026-10-28; GitHub's docs don't confirm it yet.
  - No branch protection or rulesets for a private repository on Free.
  - Events made with `GITHUB_TOKEN` start no workflow runs, so release PRs get no CI and release tags trigger nothing.
  - Pulling a private image needs a personal access token (classic) with `read:packages`.
  - A package pushed with an `org.opencontainers.image.source` label links to the repository and inherits its access.
- `googleapis/release-please-action` is at v5 (v5.0.4); use major tags for every action, as `ci.yml` does. SHA pins would need a version comment to stay reviewable, and comments are not allowed; Dependabot keeps the tags current.
- Images are built for `linux/amd64` only, unless Task 0 says the server is not `x86_64`.

## Review Focus

Inputs and failure modes the spec implies but no happy-path test exercises; each has its test in the named task:

1. **A rebuild for a release that already exists** (re-running the images workflow after a fix, or a dispatch for an old tag) would push new digests under the same version, so a rollback would no longer run the artifact that ran before. The images workflow refuses when the release already has a `release.env` asset, and never uploads with `--clobber` (Task 3).
2. **Merging `main` into a hotfix branch** would let release-please ship `main`'s unreleased features as a PATCH. The merge-back to `main` goes through a separate branch, never by merging `main` into `hotfix/*` (Task 6).
3. **A mistyped deploy record**: `1.2.0` without the `v`, an unknown kind, a malformed time or a time in the future. The script refuses, and records nothing (Task 5).
4. **`gh` missing, signed out or offline**: the script exits non-zero and names the command it could not run, never prints success (Task 5).
5. **No deploy recorded yet**, or the next patch tag already exists. The script refuses to guess a route and `/sdlc` asks the owner for the deployed tag (Task 5).

---

### Task 0 (owner): facts the plan needs

- [ ] **Step 1: Server architecture.** On the server, `uname -m`. Expected: `x86_64`. Anything else: tell the agent; Task 3 changes `platforms` to match before it is written.

- [ ] **Step 2: The commit production runs.** On the server, `grep '^DAYBOOK_VERSION=' ~/daybook/deploy/.env` (only this line). Locally, `git rev-parse <that sha12>` gives the full SHA. Task 2 uses it as `bootstrap-sha`, so `v1.0.0`'s changelog lists what it adds over production. If no `feat:`, `fix:` or `perf:` commit landed after it, release-please opens no release PR (it skips releases with no user-facing changes), and `v1.0.0` waits for the next one.

- [ ] **Step 3: Billing page.** Settings > Billing and licensing: confirm the Actions allowance and that Container registry storage is still listed as free. Tell the agent if either differs from Global Constraints.

---

### Task 1: Commit types decide the release

**Files:**
- Modify: `CODING_STANDARDS.md` (standard 4)
- Modify: `.claude/skills/sdlc/references/tiny.md` (step 4)
- Modify: `.github/dependabot.yml` (a `commit-message` block per ecosystem)
- Modify: `apps/web/test/operations.test.ts` (test "Dependabot and the node image are pinned")

**Interfaces:**
- Produces: the type rule every later commit and `references/release.md` rely on.

- [ ] **Step 1: Write the failing test.** Extend "Dependabot and the node image are pinned":

```ts
const entries = dependabot.split(/\n  - package-ecosystem:/).slice(1);
const prefix = (eco: string) => entries.find((e) => e.startsWith(` "${eco}"`) || e.startsWith(` ${eco}`))?.match(/prefix: "?([a-z]+)"?/)?.[1];
for (const eco of ["docker", "docker-compose", "gomod", "npm"]) assert.equal(prefix(eco), "fix", eco);
assert.equal(prefix("github-actions"), "ci");
assert.match(entries.find((e) => e.includes("npm"))!, /prefix-development: "?build"?/);
for (const e of entries) assert.match(e, /include: "?scope"?/);
```

- [ ] **Step 2: Run it.** `npm --prefix apps/web test` → FAIL on `docker`.

- [ ] **Step 3: Implement.**
  - `dependabot.yml`: each entry gets `commit-message` with `prefix: "fix"` (docker, docker-compose, gomod, npm: they change what production runs) or `"ci"` (github-actions), `include: "scope"`, and for npm `prefix-development: "build"`. Dependabot then writes `fix(deps): bump ...`, so a security update releases.
  - `CODING_STANDARDS.md` standard 4 becomes **"The commit type decides the release."** Rule: release-please ships only `feat` (MINOR), `fix` and `perf` (PATCH), and a breaking change (MAJOR). A change to what runs in production uses one of them: the api and web images (including wording or a colour people see, which is `fix:`), `deploy/`, scripts the server runs, migrations. `docs`, `test`, `chore`, `refactor`, `build`, `ci`, `style` and `revert` never release; a revert that changes behaviour is a `fix:`. A change that breaks the public API (the HTTP API with the web contract number, the backup format, the encrypted data format) is `feat!:` or `fix!:`. Why: release-please derives the version and the changelog from these types alone. Source: the SDLC design, Releases; ADR 0084.
  - `tiny.md` step 4: `fix:` for anything visible in the app; `docs:` only when the change touches docs alone; no `style:`.

- [ ] **Step 4: Verify.** `grep -rn "style:" .claude/skills/sdlc` prints nothing; `bash scripts/ci.sh` passes.

- [ ] **Step 5: Commit** as two commits: `ci: give Dependabot commits Conventional Commits types` (dependabot.yml, operations.test.ts) and `docs: state which commit types release` (CODING_STANDARDS.md, tiny.md).

---

### Task 2: release-please on `main` and hotfix branches

**Files:**
- Create: `release-please-config.json`, `.release-please-manifest.json`
- Create: `.github/workflows/release.yml`
- Create: `test/release.test.js`
- Modify: `package.json` (`scripts.test`: add `test/release.test.js` after `test/skills.test.js`)
- Modify: `scripts/ci.sh` (an actionlint step after the Docker check)

**Interfaces:**
- Consumes: the full `bootstrap-sha` from Task 0.
- Produces: workflow `Release` with job `release-please` whose outputs are `release_created` and `tag_name` (the action's root-package outputs); tags `vX.Y.Z`; the release PR touches only `CHANGELOG.md`, `.release-please-manifest.json` and `version.txt` (the `simple` strategy's version file).

- [ ] **Step 1: Write the failing tests** in `test/release.test.js` (string and JSON checks, like `operations.test.ts`; actionlint covers syntax):

```js
test('release-please makes v-tags from 1.0.0 with the four changelog headings in order', () => {
  const c = json('release-please-config.json');
  assert.match(c['bootstrap-sha'], /^[0-9a-f]{40}$/);
  assert.equal(c['include-component-in-tag'], false);
  assert.equal(c['include-v-in-tag'], true);
  const p = c.packages['.'];
  assert.equal(p['release-type'], 'simple');
  assert.equal(p['initial-version'], '1.0.0');
  assert.equal(p['changelog-path'], 'CHANGELOG.md');
  const shown = p['changelog-sections'].filter((s) => !s.hidden);
  assert.deepEqual(shown.map((s) => [s.type, s.section]), [['feat', 'Features'], ['fix', 'Bug Fixes'], ['perf', 'Performance']]);
  assert.deepEqual(p['changelog-sections'].filter((s) => s.hidden).map((s) => s.type).sort(), ['build', 'chore', 'ci', 'docs', 'refactor', 'revert', 'style', 'test']);
});
test('the manifest is empty before v1.0.0 or holds one version', () => {
  const m = json('.release-please-manifest.json');
  assert.ok(Object.keys(m).length === 0 || /^\d+\.\d+\.\d+$/.test(m['.']));
});
test('release.yml releases from main and hotfix branches against the branch it ran on', () => {
  const w = text('.github/workflows/release.yml');
  assert.match(w, /branches:\s*\[\s*main,\s*"hotfix\/\*\*"\s*\]/);
  assert.match(w, /googleapis\/release-please-action@v5/);
  assert.match(w, /target-branch: \$\{\{ github\.ref_name \}\}/);
  assert.match(w, /cancel-in-progress: false/);
});
```

- [ ] **Step 2: Run them.** `node --test test/release.test.js` → FAIL, files missing.

- [ ] **Step 3: Implement.**
  - Config as the test pins. The breaking-changes heading is release-please's fixed `⚠ BREAKING CHANGES`, always first, so the order is Breaking Changes, Features, Bug Fixes, Performance. The manifest is `{}`.
  - `release.yml`: `name: Release`; on push to `main` and `"hotfix/**"`; top-level `permissions: {}`; `concurrency: { group: release-${{ github.ref }}, cancel-in-progress: false }`.
  - Its one job, `release-please`, has `permissions: contents: write, pull-requests: write, issues: write` and outputs `release_created` and `tag_name` from the step. It runs `googleapis/release-please-action@v5` with `target-branch: ${{ github.ref_name }}`; the config and manifest paths are the defaults.
  - Do not create `CHANGELOG.md`: release-please writes it in the first release PR.
  - `scripts/ci.sh`: after the Docker check, `step "workflow lint (actionlint)"` runs `MSYS_NO_PATHCONV=1 docker run --rm -v "<repo>:/repo" -w /repo rhysd/actionlint:<current exact version>`, with the repo path computed as the sqlc step does. Fix what it reports in `ci.yml` too.

- [ ] **Step 4: Verify.** `node --test test/release.test.js` → PASS; `bash scripts/ci.sh` passes, including the actionlint step.

- [ ] **Step 5: Commit.** `ci: cut releases with release-please from main and hotfix branches` with the five paths.

---

### Task 3: Build once, on each release tag

**Files:**
- Create: `.github/workflows/images.yml`
- Modify: `.github/workflows/ci.yml` (callable, and checks out a given ref)
- Modify: `.github/workflows/release.yml` (job `images`)
- Modify: `test/release.test.js`

**Interfaces:**
- Consumes: `needs.release-please.outputs.release_created` and `tag_name` (Task 2).
- Produces:
  - Workflow `Images`, triggered by `workflow_call` and `workflow_dispatch`, with input `tag` (string, required).
  - Images `ghcr.io/bryznb7/daybook-{api,web}`, each tagged `<tag>` and `<sha12>` (the first 12 characters of the tag's commit), with labels `org.opencontainers.image.source=https://github.com/bryznb7/Journal`, `org.opencontainers.image.version=<tag>` and `org.opencontainers.image.revision=<full sha>`.
  - A release asset `release.env` of exactly three lines, which Task 4 and the README consume:

```
DAYBOOK_VERSION=<sha12>
DAYBOOK_API_DIGEST=sha256:<64 hex>
DAYBOOK_WEB_DIGEST=sha256:<64 hex>
```

- [ ] **Step 1: Write the failing tests** in `test/release.test.js`:

```js
test('a new release calls the images workflow with its tag', () => {
  const w = text('.github/workflows/release.yml');
  assert.match(w, /if: needs\.release-please\.outputs\.release_created == 'true'/);
  assert.match(w, /uses: \.\/\.github\/workflows\/images\.yml/);
  assert.match(w, /tag: \$\{\{ needs\.release-please\.outputs\.tag_name \}\}/);
});
test('images run the CI jobs on the tag before building, and build once', () => {
  const w = text('.github/workflows/images.yml');
  assert.match(w, /uses: \.\/\.github\/workflows\/ci\.yml/);
  assert.match(w, /needs: checks/);
  for (const app of ['api', 'web']) assert.ok(w.includes(`ghcr.io/bryznb7/daybook-${app}`), app);
  assert.match(w, /platforms: linux\/amd64/);
  for (const k of ['DAYBOOK_VERSION=', 'DAYBOOK_API_DIGEST=', 'DAYBOOK_WEB_DIGEST=']) assert.ok(w.includes(k), k);
  assert.ok(w.includes('org.opencontainers.image.source=https://github.com/bryznb7/Journal'));
});
test('images refuse to rebuild a release that already has its artifacts', () => {
  const w = text('.github/workflows/images.yml');
  assert.match(w, /release\.env/);
  assert.match(w, /gh release view/);
  assert.ok(!w.includes('--clobber'));
});
test('ci.yml can be called for a tag and never cancels a caller', () => {
  const w = text('.github/workflows/ci.yml');
  assert.match(w, /workflow_call:/);
  assert.match(w, /ref: \$\{\{ inputs\.ref \}\}/);
  assert.match(w, /group: ci-\$\{\{ github\.workflow \}\}-/);
});
```

- [ ] **Step 2: Run them.** `node --test test/release.test.js` → the four new tests FAIL.

- [ ] **Step 3: Implement.**
  - `ci.yml`:
    - Add `workflow_call` with input `ref` (string, default `""`), and `ref: ${{ inputs.ref }}` on every `actions/checkout` (empty means the event's own ref).
    - Change the concurrency group to `ci-${{ github.workflow }}-${{ inputs.ref || github.ref }}`. Inside a called workflow, `github.workflow` is the caller's name, so the release's checks never cancel, or get cancelled by, the push-to-`main` CI run of the same commit.
  - `images.yml`:
    - `name: Images`; top-level `permissions: {}`.
    - Job `checks` uses `./.github/workflows/ci.yml` with `ref: ${{ inputs.tag }}` and `permissions: contents: read`.
    - Job `build` has `needs: checks` and `permissions: contents: write, packages: write`.
  - Steps of `build`, in order, with every input passed through `env:` and never inline in `run:`:
    1. Check out the tag.
    2. Check the tag matches `^v[0-9]+\.[0-9]+\.[0-9]+$`.
    3. Fail when `gh release view "$TAG" --json assets` lists `release.env`.
    4. Compute `SHA12` with `git rev-parse HEAD | cut -c1-12`.
    5. `docker/login-action` to `ghcr.io` with `github.actor` and `secrets.GITHUB_TOKEN`; then `docker/setup-buildx-action`.
    6. Two `docker/build-push-action` steps, with contexts `apps/api` and `apps/web`, `push: true`, `platforms: linux/amd64`, the tags and labels from Interfaces, and `cache-from`/`cache-to` `type=gha` scoped per app.
    7. Write `release.env` from the two steps' `digest` outputs, upload it with `gh release upload "$TAG" release.env`, and append it to `$GITHUB_STEP_SUMMARY`.
  - `release.yml`: job `images` with `needs: release-please`, the `if:` and `uses:` from the test, `with: tag:`, and `permissions: contents: write, packages: write`. The call exists because the release-please tag cannot trigger a workflow, and `workflow_dispatch` on `images.yml` lets the owner build a tag whose run failed before any upload.

- [ ] **Step 4: Verify.** `node --test test/release.test.js` → PASS; `bash scripts/ci.sh` passes (actionlint reads the reusable-workflow inputs and permissions).

- [ ] **Step 5: Commit.** `ci: build the release images once and attach their digests to the release` with the four paths.

---

### Task 4: Deploy the release artifact by digest

**Files:**
- Modify: `deploy/compose.prod.yaml`, `deploy/compose.load.yaml`, `deploy/.env.example`
- Modify: `apps/web/test/operations.test.ts` (test "AC-8 ...", and a new test)
- Modify: `scripts/ci.sh` (a production overlay step)
- Modify: `README.md` (Production server sections listed in Step 5)
- Modify: `docs/codebase/operations.md` ("Production overlay and settings", the Dependabot lines), `docs/codebase/testing.md` ("Local gate and CI", "Deployment and script checks")

**Interfaces:**
- Consumes: the image names and the three `release.env` keys (Task 3).
- Produces: `image: ghcr.io/bryznb7/daybook-api:${DAYBOOK_VERSION:?...}@${DAYBOOK_API_DIGEST:?...}` (and `web`), `build: !reset null`, `pull_policy: missing`. Compose resolves `name:tag@digest` by the digest; the tag keeps the commit visible in `docker ps`.

- [ ] **Step 1: Write the failing tests** in `operations.test.ts`:

```ts
test("production runs the release images by digest and cannot build", () => {
  for (const file of ["deploy/compose.prod.yaml", "deploy/compose.load.yaml"]) {
    const f = root(file);
    for (const app of ["api", "web"]) {
      const b = block(f, app);
      assert.ok(b.includes(`ghcr.io/bryznb7/daybook-${app}:\${DAYBOOK_VERSION:?`), `${file} ${app}`);
      assert.ok(b.includes(`@\${DAYBOOK_${app.toUpperCase()}_DIGEST:?`), `${file} ${app}`);
      assert.match(b, /build: !reset null/);
      assert.match(b, /pull_policy: missing/);
    }
  }
  const images = root(".github/workflows/images.yml");
  for (const app of ["api", "web"]) assert.ok(images.includes(`ghcr.io/bryznb7/daybook-${app}`));
  const example = root("deploy/.env.example");
  for (const k of ["DAYBOOK_API_DIGEST=", "DAYBOOK_WEB_DIGEST="]) assert.ok(example.includes(k), k);
});
```

Update "AC-8": drop the `daybook-api:${DAYBOOK_VERSION:?` and `pull_policy: never` assertions and keep the ports assertions. Change its no-build regex to `^\s*build:(?! !reset null)`, because the load overlay now carries `build: !reset null`.

- [ ] **Step 2: Run it.** `npm --prefix apps/web test` → FAIL on `compose.prod.yaml`.

- [ ] **Step 3: Implement the Compose changes** as Interfaces says, in both overlays. Update the `:?` messages: `set it from the release's release.env in deploy/.env`, and `~/daybook-load.env` for the load overlay. Add empty `DAYBOOK_API_DIGEST=` and `DAYBOOK_WEB_DIGEST=` beside `DAYBOOK_VERSION=` in `.env.example`.

- [ ] **Step 4: Add the overlay check to `scripts/ci.sh`**, after actionlint: `step "production overlay"`.
  - Write a temporary env file holding `POSTGRES_PASSWORD=x`, `DAYBOOK_ORIGIN=https://nowment.example.test`, `DAYBOOK_SIGNUP_ALLOWLIST=open`, `DAYBOOK_VERSION=0123456789ab`, `DAYBOOK_API_DIGEST=sha256:` plus 64 `a`, and `DAYBOOK_WEB_DIGEST=sha256:` plus 64 `b`.
  - Run `docker compose --env-file <it> -f deploy/compose.yaml -f deploy/compose.prod.yaml config --images`. It must print exactly the api and web `ghcr.io/...:0123456789ab@sha256:...` lines beside the third-party images.
  - Run `config -q` with `DAYBOOK_API_DIGEST=` empty. It must fail.
  - Remove the file in an EXIT trap. `--env-file` keeps the owner's real `deploy/.env` out of it, and `--images` and `-q` print no secrets.

- [ ] **Step 5: Rewrite the README.** These are the decisions; the wording is the implementer's, in the README's existing style.
  - **Deploy:**
    1. Unchanged (backup).
    2. Unchanged (expand-then-contract).
    3. `git fetch --tags && git checkout vX.Y.Z`. The server still needs the tag's checkout for `deploy/`, the Caddyfile and the migrations, which must match the images.
    4. Replace the three lines in `deploy/.env` with those of the release's `release.env` asset (Releases page). Check `test "$(git rev-parse HEAD | cut -c1-12)" = "$(grep '^DAYBOOK_VERSION=' deploy/.env | cut -d= -f2)"`, so the checkout and the images are the same release.
    5. The migration-size check, unchanged. Then `dc pull api web` while the old containers keep serving. Non-additive: `dc stop api web`, then `dc up -d`. Additive: `dc up -d`. The proxy and `db` notes are unchanged.
    6. and 7. Unchanged.
    8. Becomes "tell `/sdlc` the deploy is done, with the tag and the time, so it records the deploy and runs `ops-check`".
  - **Rollback:** the previous version is the release before the deployed one. Each case swaps "`git checkout <prev>`, set `DAYBOOK_VERSION=<prev>`" for "check out the previous tag and put its release's `release.env` lines in `deploy/.env`". Every `dc up -d --no-build` stays. Drop "keep the last three tags": any release's digest can be pulled again. Add "then tell `/sdlc` the rollback is done, with the tag and the time".
  - **Every other line this makes untrue:**
    - O2: drop "because the images are built on the box".
    - O3: replace `Set DAYBOOK_VERSION=$(git rev-parse ...)` with the release lines. Add registry access: a classic token with only `read:packages`, then `docker login ghcr.io -u <user> --password-stdin`. Docker keeps the token in `~/.docker/config.json`; `chmod 600` it and keep a copy in the password manager.
    - Launch step 5, Data migration step 7 and Restore production step 7: `dc up -d --build` becomes `dc up -d`.
    - Restore production step 3: check out the release tag whose migrations match the dump, and put in that release's lines.
    - AC-13 images line: expects the two `ghcr.io` references with the release's sha12 and digests.
    - AC-22: roll back to the previous release and forward again.
    - Operations: in **Disk alert**, `docker builder prune -f` and the three-tags line become `docker image prune -a -f`; a rollback pulls again. In **Monthly** step 5, drop "`dc build --pull` also picks up base-image fixes" and say instead that base-image fixes arrive as Dependabot PRs and ship with the next release. In **Load test**, `~/daybook-load.env` gets the deployed release's three lines.
    - Rotation: a **Registry token** entry: create a new classic `read:packages` token, `docker login ghcr.io` again, then revoke the old one.
  - **Area files:** update `operations.md` (the overlay runs `ghcr.io` images by digest and cannot build) and `testing.md` (the two new `ci.sh` steps, and the release and images workflows), one sentence per line.

- [ ] **Step 6: Verify.** `npm --prefix apps/web test` → PASS; `bash scripts/ci.sh` passes, including "production overlay". `grep -n "dc up -d --build\|dc build\|builder prune" README.md` prints nothing.

- [ ] **Step 7: Commit.** `feat(deploy): run the release images from the registry by digest` (compose files, `.env.example`, `operations.test.ts`, `ci.sh`), then `docs: deploy and roll back by release digest` (README, `operations.md`, `testing.md`).

---

### Task 5: The deploy log and the release route, as code

**Files:**
- Create: `scripts/sdlc-release.mjs`
- Create: `test/sdlc-release.test.js`
- Modify: `package.json` (`scripts.test`: add `test/sdlc-release.test.js` after `test/release.test.js`)

**Interfaces:**
- Produces:
  - `export function releasable(message: string): boolean`: true for a full commit message whose subject is `feat`, `fix` or `perf` (any scope), any type with `!`, or a message with a `BREAKING CHANGE:` or `BREAKING-CHANGE:` footer line.
  - `export function nextPatch(tag: string): string`: `v1.4.0` → `v1.4.1`; throws on anything but `vX.Y.Z`.
  - `export function route(deployed: string, messages: string[], tags: string[]): string`: `'main'` when no message is releasable, else `hotfix/<nextPatch(deployed)>`; throws when that next patch is already in `tags`.
  - `export function deploymentInput({ tag, kind, at, now = new Date() }): object`: returns `{ ref: tag, environment: 'production', production_environment: true, auto_merge: false, required_contexts: [], description: \`${kind} ${tag}\`, payload: { kind, deployed_at: at } }`. It throws when `tag` is not `vX.Y.Z`, when `kind` is not `deploy` or `rollback`, and when `at` is not UTC ISO-8601 (`YYYY-MM-DDTHH:MM[:SS]Z`) or is more than 5 minutes after `now`. `auto_merge: false` stops GitHub merging the default branch into the ref, and `required_contexts: []` skips the commit-status check.
  - `export function deployedTag(records: Array<{ ref: string, state: string }>): string | null`: takes the newest first and returns the first `success`.
  - CLI (`gh api` with the `{owner}/{repo}` placeholders, JSON bodies on stdin with `--input -`):
    - `record <deploy|rollback> <vX.Y.Z> [--at <time>]`: POST `repos/{owner}/{repo}/deployments`, then a `success` status on it. Prints `recorded <kind> <tag> at <at> (deployment <id>)`. `at` defaults to now.
    - `deployed`: prints the tag, or exits 1 with `no deploy recorded yet: ask the owner which tag production runs`.
    - `route`: runs `git fetch origin main --tags`, reads `git log --no-merges --format=%B%x00 <deployed>..origin/main` and `git tag --list 'v*'`, and prints the route.
  - Every `gh` or `git` call goes through one runner. When the spawn errors (`ENOENT`) or exits non-zero, it prints the command and its stderr and exits 1.

- [ ] **Step 1: Write the failing tests:**

```js
test('releasable follows the bump table', () => {
  for (const m of ['feat: a', 'fix(web): b', 'perf: c', 'refactor!: d', 'chore: e\n\nBREAKING CHANGE: f']) assert.ok(releasable(m), m);
  for (const m of ['docs: a', 'test: b', 'chore(sdlc): c', 'refactor: d', 'build: e', 'ci: f', 'style: g', 'revert: h', 'Merge pull request #1']) assert.ok(!releasable(m), m);
});
test('route goes to main unless main holds releasable work', () => {
  assert.equal(route('v1.4.0', ['docs: a', 'ci: b'], ['v1.4.0']), 'main');
  assert.equal(route('v1.4.0', ['feat: a'], ['v1.4.0']), 'hotfix/v1.4.1');
  assert.throws(() => route('v1.4.0', ['feat: a'], ['v1.4.0', 'v1.4.1']), /v1\.4\.1 already exists/);
});
test('nextPatch and deployedTag', () => {
  assert.equal(nextPatch('v1.9.9'), 'v1.9.10');
  assert.throws(() => nextPatch('1.4.0'));
  assert.equal(deployedTag([{ ref: 'v1.5.0', state: 'failure' }, { ref: 'v1.4.0', state: 'success' }]), 'v1.4.0');
  assert.equal(deployedTag([]), null);
});
test('a deploy record carries the tag, the kind and the time, and refuses bad input', () => {
  const now = new Date('2026-12-21T10:00:00Z');
  assert.deepEqual(deploymentInput({ tag: 'v1.0.0', kind: 'rollback', at: '2026-12-21T09:58Z', now }).payload, { kind: 'rollback', deployed_at: '2026-12-21T09:58Z' });
  for (const bad of [{ tag: '1.0.0' }, { kind: 'release' }, { at: '2026-12-21 09:58' }, { at: '2026-12-21T11:00Z' }])
    assert.throws(() => deploymentInput({ tag: 'v1.0.0', kind: 'deploy', at: '2026-12-21T09:58Z', now, ...bad }));
});
test('the CLI fails loudly when gh is missing', () => {
  const r = spawnSync(process.execPath, ['scripts/sdlc-release.mjs', 'deployed'], { env: { PATH: mkdtempSync(path.join(tmpdir(), 'nogh-')) }, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /gh/);
});
```

- [ ] **Step 2: Run them.** `node --test test/sdlc-release.test.js` → FAIL, module missing.

- [ ] **Step 3: Implement** `scripts/sdlc-release.mjs` per Interfaces. The CLI runs only as the entry point, compared the way `scripts/sdlc-labels.mjs` does. No comments.

- [ ] **Step 4: Verify.** `node --test test/sdlc-release.test.js` → PASS; `bash scripts/ci.sh` passes.

- [ ] **Step 5: Commit.** `chore(sdlc): record deploys and pick the release route with a tested script` with the three paths.

---

### Task 6: The release stage and the hotfix route in /sdlc

**Files:**
- Create: `.claude/skills/sdlc/references/release.md`, `.claude/skills/sdlc/references/hotfix.md`
- Modify: `.claude/skills/sdlc/SKILL.md`, `references/preflight.md`, `references/bug.md`, `references/pr.md`
- Modify: `test/skills.test.js`
- Modify: `docs/codebase/workflows.md`, `docs/CODEBASE.md` (the `workflows.md` row)

**Interfaces:**
- Consumes: `node scripts/sdlc-release.mjs record|deployed|route` (Task 5); the `Release` and `Images` workflows and `release.env` (Tasks 2 and 3); the type rule (Task 1).

Invoke `mattpocock-skills:writing-for-agents` before writing. Every decision below must appear; wording is the implementer's.

- [ ] **Step 1: Write the failing test** in `test/skills.test.js`:

```js
test('the hotfix route merges back through its own branch and releases through release-please', () => {
  const h = readFileSync(path.join(SKILLS, 'sdlc', 'references', 'hotfix.md'), 'utf8');
  assert.match(h, /scripts\/sdlc-release\.mjs route/);
  assert.match(h, /never merge `main` into the hotfix branch/i);
  assert.match(h, /--base hotfix\/v/);
  const r = readFileSync(path.join(SKILLS, 'sdlc', 'references', 'release.md'), 'utf8');
  assert.match(r, /scripts\/sdlc-release\.mjs record/);
});
```

Run `node --test test/skills.test.js` → FAIL (files missing).

- [ ] **Step 2: `release.md`**, run by `/sdlc release` and by `/sdlc #<n>` at `stage:release`:
  1. **Release PR ready check.** Find it with `gh pr list --label "autorelease: pending"`. Release PRs get no CI, because `GITHUB_TOKEN` starts no workflows. They are ready when all of these hold:
     - The diff touches only `CHANGELOG.md`, `.release-please-manifest.json` and `version.txt`.
     - The latest `CI` run on the base branch's head commit passed (`gh run list --workflow CI --branch <base> --limit 1 --json headSha,conclusion`).
     - The proposed version matches the bump table for the commits it lists.
     - No listed commit changes the public API without `!`: diffs touching `minWebContract`, `API_CONTRACT`, `lib/backup.ts` or `lib/crypto.ts`, `lib/vault.ts` and the encryption labels are read for it.
     - The Play follow-ups from the design's Google Play bullet are named.

     Report ready, or name what fails. **Gate: the owner merges the release PR.**
  2. **Images.** Watch the `Release` run (`gh run watch`). Report its `checks` and `build` results by name, then the three `release.env` lines from `gh release view <tag>`. A failed run means no release reaches the server. Fix on a branch and PR, then the owner reruns it with `gh workflow run images.yml -f tag=<tag>`, which works only while no `release.env` was uploaded.
  3. **Gate: the owner deploys** by the README Deploy steps. When the owner asks for a guided script, use `mattpocock-skills:wizard`.
  4. **Record.** Once the owner confirms, ask for the deploy time if it was not now, then `node scripts/sdlc-release.mjs record deploy <tag> --at <time>`. Run `node scripts/ops-check.mjs https://<host>` with the host the owner gives, and report it. Then, for each open `stage:release` issue whose PR's merge commit is an ancestor of the tag (`git merge-base --is-ancestor`), set `stage:done` and close it.
  5. **Rollback.** When the owner confirms one, record it with `record rollback <previous tag>`. The previous tag is the newest release before the deployed one.

- [ ] **Step 3: `hotfix.md`**, used when the owner wants a fix to reach production at once (from the bug path now, from the incident path in Plan 4):
  1. `node scripts/sdlc-release.mjs route`.
     - `main`: the fix follows the normal path to `main` and ships through the next release PR.
     - `hotfix/vX.Y.Z`: create that branch from the deployed tag, or reuse it if it exists on `origin`, and push it.
     - An error (no deploy recorded, or the tag exists): stop and ask the owner.
  2. Build the fix on `bryznb7/<issue>-<slug>` from the hotfix branch. Its PR uses `--base hotfix/vX.Y.Z`. The owner merges it.
  3. release-please opens a release PR against the hotfix branch. Release it with `release.md`.
  4. **Merge back**: create `bryznb7/merge-back-vX.Y.Z` from the hotfix branch, merge `origin/main` into it, and resolve any conflict:
     - the manifest keeps the higher version;
     - `CHANGELOG.md` keeps every version's section, newest first.

     Then verify and open a PR to `main`. Never merge `main` into the hotfix branch: release-please would release `main`'s unreleased work from it as a PATCH. After the owner merges, propose deleting the hotfix branch; deleting it is the owner's call.

- [ ] **Step 4: Edit the existing files.**
  - `SKILL.md`:
    - Add the argument `release` (runs `references/release.md`).
    - The `stage:release` resume row points to `release.md`.
    - Link `hotfix.md` (the skills test needs every reference linked).
    - Add to the gates list: merging a release PR, and confirming a deploy or rollback before it is recorded.
  - `preflight.md`: add a row, Release: `wizard`.
  - `bug.md`: before branching, when the bug is live in production, ask whether the fix must ship before `main`'s unreleased changes; if yes, `hotfix.md` decides the base branch.
  - `pr.md`: the base is `main`, or the hotfix branch on the hotfix route.
  - `workflows.md`: describe the release stage, the hotfix route and `scripts/sdlc-release.mjs`. In `CODEBASE.md`, the `workflows.md` row names the script.

- [ ] **Step 5: Verify.** `node --test test/skills.test.js` → PASS; `npm test` exits 0.

- [ ] **Step 6: Commit.** `chore(sdlc): add the release stage and the hotfix route` with the skill folder, `test/skills.test.js`, `workflows.md` and `CODEBASE.md`.

---

### Task 7: ADR 0084, the full gate and the PR

**Files:**
- Create: `docs/adr/0084-releases-are-semver-images-deployed-by-digest.md`
- Modify: `docs/adr/README.md` (row, Area `Operations`)

- [ ] **Step 1: Write ADR 0084** "Releases are SemVer tags from release-please, deployed as registry images by digest". Link the design spec.
  - **Context:**
    - Deploys built images on the server from a checked-out sha.
    - No version names a release.
    - GitHub Free gives no branch protection.
    - `GITHUB_TOKEN` events start no workflows.
  - **Decision:**
    - The bump table and the public API.
    - release-please on `main` and `hotfix/**`, with `bootstrap-sha` at the commit production ran.
    - The images job is called from the release workflow, after `ci.yml`'s jobs pass on the tag.
    - Digests are recorded once in `release.env`, and a rebuild is refused.
    - `compose.prod.yaml` cannot build.
    - Hotfix branches are cut from the deployed tag and merged back through their own branch.
    - Deploys and rollbacks are recorded as GitHub Deployments.
    - Release PRs are judged by their diff and the base branch's CI, because they get no checks.
    - `semantic-release` was rejected, because it skips the owner's gate.
  - **Consequences:**
    - Each release runs CI twice on its commit (the push to `main`, then the images job), costing Actions minutes.
    - Container registry storage is free today. If GitHub starts billing it, prune old versions with `actions/delete-package-versions`.
    - A hotfix's fix can appear again in `main`'s next changelog.
    - The server needs a `read:packages` token.
    - Builds are not reproducible, which is why digests are recorded rather than rebuilt.
  - **Code:** `release-please-config.json`, `.release-please-manifest.json`, `.github/workflows/release.yml`, `images.yml`, `ci.yml`, `deploy/compose.prod.yaml`, `scripts/sdlc-release.mjs`, and `.claude/skills/sdlc/references/release.md` and `hotfix.md`.

- [ ] **Step 2: Full gate.** `bash scripts/ci.sh` → `ci: all checks passed`. Report any Docker step as unverified if Docker is down.

- [ ] **Step 3: Commit.** `docs: record how Nowment releases and deploys (ADR 0084)`.

- [ ] **Step 4: Push and open the PR** (pre-approved): `git push -u origin HEAD`, then `gh pr create --base main` with a body shaped by `mattpocock-skills:pr`, including:
  - "Owner reads this diff" with the `deploy/` and `.github/workflows/` files;
  - Rollback: no migration;
  - the owner steps of Tasks 8 and 9.

  Read `gh pr checks` until every check has passed, and report each by name.

---

### Task 8 (owner and agent): rehearse release-please in a scratch repository

The bump table, the empty-release skip, the hotfix route and the deploy log depend on GitHub's behaviour, which no local test can show. With the owner's yes, rehearse them in a private scratch repository, so `bryznb7/Journal` gets no test tags.

- [ ] **Step 1: Owner's yes** to create the private repo `bryznb7/nowment-release-rehearsal` and to turn on "Allow GitHub Actions to create and approve pull requests" there. Also ask whether the agent may merge PRs **in that repo only**; otherwise the owner merges each one.

- [ ] **Step 2: Seed it.**
  - Copy `release-please-config.json` (with `bootstrap-sha` set to the scratch repo's first commit), the empty manifest and `release.yml`.
  - Add a stub `images.yml` whose one job echoes `inputs.tag`, so the call chain and output names are tested without building.
  - Push to `main` as `chore: seed`.

- [ ] **Step 3: Run the script, checking each expectation after the `Release` run finishes.**

| Push to `main` | Expected |
|---|---|
| `docs: a` | no release PR |
| `fix: b`, `perf: c`, `feat: d` | one release PR for `1.0.0`. Its changelog has Features, Bug Fixes, Performance, in that order. Its diff touches only `CHANGELOG.md`, the manifest and `version.txt` |
| merge it | tag `v1.0.0`, a GitHub Release, and the stub `images` job printing `v1.0.0` |
| `docs:`, `test:`, `chore:`, `refactor:`, `build:`, `ci:` one each | no release PR |
| `perf: e`; merge | `v1.0.1` |
| `node <Journal>/scripts/sdlc-release.mjs record deploy v1.0.1`, run from the scratch clone | a Deployment for `v1.0.1` with a `success` status. If GitHub Free refuses the `production` environment on a private repo, stop: Task 5 needs a change |
| `feat: f` (leave its release PR open) | release PR `1.1.0`; `route` prints `hotfix/v1.0.2` |
| branch `hotfix/v1.0.2` from `v1.0.1`; PR `fix: g` into it; merge | a release PR against `hotfix/v1.0.2` for `1.0.2`, listing only `g`. Merge it: tag `v1.0.2` |
| merge back through `bryznb7/merge-back-v1.0.2`; merge | `main`'s release PR proposes `1.1.0`, and the manifest holds no lower version than `1.0.2`. Note whether `g` repeats |
| every hotfix release PR, here and in any repeat | it proposes exactly its branch's version (`1.0.2` for `hotfix/v1.0.2`) |
| branch `bryznb7/late` from `main`, commit `feat: i` on it; merge `main`'s open release PR; then merge `bryznb7/late` into `main` by a PR with **Create a merge commit** | the next release PR lists `i` under Features and proposes `1.2.0`, the next MINOR. Record what actually happens, including the version and whether `i` is missing or repeated. This row does not decide how normal PRs are merged |
| `fix!: h` | the release PR proposes `2.0.0`, with `⚠ BREAKING CHANGES` first |

- [ ] **Step 4: Fix and report.** A wrong result is fixed in this branch's config, workflow or script, with its test, then the run is repeated. Report every row as passed or failed, with links. The owner deletes the scratch repo afterwards.

---

### Task 9 (owner and agent): the first release, `v1.0.0`

- [ ] **Step 1: Owner** turns on "Allow GitHub Actions to create and approve pull requests" for `bryznb7/Journal` (Settings > Actions > General), then merges this plan's PR once `/sdlc` reports every check passed.

- [ ] **Step 2: Agent** runs `/sdlc release`'s ready check on the `1.0.0` release PR. If there is none, it reports that no user-facing commit followed `bootstrap-sha`, and `v1.0.0` waits for the next `feat:` or `fix:`. **Owner** merges the release PR.

- [ ] **Step 3: Agent** watches the `Release` run. It reports:
  - `checks` and `build` passed;
  - both packages appear under the repository's Packages, private and linked to `bryznb7/Journal`;
  - `release.env` is attached;
  - the run's billed minutes, for the ADR's cost line.

- [ ] **Step 4: Owner, on the server.**
  1. Create the classic `read:packages` token and run `docker login ghcr.io`.
  2. Before production, pull and start the release in the throwaway load project, so the first pull of a `name:tag@digest` image happens off the live stack. Write `~/daybook-load.env` with the three lines of `v1.0.0`'s `release.env` and Cloudflare's test key pair, as the README Load test says. The live checkout still holds the old `deploy/`, so run from a separate checkout of the tag, which leaves the live stack's files alone:

     ```sh
     git -C ~/daybook fetch --tags && git -C ~/daybook worktree add ~/daybook-v1.0.0 v1.0.0 && cd ~/daybook-v1.0.0
     docker compose -p daybook-1d-load -f deploy/compose.yaml -f deploy/compose.load.yaml --env-file ~/daybook-load.env up -d --no-build
     docker compose -p daybook-1d-load -f deploy/compose.yaml -f deploy/compose.load.yaml --env-file ~/daybook-load.env ps
     docker compose -p daybook-1d-load -f deploy/compose.yaml -f deploy/compose.load.yaml --env-file ~/daybook-load.env down -v
     cd ~/daybook && git worktree remove ~/daybook-v1.0.0
     ```

     Go on only when both images pulled by digest and `ps` shows `api` and `web` running; otherwise stop and report, and production is not touched.
  3. Deploy `v1.0.0` by the new README Deploy steps.
  4. Check AC-13's images line, then `curl -fsS https://<host>/api/health`.

- [ ] **Step 5: Agent**, once the owner confirms the deploy and its time:
  1. `node scripts/sdlc-release.mjs record deploy v1.0.0 --at <time>`;
  2. `node scripts/sdlc-release.mjs deployed` prints `v1.0.0`;
  3. `node scripts/ops-check.mjs https://<host>` reports no problems.

  Then hand over: Plan 2 is done, with the rehearsal results, the release's minutes, and Plan 1's pilots next.
