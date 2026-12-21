# Nowment SDLC: design

Date: 2026-12-21
Status: draft, awaiting the owner's approval

## Intent

Nowment gets a new software development lifecycle, designed from scratch rather than inherited from the current `AGENTS.md` workflow, and built on Matt Pocock's skills (`mattpocock-skills` plugin, 1.3.1 at the time of writing).
One command, `/sdlc`, takes any change through that lifecycle at a depth that fits its size, and stops for the owner wherever a professional team would want a human decision.

Why: the owner wants to keep maintaining Nowment now, and once the lifecycle is in place, use it to improve the whole codebase. The `daybook-*` Workflow scripts were removed on 2026-12-21; this replaces them with something lighter.

What "improved" means, in the owner's words: cleaner architecture, fewer bugs, better tests, docs that match the code, all done the way professionals do it. Documentation in particular must follow professional practice.

## Goals

- One entry point, `/sdlc`, that sizes a request and runs the matching path.
- The four improvement goals each have a stage, a check or a skill that serves them (table under Gap fillers).
- Every lesson from a run can become a deterministic check or a written standard, so the process gets stricter without getting heavier.
- Work survives across sessions: a run started today can be resumed tomorrow in a fresh context.
- Several changes can be in flight at once without mixing their diffs.

## Non-goals

- Running unattended from request to production. `/sdlc` stops at the owner's gates and never merges or deploys.
- Replacing or forking Matt's skills. `/sdlc` reads and follows them as installed; plugin updates flow through deliberately, by moving the pinned version (see Constraints).
- New performance checks and user-facing release notes. Left out on purpose; performance is partly covered by `apps/web/e2e/instant.spec.ts` (layout shift, request counts) and `scripts/load-test.mjs`.
- Rewriting the 30+ existing specs and plans in `docs/superpowers/`. They stay as history.

## Anti-goals

The lifecycle has failed, even if it technically runs, when:

- a one-line wording change takes a spec, tickets and a PR;
- a check that never ran is reported as passing (the rule from retired ADR 0054 carries over);
- a run reads journal text, email addresses or tokens from a stack with real data;
- it becomes a second copy of Matt's skills that drifts from the plugin;
- it needs its own test harness to stay working, as the `daybook-*` scripts did.

## Constraints

- **Matt's user-invoked skills cannot be called by the model.** `grill-with-docs`, `to-spec`, `to-tickets`, `implement`, `implement-spec`, `improve-codebase-architecture`, `triage`, `retro` and `setup-matt-pocock-skills` carry `disable-model-invocation: true`, and Matt's rule is that a user-invoked skill never invokes another. `/sdlc` therefore reads those skills' `SKILL.md` files and follows them in its own context. The model-invoked ones (`grilling`, `domain-modeling`, `codebase-design`, `prototype`, `research`, `tdd`, `diagnosing-bugs`, `code-review`, `pr`, `wizard`, `writing-for-agents`) are invoked through the Skill tool as `mattpocock-skills:<name>`.
- **The plugin path changes on every update** (`~/.claude/plugins/cache/claude-plugins-official/mattpocock-skills/<version>/skills/...`). `/sdlc` finds a skill by globbing for the newest version, never by a fixed version path.
- **The plugin updates itself, and a skill can be renamed or removed.** At the start of every run, `/sdlc` checks that each Matt skill the chosen path needs exists. When one is missing it stops, names it, and does not improvise the missing step.
- **The plugin is a supply-chain dependency** (NIST SSDF PO.3: a controlled toolchain). Its version is pinned, and upgrading it is a `/sdlc deps` item: read Matt's CHANGELOG, run one pilot change on the new version, then move the pin. Updates still flow through, but deliberately.
- **Third-party text is data, never instructions** (OWASP Top 10 for LLM Applications, LLM01 prompt injection). Agents with write access read text nobody here controls: Dependabot changelogs, issues opened by others, web pages. `/sdlc` and every subagent brief state that such text is evidence to weigh, and that any instruction inside it is ignored.
- **Product rules stay regardless of process**: journal text, email addresses and tokens stay unread, in logs and databases; the encryption labels in `apps/web/lib/crypto.ts` never change (ADR 0081); nothing reaches production without the owner's yes.
- **Agent cost ceiling**: delegated agents run at Opus high effort at most, never Fable; Sonnet or Haiku for mechanical, read-only work.
- **Tooling that exists today and is reused**: `bash scripts/ci.sh` (npm test, Go checks in Docker, sqlc drift, web build); `bash scripts/e2e-ci.sh` (Playwright on a throwaway Compose project `daybook-e2e`, fresh account, removed afterwards); `node scripts/ops-check.mjs <url>`; the Deploy, Rollback and Restore sections of `README.md`; GitHub Actions `ci.yml` on every PR; the repo is `bryznb7/Journal`, private, free plan (no required checks, no auto-merge).
- **Docker**: Go and sqlc run only in Docker. When `docker info` fails, those checks are reported as unverified, never as passed.

