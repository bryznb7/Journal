# Photos and audio in the app

Use this page to look up how the app adds, seals, shows, deletes and downloads photos and audio.
The decision is [ADR 0077](../adr/0077-photos-and-audio.md).

## The section on a day or a thought

- A day or a saved thought can hold photos and audio clips, sealed in the browser with the journal key like the text (ADR 0077; the routes are in [Photos and audio in the API](photos-and-audio-in-the-api.md)).
- `MediaStrip` (`components/media-strip.tsx`, styled by `media-strip.module.css`) is the "Photos and audio" section (h2): `DayEditor` renders it compact, in one row with the compact place under the writing, on `/journal/{date}` (not on Home) once the day has loaded, with the owner `{date}`, and the thought editor under the editor of a saved thought (not `/thoughts/new`), with the owner `{thoughtId}`.
- The thought editor passes `compact`: the h2 is visually hidden, there is no "No photos or audio yet." line, thumbnails are 88 px wide, and one "Add" button (named "Add photo or audio") opens a popover with Add photo, Record audio and Add audio file, replaced by "Stop recording" while it records, with focus moved to that button and back to Add when it ends.
  It lists the owner's items with `GET /api/media?date=` or `?thoughtId=` through `plainApi`, opens each item's details and each photo's thumbnail, and shows "Loading photos and audio…", "No photos or audio yet." or "Nowment couldn't load the photos and audio. Reload to try again."; an item whose details do not open reads "This attachment can't be opened.".

## Adding a photo

- "Add photo" opens a file picker (`image/*`); `preparePhoto` in `lib/media.ts` decodes the picture with `createImageBitmap` (orientation from the image), draws it on a canvas with its longest side at most 2048 px (`PHOTO_SIDE`) and a thumbnail at 320 px (`THUMB_SIDE`), and saves both as JPEG at quality 0.85 (`PHOTO_QUALITY`), which drops EXIF, the camera's GPS position included.
- A picture the browser cannot decode, such as HEIC in Chrome, shows "This browser can't open that picture. Try a JPEG or PNG, or add it from the phone that took it.".
- The photo then waits in a preview with a "Caption (optional)" field (at most 300 characters, encrypted with the photo and used as its alternative text, "Photo from `<day or this thought>`" otherwise) and "Add photo" and Cancel.

## Adding audio

- "Record audio" asks for the microphone with `getUserMedia` and records with `MediaRecorder` in the first type `recorderType` finds supported (`audio/webm;codecs=opus`, `audio/webm`, then `audio/mp4`), shows "Recording m:ss of 10:00" and stops by itself at 10 minutes (`MAX_AUDIO_SECONDS`); "Stop" saves it.
- "Add audio file" takes an `audio/*`, `.webm`, `.m4a` or `.ogg` file; `prepareAudio` accepts a file a browser labels `video/webm`, `video/mp4` or `video/ogg` as audio and refuses any other type that is not `audio/`.

## Upload

- A file whose sealed size would pass 25 MiB (`MAX_MEDIA_BYTES`) is refused in the browser with the server's `media_too_large` message, and other upload errors show the server's message in the strip's alert.
- `uploadMedia` picks a random 128-bit id (`newMediaId`, 32 hex characters), seals the details JSON (`{type, width, height, duration, name, caption}`, `MediaMeta`) as an envelope with the field `media-meta`, and the file and thumbnail with `vault.sealFile` and the fields `media` and `media-thumb`, each with the id as the AAD scope, and posts them as one `multipart/form-data` body to `POST /api/media?id=&kind=&date=|thoughtId=`.

## Viewing and deleting

- A photo's thumbnail button opens a modal `dialog` with Close at once: it shows the thumbnail the strip already holds, enlarged to the size the full photo takes (`width` and `height` of its details), and swaps in the full photo when it has arrived.
  A photo without a thumbnail shows an empty space of that size until then, and a photo whose details have no size is shown at the size of the picture itself.
  The dialog reads "Loading the full photo…", which is also its accessible description, until the full photo is there.
- If the full photo fails, the thumbnail stays and the dialog shows "Nowment couldn't load the full photo. Check your connection, then try again." (or "This attachment was deleted.") with "Try again", which hands focus to Close because it goes away while the photo loads.
- Closing the dialog or leaving the page aborts a full photo that is still loading, so it never lands in the dialog of another photo.
- An audio clip's "Play …" button (with its name and length) fetches and opens the clip, then shows an `audio` player that starts playing.
- Files are read by `fetchBytes`, a plain `fetch` that sends `X-Nowment-Contract` and `X-Nowment-Time-Zone`, opened with `vault.openFile`, and shown through `blob:` URLs, which the strip revokes when it unmounts; closing the viewer revokes only the full photo, because the strip still shows the thumbnail.
- Delete takes the item out of the strip and shows "Photo deleted." or "Audio deleted." with Undo for 6 s before `DELETE /api/media/{id}` is sent; another delete or the strip unmounting (leaving the day or thought) sends it at once, and a failed delete puts the item back with "Nowment couldn't delete that. Try again.".

## Download

- `mediaArchive` builds the Settings download: it lists every item with `GET /api/media`, opens each file, names it `<date>/NN-photo.jpg` or `thoughts/<thought id>/NN-audio.<ext>` (`mediaFileName`, numbered per folder, the extension from the type through `extensionFor`, made unique by `uniqueNames`), and leaves out and counts the items that do not open, while the row reads "Unlocking N of M…" and then "Downloaded N." (with how many were left out).
- `zip` in `lib/zip-writer.ts` writes that archive in memory with stored (uncompressed) entries, UTF-8 names, CRC-32 checksums and each item's `createdAt` as its time, and no zip64; `lib/zip.ts` stays the reader the import uses.
