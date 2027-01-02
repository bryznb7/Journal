# Home page

Use this page to look up what Home shows, in which order, and where its numbers come from.

## Layout

- Home (`features/dashboard/home-view.tsx`, fed by `dashboard-page.tsx`) has no greeting and no streak.
- A brand-new account (`isNewcomer`: no written day in the dashboard `activity`, no thoughts and no goals) sees today's leaf beside one flat panel, "What’s in Nowment", whose four link rows name Journal ("A page for every day"), Thoughts ("Small ideas, any time"), Memories ("Your pages come back a year later") and Goals ("Things you want to do"); the first saved page replaces it with the parts below.
  Otherwise today's leaf, the shared `DayEditor` passed in as the `editor` slot so today can be written in place, sits beside one rail, a flat panel, with "Last 7 days" (each day a link with its words, the week in a sentence and "Review your week"), the memory part and "Earlier days".
- The memory part is "On this day" with a note while nothing from earlier years exists, and otherwise "A year ago today" or "N years ago today" with a quote, "Open that day" (or "Open that thought") and "Also on this day in `<year>`" when a second memory exists.
- "Earlier days" lists the three latest written days before today with their word counts, then up to two unwritten days of the last week, after the first written day, as "Add a few lines" rows.
- Below the leaf, on a flat panel, come Goals (up to three goals in progress, each with its percent, a progress bar and "Ends …" or "Ended …"), Latest thoughts (up to three) and a "Your year" row with the pages so far this year and a link to Year in review.
- Each part renders once: below 960px of content width the leaf comes first, then the rail, then the rest, and from 960px the rail sits beside the leaf and stays in view.
- Where the browser supports `field-sizing`, Home's editor grows with its text (`.slot :global(#journal-content)` in `home-view.module.css`), so the leaf's footer (word count, save state, Open full page) follows the last line.

## Data and focus

- Home's statistics and sentences come from pure helpers in `lib/dashboard-stats.ts`, computed from the browser's today (a one-day skew with the server is accepted; missing dates count as 0 words).
- Each successful save of today (`DayEditor`'s `onSaved(date, content)`) is applied to the dashboard Home already holds with `withSavedDay`, so "Last 7 days", the week sentence, "Earlier days" and "Your year" follow the writing without another read; a text that `isBlankEntry` calls blank drops today again, counted with `entryWords`, which is `countWords` in `lib/crypto.ts` (words split on JavaScript whitespace and U+0085), the count the browser seals with each day.
- The rail and the parts below render once today's leaf has settled (`onSettled`) and the dashboard, On this day and goals reads have answered; until then the rail holds "Loading your home page…", or the error with Retry, in a reserved block.
- On a later visit in the same tab, today's leaf, the rail and the parts below show what they last loaded at once, the leaf read-only, until the server answers ([ADR 0117](../adr/0117-a-page-seen-before-shows-its-last-text.md)); if the dashboard cannot be read, the error with Retry replaces the rail and the parts below.
- On a fine pointer (a mouse or trackpad) the Home editor takes focus once today's text has loaded; touch screens skip this so no keyboard opens.
- Goals in progress come from `goalsInProgress` in `lib/wishlist.ts` (overdue first, then by end date), which also holds `wishlistEmptyText`, the empty-tab text of `/wishlist`.

## Daily question

- Today's question has an "Another question" button, on Home and on today's journal page alike, whose offset is kept per user in `localStorage` as `nowment:${userId}:prompt-shuffle` (`{date, offset}`, reset daily; the server renders offset 0); other days show "This day's question" without it.
