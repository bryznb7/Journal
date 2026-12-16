# Six Ruled Lines With Any Daily Question Implementation Plan

> **For agentic workers:** Steps use checkbox (`- [ ]`) syntax for tracking. Do not start Task 1 until the owner has answered the spec's open questions. This plan assumes option A.

**Goal:** The first-run journal leaf on a 390×844 phone shows at least six ruled lines whichever daily question is showing.

**Architecture:** One CSS value and tests. No API, route, storage or copy change.

**Spec:** `docs/superpowers/specs/2026-12-16-question-wrap-six-lines-design.md`

## Global constraints

- Phone only: desktop and Home question sizes stay as they are.
- Font sizes stay in rem (ADR 0080; `test/styles.test.ts` fails on a px font size).
- The e2e suite runs in CI (and for the owner); agents do not run it against a live stack.
- Before Task 1: `test -x apps/web/node_modules/.bin/tsx || npm --prefix apps/web ci`.

### Task 1: Failing regression test

**Files:** `apps/web/e2e/instant.spec.ts`

- [ ] In "the first-run welcome leaves six ruled lines…", after the welcome card is visible, compute the offset `k` in `0..13` for which `dailyPrompt(localDateString(), k)` is longest (import `dailyPrompt` from `../lib/dates`), click "Another question" `k` times, and wait for the question text to equal `dailyPrompt(today, k)`. Then measure the lines as today.
- [ ] Confirm that CI's mobile project fails on this branch before Task 2 (5 lines with the longest question).

### Task 2: Phone question size

**Files:** `apps/web/features/journal/day-editor.module.css`, `apps/web/test/styles.test.ts` (or the nearest test that pins day-editor CSS)

- [ ] Under `@media (max-width: 767px)`, set `.questionText` `font-size: 1.0625rem;` and keep `line-height: 1.625rem;`.
- [ ] Add a unit assertion that the phone block holds `.questionText` at `1.0625rem`.

### Task 3: Docs

**Files:** `docs/codebase/web.md`, `docs/codebase/testing.md`, `apps/web/DESIGN.md`

- [ ] State the phone question size wherever the docs give the journal type sizes, and say in `testing.md` that the six-line test shows the longest question.

### Task 4: Verify and commit

- [ ] `bash scripts/ci.sh` (or `npm test` and the web build, with the Go checks reported as unverified when Docker is missing); the e2e mobile project passes in CI.
- [ ] Commit `fix(web): keep six ruled lines on phones whatever the daily question`.
