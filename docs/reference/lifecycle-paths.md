# Lifecycle paths

Use this page to look up what each `/sdlc` path does, which file it follows and which gates it has.
For how the lifecycle fits together and why, read [How a change travels](../explanation/development-lifecycle.md).

## Starting a run

- Every change goes through the `sdlc` skill (`.claude/skills/sdlc/SKILL.md`, `/sdlc <request>`, `/sdlc #<issue>` or `/sdlc` alone), which ADR 0082 records; ADR 0090 records the large, incident, deps, improve and measures paths and the feature flags and site notice they use.
  It is user-invoked only, and it follows Matt Pocock's skills from the `mattpocock-skills` plugin, pinned at version 1.3.1: it reads the ones a person must start and invokes the others.
- A run on a request in words and `/sdlc #<issue>` start with every check in `.claude/skills/sdlc/references/preflight.md`: the installed plugin version from `~/.claude/plugins/installed_plugins.json` and the skills the paths use, `docs/agents/issue-tracker.md` from `/setup-matt-pocock-skills`, a clean working tree, `gh auth status`, and one branch per change, cut from `origin/main` unless the current branch is fresh.
- `/sdlc release`, `/sdlc deps` and `/sdlc improve` change no files, so they run only the plugin and `gh` checks (an improve run's picked item runs the clean-tree and branch checks when it starts), and `/sdlc measures` and `/sdlc` alone run only the `gh` check.
- `/sdlc incident`, and `/sdlc #<issue>` on a `size:incident` issue, run only the `gh` check before the incident path, so a rollback waits on GitHub alone; the other checks run only while a fix is being built, from the owner's choice of a fix (or a data breach's code change) until its pull request merges.
- When a run that checks the plugin finds an installed version other than the pinned one, only `/sdlc deps`, a request that calls itself the plugin pilot and a request that moves the pin go on; every other such run stops and names `/sdlc deps` as the way to take the upgrade.

## Sizes

- `.claude/skills/sdlc/references/sizing.md` asks the privacy questions of `.claude/skills/sdlc/references/privacy.md` and proposes one of seven sizes, and the owner approves it; each size has its own path.

## Large changes and tickets

- The large path, `.claude/skills/sdlc/references/large.md`, runs a parent issue through requirements, design, spec and tickets (the owner approves the requirements, the spec and the ticket breakdown), merges the requirements' `GLOSSARY.md` and ADR changes in a `docs:` pull request of the parent's own before any ticket starts, publishes the tickets as sub-issues with native blocking links, in which each ticket that adds a migration blocks the next, and ends with a retro whose suggestions the owner approves one by one as tiny changes; the parent closes after its retro, once every ticket is closed.
- Each ticket is built on its own branch and pull request by `.claude/skills/sdlc/references/ticket.md`, in a fresh session the owner starts with `/sdlc #<ticket>`, or inside Orca by a worker that the parent's session hands it to through the `orchestration` skill.
  That worker is briefed with the ticket number and `ticket.md`, never `/sdlc`, because a user-invoked skill never starts another; its permission requests reach the owner, and one migration ticket runs at a time.
- When the parent's session runs, a ticket still at `stage:review` whose pull request the release stage's exact `Refs` query finds merged moves to `stage:release`, so a merge made on GitHub unblocks the tickets after it.
- When users must not see a large change until it is whole, its first ticket creates a flag in `apps/web/lib/flags.json` with `"on": false`, its last ticket sets `"on": true`, and a follow-up ticket removes it (`CODING_STANDARDS.md` standard 10).

## Incidents

