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
- "Add photo" puts the photo in the strip at once and frees the Add button, while the upload runs in the background ([ADR 0113](../adr/0113-an-added-photo-shows-before-it-is-saved.md)).

## Unsaved photos

- An unsaved photo has a dashed border, the text "Not saved yet" and no button to open it, and a status line reads "Saving photo. It is not saved yet.", or "Saving N photos. They are not saved yet.".
  When the last one is saved, the strip tells screen readers "All photos are saved.".
- `mediaUploads` (`lib/media-uploads.ts`) holds them in memory for the whole app, each with its day or thought, so an upload goes on when the person moves to another page and shows only in its own strip.
  It revokes a photo's preview `blob:` URL when the photo is saved or discarded.
- Uploads run one at a time in the order they were added.
  An audio save is sent straight away, beside them.
  Just before each photo is sent, `GET /api/auth/me` must still name the same account, or the photo stays unsaved with "Your account changed. Reload to continue.".
  A photo that has not been answered after 5.5 minutes fails with "Can't reach Nowment.", so it does not hold the ones behind it; the API itself stops reading at 5 minutes.
- A failed upload keeps the photo and its caption with "Not saved." and the reason, "Try again" and "Discard", and the next upload goes on.
  After a 401 every waiting photo is marked as not saved instead of being sent.
- "Try again" sends the same id.
  A 409 `media_exists` counts as saved only when the list of that day or thought holds the id with the same kind and size and its thumbnail opens.
  Otherwise the strip says it couldn't check.
- When a day's or thought's own list already holds an unsaved photo (same id, kind and size) and its thumbnail opens, the photo counts as saved and an upload of it still under way is stopped.
- "Discard" drops the photo and also sends `DELETE /api/media/{id}`, because an upload whose answer was lost may have been stored.
- On other pages the shell shows "Photos not saved:" with a link to each day or thought that has a failed photo, and "Discard".
- While any photo is unsaved, leaving or reloading the page asks first (`beforeunload`), and signing out asks "Sign out and lose unsaved photos?".
- Each unsaved photo is also kept on the device, sealed with the journal key, in the IndexedDB database of the [device key](encryption-in-the-app.md#the-device-key), until it is saved or discarded.
  When the app opens with the same account and its key, `mediaUploads.resume` puts them back in the line in the order they were added and sends them with the same ids, also the ones that had failed.
- The tab that holds a photo holds a Web Lock named after it, so a second tab sends it only once the first tab is gone.
- A lost session leaves them for the same account's next sign-in; signing out, in any tab, asks first and deletes them, and so does deleting the account.
- When the device store or Web Locks are not available, or the store is full, the photo uploads as usual and is only in memory.

## Adding audio

- "Record audio" asks for the microphone with `getUserMedia` and records with `MediaRecorder` in the first type `recorderType` finds supported (`audio/webm;codecs=opus`, `audio/webm`, then `audio/mp4`), shows "Recording m:ss of 10:00" and stops by itself at 10 minutes (`MAX_AUDIO_SECONDS`); "Stop" saves it.
- "Add audio file" takes an `audio/*`, `.webm`, `.m4a` or `.ogg` file; `prepareAudio` accepts a file a browser labels `video/webm`, `video/mp4` or `video/ogg` as audio and refuses any other type that is not `audio/`.

## Upload

- A file whose sealed size would pass 25 MiB (`MAX_MEDIA_BYTES`) is refused in the browser with the server's `media_too_large` message, and other upload errors show the server's message, on the photo itself or, for audio, in the strip's alert.
- `uploadMedia` takes a random 128-bit id (`newMediaId`, 32 hex characters), which a photo keeps when it is tried again, seals the details JSON (`{type, width, height, duration, name, caption}`, `MediaMeta`) as an envelope with the field `media-meta`, and the file and thumbnail with `vault.sealFile` and the fields `media` and `media-thumb`, each with the id as the AAD scope, and posts them as one `multipart/form-data` body to `POST /api/media?id=&kind=&date=|thoughtId=`.

## Viewing and deleting

- A photo's thumbnail button opens the full picture in a modal `dialog` with Close, and an audio clip's "Play …" button (with its name and length) fetches and opens the clip, then shows an `audio` player that starts playing.
- Files are read by `fetchBytes`, a plain `fetch` that sends `X-Nowment-Contract` and `X-Nowment-Time-Zone`, opened with `vault.openFile`, and shown through `blob:` URLs, which the strip revokes when it unmounts or the viewer closes.
- Delete takes the item out of the strip and shows "Photo deleted." or "Audio deleted." with Undo for 6 s before `DELETE /api/media/{id}` is sent; another delete or the strip unmounting (leaving the day or thought) sends it at once, and a failed delete puts the item back with "Nowment couldn't delete that. Try again.".

## Download

- `mediaArchive` builds the Settings download: it lists every item with `GET /api/media`, opens each file, names it `<date>/NN-photo.jpg` or `thoughts/<thought id>/NN-audio.<ext>` (`mediaFileName`, numbered per folder, the extension from the type through `extensionFor`, made unique by `uniqueNames`), and leaves out and counts the items that do not open, while the row reads "Unlocking N of M…" and then "Downloaded N." (with how many were left out).
- `zip` in `lib/zip-writer.ts` writes that archive in memory with stored (uncompressed) entries, UTF-8 names, CRC-32 checksums and each item's `createdAt` as its time, and no zip64; `lib/zip.ts` stays the reader the import uses.