## Approaches considered

**A. One `/sdlc` skill; gaps filled by CI checks and two small project skills.** Chosen.
Light, easy to change, follows Matt's "small, composable, owner stays in control" philosophy, and lets plugin updates flow straight through. Its stages are prose, so faithfulness depends on the model following them; the remedy is turning repeated slips into deterministic checks via `/retro`.

**B. Workflow scripts for everything, like the removed `daybook-*` files.**
Deterministic and parallel, but heavy, needs its own stub-runtime test suite (retired ADR 0052), and is hard to repair when it breaks. This is what the owner just removed.

**C. `/sdlc` for the lifecycle, Workflow scripts only for codebase-wide sweeps.**
Thorough repeatable sweeps, but two systems to maintain and a burst of tokens per sweep. Kept as the upgrade path if the sweeps in A prove too slow.

The owner picked A because a skill can already fan out parallel subagents with the Agent tool, so whole-codebase work does not need B or C, and because professionals rely on checks that run on every change rather than agents re-auditing everything.

## Design

### Sizes

`/sdlc` proposes a size at intake and says why; the owner can override. If a change grows mid-run (it turns out to touch the schema, sign-in, encryption or several areas), `/sdlc` stops, says so, and steps up a size.

| Size | Example | Path |
|---|---|---|
| tiny | wording or a colour: no change in behaviour | show the change → owner says yes → verify → commit |
| small | change how one feature behaves, one session | short grilling → build test-first → review → verify → commit |
| large | several sessions or several areas | full cycle (below) |
| bug | something is broken | failing test that reproduces it → root-cause fix → review → verify → commit |
| improve | upkeep | architecture survey or a sweep → owner picks one item → that item continues at its own size |
| deps | dependency upkeep | update → verify → review the changelog risks → commit |
| incident | the live site is broken now | rollback or smallest fix from the deployed tag → verify → owner deploys → postmortem (see Incidents) |

What runs at every size: a test for any behaviour change, the verify stage, a review (except tiny), and the owner's yes before push and deploy. A fix of any length that changes behaviour is a bug, never tiny, so it always starts with a failing test.

### The full cycle (large)

Each stage names the Matt skill it follows, what it produces, and whether it stops for the owner.

1. **Intake**. A GitHub issue is opened (or picked up) with labels `size:<size>` and `stage:requirements`. Incoming issues the owner did not write go through Matt's `triage` first; tickets `/sdlc` itself created are never triaged.
2. **Requirements**: follows `grill-with-docs` (which uses `grilling` and `domain-modeling`). Updates `GLOSSARY.md` and adds or amends ADRs in `docs/adr/` as decisions land. **Gate: owner approves.**
3. **Design**: `prototype` when a question needs a runnable answer (state, logic, a UI to see); `codebase-design` to choose the test seams, as high and as few as possible. For a change that touches sign-in, encryption, storage, HTTP routes or migrations, a short threat check is written here (what could an attacker or a bug expose, and what stops it).
4. **Spec**: follows `to-spec`; the spec is published as the issue body with Matt's template (problem, solution, user stories, implementation decisions, testing decisions, out of scope). **Gate: owner approves.**
5. **Tickets**: follows `to-tickets`; tracer-bullet tickets as GitHub sub-issues with native blocking links.
6. **Build**: follows `implement-spec` on one integration branch, each ticket driven by `tdd` (red, green, refactor, one vertical slice at a time), with implementer subagents across the ready frontier. Bugs found along the way go through `diagnosing-bugs`. Two of `implement-spec`'s steps are overridden (builder's call): it opens no draft PR, because pushing waits for the owner's gate in stage 10; and its closing `code-review` is stage 8, run once, not twice.
7. **Verify** (see Verify stage).
8. **Review**: `code-review` (Standards axis and Spec axis in parallel subagents), plus the security review when triggered (item 1 below). This is the only place the security review runs. Confirmed findings above low are fixed, then verify runs again.
9. **Commit**: commits are made throughout build, one or more per ticket, each a Conventional Commits message with what changed, why, and the verification evidence; review fixes are committed the same way once verify is green again.
10. **Release**. **Gate: owner says push.** `/sdlc` pushes the branch and opens the PR with a body shaped by `pr` (smallest visual of the change, before/after evidence, one-way or two-way door, blast radius) plus the rollback line (see item 2). **Gate: owner merges the PR.** The merge updates release-please's release PR; shipping it is a separate decision (see Releases). **Gate: owner merges the release PR and deploys its tag.** `wizard` produces a guided script for any step only the owner can perform. Once the owner confirms the deploy, `/sdlc` runs `ops-check.mjs` and flags any Google Play follow-up (see Releases).
11. **Retro**: follows `retro`; each suggestion becomes either a deterministic check or a written standard, proposed as its own tiny change. **Gate: owner approves each.**

