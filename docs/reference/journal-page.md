# Journal page

Use this page to look up how the journal editor, the days navigation, the margin and the version history dialog behave.
Saving and drafts are in [Autosave and version history](autosave-and-version-history.md).

## Editor

- The journal editor is `DayEditor` (`features/journal/day-editor.tsx`), which draws the whole leaf on Home and on `/journal/{date}`: the corner line (ISO week and day of the year), the date numeral with the weekday and month and "Today" or "Yesterday", today's question, the day's load, draft restore and conflict, autosave, the other-device note, onboarding, and the footer (word count, minutes to read, save state, and on Home "Open full page"); `JournalPage` re-exports its helpers.
- Until the day's entry has loaded or failed and, on today, the first-run status (`GET /api/journal/status`) has answered, the leaf shows only the corner and date above a fixed-height block with "Loading journal…", then the rest at once; while the entry loads afterwards the footer's save state reads "Loading journal…" (ADR 0073).
- A day seen before in this tab shows its last loaded text at once instead, in a disabled field with "Checking for changes…" in the footer, and can be written on when the server has answered ([ADR 0117](../adr/0117-a-page-seen-before-shows-its-last-text.md)).
  When nothing answers, it stays read-only under "Can't reach Nowment. The text below was loaded earlier and may be out of date." with Retry; when the server answers with an error, the old text goes.
  A day with a draft on this device never shows an earlier text.
- On today with no entries yet, a compact "Welcome to Nowment" card sits above the question with one "Start writing" button, which dismisses the card for the session (`nowment:${userId}:journal-onboarding-dismissed` in `sessionStorage`), switches to Write and moves focus into the leaf.
- On `/journal/{date}` the leaf adds a mode row with Write and Read (the shared segmented switch `.editor-mode-switch`, as on a thought), a Formatting popover and a History button, at every width, that opens Version history, and `DayEditor` loads the version previews (`GET /api/journal/versions/{date}/previews`, through `lib/versions.ts`) for the margin's version list and count (Home does not).

## Days navigation and margin

- `JournalPage` (`features/journal/journal-page.tsx`) adds the "Days" navigation (Previous day, Next day, "Choose a date" with a Date field and "Go to date", and Today or "Back to today", with Alt+Left, Alt+Right and Alt+T) and passes `JournalMargin` (`features/journal/journal-margin.tsx`) through `DayEditor`'s `margin` render prop.
- The margin (complementary "Month and this day") holds the month calendar (Previous month and Next month, each day up to today a link named by its long date with ", today" and ", journal entry" where they apply, today outlined, written days dotted, and a sentence counting the month's written days), "This day" with that day's thoughts (h3 "Thoughts", always present, "No thoughts noted on this day." when empty, and a New thought link) and the entry's tags as chips that open search, and a "Version history" disclosure listing the versions with a Preview button each ("Preview the version from …"), which opens the version history dialog at that version.
- From 1280px the margin sits beside the leaf and stays in view; from 768px to 1279px it runs below the leaf with the calendar beside "This day" and the versions; below 768px the calendar moves behind a "Month" disclosure in the navigation, "Choose a date" is hidden, and "This day" is one disclosure under the leaf.

## Version history dialog

- The version history dialog (`features/journal/version-history-dialog.tsx`) lists each version's time, word count and a two-line excerpt from the previews, and opens one version at a time: the one a Preview named, else the newest, and the one whose "Show version …" button is pressed after that.
- Opening a version fetches its full text (`GET /api/journal/versions/{date}/{id}`, `loadVersion`) and aborts the fetch of the version it replaces, so switching quickly never shows a stale text; it shows "Loading this version…", and on failure "Unable to load this version." with Retry, which moves focus to the open version's button.
- Copy and Restore act on the fetched full text only, so they stay disabled until it has loaded, and Restore also while the day has unsaved text ("Restore is available once this day's text is saved.").
- Restoring a version asks first ("Replace this day's text with this version? … and you can undo it right after."), and the footer then shows "Version restored" with Undo, which puts the replaced text back.
