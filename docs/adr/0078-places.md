# 0078. A day or a thought can hold one encrypted place, found once on request and never looked up

Status: Accepted.
Recorded: 2026-12-09.
Related: [0076](0076-end-to-end-encryption.md), [0077](0077-photos-and-audio.md).
Spec: `docs/superpowers/specs/2026-12-09-end-to-end-encryption-and-attachments-design.md`.

## Context

People want to remember where they wrote or where a day happened, and the journal is end-to-end encrypted (ADR 0076), so the server must not learn a place any more than the text.
A position is also sensitive in a way text is not: precise coordinates point at a home, and a map or a geocoder would tell a third party where the person was each time a day is opened.

## Decision

A journal day and a thought each hold at most one place, the JSON `{lat, lon, accuracy, label}` sealed in the browser as one envelope in the `place` column of `daily_entries` or `thoughts` (migration `000021`).
The associated data is `dearo/e1/<userId>/place/<date>` for a day and `dearo/e1/<userId>/place/thought` for a thought, because a restore gives thoughts new ids and a place must still open afterwards.
The place is written by its own route, `PUT /api/journal/{date}/place` or `PUT /api/thoughts/{id}/place`, with `{"place": envelope | null}`, instead of riding on the text save, so the editor's autosave, its conflict base and version history never race a place change; setting a day's place does not change its `updated_at`, and a place on an unwritten day creates an empty row that does not count as written.
"Use my location" calls `getCurrentPosition` once, without high accuracy, with a 15 second timeout and a minute-old fix allowed, and never watches; the browser rounds coordinates to 4 decimals (about 11 m) and the accuracy to whole metres, and a place can also be only a typed name of up to 200 characters.
Nowment loads no map and calls no geocoder; a place with coordinates shows an "Open in OpenStreetMap" link that opens in a new tab only when the person selects it.
The place counts toward the 56 MiB text cap like any other envelope, through `count_storage_bytes` and `UserStorageBytes`.
Places travel with the journal: the server backup document is schema 6 and the plain backup file schema 5, each day and thought carrying `place`; browser search matches place names; the Markdown export puts a day's place in italics under its heading; and print shows it under the day's title.

## Consequences

The operator sees which days and thoughts have a place and the envelope's size, not the place.
Following the OpenStreetMap link tells openstreetmap.org the rounded position, which the privacy page says.
A browser that refuses or cannot give a position leaves the person to type the place.
Version history does not keep places: restoring an older version of a day keeps its current place.

## Code

`apps/api/db/migrations/000021_add_place.up.sql`; `SetDayPlace`, `ClearDayPlace` and `SetThoughtPlace` in `apps/api/db/queries`; `apps/api/internal/httpapi/place.go`; the place routes in `journal_routes.go` and `thought_routes.go`; `apps/api/internal/backup/backup.go`; `apps/web/lib/place.ts`; `apps/web/components/place-control.tsx`; the place routes in `apps/web/lib/vault.ts`; `apps/web/lib/backup.ts`, `lib/snapshot.ts`, `lib/local-search.ts`, `lib/markdown-export.ts` and `lib/print.ts`.
