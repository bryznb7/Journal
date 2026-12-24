# Product routes

Use this page to look up what the health route and the private routes answer.
Encryption, photos and audio, places, reminders, backup and import each have their own page in the [reference index](README.md).

## Health

- `GET /api/health` is public and answers `{"ok":true}`, plus `"mailNearLimit":true` while the daily email count is at 80% of its limit.
  It pings the database through `Options.DBPing` (`pool.Ping` in `main.go`) with a 1 s timeout and shares one result for 5 s; when the ping fails it answers 503 `{"ok":false}` with no detail and writes no log line.

## Private routes

- The private API includes settings, dated journal entries (`PUT /api/journal/{date}` takes optional `base` and `snapshot` and returns `otherDevice` when it kept another writer's text) with version history (`/api/journal/versions/{date}`, see [Version history routes](#version-history-routes)) and month/status/streak views, thoughts and thought types, wishlist, dashboard, memories, backup export, restore, journal import (`POST /api/import`, see [Journal import in the API](journal-import-in-the-api.md)), the encryption routes (`/api/encryption/*`, see [Encryption and envelopes](encryption-and-envelopes.md)), photos and audio (`/api/media`, see [Photos and audio in the API](photos-and-audio-in-the-api.md)) and the place of a day or a thought (`PUT /api/journal/{date}/place` and `PUT /api/thoughts/{id}/place`, see [Places in the API](places-in-the-api.md)); there is no search route, because search runs in the browser (ADR 0076).
- All product endpoints run behind `auth.Service.Middleware` and use the session's internal user ID.
- `apps/api/internal/httpapi/handler.go` registers account routes before the private catch-all route.

## Thoughts and memories

- `GET /api/thoughts` lists every thought of the account, or of one type with `typeId`, newest change first, and takes no search; `GET /api/thoughts?from=…&to=…` takes RFC3339 instants (half-open on `createdAt`) and cannot be combined with `typeId`; `/journal/{date}` uses it for the thoughts under "This day" in its margin, and `/week` for the week's thoughts.
- `GET /api/memories/on-this-day?date=&timeZone=` returns `{items}`: at most the 20 newest earlier-year entries and thoughts on the same month and day as `date` (a Feb 28 request in a non-leap year also matches Feb 29), a thought's day being its `createdAt` in `timeZone`; `timeZone` must be `UTC` or contain `/`.
  It looks up that day in each year between the account's first and last entry or thought instead of scanning the account (ADR 0063).
- Home's memory part and the Memories page (for the chosen `?date=`, its "Earlier years" rail and reading leaf) use it.
- `GET /api/memories?timeZone=&cursor=&before=` returns `{items, nextCursor}`, 20 entries and thoughts at a time, newest first, a thought's day being its `createdAt` in `timeZone`; `nextCursor` is an opaque cursor bound to `timeZone`.
- Without `cursor`, `before=YYYY-MM-DD` starts the first page at the day before it (`readmodels.MemoriesCursor` turns it into a cursor: entries dated before it, thoughts created before its midnight in `timeZone`), an invalid `before` answers 400 `invalid_input` "Invalid date", and with `cursor` it is ignored; the Memories page's "Other days" sends it so the last seven days stay out.

## Reviews and the dashboard

- `GET /api/review/year/{year}` returns aggregates (`daysWritten`, `totalWords`, `longestEntry`, `busiestWeekday`, `longestStreak`, each stat null when the year is empty) and `days`, a `{date, words}` entry for each written day of that year oldest first (empty for an empty year), for any four-digit year; the dashboard `activity` covers only 370 days, so the year view uses this endpoint for its totals and its month calendars.
- `GET /api/review/written-days` returns `{dates}`, the date of every written journal entry of the account (`words > 0`), oldest first (`ListWrittenDates`, one range of the `daily_entries` primary key), about 13 bytes per written day; Life in weeks (`/life`) reads it (ADR 0072).
- `GET /api/dashboard` includes an `activity` array of `{date, words}` for every written entry from 370 days before `today` through `today`, oldest first; Home and `/week` read it.
- The week review also reads `GET /api/journal/{date}` for up to eight days (the week's written days and the year-ago day) for first lines and an excerpt, and leaves out any that fails.

## Version history routes

- `GET /api/journal/versions/{date}/previews` returns the day's copies newest first, at most 20, as `{id, savedAt, words, excerpt}`, never `null`.
- `words` and `excerpt` are the copy's stored columns, the count and the sealed excerpt the browser sent with that text, so `Store.ListJournalVersionPreviews` reads them in one query (`ListJournalVersionPreviews`) without any full text, and 20 copies of the largest texts answer in under 48 KiB.
- `GET /api/journal/versions/{date}/{id}` returns one copy as `{id, savedAt, content}`, at most one envelope (under 3 MiB of JSON), and answers 404 `NOT_FOUND` when the id is not a positive integer or not this account's copy of that day (`daily.ErrVersionMissing`).
- `GET /api/journal/versions/{date}` still returns every copy in full as `[{content, savedAt}]`, up to about 54 MiB, for open tabs of web builds from before the previews; it writes one copy at a time (`writeJSONList` in `response.go`) instead of encoding the whole list first, and the current web never calls it (see the [pending contract step](request-conventions.md#pending-contract-step)).
- `DELETE /api/journal/versions/{date}` erases the day's history and answers 204.