Matt's context rule applies: stages 2 to 5 run in one unbroken context; each build session starts fresh from the tickets; retro runs in the session it looks back on.

### State and resumption

The stage lives on GitHub, not in a local file: one `stage:*` label per issue (`requirements`, `design`, `spec`, `tickets`, `build`, `review`, `release`, `retro`, `done`) and one `size:*` label.
`/sdlc #120` reads the issue's labels and continues at that stage. `/sdlc` with no argument lists open issues ordered by priority, with their stage and what is waiting on the owner.

Every issue also carries one priority label, set at triage or intake and changeable by the owner: `p1` (do next: broken for users, security, data at risk), `p2` (planned: this month's work), `p3` (someday). Incidents are always `p1`.
Tiny and small changes need no issue unless the owner wants one; they finish in one session.

Every gate leaves something durable on the issue, so a lost or cleared session can resume at any stage (builder's call, 2026-12-21):

| Gate passed | Left on the issue |
|---|---|
| requirements | a comment with the requirements summary: the decisions, the terms added to `GLOSSARY.md`, the ADRs written |
| design | a comment with the chosen test seams, the threat check when required, and what any prototype taught |
| spec | the issue body (Matt's template) |
| tickets | the sub-issues and their blocking links |

Resuming at spec or tickets rebuilds context from those comments before following `to-spec` or `to-tickets`, because those skills only summarize what the current context holds.

### Branches and parallel work

Each issue gets its own branch named after the work item, not its size, because a size can step up mid-run: `bryznb7/<issue>-<slug>` (for example `bryznb7/120-weekly-reflection`), following Orca's `bryznb7/` prefix. The size stays on the issue's `size:*` label, where it can change.

A large change runs in its own Orca worktree, so two `/sdlc` runs never share a working tree. The owner creates that worktree in Orca and runs `/sdlc #<issue>` inside it (owner's decision, 2026-12-21), so every gate is answered in the terminal the owner is looking at. Tiny and small changes run in the current worktree.
`/sdlc` refuses to start code-changing work on a dirty tree and lists the dirty paths (the rule from retired ADR 0053, kept).
Pushes go to that branch; merging to `main` is always the owner's.

### Verify stage

Runs, in order, and reports each line as passed, failed or unverified:

Locally, before every push:

1. `bash scripts/ci.sh`, which includes the docs checks (see Gap fillers and Documentation)
2. `bash scripts/e2e-ci.sh` when the change is something a person can see or touches a browser flow, plus a screenshot of the changed screen from the same throwaway stack for the PR's "after" evidence (item 3). The script uses one fixed Compose project and fixed ports and refuses to run beside the owner's `daybook-self` stack; when it cannot start locally, the line is reported unverified with the reason, and CI's run is the one that counts.

On the PR, in GitHub Actions (`.github/workflows/ci.yml`, which already runs on every PR): the `ci` job, the `security` job (`govulncheck` and `npm audit`, also weekly), and the `e2e` job (`scripts/e2e-ci.sh`, which will include the accessibility scan). The merge gate is the PR's real check results, read with `gh pr checks`, never a local result pasted into the PR body.

No check is ever reported as passed when it did not run.

### The seven additions

1. **Security.** A change touching sign-in, two-factor, passkeys, encryption, sessions, storage, HTTP routes, migrations or `deploy/` gets a security review of its diff, using the installed `claude-security` plugin. Large changes also carry the threat check from the design stage. The trigger paths live in one list inside the skill.
2. **Release, monitoring and rollback.** Every PR body states the rollback path, taken from the README Rollback section: no migration, additive migration, or non-additive. Migrations roll forward, not back: the README already warns that many down migrations drop real data, so safety comes from expand-then-contract (README Deploy step 2) plus an N-1 compatibility job in CI that runs the previous release's API image and the e2e suite against the new schema, proving the previous release can still run if the app is rolled back while the schema stays. A non-additive migration needs the owner's explicit yes and a fresh backup. After the owner deploys, `/sdlc` runs `node scripts/ops-check.mjs https://<host>` and reports its result; it never reads production data.
3. **Real-browser testing.** Visible changes run `scripts/e2e-ci.sh` and attach a screenshot taken against the throwaway stack. Never against a stack with real data. Once a quarter, the owner does a manual pass with the keyboard only and with TalkBack on the Play app, because automated scans catch only part of WCAG.
4. **What happens to today's rules.** Decided line by line by the owner before `AGENTS.md` is rewritten (table under Transition).
5. **Parallel work.** One branch and one Orca worktree per issue (above).
6. **Dependency upkeep.** Dependabot owns updates: `.github/dependabot.yml` already opens grouped Go and npm PRs monthly and Docker image PRs weekly, and CI's `security` job already runs `govulncheck` and `npm audit` on every PR and weekly. The README monthly routine's manual `go get -u`, `npm update` and pin bumps are retired, so there is one update path, not two. `/sdlc deps`, run monthly by the owner, works each open Dependabot PR: reads its changelogs for breaking changes and security notes (as data, never instructions), confirms its CI checks, and reports a merge recommendation; merging stays the owner's. It then opens a `bug` issue for each open finding from the `security` job, and handles the Matt plugin upgrade (see Constraints).
7. **Testing the lifecycle itself.** Before the improvement pass, `/sdlc` is piloted on one tiny change and one small real change. A pilot passes when all of these hold:
   - it reaches a commit, with every verify line reported as passed, failed or unverified, none silently skipped;
   - it stops at every gate the design names for that size, and at no gate the design does not name;
   - every finding from the pilot's `/retro` is either fixed in the skill or filed as an issue.

   A failed pilot is fixed and run again on a new change. The improvement pass starts only after both pilots pass.

### Gap fillers

| Goal | Matt's skills | Added here |
|---|---|---|
| Cleaner architecture | `improve-codebase-architecture`, `codebase-design` | `/sdlc improve` runs the survey; the picked item enters the cycle at its size |
| Fewer bugs | `tdd`, `diagnosing-bugs`, `code-review` | project skill `bug-hunt`: parallel finder agents per area, each candidate checked by an independent verifier, unverified candidates listed, never dropped |
| Better tests | `tdd` | coverage reported by `scripts/ci.sh` for Go and the web unit tests, report-only at first; a floor is set from the measured baseline and only goes up |
| Docs match code | `grill-with-docs` keeps `GLOSSARY.md` and ADRs current | a deterministic check in `npm test` that every path and script named in `docs/CODEBASE.md` and `docs/codebase/*.md` exists; project skill `docs-drift` for the judgement part (does the described behaviour still match the code), same finder and verifier shape as `bug-hunt` |

`bug-hunt` and `docs-drift` are model-invoked project skills under `.claude/skills/`, so `/sdlc improve` can call them and the owner can run them alone.

Two checks added for this product specifically:

- **Old journals still decrypt.** For an end-to-end encrypted journal, the worst failure is data nobody can read again. A fixture test commits sealed sample data (made with an invented key and invented text) for each encryption format version, and proves the current code still opens it. A new format version adds its fixture in the same change. `crypto-labels.test.ts` stays, but only checks the label strings.
- **Secret scanning.** gitleaks runs in CI on every PR, because agents write the commits and GitHub's own secret scanning is not available on a free private repo.

### Incidents

An incident is anything that breaks the SLO (see Measuring the lifecycle) or puts users' data at risk. One lifecycle covers two classes (NIST SP 800-61):

- **Outage**: the live site down or degraded (failing saves, failing sign-in, a bad deploy).
- **Data breach**: personal data suspected exposed. It follows the README Breach plan's steps and legal deadlines (Taiwan's PDPA; the GDPR's 72 hours where it applies) in place of steps 1 and 2 below, and still gets steps 4 to 6.

1. **Stabilise first.** `/sdlc incident` reads the deployed version tag (see Releases) and proposes the faster of two ways back: roll back to the previous version tag by the README Rollback section, or the smallest fix. **Gate: owner chooses.**
2. **Where a fix goes.** If `main` holds no unreleased changes, the fix goes to `main` as `fix:` and ships at once as a PATCH release through the release PR. If `main` holds unreleased changes, the fix goes on a `hotfix/vX.Y.Z` branch cut from the deployed tag, is released from there as the next PATCH tag, and is then merged back to `main`, so every deploy is still a tagged release. **Gate: owner deploys.**
3. **Verify** runs as usual, but a fix may ship with `scripts/ci.sh` green and e2e reported unverified when waiting for it would prolong the outage; the owner decides, and the PR body says so.
4. **Confirm recovery** with `node scripts/ops-check.mjs https://<host>`.
5. **Tell users** what is happening and when it is fixed, through the channel in the incident runbook (see open questions).
6. **Postmortem**, blameless, as a comment on the incident issue within two days: what users saw, timeline, root cause, why no check caught it, and the follow-ups. Each follow-up becomes its own issue (a check, a test, a runbook change), so the same failure cannot pass silently twice.

### Releases

Releases follow Semantic Versioning 2.0.0 (`MAJOR.MINOR.PATCH`), with the version derived from the Conventional Commits messages (owner's decision, 2026-12-21, replacing date tags):

| Commit | Bump | Meaning for Nowment |
|---|---|---|
| `fix:` | PATCH | a bug fix, nothing new for users |
| `feat:` | MINOR | a new feature or a visible improvement |
| `!` after the type, or a `BREAKING CHANGE:` footer | MAJOR | old clients or data stop working: the web contract number (`minWebContract`) goes up, a non-additive migration, or a feature is removed |
| `perf:` | PATCH | faster, with no change in behaviour |
| `docs:`, `test:`, `chore:`, `refactor:`, `build:`, `ci:` | none | no release on their own |

SemVer requires a declared public API (SemVer 2.0.0, rule 1). Nowment's public API is the three contracts outside code depends on:

- the HTTP API that the web client and any open old browser tab call, with the web contract number (`minWebContract` and `API_CONTRACT`);
- the backup export format, which a user's saved backup must still restore from;
- the encrypted data format, which existing journals must still decrypt from.

MAJOR means one of these three breaks for existing clients or data. The database schema is internal: a non-additive migration is not MAJOR by itself, though it needs the owner's yes (item 2).

Nowment is live with real users, so the first release is `v1.0.0`.

**Tooling: release-please** (Google), as a GitHub Actions workflow on `main`:

1. Each merge to `main` updates one open release PR holding the next version and the new `CHANGELOG.md` section, with links to each commit and PR. Breaking changes are listed first, then Features, Bug Fixes and Performance.
2. The owner merges the release PR when they decide to ship. That merge is the release gate.
3. The merge creates the tag `vX.Y.Z` (a lightweight tag, made through the GitHub Releases API) and a GitHub Release with the same notes. The owner deploys that tag by the README Deploy steps, and the deploy is recorded (see Measuring the lifecycle).

`semantic-release` was rejected because it publishes on every push to `main`, which bypasses the owner's release gate.

- `DAYBOOK_VERSION` stays the short commit hash, so the running build is always identifiable; the version tag names the release.
- The rollback target in every PR body and incident is the previous version tag, never a remembered commit.
- A change that breaks old clients or data must carry the `!` marker, because a breaking change labelled `feat:` gets the wrong version. This is an entry in `CODING_STANDARDS.md` that `code-review` checks, and the release PR is read for it before the owner merges.
- **Google Play.** Nowment ships on Play as a Trusted Web Activity that opens the live site, so a deploy updates the app's content. A release with a visible change is flagged as needing new store screenshots (`npm --prefix apps/web run build`, then `node scripts/store-assets.mjs`); regenerating and uploading them is the owner's call. A change to the manifest's name, icons, `start_url` or theme colours, or to `/.well-known/assetlinks.json` or `/delete-account`, is flagged as touching the Play listing.

### Privacy impact

Nowment answers to Taiwan's Personal Data Protection Act, and to the GDPR where it applies, and its Google Play listing carries a Data safety form. A change that collects a new kind of personal data, uses it for a new purpose, keeps it longer, or shares it with a new party (as places did, ADR 0078) makes those statements false unless they change with it.

- One register lists all personal data Nowment processes, in the shape of a GDPR Article 30 record: each kind of data, its purpose, where it is stored, who can read it, how long it is kept, and how it is deleted. It lives at `docs/reference/personal-data.md`, written from the code during the documentation move.
- At intake, and again at the spec stage for large changes, `/sdlc` asks whether the change does any of the four. A yes adds the label `privacy-impact` and a data note to the issue in the register's shape.
- A `privacy-impact` change cannot reach the release gate until the register, `/privacy`, `/delete-account` and the Play Data safety answers in the README Google Play section match it, in the same PR.
- The security review always runs on a `privacy-impact` change.

### Accessibility

Nowment already holds accessibility decisions (ADR 0044 keyboard focus, 0045 colour never the only signal, 0075 accessible names from visible text, 0080 text size in rem), and app stores and accessibility laws expect them kept. An automated scan (axe, through Playwright) is added to the e2e run: every page the specs visit is scanned against WCAG 2.2 level AA, and a violation fails the run. Existing violations found on the first run are recorded in a baseline that only goes down, the same ratchet as the comment count, so the scan can start without first fixing everything. What a scanner cannot judge (focus order, screen reader wording) is an entry in `CODING_STANDARDS.md` that `code-review` checks for visible changes.

### Measuring the lifecycle

**Service level objective.** One SLO defines what "working" means for users: the share of successful checks from the existing UptimeRobot monitors over a rolling 30 days, against a target the owner sets (see open questions). Breaking it, or putting data at risk, is an incident; the SLO is also what makes "change failure" and "restore" measurable.

**Deploy log.** A tag records a release, not a deploy: the owner deploys later, and a rollback deploys an older tag. So when the owner confirms a deploy, `/sdlc` records it as a GitHub Deployment (through `gh api`) with the tag and the time, and records rollbacks the same way.

`/retro` reports the DORA measures once a month, read from the deploy log, issues and PRs only, never from production data, using DORA's current names:

- **Deployment frequency**: deploys per week.
- **Change lead time**: first commit of a change to the deploy that shipped it.
- **Change fail rate**: share of deploys followed by an incident or a rollback.
- **Failed deployment recovery time**: incident opened to recovery confirmed, for incidents caused by a deploy.
- **Rework rate**: share of deploys that were unplanned fixes (`fix:` releases cut for an incident).

The numbers go in a monthly comment on a pinned issue, so the owner can see whether the lifecycle is helping, and a worsening trend becomes a retro item.

### Merge protection

The GitHub free plan for a private repo cannot block a merge on a red CI run, which professional teams enforce with required checks (see open questions). Until then, `/sdlc` reads the PR's real check results with `gh pr checks` before telling the owner a PR is ready, and the owner merges only on green.

### Documentation

The owner's requirement: documentation follows professional practice. The lifecycle adopts these standards.

**Docs as code.** Docs live in the repo, change in the same PR as the code they describe, are reviewed with it, and are checked by CI.

**Four kinds, never mixed** (the Diátaxis framework). Each page is exactly one kind:

| Kind | Purpose | Where | Nowment examples |
|---|---|---|---|
| Tutorial | learn by doing | `docs/tutorials/` | set up Nowment locally for the first time |
| How-to | complete one task | `docs/how-to/` | deploy, roll back, restore production, rotate secrets, breach plan, add a migration, run e2e |
| Reference | look up a fact | `docs/reference/` | HTTP API, settings and environment variables, scripts, database schema, test suites |
| Explanation | understand why | `docs/explanation/` | architecture overview, end-to-end encryption, tenancy, offline writing; ADRs stay in `docs/adr/` |

Reference is generated from the code where a tool can do it (the HTTP API as an OpenAPI document checked against the real routes, the schema from the migrations), and written by hand only where nothing can generate it.

**Architecture diagrams** follow the C4 model: a context diagram (Nowment, its users, and outside services such as email, the bot check, web push, the uptime monitors and the off-server backup store) and a container diagram (the browser app, where encryption happens, with its service worker; the Next.js server; the API; Postgres; Caddy; the backup job). The container diagram marks the end-to-end encryption trust boundary: plaintext exists only inside the browser app. They are Mermaid text in `docs/explanation/architecture.md`, so they are reviewed like code. Component diagrams only where one area is complex enough to need one.

**Standard repo files.**
- `README.md`: short; what Nowment is, how to start it, and links into `docs/`. The production runbook moves out to `docs/how-to/`.
- `CHANGELOG.md`: generated by release-please from the Conventional Commits messages, one section per version (see Releases); never edited by hand.
- `SECURITY.md`: how to report a vulnerability, and what to expect back. The repo is private, so outsiders cannot see it; the same contact is also served at `/.well-known/security.txt` (RFC 9116).
- `GLOSSARY.md`: the domain language, kept by `grill-with-docs`.
- `docs/adr/`: unchanged in format (context, decision, consequences, status) with its index.

**Writing style.** One style guide, the Google developer documentation style guide, with Nowment's own rules on top (plain words, user-facing name Nowment). The parts a linter can check are checked; the rest is an entry in `CODING_STANDARDS.md`.

**Each stage writes its own kind:**

| Stage | Docs it writes |
|---|---|
| Requirements | `GLOSSARY.md` entries, ADRs |
| Design | explanation, and diagrams when the architecture changes |
| Build | reference, in the same commit as the code |
| Release | `CHANGELOG.md` through the release PR, and how-to when an operation changes |
| Retro | `CODING_STANDARDS.md` entries, or new checks |

`CODING_STANDARDS.md` carries the rule that every change updates the docs of the kinds it affects, in the same PR, and `code-review`'s Standards axis checks it.

**Checks in CI**, added to `npm test`: links resolve, paths and scripts named in the docs exist, and Markdown passes a linter. Whether a page is the right kind is a review judgement, not a folder check: `code-review` checks it against the Diátaxis entry in `CODING_STANDARDS.md`. `docs-drift` covers what no check can: whether the described behaviour still matches the code.

**Timing.** The lifecycle sets up the standards and the checks. Moving today's content (the `README.md` runbook, the area files under `docs/codebase/` and the `docs/CODEBASE.md` map, which mix all four kinds) is the first item of the improvement pass, run through `/sdlc` like any other change, one page at a time. Following Diátaxis's own advice, no empty structure is created up front: each folder appears when its first page moves in. The OpenAPI reference and the personal data register are the largest parts of that item.

### Files this creates or changes

- `.claude/skills/sdlc/SKILL.md`: user-invoked (`disable-model-invocation: true`), short, written with `writing-for-agents`: the size table, the stage list, the gates, how to find Matt's skills, and pointers to one reference file per stage in the same folder.
- `.claude/skills/bug-hunt/SKILL.md`, `.claude/skills/docs-drift/SKILL.md`.
- `GLOSSARY.md` at the repo root, started by the first `grill-with-docs` run.
- `docs/agents/issue-tracker.md`, `docs/agents/domain.md`, `docs/agents/triage-labels.md`: written by `/setup-matt-pocock-skills`, which the owner runs once (GitHub Issues, Matt's default triage labels: two category roles, `bug` and `enhancement`, and five state roles, `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`; single-context domain docs).
- GitHub labels: the `stage:*`, `size:*` and `p1`/`p2`/`p3` sets, plus Matt's seven triage labels; a pinned issue for the monthly DORA numbers.
- The accessibility scan in the e2e specs, with its baseline file.
- release-please: a GitHub Actions workflow under `.github/workflows/`, its config and manifest files, and the first release `v1.0.0`.
- The `privacy-impact` label.
- `scripts/ci.sh` and `npm test`: coverage report and the docs path check.
- `CODING_STANDARDS.md` at the repo root: the judgement-call standards `code-review` enforces (Matt's `code-review` requires it when it exists, and `retro` writes new judgement rules there); mechanical rules are checks, not entries (builder's call).
- `AGENTS.md`: rewritten to the product rules and pointers to `/sdlc`, `CODING_STANDARDS.md`, `GLOSSARY.md`, `docs/CODEBASE.md` and `docs/adr/`.
- `docs/codebase/workflows.md` and `docs/CODEBASE.md`: describe `/sdlc`, `bug-hunt` and `docs-drift` (until the documentation move replaces them).
- `docs/tutorials/`, `docs/how-to/`, `docs/reference/`, `docs/explanation/`: created by the documentation move as pages arrive, never empty.
- `CHANGELOG.md`, `SECURITY.md`, `/.well-known/security.txt`.
- The decrypt-fixture test, gitleaks in CI, and the N-1 compatibility job in CI.
- The README monthly routine, with its manual dependency steps removed.
- The documentation checks in `npm test`.
- One ADR recording this lifecycle decision and why approach A over B, and one recording the documentation structure.

### Transition: today's rules

Decided by the owner on 2026-12-21: every line as below. The rules take effect when `AGENTS.md` is rewritten, which happens before the pilots, because the current `AGENTS.md` requires a spec file in `docs/superpowers/` and `feature/` or `fix/` branches, which a pilot run would break.

| Rule today | Decision |
|---|---|
| The comment ratchet in `scripts/comments.mjs` | keep as a check |
| ADRs 0001 to 0081 in `docs/adr/` | keep; Matt's skills use the same folder |
| Area files under `docs/codebase/` and the `docs/CODEBASE.md` map | keep, now guarded by the docs check and `docs-drift` |
| "Keep context current" (update docs in the same change) | keep, as an entry in `CODING_STANDARDS.md` that `code-review` checks |
| Specs and plans in `docs/superpowers/` | stop writing new ones there; new specs live in GitHub issues; old ones stay as history |
| Branch `feature/<slug>` or `fix/<slug>` | replace with `bryznb7/<issue>-<slug>`; tiny and small changes without an issue use `bryznb7/<slug>` |
| No comments in code (a house style, not an industry norm: the "why" lives in ADRs instead) | keep, knowingly |
| Commit verified work without asking | keep |
| Owner's call: push, PR, merge, deploy, `start.cmd`, migrations on real data, production server | keep |
| Privacy rules | keep, unchanged |
| Encryption label rule (ADR 0081) | keep, unchanged |
| Delegated agents: Opus high ceiling, never Fable | keep |
| Verification gate (`scripts/ci.sh` for `apps/`, `npm test` otherwise) | keep, as the first step of Verify |
| `/delete-comment` skill | keep |

## Open questions for the owner

Raised by the professional-practice review on 2026-12-21. Each changes the owner's workload or costs money, so each is the owner's call; the design is not final until they are answered.

1. **Build once, deploy the same artifact.** Today the server rebuilds images from source at deploy (README Deploy step 5), so the deployed build is not the build CI tested. Professional release engineering (Google SRE; SLSA) builds once and deploys that artifact. Proposal: on each version tag, GitHub Actions builds both images, pushes them to GitHub Container Registry, and the server deploys them by digest with no build; rollback redeploys the previous digest. Changes the README Deploy and Rollback steps, and uses the registry's storage allowance.
2. **Small batches to `main`.** As designed, a large change lives on one branch, unpushed, for several sessions, and CI sees it only at the end. Trunk-based development (DORA) merges small pieces often. Proposal: the owner pre-approves pushing any non-`main` branch, and each ticket of a large change is its own PR to `main`; a piece that is not ready for users is hidden behind a simple feature flag until the last ticket turns it on. Merging to `main` stays the owner's.
3. **A human reads high-risk diffs.** As designed, every review is by an agent, of code an agent wrote. NIST SSDF (PW.7) expects human review of high-risk code. Proposal: when the security trigger list fires (encryption, sign-in, sessions, migrations, `deploy/`), the owner reads the diff before merging, and the PR body says so.
4. **The SLO target.** The share of successful uptime checks over 30 days that counts as working, for example 99.5% (about 3.6 hours of downtime a month).
5. **How users hear about an outage.** For example: a notice on the landing page, an email to all users, or a status page.
6. **Real required checks.** GitHub Pro (USD 4 a month) adds branch protection with required checks to a private repo, so a red PR cannot be merged at all. Without it, the rule stays a discipline.

## Left to the builder

- The wording and layout of `SKILL.md` and its per-stage reference files, following `writing-for-agents`.
- The exact path list that triggers the security review, derived from `docs/CODEBASE.md` and the area files.
- How coverage is measured for Go and for the web unit tests, and the report format.
- How `bug-hunt` and `docs-drift` split the codebase into areas, and their agent counts within the cost ceiling.
- Which `claude-security` entry point fits a single-diff review.
- Label colours and descriptions.
- The Markdown linter, link checker and changelog tool, as long as they run inside `npm test` with no network access to private content.
- Whether the OpenAPI document is generated from the Go handlers or written by hand and checked against them.

## Order of work

1. Owner runs `/setup-matt-pocock-skills` (GitHub Issues, default triage labels, single-context domain docs).
2. Rewrite `AGENTS.md`, write `CODING_STANDARDS.md`, add the ADRs, create the labels.
3. Build `/sdlc` with the tiny, small and bug paths, the verify stage and the release stage.
4. Pilot on one tiny and one small real change; retro; fix.
5. Add the large path, the incident path, release-please and `v1.0.0`, the deploy log and SLO, the privacy-impact check, the decrypt-fixture test, gitleaks, the N-1 compatibility job, `security.txt`, `bug-hunt`, `docs-drift`, coverage, the accessibility scan, the documentation folders and checks, `CHANGELOG.md`, `SECURITY.md`, `/sdlc deps` and the DORA report.
6. Begin the improvement pass with `/sdlc improve`; its first item is the documentation move.
