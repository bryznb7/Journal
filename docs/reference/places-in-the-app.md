# Places in the app

Use this page to look up how the app builds, seals, shows and removes a place.
The decision is [ADR 0078](../adr/0078-places.md).

## Building a place

- A journal day or a saved thought can hold one place, sealed in the browser with the journal key like the text (ADR 0078; the routes are in [Places in the API](places-in-the-api.md)).
- `lib/place.ts` holds the `Place` type (`{lat, lon, accuracy, label}`, the coordinates and accuracy `null` together for a place that is only a name) and its helpers.
- `makePlace` builds a place from the typed name (trimmed, at most 200 characters, `PLACE_LABEL_MAX`) and an optional position, needs one of the two ("Type a place or use your location."), and rounds the coordinates to 4 decimals (`roundCoordinate`, about 11 m) and the accuracy to whole metres.
  It also refuses, with the same message, a place whose JSON is over 1024 bytes (`MAX_PLACE_BYTES`, the server's `envelope.MaxPlaceBytes`), which only a name full of control characters or broken surrogates can reach.
- `readPlace` checks a stored or restored place (finite coordinates within ±90 and ±180, or both `null` with a name, a non-negative accuracy only with coordinates, a name without NUL of at most 200 characters) and rounds it the same way, and throws `PlaceError` otherwise.
- `placeText` is the name, else the coordinates (`coordinatesText`, `lat, lon` with 4 decimals); `placeLine` is the name followed by the coordinates in brackets, or whichever exists; `mapUrl` is the OpenStreetMap address of a place with coordinates (`https://www.openstreetmap.org/?mlat=…&mlon=…#map=16/…/…`) and `null` without them.

## Sealing and saving

- `sealPlace` seals the place's JSON as an envelope with the field `place` and the scope of the day's date or `THOUGHT_PLACE_SCOPE` (`thought`), and `openPlace` opens one, reading `null`, a missing value or an empty string as no place.
- `savePlace` sends `{place}` with `PUT` to the owner's place route through the sealed client, which seals it on the way out and opens the answer.

## Finding the position

- `locate` calls `navigator.geolocation.getCurrentPosition` once with `enableHighAccuracy: false`, a 15 s timeout (`LOCATE_TIMEOUT_MS`) and `maximumAge` of a minute, never watches, and turns each failure into a `placeMessages` sentence: refused ("Nowment can't use your location. Allow location for this site in your browser, or type the place."), timed out, unavailable, or no geolocation in the browser ("This browser can't share your location. Type the place instead.").

## The "Place" section

- `PlaceControl` (`components/place-control.tsx`, styled by `place-control.module.css`) is the "Place" section (h2): `DayEditor` renders it compact on `/journal/{date}` (not on Home) once the day has loaded, before the media strip in the same row, with the path `/api/journal/{date}/place`, and the thought editor above the media strip of a saved thought (not `/thoughts/new`), with `/api/thoughts/{id}/place`; each takes the `place` of the loaded day or thought.
- Without a place it shows "Add place"; with one it shows `placeText`, "Open in OpenStreetMap" when the place has coordinates (a link with `target="_blank"` and `rel="noopener noreferrer"`), "Change" and "Remove place".
- The thought editor passes `compact`: the h2 is visually hidden, a set place is a pill (`chip-button`) whose popover holds Open in OpenStreetMap, Change place and Remove place, Add place is a secondary button, focus moves to the place field when the form opens, and back to the pill or Add place after a save, a removal or Cancel.
- Add place and Change open a form with the field "Place name (optional with your location)", "Use my location" (reading "Finding your location…" while it waits and "Find my location again" once found), "Leave out the location" once a position is found, a status with the found coordinates and their accuracy, a hint that the location is kept to about 11 m and asked for once, "Save place" and "Cancel".
- A save or removal reports "Place saved." or "Place removed." in the shell's status, and a failure shows its message in the section's alert.

## Outside addresses and other uses

- Nowment loads no map and calls no geocoder; `place.test.ts` checks that the only address in `lib/place.ts` and `place-control.tsx` is `www.openstreetmap.org`.
- The place travels with the journal: `openBackup` and `sealBackup` (`lib/snapshot.ts`, `lib/backup.ts`) open and seal it, search matches its name (see [Search](search.md)), `toMarkdown` (`lib/markdown-export.ts`) writes a day's `placeLine` in italics under the day's heading with `*`, `_` and `\` escaped, and the print view shows it under the day's title.
