# 0080. App text is sized in rem so one per-device Text size scales it

Status: Accepted.
Recorded: 2026-12-15.
Related: [0073](0073-instant-shell-and-settled-regions.md), [0075](0075-accessible-names-from-visible-text.md).
Spec: `docs/superpowers/specs/2026-12-15-plain-and-easy-ux-design.md`.

## Context

The owner wants people of every age to read Nowment without help, and most help and meta text was 13px grey.
The app set every font size and line height in px, so neither a browser's default font size nor an in-app choice could make the words bigger, and the editors draw ruled lines that must stay in step with the line height.
Scaling the page with CSS `zoom` would also shrink the layout width, so a 360px phone would lay out as a 277px one.

## Decision

Every font size and line height in the app's CSS (`app/`, `components/` and `features/`, except the landing page and the print page) is written in `rem`, and the editors' ruled backgrounds and minimum heights use the same `rem` steps.
Settings > Appearance > Text size (Standard, Large, Largest) is kept per device in `localStorage` as `daybook:text-size` (`lib/text-size.ts`) and sets `html[data-text-size]`, which raises the root font size to 115% or 130%; the theme bootstrap sets it before first paint.
Help, hint and meta text is at least 14px; only the numbers and initials inside the calendar, week and life grids are smaller.

## Consequences

One attribute scales the whole app, and a browser's larger default font size now scales it too.
Fixed px widths do not grow with the text, so a narrow column must allow for Largest: the Settings list is 17.5rem wide, and the year calendars show one month per row on a phone at Large and Largest.
A font size or line height written in px in an app stylesheet stays fixed when the text size changes, and `apps/web/test/styles.test.ts` fails on one.
The choice does not follow the account to another device, by design: a phone and a laptop often want different sizes.

## Code

- `apps/web/lib/text-size.ts`: `readTextSize`, `writeTextSize`, `showTextSize`
- `apps/web/components/theme-bootstrap.tsx`: the `daybook:text-size` read
- `apps/web/app/globals.css`: `html[data-text-size]`
- `apps/web/features/settings/settings-page.tsx`: `TextSizeRow`
- `apps/web/test/styles.test.ts`: "app text is at least 14px outside the calendar and week grids, and scales with the root text size"
- `apps/web/test/sidebar.test.ts`: "the text size is kept per device and marked on the root before first paint"
