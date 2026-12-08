# Life in weeks

Status: approved for build (2026-12-07).
The owner chose to build the view; the product calls below were delegated to the orchestrator, and every open question has a decision listed under "Decisions (owner may override)".

## Problem

Settings has a "Life in weeks" pane (`LifePane` in `apps/web/features/settings/settings-page.tsx`, `#life`) that stores a birth date, and its text still promises "Home can show your life as a grid", but no screen draws the weeks (`docs/codebase/web.md`: "The Life in weeks pane keeps the birth date setting, but no screen draws the weeks").
The grid lived on Home until the Open Planner finish review moved it to the year page (commit `40420be`), and the Day Leaf build removed it with `components/charts.tsx` (commit `5d459bb`).
That earlier grid was 5,200 squares (100 years of 52 weeks) counted as whole 7-day blocks from the birth date (`lifeWeeks` in the old `lib/dates.ts`), one `<i>` element per week, with no link to what the person wrote.

## Users

A signed-in person who has set, or is about to set, their birth date and wants a calm picture of their life so far, and of how much of it their journal holds.

## Scope

- A signed-in screen at `/life` with the grid, a one-sentence summary, a legend, keyboard-readable year rows, and a "Weeks written by year" table.
- A read, `GET /api/review/written-days`, that returns every date with a non-blank journal entry.
- Entry points: "Open Life in weeks" in the Settings pane, "Life in weeks" after This year in the sidebar Reviews navigation and in the phone account menu's Reviews links, and a link from the year review.

## Non-goals

- Sharing, exporting or printing the grid.
- Counting thoughts or wishlist activity as writing; only journal days count.
- Any new data: the birth date is already stored, and nothing new is collected.
- A migration or a stored per-week aggregate.
- Week-by-week drill-down (a week opening its journal days).

## Behaviour

### Weeks

Weeks are counted from birthdays, not from the calendar, so every row of the grid is one year of life and lines up with the next.

- The birthday at age `y` is the birth date's month and day in year `birthYear + y`; a 29 February birth date has its birthday on 28 February in common years, the same rule On this day uses for 29 February (`GET /api/memories/on-this-day`).
- The person's age on a date is the largest `y` whose birthday is on or before that date; a date before the birth date has no age.
- Week `n` (0 to 51) of age `y` starts at `birthday(y) + 7n` days.
- A year of life holds 365 or 366 days and 52 weeks hold 364, so the last week of each row (week 51) runs from `birthday(y) + 357` days to the day before `birthday(y + 1)`, 8 or 9 days; a row never has a 53rd cell, because that cell would be a 1- or 2-day sliver.
- A date's week is `min(51, floor((date − birthday(age)) / 7))` in its age's row.
- The current week is today's week; weeks before it are lived, and weeks after it are to come.
- Weeks lived (`N` in the summary) counts every week that has begun, the current one included: `age × 52 + week + 1`.
- A week is written when at least one non-blank journal entry is dated in it, between the birth date and today; entries dated before the birth date or after today are ignored, and several entries in one week count once.
- Weeks written (`M`) counts the written weeks, so `M ≤ N`.

### Rows

- The grid draws 90 rows, ages 0 to 89, by default.
- A person aged 90 or more gets rows up to the end of their current decade (`max(90, (floor(age / 10) + 1) × 10)`), so the current row is always drawn and decades stay whole.
- A birth date 120 or more years before today is out of range: the screen says so and links to Settings instead of drawing 6,000-plus rows.

### States

- **Loading:** the page head and "Loading your weeks…" (`role="status"`).
- **Error:** "Unable to load your weeks." with Retry (`role="alert"`), as the reviews do.
- **No birth date:** a leaf that explains the view ("one row for each year of your life, one square for each week") and an ink "Add your birth date" link to `/settings#life`, the view's one primary action.
- **Birth date after today, not a real date, or out of range:** the existing rules (a real date, not after today) decide; the leaf says which one fails in plain words and offers "Check your birth date" (`/settings#life`).
  A birth date can be after the browser's today when it was saved from a device whose local date was ahead, or restored from a backup.
- **Grid:** described below.

### The grid screen

- `PageHead` with section `journal`, h1 "Life in weeks" and the sub "Each square is one week of your life."
- One leaf with the summary in the review summary style (`.summary` in `review.module.css`): "You have lived N weeks. You wrote in M of them." ("1 week" and "1 of them" in the singular), and a plain "Open today’s page" link with a chevron to `/journal/<today>`.
  It is not called "This week", because the sidebar's "This week" is the week review.
- A legend on one line: "Weeks lived" (a quiet ink square), "Weeks you wrote in" (a red dot), "This week" (a red square outline), "Weeks to come" (a grey square outline).
- The grid: one row per year of life, 52 cells across, with the decade numbers 0, 10, 20 … at the left of their rows and a little extra space between decades.
  - Lived weeks are quiet ink squares; written weeks are red dots in place of the square, so colour is never the only signal (ADR 0045): a written week differs from a lived one by shape as well as colour.
  - The current week is the red today mark: a red square outline, with the red dot inside when this week is written.
  - Weeks to come are hairline square outlines.
