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
- Replacing or forking Matt's skills. `/sdlc` reads and follows them as installed, so plugin updates flow through.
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
| tiny | wording, a colour, a one-line fix | show the change → owner says yes → test if behaviour changes → verify → commit |
| small | change how one feature behaves, one session | short grilling → build test-first → review → verify → commit |
| large | several sessions or several areas | full cycle (below) |
| bug | something is broken | failing test that reproduces it → root-cause fix → review → verify → commit |
| improve | upkeep | architecture survey or a sweep → owner picks one item → that item continues at its own size |
| deps | dependency upkeep | update → verify → review the changelog risks → commit |
| incident | the live site is broken now | rollback or smallest fix from the deployed tag → verify → owner deploys → postmortem (see Incidents) |

What runs at every size: a test for any behaviour change, the verify stage, a review (except tiny), and the owner's yes before push and deploy.

### The full cycle (large)

Each stage names the Matt skill it follows, what it produces, and whether it stops for the owner.

1. **Intake**. A GitHub issue is opened (or picked up) with labels `size:<size>` and `stage:requirements`. Incoming issues the owner did not write go through Matt's `triage` first; tickets `/sdlc` itself created are never triaged.
2. **Requirements**: follows `grill-with-docs` (which uses `grilling` and `domain-modeling`). Updates `GLOSSARY.md` and adds or amends ADRs in `docs/adr/` as decisions land. **Gate: owner approves.**
3. **Design**: `prototype` when a question needs a runnable answer (state, logic, a UI to see); `codebase-design` to choose the test seams, as high and as few as possible. For a change that touches sign-in, encryption, storage, HTTP routes or migrations, a short threat check is written here (what could an attacker or a bug expose, and what stops it).
4. **Spec**: follows `to-spec`; the spec is published as the issue body with Matt's template (problem, solution, user stories, implementation decisions, testing decisions, out of scope). **Gate: owner approves.**
5. **Tickets**: follows `to-tickets`; tracer-bullet tickets as GitHub sub-issues with native blocking links.
6. **Build**: follows `implement-spec` on one integration branch, each ticket driven by `tdd` (red, green, refactor, one vertical slice at a time), with implementer subagents across the ready frontier. Bugs found along the way go through `diagnosing-bugs`. Two of `implement-spec`'s steps are overridden (builder's call): it opens no draft PR, because pushing waits for the owner's gate in stage 10; and its closing `code-review` is stage 8, run once, not twice.
7. **Verify** (see Verify stage).
8. **Review**: `code-review` (Standards axis and Spec axis in parallel subagents). Plus the security review when the change touches the security-relevant paths (see item 1 below). Confirmed findings above low are fixed, then verify runs again.
9. **Commit**: automatic once verify and review are green, Conventional Commits message with what changed, why, and the verification evidence.
10. **Release**. **Gate: owner says push.** `/sdlc` pushes the branch and opens the PR with a body shaped by `pr` (smallest visual of the change, before/after evidence, one-way or two-way door, blast radius) plus the rollback line (see item 2). **Gate: owner merges and deploys.** `wizard` produces a guided script for any step only the owner can perform. Once the owner confirms the deploy, `/sdlc` runs `ops-check.mjs`, creates the release tag, adds the `CHANGELOG.md` section, and flags any Google Play follow-up (see Releases).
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

