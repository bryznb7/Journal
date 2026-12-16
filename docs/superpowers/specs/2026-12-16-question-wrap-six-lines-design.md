# Six Ruled Lines With Any Daily Question Design

## Goal and boundary

**Problem.** On a 390×844 phone, the first-run journal leaf promises at least six ruled lines below the welcome card (commit a7ea20a; `docs/codebase/testing.md`, ADR 0073). The promise breaks on days whose daily question wraps to two lines: the editor starts 26px lower and the leaf shows five lines. The e2e test `instant.spec.ts` › "the first-run welcome leaves six ruled lines…" therefore fails on those days, on `main` too. It failed on PR #108 on 2026-12-16, whose question is "What is one thing you do not want to forget?".

**Who it is for.** A new person on a phone, opening today's leaf for the first time.

**In scope.**
- Every daily question fits on one line on a 390px phone at Standard text size, so the first-run leaf keeps six ruled lines on every day and after any "Another question".
- A deterministic regression test that checks the longest question, not whichever one today happens to bring.

**Non-goals.**
- Rewording or removing questions.
- Larger text sizes (Settings › Text size, ADR 0080) and phones narrower than 390px: the six-line promise has only ever been stated for 390×844 at Standard size.
- The desktop and Home layouts, where the question already has room.

## Current evidence

- `apps/web/features/journal/day-editor.module.css`: `.questionText` is 1.375rem; under `@media (max-width: 767px)` it is 1.125rem (18px) bold, with line-height 1.625rem (26px) and letter-spacing -0.015em.
- At 390px the leaf body is 320px wide: `#main-content` has 1rem side padding on phones (`app/globals.css:253`), the leaf has a 1px border, and the editor has 18px side padding.
- `dailyPrompt(date, offset)` in `apps/web/lib/dates.ts` cycles through 14 questions; "Another question" moves the offset.
- Measured in Chromium with the bundled Figtree at 700 weight and -0.015em letter-spacing:

| Size | Longest question | Width | Questions over 320px |
|---|---|---|---|
| 18px (today) | "What is one thing you do not want to forget?" | 330.6px | 2 |
| 17.5px | same | 321.5px | 1 |
| 17px | same | 312.3px | 0 |
| 16px | same | 293.9px | 0 |

- The two that wrap at 18px are "What moment would you like to remember?" and "What is one thing you do not want to forget?", 2 of 14, so the test fails on about one day in seven.

## Design (recommended: option A)

**A. Smaller phone question text.** Under `max-width: 767px`, `.questionText` becomes 1.0625rem (17px), keeping line-height 1.625rem. Every current question fits on one 320px line with 7.7px to spare, and the ruled-line rhythm is unchanged. It is a 1px visual change on phones only.

**B. Tighter spacing when the welcome card shows.** Recover 26px above the editor on phones while the card is visible, for example from the card's and the question's margins. This keeps six lines even with a two-line question, but a 26px cut is a visible change to a layout tuned in a7ea20a.

**C. Test only.** Pin the test to a day with a short question. CI goes green, but phone users keep seeing five lines on long-question days, so this hides the bug.

**Regression test (for A or B).** The e2e test computes, for today's date, the "Another question" count that brings up the longest question (`dailyPrompt` imported from `lib/dates`), clicks "Another question" that many times, and then asserts at least six ruled lines. That makes it fail today on `main` for the right reason, and on every day until the fix lands. A unit test pins `.questionText`'s phone font size, so a later edit cannot silently break the guarantee.

## Acceptance criteria

- AC-1: on the mobile e2e project, with the longest question showing, the first-run leaf shows at least six ruled lines, on any date.
- AC-2: the test fails on `main` before the fix (it shows the longest question, which wraps at 18px).
- AC-3: under `max-width: 767px`, `.questionText` is 1.0625rem with line-height 1.625rem (option A).
- AC-4: `docs/codebase/web.md` and `apps/web/DESIGN.md` state the phone question size where they state type sizes; `docs/codebase/testing.md` says the test uses the longest question.
- AC-5: `bash scripts/ci.sh` passes.

## Open questions for the owner

1. **Option.** A (17px phone question text, recommended), B (tighter spacing), or C (test only)?
2. **Future questions.** Should a unit test cap a new question's length (for example at 44 characters, the longest today) so a new one cannot bring the wrap back? Font width is not character count, so the e2e test remains the real check.
