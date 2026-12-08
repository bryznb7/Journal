# 0075. A control's accessible name is its visible text, with extra words visually hidden

Status: Accepted.
Recorded: 2026-12-08.
Related: [0044](0044-keyboard-focus.md), [0045](0045-colour-never-only-signal.md).

## Context

Speech input users name a control by the words they see, so WCAG 2.5.3 (Label in Name) asks that a control's accessible name contain its visible text.
An `aria-label` replaces the visible text and drifts from it: the week strips, the sidebar account button and the version list said "Wednesday 2 December" or "Account menu for …" while showing "Wed 2" or a name and an address.
axe and some screen readers join the text of inline elements such as `span`, `strong` and `small` without a space, so a label written to match still fails when the visible pieces sit in separate spans.
Text marked `aria-hidden` but drawn on screen still counts as visible text for this check.

## Decision

A control with visible words takes its name from its content, and no `aria-label`.
Words the name needs that the screen does not show (", 19 words", ", not written", ", write today’s page", "Account menu for ", "Show version 2 of 5, saved ") are `visually-hidden` spans placed in reading order, including the separators between visible pieces.
A visible piece that only repeats the hidden text, such as Home's bare word count, is `aria-hidden`.
`aria-label` is kept for controls that show no words (the icon search button, the phone avatar, Collapse sidebar), and where a control shows a word its label starts with that word ("Search your journal").
Glyphs inside a named control that are not part of its name, the key hint ("Ctrl K") and the avatar initial, are CSS generated content from a data attribute (`data-keys`, `data-initial`), so no tool or speech user takes them for the label.

## Consequences

Unit tests check for the hidden spans and for the absence of `aria-label` on these links, and e2e tests read names with `toHaveAccessibleName`, not the attribute.
A new visible word inside one of these controls changes its name, so it is placed where it reads correctly.
Generated content is not copied or found with the browser's find, which suits key hints and initials and nothing else.

## Code

- `apps/web/features/dashboard/home-view.tsx`: `Week`
- `apps/web/features/review/week-page.tsx`: `WeekView`
- `apps/web/components/app-shell.tsx`: `accountToggle`, `avatar`, the sidebar search button's `kbd`
- `apps/web/components/app-shell.module.css`: `.kbd::before`, `.avatar::before`
- `apps/web/features/journal/version-history-dialog.tsx`: the version pick buttons
