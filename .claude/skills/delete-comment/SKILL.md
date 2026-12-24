---
name: delete-comment
description: Remove code comments under the no-comments rule - classify each one (tautology, stale, excuse, decision record), delete it, file an issue for each excuse, move each decision record into an ADR under docs/adr/, then lower the comment ratchet. Use when the owner types /delete-comment, optionally with paths, or asks to clear comments or lower the comments baseline.
---

# Delete comments

Comments are banned in this repository.
`scripts/comments.mjs` finds them in every tracked code file, and `scripts/comments-baseline.json` is the ratchet: a file may hold at most its baseline count, files missing from the baseline hold none, and the root `npm test` (`test/comments.test.js`) fails when a count rises or when the baseline is higher than what is left.
This skill clears the comments that are left, one area at a time, without losing anything a comment knew.

Arguments: paths or directories to clear (`/delete-comment apps/api/internal/push`).
With none, clear everything `node scripts/comments.mjs list` shows, one area at a time.
For a sweep across many areas, split the files into disjoint areas and give each to its own agent with this file as the brief; have them write ADR and issue drafts and a ledger for you to merge, number and file, since parallel agents would collide on ADR numbers.

## 1. List

```bash
node scripts/comments.mjs list <paths...>   # every comment, as file:line: [kind] text
node scripts/comments.mjs stats             # totals per language
```

`kind` is `comment` or `suppression` (a lint suppression such as `eslint-disable-next-line`).
Tool directives are not listed and are not comments: shebangs, `//go:build` and `//go:embed`, `/// <reference`, sqlc's `-- name: X :one`, Dockerfile parser directives and the `// precache-hash:` line that `apps/web/test/service-worker.test.ts` reads.

Read each file around every comment before you judge it.

## 2. Classify each comment

| Category | Test | Action |
|---|---|---|
| **Tautology** | It restates what the code, a name, a test title or the next line already says: section banners (`/* Lists */`), paraphrases (`// load the settings`), parameter lists. A reader who knows the language and the tool loses nothing when it goes. | Delete it. |
| **Stale** | It names something that no longer exists or no longer matches the code: a removed function, file, design (Clerk, SQLite), number, order or behaviour. Check the claim against the code with grep before you call it stale. | Delete it. If the code is now wrong and the comment right, that is a bug: stop and report it instead. |
| **Excuse** | It admits a shortcut, workaround, limitation or hack and so lets weaker code stay: `shortcut:`, "for now", "until", "good enough", "the rule cannot see past", "observed on the live stack", a known failure mode left unhandled, two copies that must be "changed together", and every lint suppression's reason. | Delete it and file one issue per hack (section 4). A suppression directive cannot go until the code is fixed: delete only its ` -- reason` text, keep the bare directive, and let the issue track removing it. |
| **Decision record** | It records an important, non-obvious choice and why: a security, privacy or tenancy rule, a compatibility constraint, a format or protocol fixed by something outside the repository, a performance trade-off, an invariant another file relies on. The test: without it, a careful engineer could reasonably "fix" the code into a bug. | Move it into an ADR (section 3), then delete it. |

Operator or developer how-to (usage headers, cron lines, the variable notes in `deploy/.env.example`) is not commentary on code.
If a page under `docs/how-to/` (listed in the README "Production server" section) or a page of the code's area in `docs/reference/code-areas.md` already says it, it is a tautology; otherwise move it to the matching how-to page, or a new one listed there, or to the area's reference page, one sentence per line, then delete it.

When in doubt between tautology and decision record, ask whether the reason would survive a refactor by someone who never saw the comment.
If it would not, it is a decision record.
Write down only reasons the comment, the code, a test or a spec under `docs/superpowers/` actually gives; an ADR never carries a guessed rationale.

Keep a ledger as you go, one row per comment: path, line, category, where it went (ADR, issue, doc, or why it stayed), and its first words.
The report's counts come from it.

### Comments that must stay

Leave a comment in place, and in the baseline, when deleting it would break something:

