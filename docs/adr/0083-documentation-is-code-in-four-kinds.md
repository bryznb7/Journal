# 0083. Documentation is code, in four kinds

Status: Accepted.
Recorded: 2026-12-21.
Related: [0082](0082-changes-go-through-sdlc.md).
Spec: `docs/superpowers/specs/2026-12-21-nowment-sdlc-design.md`, section Documentation.

## Context

Nowment's docs live in the repository, but each file mixes several kinds of material.
`README.md` is mostly the production runbook, and the area files under `docs/codebase/` mix reference facts, explanation and how-to steps in long lines.
Reference facts buried in explanation go stale first, and a reader looking for one kind has to read through the others.
The owner requires the documentation to follow professional practice.

## Decision

Docs are code: they live in the repository, change in the same pull request as the code they describe, are reviewed with it, and are checked by CI.
Each page is exactly one Diátaxis kind: a tutorial under `docs/tutorials/`, a how-to under `docs/how-to/`, reference under `docs/reference/`, or explanation under `docs/explanation/`; ADRs stay in `docs/adr/`.
Reference is generated from the code where a tool can do it, such as the HTTP API as an OpenAPI document checked against the real routes, and written by hand only where nothing can generate it.
Architecture diagrams follow the C4 model as Mermaid text, with the container diagram marking the end-to-end encryption trust boundary.
A folder is created when its first page moves in, never empty in advance.
Docs follow the Google developer documentation style guide, in plain words.

## Consequences

Moving today's content into the four kinds is the first item of the improvement pass, one page at a time.
The area files under `docs/codebase/` stayed authoritative until their pages moved; `docs/reference/code-areas.md` replaced the folder.
Whether a page is the right kind is a review judgement, not a folder check.
`README.md` shrinks to what Nowment is, how to start it, and links, once the runbook moves to how-to pages.

## Code

- `CODING_STANDARDS.md`: standards 1 (docs move with the code), 2 (one kind per page) and 9 (plain docs).
- `apps/web/test/docs.test.ts`: the one-sentence-per-line check on `docs/CODEBASE.md` and the tutorial, how-to, reference and explanation pages.
- `test/docs-paths.test.js`: relative links, named paths in `docs/CODEBASE.md`, the four folders, the root files and the skills, and pointers to a moved README section.
- `apps/web/test/markdown-lint.test.ts` and `.markdownlint.json`: the Markdown linter (ADR 0091).
- `test/architecture.test.js`: the C4 diagrams in `docs/explanation/architecture.md`.
- `docs/reference/openapi.yaml` and `apps/web/test/openapi.test.ts`: the HTTP API, checked against the real routes (ADR 0095).
