# 0064. Version history lists previews and fetches one full text at a time

Status: Accepted.
Recorded: 2026-12-07, issue #72.
Related: [0016](0016-request-resource-bounds.md), [0021](0021-journal-version-history.md).

## Context

A day keeps up to 20 copies (ADR 0021), and a saved text can be 2 MiB, a restored one 2 million characters.
`GET /api/journal/versions/{date}` returned every copy in full in one JSON document: about 80 MiB for 20 copies of the largest saved text (U+2028 is 3 bytes stored and 6 escaped), 88 MiB with one restored copy of control characters, and about 440 MiB allocated while `encoding/json` grew its buffer.
The per-account slot (ADR 0016) kept one account from running several at once, but bounded neither the size nor the memory.
The web read that list on every journal page for the margin's times and word counts, and showed every full text in the dialog at once.
Tabs of the previous web build keep calling the old route after a release, and they can Restore whatever text it returns.

## Decision

The list is previews: `GET /api/journal/versions/{date}/previews` returns `{id, savedAt, words, excerpt}` per copy, with `daily.Preview` computing the word count and the 320-character, whitespace-collapsed excerpt in one pass, under the same rules as the memories excerpt.
The store builds it from the ids (`ListJournalVersionIDs`) and one `GetJournalVersion` per copy, so the API holds one full text at a time and never keeps a pool connection while writing to a slow client; 20 previews of the largest texts are under 48 KiB.
One full text is `GET /api/journal/versions/{date}/{id}`, scoped by user, date and id, so another account's id or another day's id answers 404 the same as an id that never existed.
Ids, not positions or `savedAt`, name a copy, because a save between the list and the fetch shifts positions and two copies can share a `savedAt`; restoring the wrong copy would replace the day with text the user did not pick.
The previews route takes the per-account slot, because it still reads every copy of the day from the database; the one-copy route does not, because it reads one text like `GET /api/journal/{date}`.
The dialog opens one version at a time and fetches its text when opened, aborting the previous fetch, and Copy and Restore use only that fetched full text, never an excerpt.
"Load the other text" reads the previews and then the newest copy's full text.
The old route keeps its shape, full texts in `[{content, savedAt}]`, so a previous build's tab can still preview and restore whole texts; it stays in the slot, and `writeJSONList` writes it one copy at a time instead of encoding the whole document first.
It still loads every copy before writing the first byte, so a database error still answers 500 with an error body; streaming copies from the database would leave a failure mid-body, which an old tab's `api()` reads as an empty object and crashes on.

## Consequences

Opening a version costs one more request, and the margin and dialog show the excerpt's whitespace collapsed while the opened text keeps it.
A preview list reads every copy from the database one query at a time, up to 21 short queries, in exchange for a bounded response and one text in memory.
The old route still answers up to about 88 MiB to old tabs until the [pending contract step](../reference/request-conventions.md#pending-contract-step) removes it, at least two releases and 30 days after this one; it is never called by the current web.
After that step an old tab gets 404 and shows "Unable to load versions." rather than a shape it would misread.

## Code

- `apps/api/internal/daily/daily.go`: `Preview`, `JournalVersionPreview`, `JournalVersionText`, `ErrVersionMissing`
- `apps/api/internal/postgres/journal.go`: `Store.ListJournalVersionPreviews`, `Store.GetJournalVersion`
- `apps/api/db/queries/journal.sql`: `ListJournalVersionIDs`, `GetJournalVersion`
- `apps/api/internal/httpapi/journal_routes.go`: `registerJournalRoutes`
- `apps/api/internal/httpapi/response.go`: `writeJSONList`
- `apps/web/lib/versions.ts`: `loadVersionPreviews`, `loadVersion`, `loadLatestVersionText`, `chosenVersion`
- `apps/web/features/journal/version-history-dialog.tsx`: `VersionHistoryDialog`