- `scripts/db-counts.sql` is the vetted privacy-safe query, pinned byte for byte to `main` by `test/ops-check.test.js` and by hash in `apps/web/test/operations.test.ts`; it changes only with the owner.
- A suppression directive whose underlying fix is not done yet (keep the bare directive, as above).
- Any comment a test or script reads: grep for its text in `test/`, `apps/web/test/`, `apps/*/**/*_test.go` and `scripts/` before deleting.
  If a test slices on a comment as a marker, or checks that a file's header documents something, point the test at a code token or at the docs in the same change, and check it still compares real text rather than empty strings.

Files with side effects when their bytes change:

- `apps/web/public/` files listed in `PRECACHE` in `apps/web/public/sw.js` are hashed into its `// precache-hash:` line.
  After editing one, recompute the hash as `apps/web/test/service-worker.test.ts` does, bump `CACHE`, and update the cache-name pins in that test, in `apps/web/test/docs.test.ts` and in `docs/reference/installed-app.md`.
- Comments inside template strings that hold another language (such as an HTML page that a script serves) are invisible to the scanner but are still comments: delete them too.

## 3. Decision records become ADRs

ADRs live in `docs/adr/`, numbered `NNNN-kebab-title.md`, with the index in `docs/adr/README.md`.
Before writing a new one, read the index: if an ADR already holds the decision, add to it instead.
One ADR holds one decision, or a few tightly linked ones under one theme; never a grab bag.
Write one sentence per line, in the repository's plain style, and name code by path and symbol, never by line number.

```markdown
# NNNN. <Decision in a short sentence>

Status: Accepted.
Recorded: <date>, from code comments.

## Context

<The forces: what made the obvious approach wrong.>

## Decision

<What the code does and must keep doing.>

## Consequences

<What this costs or forbids; what to change together.>

## Code

- `<path>`: `<symbol>`
```

Add the row to the index table.

## 4. Excuses become issues

File one issue per hack with `gh api repos/bryznb7/Journal/issues -f title=... -f body=...`; a hack repeated in several places is one issue listing every place.
Link each place as a permalink to the commit before your change (`https://github.com/bryznb7/Journal/blob/<sha>/<path>#L<line>`), so the line still points at the deleted comment.
Title it as the fix, in the imperative ("Index journal search instead of building tsvectors per query").
Open the body with one line saying the comment was deleted under ADR 0001, then the sections **Where** (permalinks and symbols), **The comment** (quoted verbatim), **What is hacky**, **Fix** and **Done when**.
End it with the footer the session requires for GitHub posts.
Issues #56 to #89 are the first sweep's, in that shape.
Search open issues first (`gh api -X GET search/issues -f q='repo:bryznb7/Journal is:issue is:open <words>'`) and add to an existing one instead of filing a duplicate.

## 5. Delete cleanly

- Delete the whole comment and nothing else: no code token changes.
  A trailing comment goes with the spaces before it; a JSX comment goes with its `{}`.
- Do not leave two blank lines in a row, or a blank line straight after an opening brace.
- Do not edit generated code (`apps/api/internal/postgres/gen/`).
  sqlc copies comments in `apps/api/db/queries/*.sql` into it, so after editing a query file run the sqlc line from `scripts/ci.sh` with `generate` in place of `diff`.
- Run `gofmt` on changed Go files: a deleted line can change how a block aligns.
- If a page under `docs/` or the README points at a comment ("see the comment in deploy/Caddyfile", "its header holds the commands"), rewrite that sentence to point at the ADR or state the fact itself.

## 6. Lock in and verify

```bash
node scripts/comments.mjs update   # lowers the baseline to what is left; it never raises it
node scripts/comments.mjs          # the check the tests run
```

Then pass the verification gate in `AGENTS.md` and commit with the counts per category, the ADRs added and the issues filed.
Never raise a baseline entry by hand to get a comment in; the only fix for a failing check is deleting the comment.

## Report

End with a table of comments per category, the ADRs added or extended, the issues filed with their numbers, what stayed and why, and the lines removed (`git diff --shortstat`).
