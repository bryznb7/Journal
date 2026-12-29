# Places in the API

Use this page to look up how a place is stored and what the two place routes answer.
The decision is [ADR 0078](../adr/0078-places.md).
Each route's parameters, body and answers are in the [HTTP API reference](openapi.yaml).

## The stored place

- A journal day and a thought each hold at most one place, an envelope in the `place` column of `daily_entries` or `thoughts` (migration `000021`, ADR 0078; the browser side is in [Places in the app](places-in-the-app.md)).
- The envelope seals the JSON `{lat, lon, accuracy, label}` with the field `place` and, as its scope, the day's date or `thought` for every thought, because a restore gives thoughts new ids; the AAD is `dearo/e1/<user id>/place/<date>` or `dearo/e1/<user id>/place/thought`.

## Routes

- `PUT /api/journal/{date}/place` and `PUT /api/thoughts/{id}/place` (in `journal_routes.go` and `thought_routes.go`, reading the body with `readPlace` in `place.go`) take a body of exactly `{"place": envelope | null}`, the envelope holding at most `MaxPlaceBytes` (1024) plain bytes, and answer 200 with `{"place": …}`, the envelope or `null`.
- A missing `place`, another key, a plain string, a number or a longer envelope answers 400 `invalid_place` ("Send one encrypted place, or null to remove it."); an invalid date answers 400 `invalid_date`, and an invalid id or a thought that is not the account's answers 404 `NOT_FOUND`.
- Each runs in one `withCap` transaction (see [Storage cap](storage-cap.md)), so a place that takes the account over the cap answers 413 `storage_full`, and a lock wait 503 `busy`.
- `SetDayPlace` sets the day's place, and for a day with no row it inserts an empty row (empty `content` and `excerpt`, `words` 0, so the day does not count as written) stamped with the request time; `ClearDayPlace` sets it to `NULL` on an existing row and inserts nothing.
  Neither changes an existing day's `updated_at`, so a place never moves the conflict base of the journal editor.
- `SetThoughtPlace` sets or clears a thought's place without changing its `updatedAt`.
- The place travels on its own route instead of with the text, so a journal save, a journal import and a thought update keep it, and version copies have no place: restoring a version keeps the day's current place.
  Both routes are writes under `/api/journal/` and `/api/thought`, so `requireEncrypted` and the contract check apply to them.

## Where a place is answered

- `GET /api/journal/{date}`, the answer of `PUT /api/journal/{date}`, every thought the thought routes answer (the lists, `GET /api/thoughts/{id}`, a create and an update) and the dashboard's `recentThoughts` carry `place`, `null` when there is none; memories and the version routes do not.
