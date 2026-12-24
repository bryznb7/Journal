# Memories page

Use this page to look up what the Memories page shows for a date and in its timeline.

## A date

- Memories (`/memories`, `features/memories/memories-page.tsx` with `memories-view.tsx`) shows one date, `?date=YYYY-MM-DD` (today when absent, invalid or after today), with Previous date, a date field and Next date (navigation "Dates") and "Back to today".
- On the first load the page shows its header and "Loading memories…" in a reserved block until the date's memories and the first timeline page have answered, then the rail, the leaf and "Other days" together.
  That date's memories come from `GET /api/memories/on-this-day`: an "Earlier years" rail (a flat panel, the chosen year a white row on it) lists each year with something on that date (its distance from today, a first line, and its words and thoughts) and the years with nothing, and `?year=` picks the year in the reading leaf (the newest by default), which shows that day's journal text and thoughts with "Read the rest", "Open that day" and a plain "Write about it today" button link with a chevron, and gives the day's words and thoughts once, in its footer; in "Other days" each row keeps its type, title and time on one meta line (the title truncates) above the preview.
- Memories label each year and each other day by its distance from today (`yearsAgoLabel` in `lib/memories.ts`: "Today", then "Yesterday", days, weeks or months inside the first year, then "One year ago" or whole years), beside the year numeral on the rail and the reading leaf and after the full date in the "Other days" headings.

## Other days

- Below the date's memories, "Other days" shows the paginated `GET /api/memories` timeline under h3 day headings (the long day, "Tuesday 1 December", and its distance from today) with "Load older memories".
- "Other days" leaves out the last seven days, today included, and starts at the day a week before today, labelled "Last week" (`otherDaysBefore` in `lib/memories.ts` sends `before`, six days before today, with the first page only), because those days belong to Home and `/week`; it reloads when today changes.
- Each row has one meta line above a plain-text preview: "Journal · N words", a titled thought's title and time (its type is read only by screen readers), an untitled thought's type and time, or, for a thought with a title and no text, its type and time with the title as the preview; the reading leaf leaves out the text of such a thought instead of an empty paragraph.

## Empty states

- With nothing on the date the leaf says "Nothing from this day in earlier years", and with no memories at all "Nothing to look back on yet" ("Pages and thoughts show up here a week after you write them, and on their date a year later."), each with "Write today's page".
