# 0113. An added photo shows before it is saved, and says so

Status: Accepted.
Recorded: 2027-01-02.
Related: [0034](0034-autosave-drafts.md), [0077](0077-photos-and-audio.md), [0088](0088-a-lost-session-sends-the-browser-to-sign-in-once.md).

## Context

After "Add photo" the strip waited for the whole upload before it showed the photo, and the next photo could not be added until then.
On a slow connection that is about 8 seconds for each photo.
The strip also gave every attempt a new id, so a photo whose answer was lost was stored twice when the person tried again.

## Decision

The photo appears in the strip at once, marked "Not saved yet", and uploads in the background.
Only the server's answer takes the mark away: an unsaved photo looks different, cannot be opened, and is announced as not saved.

Unsaved photos live in `mediaUploads`, outside the component, because a person can now leave the day before an upload ends.
Each keeps its own day or thought, so it shows only there, and a failure is still there on the way back; the shell names the days with a failed photo on every other page.
They are kept in memory only: closing the page loses them, and the browser asks first, as it does for unsaved writing.
Keeping them across a closed page would need a store of its own on the device.

Uploads run one at a time in the order they were added, and an audio save waits in the same line, so a slow connection is not split and each quota check sees the upload before it.
A failed upload does not stop the next one, except a 401, which stops the line so the browser is sent to sign-in once.
A failed photo keeps its caption, with "Try again" and "Discard"; nothing is retried without a tap.
A photo can be sent long after it was added, so the browser checks just before that the same account is signed in, as a restored draft does.

A retry sends the same id, so the server cannot store the photo twice.
It answers 409 `media_exists` when the account already has that id, but also when only a file is there and no row, so the 409 alone does not count as saved.
The browser counts the photo as saved only when the list for that day or thought holds the id with the same kind and size, and its details and thumbnail open with the journal key.
"Discard" also asks the server to delete the id, because a failed upload may have arrived.

## Consequences

The upload itself takes as long as before; only the wait is gone.
A page closed in the middle of an upload still loses that photo, now after a warning.
An upload that hangs holds the ones behind it until the browser gives up.
If the API stops between writing the file and writing the row, the same id is refused until the hourly sweep removes the file; the message then says to discard the photo and add it again.
A recording still has no copy when its save fails.

## Code

- `apps/web/lib/media-uploads.ts`: `createMediaUploads`, `mediaUploads`
- `apps/web/components/media-strip.tsx`: `MediaStrip`
- `apps/web/components/app-shell.tsx`: the note for failed photos, and the sign-out question
- `apps/web/test/media-uploads.test.ts`, `apps/web/test/media-strip.test.ts`, `apps/web/e2e/media.spec.ts`
