# 0092. Docs pages hang under one list of code areas, and a check compares them with their source where one can

Status: Accepted.
Recorded: 2026-12-24.
Related: [0001](0001-code-carries-no-comments.md), [0083](0083-documentation-is-code-in-four-kinds.md), [0087](0087-quality-checks-ratchet-against-main.md), [0091](0091-documentation-starts-with-a-security-contact-a-register-and-the-runbook.md).

## Context

ADR 0083 split the docs into four kinds, and ADR 0091 moved the first pages.
The rest of the content sat in six area files under `docs/codebase/`, which the `bug-hunt` and `docs-drift` sweeps also used as their list of areas.
Moving that content into about seventy pages takes the list away, and a page that no sweep reads can go stale without anyone noticing.
Nothing described the database schema except the migrations themselves, and the Google writing style of ADR 0083 was only a review judgement.

## Decision

`docs/reference/code-areas.md` replaces `docs/codebase/`: one section per area lists its code and its pages, and the sweeps, `/delete-comment` and the review step read it.
`npm test` fails when a page in any of the four folders is under no area, or missing from its folder's index.
`docs/CODEBASE.md` stays as a short way in, because `AGENTS.md` names it.

`docs/reference/database-schema.md` is generated: `scripts/schema-doc.sh` migrates a throwaway PostgreSQL and writes the page from its catalog, so it never reads a stack with real data.
`scripts/ci.sh` generates it again and fails on a difference, the same shape as the sqlc drift check.

Vale checks the writing style in `scripts/ci.sh`, not in `npm test`, because it needs a binary that `npm test` cannot fetch.
It runs from a Docker image, as the other linters there do, pinned by digest and with the network off.
The Google style package 0.8.0 (MIT licence, sha256 `b30d78b6a574c998dacb96a42c67b7820160ec570d8ea19dc2d322b227ca78f1`) is kept as its release zip: unpacked, its commented YAML files would count against ADR 0001.
A configuration that loads no rule would report nothing and pass, so the script first lints a sentence with a known fault and fails when Vale misses it.
Every rule that is on fails the check, whatever level the style gives it, and nothing is baselined.
Fifteen rules are off in `.vale.ini`:

- `Acronyms`, `Anthropomorphism`, `Colons`, `ExcessiveClaims`, `Parens`, `Passive`, `Semicolons`, `Timeless` and `WordListCase` match a word or mark that is only sometimes a fault, and almost every match here was not one;
- `Contractions`, `ListCapitalization`, `OxfordComma` and `Spelling` ask for a style these docs do not use: they write words out, begin list fragments in lower case, leave out the serial comma and spell British;
- `Quotes` moves punctuation inside quotation marks, which changes a label that a page quotes exactly;
- `CodeLineLength` limits diagram and command lines.

Quoted and bold text is not checked, because it holds labels of the app.
ADRs are not checked, because they are records and not pages to keep rewriting, and `AGENTS.md` is not, because it is the owner's.

## Consequences

A new page needs a row in its folder's index and in `docs/reference/code-areas.md`, or `npm test` fails.
A migration needs `bash scripts/schema-doc.sh write` in the same change.
Vale catches little beyond word choice, headings and tense, so plain writing stays a review judgement (`CODING_STANDARDS.md` standard 9).
Dependabot sees neither the Vale image nor the style zip, so the monthly upkeep bumps both by hand.
A label written without quotes or bold can be reported, and the fix is to quote it.

## Code

- `docs/reference/code-areas.md` and `docs/CODEBASE.md`.
- `apps/web/test/docs.test.ts`: the index and area checks.
- `scripts/schema-doc.sh`, `scripts/schema-doc.sql` and `docs/reference/database-schema.md`.
- `scripts/prose.sh`, `.vale.ini` and `.vale/`.
- `scripts/ci.sh`: the steps "prose lint" and "database schema reference".
