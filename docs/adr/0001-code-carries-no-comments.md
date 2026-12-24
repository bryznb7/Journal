# 0001. Code carries no comments; decisions live in ADRs and shortcuts in issues

Status: Accepted.
Recorded: 2026-12-01.

## Context

By 2026-12-01 the code held 997 comments in 209 files: Go, TypeScript, SQL, shell, YAML, CSS and configuration.
Most restated what the code already said, some described code that had since changed, and some excused a shortcut (`-- shortcut:`, a lint suppression's reason, "for now") so that the shortcut stayed and was copied.
The few that recorded a real decision were scattered next to one call site, invisible from the others, and nothing checked that they were still true.
Agents write most of the code here, and they copy what they read, so each kind of comment spread.

## Decision

Code carries no comments.
A decision and its reasons go into an ADR in this folder, named by path and symbol, never by line.
A shortcut, workaround or lint suppression is a GitHub issue that says what is hacky and when it is fixed.
Operator how-to goes into a page under `docs/how-to/` (listed in the README "Production server" section) or a reference page of the code's area, found through `docs/reference/code-areas.md`.
Anything else is deleted.

`scripts/comments.mjs` finds comments in every tracked code file, and `test/comments.test.js`, run by `npm test`, compares the counts per file with `scripts/comments-baseline.json`.
The check fails when a file holds more comments than its baseline entry (a file with no entry holds none), and when an entry is higher than what is left, so every deletion is locked in with `node scripts/comments.mjs update`, which only ever lowers the baseline.
Tool directives are not comments: shebangs, `//go:` lines, sqlc `-- name:` annotations, Dockerfile parser directives and the `sw.js` precache hash.
A lint suppression counts as a comment, because it excuses the code under it.

The first sweep classified all 997 comments (plus one inside a script's embedded page): 493 tautologies, 332 decision records (now ADRs 0002 to 0058), 112 operator or developer notes (already in the docs, or moved there), 51 excuses (now issues #56 to #89), 8 stale.
What stayed is in the baseline: the 19 bare lint suppressions, each tracked by one of issues #74 to #76 and #78 to #82, and the two header lines of `scripts/db-counts.sql`, which tests pin byte for byte as the vetted privacy-safe query.

## Consequences

The reason for a non-obvious line is one step away: the ADR index, or a search of this folder for the file or symbol.
An ADR is kept current like the docs: a change that alters a recorded decision amends or supersedes its ADR in the same change.
A new comment fails `npm test`, the pre-push hook and CI; the only fix is to delete it, after moving what it knew.
Renaming or splitting a file that still has baseline entries means moving the entry to the new path.
`/delete-comment` (`.claude/skills/delete-comment/`) repeats the sweep for whatever is left.

## Code

- `scripts/comments.mjs`: `scanText`, `scanRepo`, `compare`
- `scripts/comments-baseline.json`
- `test/comments.test.js`
- `.claude/skills/delete-comment/SKILL.md`
