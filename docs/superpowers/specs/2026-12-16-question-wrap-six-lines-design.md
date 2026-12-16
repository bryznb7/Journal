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
- Measured in Chromium with the bundled Figtree embedded as a data URL, at 700 weight and -0.015em letter-spacing. An earlier table in this spec loaded the font from a `file://` URL, which Chromium refuses, so it measured a fallback font and underestimated every width. CI confirmed the corrected numbers: at 17px the longest question still took two lines (52px) in a 320px question box.

| Size | Longest question | Width | Questions over 320px |
|---|---|---|---|
| 18px (main) | "What is one thing you do not want to forget?" | 359.3px | 3 |
| 17px | same | 339.3px | 2 |
| 16px | same | 319.4px | 0 (0.6px to spare) |
| 15.5px | same | 309.4px | 0 (10.6px to spare) |
| 15px | same | 299.4px | 0 |

- At 18px the three that wrap are "What is one thing you do not want to forget?", "What moment would you like to remember?" (351.5px) and "What did you learn about yourself today?" (330.7px), so the test fails on about three days in fourteen.

## Design (recommended: option A)

**A. Smaller phone question text.** Under `max-width: 767px`, `.questionText` becomes .96875rem (15.5px), keeping line-height 1.625rem. Every current question fits on one 320px line with 10.6px to spare, and the ruled-line rhythm is unchanged. It is a 2.5px visual change on phones only. The first version of this spec said 17px, from the wrong measurement above; 17px still wraps two questions.

**B. Tighter spacing when the welcome card shows.** Recover 26px above the editor on phones while the card is visible, for example from the card's and the question's margins. This keeps six lines even with a two-line question, but a 26px cut is a visible change to a layout tuned in a7ea20a.

**C. Test only.** Pin the test to a day with a short question. CI goes green, but phone users keep seeing five lines on long-question days, so this hides the bug.

**Regression test (for A or B).** The e2e test computes, for today's date, the "Another question" count that brings up the longest question (`dailyPrompt` imported from `lib/dates`), clicks "Another question" that many times, and then asserts at least six ruled lines. That makes it fail today on `main` for the right reason, and on every day until the fix lands. A unit test pins `.questionText`'s phone font size, so a later edit cannot silently break the guarantee.

## Acceptance criteria

- AC-1: on the mobile e2e project, with the longest question showing, the first-run leaf shows at least six ruled lines, on any date.
- AC-2: the test fails on `main` before the fix (it shows the longest question, which wraps at 18px).
- AC-3: under `max-width: 767px`, `.questionText` is .96875rem with line-height 1.625rem (option A).
- AC-4: `docs/codebase/web.md` and `apps/web/DESIGN.md` state the phone question size where they state type sizes; `docs/codebase/testing.md` says the test uses the longest question.
- AC-5: `bash scripts/ci.sh` passes.

## Owner decisions

1. **Option.** Answered 2026-12-16: A, a smaller phone question size so every question fits one line. The size is 15.5px; the 17px first proposed rested on a wrong measurement and still wraps two questions.
2. **Future questions.** Not answered, so no length cap for now; the e2e test, which always shows the longest question, is the check.
