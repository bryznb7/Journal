# Search

Use this page to look up what the search window finds, in which order, and how tags and filters work.

## Matching

- Search is a window (`apps/web/components/search-palette.tsx`) opened by the header search button or Ctrl/Cmd K, which `AppShell` renders only once `NowmentContext` exists, and it searches in the browser, because the server holds only sealed text (ADR 0076): a query opens the journal once with `loadSavedJournal` and `loadJournal` (`lib/snapshot.ts`), and each keystroke runs `searchJournal` (`lib/local-search.ts`) over it, with no debounce and no request.
- The first search after a page load runs at once over the copy saved on the device (`loadSavedJournal`, no request), and the fresh copy from `loadJournal` takes its place when it arrives, so for those seconds the results can miss what was just written or still hold what was just deleted.
  A later search on the same page starts from the copy the window already holds.
  A saved copy that is missing, has another schema version, or does not open with this account's journal key is ignored without a message.
  Only this window reads the saved copy without asking the server: the import and "Download a backup" wait for the fresh journal.
- `searchJournal` matches an entry (its text or its place's name), a thought (title, text, place name, or its type's name) or a goal (title, notes or category) that contains the query, and entries and thoughts also when every word of the query is a word-prefix of their words; entries and thoughts rank by how many of their words, place name included, start with a query word, then by the newest change, and goals by the newest change.
  It returns up to 10 results per section with a `more` flag each, or up to 50 in the section chosen with the window's Section button, keeps entries dated on or after the Date button's day and thoughts created on or after it in the device's zone, and finds nothing for a query over 200 characters or holding a NUL.
- A hashtag is `#` plus a letter then up to 49 letters, digits, `_` or `-`, not preceded by a letter, digit, `_`, `/`, `&` or `#`, matched case-insensitively (`apps/web/test/tags.test.ts` checks `lib/tags.ts` against `apps/api/internal/readmodels/testdata/hashtags.json`).
- A query that starts with a tag keeps the entries and thoughts containing it, combined with the rest of the query, and finds no goals; the `TagList` under Home's today page ("Tags in this entry") and the tag chips under "This day" in the journal margin open this window with `#tag` already typed, while a thought's tags link to `/thoughts?tag=` instead.

## The window

- With an empty query the window lists actions, recent entry dates from `GET /api/journal/month/{month}`, and sections.
- With nothing to list, the results list is hidden and "Searching…" or "No matches for …" shows in a status below it, or an alert with a Retry button when the journal cannot be read, because a `listbox` must hold an option and a screen reader reads a status aloud.
- "No matches for …" shows only once the fresh copy has none; until then a copy without a match leaves "Searching…", and results that are only refreshed add nothing to the status.
- When the refresh fails, the results stay and the alert with Retry shows above them.
- The highlighted item is kept by its id when the fresh copy takes over, and scrolled back into view if the new results pushed it out, so Enter opens what was highlighted; when the fresh copy no longer has it, the first item is highlighted.
- The input reads "Search entries, thoughts, goals"; the window is never taller than the viewport and only its result list scrolls, and below 768px it sits 8px from the screen's edges, may use the full height, and drops the visible Section and Date captions before the filter buttons.
- On a touch screen (`pointer: coarse`) the Esc and Enter key hints and the keyboard footer are hidden and a Close button stands where Esc was; Tab cycles through the visible controls only.
- A journal result's line is `searchSnippet` in `lib/search.ts`: the entry as plain text (`markdownToPlain`, so no `**` or other Markdown marks), cut at word boundaries, starting a few words before the first match so the match is in view, with an ellipsis at each cut end.
- While the query is a tag search, a chosen Goals section is set aside (`searchSection` in `lib/search.ts`): the search covers entries and thoughts, the window shows All, and Goals returns when the tag is removed.
