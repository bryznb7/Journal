# 0072. Life in weeks counts weeks from birthdays and reads written days as dates

Status: Accepted.
Recorded: 2026-12-07, spec `docs/superpowers/specs/2026-12-07-life-in-weeks-design.md`.
Related: [0015](0015-tenant-isolation.md), [0019](0019-blank-entry-charset.md), [0044](0044-keyboard-focus.md), [0045](0045-colour-never-only-signal.md), [0063](0063-search-and-on-this-day-indexes.md).

## Context

Settings has stored a birth date for a "Life in weeks" grid since before the Day Leaf redesign, which removed the grid.
That earlier grid counted whole 7-day blocks from the birth date, so its 52-square rows drifted a day or two a year against birthdays, and it drew 5,200 elements, one per week.
The new screen at `/life` also marks the weeks with journal writing, which needs every written date the account has, not the 370 days `GET /api/dashboard` returns.
A year of life holds 365 or 366 days and 52 weeks hold 364, and 29 February has no birthday in common years.

## Decision

Weeks are counted from each birthday: week `n` of age `y` starts `7n` days after the birthday at age `y`, a row holds 52 weeks, and the last week of a row runs to the day before the next birthday, 8 or 9 days, so every row is one year of life and rows never drift.
A 29 February birth date has its birthday on 28 February in common years, the rule On this day already uses for 29 February.
Weeks lived counts the current week, so the weeks written are never more than the weeks lived.
The grid draws 90 rows, extends by whole decades for a person aged 90 or more, and refuses a birth date 120 or more years back, which would mean thousands more rows.
The week definition lives only in `apps/web/lib/life-weeks.ts`: `GET /api/review/written-days` returns dates, not weeks, so the API needs no birth date and a changed birth date needs no new read.
That read is `ListWrittenDates`, one user-scoped range of the `daily_entries` primary key in date order with the shared blank-entry list (ADR 0019), the same cost as the read behind `GET /api/journal/streak`; its response is about 13 bytes per written day.
The page reads the birth date with its own `GET /api/settings`, because the shell's settings hold the default `birthDate: null` until the shell's load finishes, which would flash the "Add your birth date" state.
Each row is one small inline SVG with at most five paths built once per data change, so the grid has no element or handler per cell.
The drawn cells are `aria-hidden`; the year rows are the only focusable part, one tab stop with a roving `tabindex` (Arrow Up and Down, Page Up and Page Down by ten, Home, End), each row named by its numbers, and a "Weeks written by year" table repeats the numbers as text.
A written week is a red dot where a lived week is a quiet ink square, and the current week a red square outline, so a mark differs by shape as well as colour (ADR 0045).

## Consequences

Changing the week rule, the row count or the date response means changing `lib/life-weeks.ts` and its tests together; moving the rule into Go would put it in two places.
The read grows with the number of written days, and `btrim` reads every entry's text, as the streak read does; a stored blank flag would need a migration.
Removing the roving `tabindex` gives keyboard users one tab stop per year, and drawing a cell per element brings back thousands of nodes.

## Code

- `apps/web/lib/life-weeks.ts`: `birthday`, `weekOf`, `weekSpan`, `lifeWeeks`, `lifeSummary`, `lifeRowLabel`, `rowPaths`
- `apps/web/features/life/life-page.tsx`: `LifePage`, `LifeScreen`, `LifeView`
- `apps/api/db/queries/read_models.sql`: `ListWrittenDates`
- `apps/api/internal/postgres/read_models.go`: `Store.ListWrittenDays`
- `apps/api/internal/httpapi/read_model_routes.go`: `GET /api/review/written-days`
- `apps/web/test/life-weeks.test.ts`, `apps/web/test/life-page.test.ts`, `apps/web/e2e/life.spec.ts`