1. `bash scripts/ci.sh`
2. `bash scripts/e2e-ci.sh` when the change is something a person can see or touches a browser flow, plus a screenshot of the changed screen from the same throwaway stack for the PR's "after" evidence (item 3). The script uses one fixed Compose project and fixed ports and refuses to run beside the owner's `daybook-self` stack, so only one run can use it at a time: when it cannot start, the line is reported unverified with the reason, and the run waits at the release gate until e2e has passed (builder's call; per-run projects and ports are a later change if this becomes a bottleneck)
3. the accessibility scan, inside the same e2e run (see Accessibility)
4. the security review, when triggered (item 1)
5. the docs check (see Gap fillers)

No check is ever reported as passed when it did not run.

### The seven additions

1. **Security.** A change touching sign-in, two-factor, passkeys, encryption, sessions, storage, HTTP routes, migrations or `deploy/` gets a security review of its diff, using the installed `claude-security` plugin. Large changes also carry the threat check from the design stage. The trigger paths live in one list inside the skill.
2. **Release, monitoring and rollback.** Every PR body states the rollback path, taken from the README Rollback section: no migration, additive migration, or non-additive. A migration ships only with a down path tested on a throwaway database, and follows expand-then-contract as the README Deploy section requires. After the owner deploys, `/sdlc` runs `node scripts/ops-check.mjs https://<host>` and reports its result; it never reads production data.
3. **Real-browser testing.** Visible changes run `scripts/e2e-ci.sh` and attach a screenshot taken against the throwaway stack. Never against a stack with real data.
4. **What happens to today's rules.** Decided line by line by the owner before `AGENTS.md` is rewritten (table under Transition).
5. **Parallel work.** One branch and one Orca worktree per issue (above).
6. **Dependency upkeep.** `/sdlc deps`, run monthly by the owner, works through what already exists instead of duplicating it (builder's call): `.github/dependabot.yml` already opens grouped Go and npm PRs monthly and Docker image PRs weekly, and the README monthly routine already runs `govulncheck` and `npm audit`. For each open Dependabot PR, `/sdlc deps` checks out its branch, runs verify, reads the changelogs for breaking changes and security notes, and reports a merge recommendation; merging stays the owner's. It then runs the README's audit steps and opens a `size:bug` or `size:small` issue for each finding.
7. **Testing the lifecycle itself.** Before the improvement pass, `/sdlc` is piloted on one tiny change and one small real change. `/retro` after each pilot, and the skill is fixed before wider use.

### Gap fillers

| Goal | Matt's skills | Added here |
|---|---|---|
| Cleaner architecture | `improve-codebase-architecture`, `codebase-design` | `/sdlc improve` runs the survey; the picked item enters the cycle at its size |
| Fewer bugs | `tdd`, `diagnosing-bugs`, `code-review` | project skill `bug-hunt`: parallel finder agents per area, each candidate checked by an independent verifier, unverified candidates listed, never dropped |
| Better tests | `tdd` | coverage reported by `scripts/ci.sh` for Go and the web unit tests, report-only at first; a floor is set from the measured baseline and only goes up |
| Docs match code | `grill-with-docs` keeps `GLOSSARY.md` and ADRs current | a deterministic check in `npm test` that every path and script named in `docs/CODEBASE.md` and `docs/codebase/*.md` exists; project skill `docs-drift` for the judgement part (does the described behaviour still match the code), same finder and verifier shape as `bug-hunt` |

`bug-hunt` and `docs-drift` are model-invoked project skills under `.claude/skills/`, so `/sdlc improve` can call them and the owner can run them alone.

### Incidents

An incident is the live site broken or degraded for users now (down, failing saves, failing sign-in, a bad deploy). A suspected data leak is not handled here: it follows the README Breach plan, which stays as is.

1. **Stabilise first.** `/sdlc incident` reads the deployed tag (see Releases), and proposes the faster of two ways back: roll back to the previous tag by the README Rollback section, or the smallest fix on a branch cut from the deployed tag, never from `main`. **Gate: owner chooses and deploys.**
2. **Verify** runs as usual, but a fix may ship with `scripts/ci.sh` green and e2e reported unverified when waiting for it would prolong the outage; the owner decides, and the PR body says so.
3. **Confirm recovery** with `node scripts/ops-check.mjs https://<host>`.
4. **Postmortem**, blameless, as a comment on the incident issue within two days: what users saw, timeline, root cause, why no check caught it, and the follow-ups. Each follow-up becomes its own issue (a check, a test, a runbook change), so the same failure cannot pass silently twice.
5. When the fix was cut from the deployed tag, it is merged back to `main` through a normal PR.

### Releases

A release is one deploy of one commit, named by date with an annotated git tag: `v2026.12.21`, with `.2`, `.3` for a second or third deploy the same day (`v2026.12.21.2`). The tag is created by `/sdlc` on the owner's "deployed" confirmation, and pushed with the owner's yes.

- `CHANGELOG.md` gets one section per tag, built from the Conventional Commits messages between the previous tag and this one, in the Keep a Changelog groups (Added, Changed, Fixed, Security, Removed).
- The rollback target in every PR body and incident is the previous tag, never a remembered commit.
- **Google Play.** Nowment ships on Play as a Trusted Web Activity that opens the live site, so a deploy updates the app's content. A release with a visible change is flagged as needing new store screenshots (`npm --prefix apps/web run build`, then `node scripts/store-assets.mjs`); regenerating and uploading them is the owner's call. A change to the manifest's name, icons, `start_url` or theme colours, or to `/.well-known/assetlinks.json` or `/delete-account`, is flagged as touching the Play listing.

### Accessibility

Nowment already holds accessibility decisions (ADR 0044 keyboard focus, 0045 colour never the only signal, 0075 accessible names from visible text, 0080 text size in rem), and app stores and accessibility laws expect them kept. An automated scan (axe, through Playwright) is added to the e2e run: every page the specs visit is scanned against WCAG 2.2 level AA, and a violation fails the run. Existing violations found on the first run are recorded in a baseline that only goes down, the same ratchet as the comment count, so the scan can start without first fixing everything. What a scanner cannot judge (focus order, screen reader wording) is an entry in `CODING_STANDARDS.md` that `code-review` checks for visible changes.

### Measuring the lifecycle

`/retro` reports the four DORA measures once a month, read from GitHub and git only (issues, PRs, labels, release tags), never from production data:

- **Deployment frequency**: release tags per week.
- **Lead time for changes**: first commit on a branch to the release tag that shipped it.
- **Change failure rate**: share of releases followed by an incident or a rollback.
- **Time to restore**: incident issue opened to recovery confirmed.

The numbers go in a monthly comment on a pinned issue, so the owner can see whether the lifecycle is helping, and a worsening trend becomes a retro item.

### Merge protection

The GitHub free plan for a private repo cannot block a merge on a red CI run, which professional teams enforce with required checks. The substitute is that `/sdlc` runs `scripts/ci.sh` before every push and the PR body reports the result, and the owner merges only on green.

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

**Architecture diagrams** follow the C4 model: a context diagram (Nowment, its users, and outside services such as email, the bot check and web push) and a container diagram (web, API, Postgres, Caddy). They are Mermaid text in `docs/explanation/architecture.md`, so they are reviewed like code. Component diagrams only where one area is complex enough to need one.

**Standard repo files.**
- `README.md`: short; what Nowment is, how to start it, and links into `docs/`. The production runbook moves out to `docs/how-to/`.
- `CHANGELOG.md`: in the Keep a Changelog format, built from the Conventional Commits messages at release time.
- `SECURITY.md`: how to report a vulnerability, and what to expect back.
- `GLOSSARY.md`: the domain language, kept by `grill-with-docs`.
- `docs/adr/`: unchanged in format (context, decision, consequences, status) with its index.

**Writing style.** One style guide, the Google developer documentation style guide, with Nowment's own rules on top (plain words, user-facing name Nowment). The parts a linter can check are checked; the rest is an entry in `CODING_STANDARDS.md`.

**Each stage writes its own kind:**

| Stage | Docs it writes |
|---|---|
| Requirements | `GLOSSARY.md` entries, ADRs |
| Design | explanation, and diagrams when the architecture changes |
| Build | reference, in the same commit as the code |
| Release | `CHANGELOG.md`, and how-to when an operation changes |
| Retro | `CODING_STANDARDS.md` entries, or new checks |

`CODING_STANDARDS.md` carries the rule that every change updates the docs of the kinds it affects, in the same PR, and `code-review`'s Standards axis checks it.

**Checks in CI**, added to `npm test`: links resolve, paths and scripts named in the docs exist, Markdown passes a linter, and each page under `docs/tutorials/`, `docs/how-to/`, `docs/reference/` and `docs/explanation/` sits in the folder of its kind. `docs-drift` covers what no check can: whether the described behaviour still matches the code.

**Timing.** The lifecycle sets up the structure, the standards and the checks. Moving today's content into it (the `README.md` runbook, the area files under `docs/codebase/` and the `docs/CODEBASE.md` map, which mix all four kinds) is the first item of the improvement pass, run through `/sdlc` like any other change. The checks that need the new layout start once their folders exist, so they never fail on content not yet moved. The OpenAPI reference is the largest part of that item.

### Files this creates or changes

- `.claude/skills/sdlc/SKILL.md`: user-invoked (`disable-model-invocation: true`), short, written with `writing-for-agents`: the size table, the stage list, the gates, how to find Matt's skills, and pointers to one reference file per stage in the same folder.
- `.claude/skills/bug-hunt/SKILL.md`, `.claude/skills/docs-drift/SKILL.md`.
- `GLOSSARY.md` at the repo root, started by the first `grill-with-docs` run.
- `docs/agents/issue-tracker.md`, `docs/agents/domain.md`, `docs/agents/triage-labels.md`: written by `/setup-matt-pocock-skills`, which the owner runs once (GitHub Issues, default triage labels, single-context domain docs).
- GitHub labels: the `stage:*`, `size:*` and `p1`/`p2`/`p3` sets, plus Matt's five triage labels; a pinned issue for the monthly DORA numbers.
- The accessibility scan in the e2e specs, with its baseline file.
- Annotated release tags `vYYYY.MM.DD[.n]`.
- `scripts/ci.sh` and `npm test`: coverage report and the docs path check.
- `CODING_STANDARDS.md` at the repo root: the judgement-call standards `code-review` enforces (Matt's `code-review` requires it when it exists, and `retro` writes new judgement rules there); mechanical rules are checks, not entries (builder's call).
- `AGENTS.md`: rewritten to the product rules and pointers to `/sdlc`, `CODING_STANDARDS.md`, `GLOSSARY.md`, `docs/CODEBASE.md` and `docs/adr/`.
- `docs/codebase/workflows.md` and `docs/CODEBASE.md`: describe `/sdlc`, `bug-hunt` and `docs-drift` (until the documentation move replaces them).
- `docs/tutorials/`, `docs/how-to/`, `docs/reference/`, `docs/explanation/`: created empty with an index each; filled by the documentation move.
- `CHANGELOG.md`, `SECURITY.md`.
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
5. Add the large path, the incident path, release tags, `bug-hunt`, `docs-drift`, coverage, the accessibility scan, the documentation folders and checks, `CHANGELOG.md`, `SECURITY.md`, `/sdlc deps` and the DORA report.
6. Begin the improvement pass with `/sdlc improve`; its first item is the documentation move.