- The incident path, `.claude/skills/sdlc/references/incident.md` (`/sdlc incident <what is broken>`), opens a `size:incident`, `p1` issue, has the owner choose between a rollback and the smallest fix (or, for a data breach, guides the owner through the [Breach plan](../how-to/respond-to-a-breach.md), whose steps on the server are all the owner's), confirms recovery with `scripts/ops-check.mjs`, drafts what users are told (for an outage the text of `DAYBOOK_NOTICE`, the landing-page site notice the owner sets on the server; for a breach the email the owner sends) and ends with a blameless postmortem, after which it closes the issue, which the release stage leaves open.
  Each of its decisions is a `/sdlc` comment on the issue, so `/sdlc #<n>` goes on at the first step not recorded, and an incident fix the owner chose to merge before CI's `e2e` finished is reported with e2e unverified by `.claude/skills/sdlc/references/pr.md`.

## Dependencies, improvements and measures

- The deps path, `.claude/skills/sdlc/references/deps.md` (`/sdlc deps`, run monthly), recommends merge, wait or close for each open Dependabot pull request, opens a `bug` issue for each new finding of CI's scheduled `security` job, and takes a newer plugin version through a pilot change before proposing to move the pin; it merges nothing.
- The improve path, `.claude/skills/sdlc/references/improve.md` (`/sdlc improve`), runs one sweep the owner chooses (Matt's `improve-codebase-architecture` survey, `bug-hunt` or `docs-drift`), and the one item the owner picks from its result gets an issue and goes on at its own size; the sweep changes no files.
- The measures run, `.claude/skills/sdlc/references/measures.md` (`/sdlc measures`, run monthly), asks the owner for the lowest 30-day uptime of the three UptimeRobot monitors (no UptimeRobot key is stored or given to an agent), runs `scripts/sdlc-measures.mjs` and posts its table as a comment on the pinned `Lifecycle measures` issue; sizing a new feature repeats its warning when 75% or more of the error budget is used.

## Personal data

- A change that collects a new kind of personal data, uses it for a new purpose, keeps it longer or shares it with a new party (asked at sizing, and again at a large change's spec) gets the `privacy-impact` label and a data note, always gets the security review, and holds the release until its own pull request updates the personal data register (`docs/reference/personal-data.md`), `/privacy`, `/delete-account` and the Google Play Data safety answers in [Publish on Google Play](../how-to/publish-on-google-play.md).
- The personal data register is the Article 30 record: one row per kind of personal data with its purpose, storage, readers, retention and deletion, written from the code, with each place a public text disagrees listed under Known differences with its `privacy-impact` issue.
- The register is `docs/reference/personal-data.md`, and a difference that the repository cannot settle is listed there as unconfirmed, with no issue (ADR 0091).

## Verify, review and pull request

- The paths share `.claude/skills/sdlc/references/verify.md` (`scripts/ci.sh`, and `scripts/e2e-ci.sh` with a screenshot for visible changes, each reported passed, failed or unverified), `.claude/skills/sdlc/references/review.md` (Matt's `code-review` against `CODING_STANDARDS.md`, the `claude-security` scan for security-relevant diffs, and an "Owner reads this diff" mark for encryption, sign-in, sessions, migrations and `deploy/`) and `.claude/skills/sdlc/references/pr.md` (push, a body from Matt's `pr` with a rollback line, and ready only when `gh pr checks` shows every check passed).

## Release and hotfix

- The release stage, `.claude/skills/sdlc/references/release.md` (`/sdlc release`, or `/sdlc #<issue>` at `stage:release`), checks the release PR that release-please labels `autorelease: pending`, which gets no CI: its diff touches only `CHANGELOG.md`, `.release-please-manifest.json` and `version.txt`, the latest push-triggered `CI` run on its base branch's head commit passed, the version matches the commit types (`CODING_STANDARDS.md` standard 4) and, for a hotfix, its branch's version, no `hotfix/*` branch waits unmerged into `main` (for a release from `main`), every break of the public API carries `!`, each open `privacy-impact` issue at `stage:release` has a merged pull request that changes the files `privacy.md` names, and any Google Play follow-up is named.
- After the owner merges the release PR, it watches the `Release` run, reports its `checks` and `build` jobs and the three lines of the release's `release.env` asset, waits for the owner to deploy by the [Deploy](../how-to/deploy-a-release.md) steps (with Matt's `wizard` when the owner wants a guided script), then records the deploy, runs `scripts/ops-check.mjs`, and sets each shipped `stage:release` issue to `stage:done` and closes it, except a `size:incident` issue, which stays open at `stage:release` until the incident path closes it after its postmortem.
- The hotfix route, `.claude/skills/sdlc/references/hotfix.md`, is taken when the owner wants a fix in production ahead of `main`'s unreleased changes (the bug path asks when the bug is live): when `route` prints a hotfix branch, the branch is cut from the deployed tag, the fix's pull request targets it, release-please releases it as the next PATCH, and a `bryznb7/merge-back-vX.Y.Z` branch merges `origin/main` into a copy of it for a pull request to `main` that the owner merges with a merge commit, never a squash, so `main` is never merged into the hotfix branch.

## Plan chain

- The `plan-chain` skill (`.claude/skills/plan-chain/SKILL.md`, `/plan-chain #<chain issue>`, user-invoked only) builds the SDLC plans left after Plan 2 (3 `quality`, 4 `lifecycle`, 5 `docs`), one session each, which ADR 0085 records.
  A session reads the chain issue's body and newest handoff comment, checks Docker, that the previous plan's PR merged, the month's Actions minutes (`gh api users/bryznb7/settings/billing/usage`, under 75% of the allowance) and, before Plan 4, the owner's `pilots: done`; writes the plan to `docs/superpowers/plans/` in a draft PR and waits for the owner's `plan-go` label unless waived; builds it with subagents; runs up to 3 review and fix waves; passes `ci.sh` or `npm test` and the PR checks; asks for review at one commit and merges with `gh pr merge --merge --match-head-commit` only when the `approved` label was added after that request, the `ci`, `e2e` and `security` checks passed, and the PR leaves the chain's own rules untouched; then waits for `main`'s CI on the merge commit.
  Its one handoff comment on the chain issue is edited at every step change, so a dead session leaves its state, and a session resumes another's plan only when that handoff is `stopped` or the owner says the old session is closed.
  It then posts its handoff and starts the next plan's session with `orca worktree create ... --surface terminal --prompt "/plan-chain #<chain issue>"`; it stops, sets the handoff to `stopped` and sends a push notification when a check fails, a finding survives 3 waves, `main`'s CI fails, a wait passes 7 days, or only owner tasks remain.

## Settings of Matt's skills

- `docs/agents/` holds the settings Matt's skills read: the GitHub issue tracker, the triage label names and the single-context domain docs.