- A readout next to the grid (beside it from 1200px, under it and sticky above the tab bar or the screen's foot below that) shows the numbers of the row that is focused or hovered, and the current year's row otherwise.
- A closed disclosure "Weeks written by year" holds a table with one row per year lived (age 0 to the current age): Age, Dates ("2 Jan 2000 to 1 Jan 2001" through `dayRange`), Weeks lived (52, or the weeks begun in the current year), Weeks you wrote in.

### Entry points

- Settings → Life in weeks: the pane text becomes "Life in weeks draws your life as a grid, one square for every week."; the help reads "Life in weeks counts your weeks from 2 April 1990." or "Not set yet. Life in weeks needs it to draw your grid."; a plain "Open Life in weeks" link with a chevron follows the save note.
- The sidebar "Reviews" navigation and the phone account menu's Reviews links: "Life in weeks" (`/life`, a small grid icon) after This year, `aria-current="page"` on `/life`.
- The year review: a plain "See your life in weeks" link with a chevron at the foot of the year leaf.

## API

`GET /api/review/written-days` (behind `auth.Service.Middleware`, a read, so never refused by the version handshake) returns `{"dates": ["2019-03-01", …]}`: the date of every non-blank journal entry of the signed-in account, oldest first, never `null`.

- The query (`ListWrittenDates` in `apps/api/db/queries/read_models.sql`) filters `user_id` (ADR 0015) and uses the shared blank-entry `btrim` list exactly as the other read models do, `\x0b` spelling included (ADR 0019).
- It is one range scan of the `daily_entries` primary key `(user_id, date)` in date order, like `ListStreakEntries`, which Home already runs on every load.
- The response is about 13 bytes per written day: ten years of daily writing is about 47 KB.
- It takes no parameters, so it has no 400; a database failure answers the usual 500.
- `readmodels.WrittenDays` is the response type, with a shape fixture `written-days.json` mirrored by `WrittenDays` in `apps/web/lib/types.ts`.
- The browser reads the birth date with `GET /api/settings` in parallel, not from the shell's settings, which hold the default `birthDate: null` until the shell's own load finishes.

Expand-then-contract: the route is new and additive; an older web build never calls it, and the new web build needs it, so the API ships before or with the web, as every Compose release does.

## Data

No migration and no new stored value.
The birth date is the existing `app_settings.birth_date`.

## Security and privacy

- Tenant isolation: the one new query filters `user_id`, and the store takes the user ID from the session.
- The response holds dates only, never journal text.
- Nothing new is collected or logged; the privacy text already lists the birth date among the settings, and it stays true.
- No sharing or export of the grid.

## Accessibility

- The drawn cells are `aria-hidden`; the summary sentence, the legend and the table carry the numbers in text.
- The year rows are a list ("Years of your life") with one tab stop: the current year's row takes Tab, and Arrow Up and Down move one year, Page Up and Page Down ten, Home and End to the first and last row (a roving `tabindex`).
  Each row is named by its numbers, for example "Age 26, this year, 2 January 2026 to 1 January 2027: 49 of 52 weeks lived, you wrote in 1 of them."; a future row reads "Age 40, 2 January 2040 to 1 January 2041: weeks to come."
  Focus shows the standard 2px focus ring around the row.
- The legend pairs every swatch with its words, and the written mark differs by shape.
- Focus: the page h1 takes focus on arrival like every page (`PageHeading`); moving through rows moves focus on purpose; nothing that can hold focus unmounts while the grid shows.
- Colour pairs come from the Day Leaf tokens in both themes; cells shrink with the width, so the page never scrolls sideways from 360px.

## Performance

- Up to 120 rows × 52 cells (4,680 at the default 90 rows).
- Each row is one small inline SVG with at most four paths (lived, written, current, to come), built from strings once per data change (`useMemo`); there is no element and no handler per cell.
- Key, focus and pointer handling is delegated to the list.
- The week math is linear in the number of written dates.

## Acceptance criteria

1. With no birth date, `/life` explains the view and its one primary link opens `/settings#life`.
2. With a birth date of 2000-01-02 and one entry on 2026-09-02, the summary says "You wrote in 1 of them." and N equals `lifeWeeks(...)` for the browser's today.
3. Week math: 29 February birthdays use 28 February in common years; the last week of a row is 8 or 9 days; today on a birthday is week 0 of the new age; a date before birth has no week; the rows extend past age 89 by whole decades and stop at 120 years.
4. Blank entries (every character of the ADR 0019 set, U+0085 included) never appear in `GET /api/review/written-days`, and another account's dates never do.
5. The grid is `aria-hidden`, the rows list has exactly one `tabindex="0"`, and the table lists one row per year lived.
6. The sidebar and the phone account menu link Life in weeks after This year; the Settings pane and the year review link it.
7. No horizontal overflow at 360px and on desktop; light and dark use tokens only.
8. The gate passes: Go gate with static checks, `sqlc diff`, `npm test`, `npm --prefix apps/web run build`; the e2e spec type-checks.

## Risks

- A very heavy writer gets a larger response (see the size above); the bound is one short date per written day, and the storage cap bounds the number of entries.
- `btrim` reads every entry's text, as the streak read already does; a stored "blank" flag would need a migration and is out of scope.
- On a 360px phone cells are about 4px; the readout and the table carry the numbers at any size.

## Decisions (owner may override)

- Route `/life`, h1 "Life in weeks", section mark red (journal), no Week/Year switch on it.
- 52 cells per row, the last absorbing the remaining 1 or 2 days; never 53 cells.
- 29 February birthdays fall on 28 February in common years, matching On this day.
- Weeks lived counts the current week.
- Only journal days count as writing, as the brief says; thoughts do not.
- 90 rows by default, extended by whole decades, and 120 years as the drawing limit.
- The API returns dates, not weeks, so the week definition lives only in `apps/web/lib/life-weeks.ts` and a birth date change needs no new read.
- Written weeks are red dots and lived weeks quiet ink squares; the current week is a red square outline.
- The per-decade text is a per-year table in a closed disclosure, which the age column groups by decade.
- "Open today’s page" instead of a "This week" link, because "This week" already names the week review.
- The year review links with "See your life in weeks"; the review period switch stays Week and Year.
- No privacy text change: no data handling changes.
