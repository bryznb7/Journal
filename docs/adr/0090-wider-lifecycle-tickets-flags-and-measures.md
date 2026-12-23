# 0090. The wider lifecycle runs tickets as pull requests, hides unfinished work behind runtime flags, and measures itself from GitHub

Status: Accepted.
Recorded: 2026-12-23.
Related: [0029](0029-runtime-settings-per-request.md), [0082](0082-changes-go-through-sdlc.md), [0084](0084-releases-are-semver-images-deployed-by-digest.md).
Spec: [the SDLC design](../superpowers/specs/2026-12-21-nowment-sdlc-design.md), sections Sizes, The full cycle (large), Feature flags, Gap fillers, Incidents, Privacy impact, Measuring the lifecycle and Constraints.

## Context

Until Plan 4, `/sdlc` built only the tiny, small and bug paths, and stopped at the large, incident, deps and improve sizes.
The design's large path takes a change through requirements, design, spec and tickets, and ships each ticket on its own, so unfinished work reaches `main` in pieces and must stay hidden from users until it is whole.
Its Feature flags section asks for flags kept in the existing runtime settings, which the web server reads per request, so a setting changes without a rebuild (ADR 0029).
Its Incidents section asks for a way back first and a word to users while the site is down, and its Measuring the lifecycle section asks for a monthly SLO error budget and the DORA measures.
A user-invoked skill never starts another (ADR 0082), so `/sdlc` cannot hand a ticket to a worker by starting `/sdlc` there.
The repository is private on GitHub Free, so the only records the lifecycle has are issues, pull requests and the deploy log of GitHub Deployments (ADR 0084).
Every running stack may hold real journals, so no measure or sweep may read one.

## Decision

Feature flags live in the web only: `apps/web/lib/flags.json` lists each flag with its creation date, its issue and whether it is on, and `DAYBOOK_FLAGS`, a comma-separated list of registered lower-case names read per request, turns more of them on.
A change's first ticket creates its flag off, its last ticket sets `"on": true`, a follow-up ticket removes it, the e2e stack turns every flag on, and the API gets flags only when a change first needs one there.
The site notice, `DAYBOOK_NOTICE`, shows on the signed-out landing page only, as one line of plain text cut at 280 characters, and changes when `web` restarts, with no rebuild and no deploy.
Each ticket of a large change is built on its own branch and pull request by `.claude/skills/sdlc/references/ticket.md`: inside Orca the parent's session briefs each worker with the ticket number and that file, never with `/sdlc`, and outside Orca the owner runs `/sdlc #<ticket>` in a fresh session, which resumes the ticket at `stage:build`.
`/sdlc measures` asks the owner each month for the lowest 30-day uptime of the three UptimeRobot monitors; no UptimeRobot key is stored in the repository or given to an agent.
The `bug-hunt` and `docs-drift` sweeps start one Sonnet finder per area file under `docs/codebase/` and, for each finder that returns candidates, one Opus verifier at high effort, which tries to refute each of them.
A candidate the verifier can neither confirm nor refute is listed as unverified, never dropped.
The monthly routine in `docs/how-to/operate-the-server.md` keeps only what Dependabot and CI cannot do, the restore drill and the pins Dependabot cannot see, followed by `/sdlc deps`, which recommends merge, wait or close for each Dependabot pull request and merges nothing.
A change that collects new personal data, uses it for a new purpose, keeps it longer or shares it with a new party gets `privacy-impact`, and its release waits for its own pull request to update `/privacy`, `/delete-account` and the Google Play Data safety answers in `docs/how-to/publish-on-google-play.md`; until Plan 5 writes the personal data register, the check names the register as missing.
A large change's parent issue closes after its retro, once every sub-issue is closed; each ticket closes through the release stage, and an incident issue stays open through the release until its postmortem closes it.
The DORA measures are read from the deploy log, issues and pull requests only: a deploy fails when the next record is a rollback or a `size:incident` issue opens before the next record, recovery time runs from an incident issue's creation to the first deploy or rollback record after it, and a rework deploy is the first deploy after an incident opened.
A measure with no data prints `none yet`, never 0.

## Consequences

Turning a flag off again in production is a rollback to the previous release, because the setting only turns flags on; a runtime off switch would need a `-name` syntax.
The e2e run sees every flag on, so only a flag's unit tests see it off, which `CODING_STANDARDS.md` standard 10 requires.
A new notice reaches visitors only after the owner restarts `web` on the server, and signed-in people never see it.
Outside Orca the tickets of a large change run one at a time, each in a session the owner starts.
The error budget depends on the owner giving the uptime figure each month; without it the report's budget reads `none yet`, and the `/sdlc measures` run reports the budget as unverified.
A full sweep costs six Sonnet finders and up to six Opus verifiers at high effort, one per area file, so adding an area file adds a pair.
The measures are only as complete as the deploy log, and lead time leaves out what the first recorded deploy shipped, because what production ran before it is unknown.

## Code

- `apps/web/lib/flags.json` and `apps/web/lib/flags.ts`: `enabledFlags`, `flagOn`.
- `scripts/flags.mjs`: `registryProblems`, `staleFlags`, and the `all`, `stale` and `check` commands.
- `apps/web/features/landing/site-notice.tsx` and `apps/web/features/landing/site-notice.module.css`: `noticeText`, `SiteNotice`; `apps/web/app/page.tsx`: `Home`.
- `deploy/compose.yaml`: `DAYBOOK_FLAGS` and `DAYBOOK_NOTICE` on the `web` service; `scripts/e2e-ci.sh` sets both.
- `scripts/sdlc-measures.mjs`: `sloBudget`, `dora`, `formatReport`, `toRecord`, `shippingRecord`, `shippedChanges`.
- `.claude/skills/sdlc/references/large.md`, `ticket.md`, `privacy.md`, `incident.md`, `deps.md`, `improve.md` and `measures.md`: the paths.
- `.claude/skills/bug-hunt/SKILL.md` and `.claude/skills/docs-drift/SKILL.md`: the sweeps.
- `CODING_STANDARDS.md`: standard 10.
- `docs/how-to/operate-the-server.md`: Site notice, Monthly and Measures.
- `test/flags.test.js`, `apps/web/test/flags.test.ts`, `apps/web/test/site-notice.test.ts`, `apps/web/e2e/public-pages.spec.ts` ("the signed-out landing page shows the site notice in both themes"), `test/sdlc-measures.test.js` and `test/skills.test.js`.
