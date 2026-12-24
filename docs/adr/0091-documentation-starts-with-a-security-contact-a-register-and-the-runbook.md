# 0091. Documentation starts its move with a security contact, a data register and the runbook

Status: Accepted.
Recorded: 2026-12-23.
Related: [0083](0083-documentation-is-code-in-four-kinds.md), [0084](0084-releases-are-semver-images-deployed-by-digest.md), [0090](0090-wider-lifecycle-tickets-flags-and-measures.md).
Spec: [the SDLC design](../superpowers/specs/2026-12-21-nowment-sdlc-design.md), sections Documentation, Privacy impact and Files this creates or changes.

## Context

ADR 0083 made docs code in four Diátaxis kinds, checked by CI, and moved one page at a time, but no page had moved and `README.md` was still mostly the production runbook.
The design also asks for a vulnerability contact, a personal data register and C4 diagrams, and Nowment had none of them.
The Markdown linter was deferred from the quality work (Plan 3) to this move.
The privacy check of ADR 0090 had to name the personal data register as missing until it existed.
The owner accepted the rulings of the plan for this change when the plan's pull request merged.

## Decision

`/.well-known/security.txt` takes its `Contact` from `DAYBOOK_CONTACT_EMAIL`, the address `/help` and `/delete-account` show, answers 404 when that setting is unset or invalid, sets `Expires` 30 days after the request's UTC day, and names no encryption key or policy.
`Canonical` appears only when `DAYBOOK_ORIGIN` is an `https:` URL with no path, so `deploy/compose.yaml` also passes that setting to the `web` service.
`SECURITY.md` names no address, points to `security.txt`, promises a first reply within 7 days and supports only the deployed release.
The personal data register describes what the code does.
Where `/privacy`, `/delete-account` or the Google Play Data safety answers say something else, the register follows the code and lists the difference: each confirmed one has a `bug`, `privacy-impact` issue (#134 to #146), five that the repository cannot settle are listed as unconfirmed with no issue, and no product text changes here.
The architecture diagrams are Mermaid that GitHub renders, with no renderer in CI: the syntax was checked once with `@mermaid-js/mermaid-cli`, and a test pins that there are two diagrams and that the encryption boundary holds only the browser app and the service worker.
The Markdown linter is the `markdownlint` library run by a unit test in `apps/web`, because `npm test` installs nothing at the root.
It lints the tracked maintained Markdown with the default rules except MD013 (line length), configured in `.markdownlint.json`, with inline disable comments ignored, and its findings were fixed rather than baselined.
The runbook moved in one change, because its sections cite each other, and the `README.md` section Production server now lists the new pages.
The rest of the move is parent issue #147 with one sub-issue per page or item (#148 to #161), of which #161, the runbook move, closes with this change.
`docs/how-to/`, `docs/reference/` and `docs/explanation/` follow the rules of the codebase docs: one sentence per line, and every named path exists.
Every maintained file that pointed to a moved README section now points to the new page, ADR 0001 and `/delete-comment` send operator how-to to `docs/how-to/`, and `docs/superpowers/` stays as history, where `handoff.md` has since moved.

## Consequences

`security.txt` follows `DAYBOOK_CONTACT_EMAIL` and disappears when it is unset, and its `Expires` cannot go stale while the site runs.
The register must change with every `privacy-impact` change, so the privacy check now names it instead of reporting it missing.
The public texts stay wrong where the register says so until the owner fixes those issues.
The area files under `docs/codebase/` stayed authoritative until their own sub-issues moved them.
A diagram with broken Mermaid syntax passes CI and shows as code on GitHub, so syntax is checked only by hand.
A new Markdown file is linted only once git tracks it.
A test fails when a maintained doc or a skill names a README section that moved.

## Code

- `apps/web/app/.well-known/security.txt/route.ts`: `GET`; `apps/web/lib/security-txt.ts`: `securityTxt`.
- `deploy/compose.yaml`: `DAYBOOK_ORIGIN` on the `web` service.
- `apps/web/test/security-txt.test.ts`.
- `SECURITY.md`.
- `docs/reference/personal-data.md`: the register.
- `docs/explanation/architecture.md` and `test/architecture.test.js`.
- `.markdownlint.json` and `apps/web/test/markdown-lint.test.ts`.
- `docs/how-to/README.md`, `docs/how-to/back-up-the-local-database.md`, `docs/how-to/launch-the-production-server.md`, `docs/how-to/migrate-the-pc-data-to-the-server.md`, `docs/how-to/deploy-a-release.md`, `docs/how-to/roll-back-a-release.md` and `docs/how-to/restore-production.md`.
- `docs/how-to/run-the-restore-drill.md`, `docs/how-to/operate-the-server.md`, `docs/how-to/respond-to-a-breach.md`, `docs/how-to/rotate-secrets.md`, `docs/how-to/invite-someone.md` and `docs/how-to/publish-on-google-play.md`.
- `docs/reference/README.md`, `docs/reference/backups.md` and `docs/reference/production-settings-edge-cases.md`.
