# 0113. An added photo shows before it is saved, and says so

Status: Accepted.
Recorded: 2027-01-02.
Related: [0034](0034-autosave-drafts.md), [0076](0076-end-to-end-encryption.md), [0077](0077-photos-and-audio.md), [0088](0088-a-lost-session-sends-the-browser-to-sign-in-once.md).

## Context

After "Add photo" the strip waited for the whole upload before it showed the photo, and the next photo could not be added until then.
On a slow connection that is about 8 seconds for each photo.
The strip also gave every attempt a new id, so a photo whose answer was lost was stored twice when the person tried again.

## Decision

The photo appears in the strip at once, marked "Not saved yet", and uploads in the background.
Only the server's answer takes the mark away: an unsaved photo looks different, cannot be opened, and is announced as not saved.

Unsaved photos live in `mediaUploads`, outside the component, because a person can now leave the day before an upload ends.
Each keeps its own day or thought, so it shows only there, and a failure is still there on the way back; the shell names the days with a failed photo on every other page.
Closing the page asks first, as it does for unsaved writing, but a phone can end a page without asking, and the app itself loads pages in full after a lost session or a new release.
So each unsaved photo is also written to the device store beside the journal key, and the next page that opens with that account and key puts it back in the line.
It is written sealed, in the same form the server gets, so without the journal key only its id, its day or thought and the time it was added can be read.
It leaves the device when it is saved or discarded, and at sign-out and account deletion, which also covers photos added in another tab.
A lost session deletes the journal key and the journal copy ([0076](0076-end-to-end-encryption.md)) but leaves these photos, as it leaves drafts: nobody chose to drop them, and they cannot be read until the same account unlocks the journal again.
They use the existing store under keys of their own and no new database version, so an older release still opens the store and ignores them.
The strip never says that a photo is safe on the device, because the store can be full or missing; then the photo lives in memory only.

The tab that added a photo holds a Web Lock on it until it is saved, and a page that resumes photos waits for that lock and reads the store again.
Two tabs therefore never send the same photo, and a photo saved by one tab is not sent again by another after the person deleted it.

Photos upload one at a time in the order they were added, so they do not split a slow connection between them.
An audio save does not wait for them: a recording exists only in the component until its save succeeds, so it is sent straight away, beside a photo if one is uploading.
The space check stays right with two uploads at once, because `AddMedia` reads `users.media_bytes` under the user row's lock and the insert counts the new file in the same transaction.
A failed upload does not stop the next one, except a 401, which stops the line so the browser is sent to sign-in once.
A failed photo keeps its caption, with "Try again" and "Discard"; nothing is retried without a tap, except by opening the app again.
A photo can be sent long after it was added, so the browser checks just before that the same account is signed in, as a restored draft does.

A retry sends the same id, so the server cannot store the photo twice.
It answers 409 `media_exists` when the account already has that id, but also when only a file is there and no row, so the 409 alone does not count as saved.
The browser counts the photo as saved only when the list for that day or thought holds the id with the same kind and size, and its details and thumbnail open with the journal key.
The same proof counts when the strip loads its own list while the upload is under way or has failed; the upload is then stopped, so it cannot store the photo again after the person deletes it.
A resumed photo often meets an upload the browser dropped a moment before.
The server therefore finishes saving an upload it has received in full, also when the browser is gone; before, a browser that left at that instant could leave a row whose file was deleted.
"Discard" also asks the server to delete the id, because a failed upload may have arrived.

## Consequences

The upload itself takes as long as before; only the wait is gone.
A page closed in the middle of an upload sends that photo again from the start at the next open, on that device only.
If the photo had arrived and was then deleted on another device before that, it comes back.
A power cut in the first moment after adding can still lose a photo, because the browser does not force the write to the disk.
A release from before this one does not delete the sealed photos at sign-out; they stay unreadable until this account signs in there again with a newer release.
An upload that hangs holds the photos behind it for at most 5.5 minutes, when the browser gives up; the API stops reading a request after 5 minutes, so no upload that could still succeed is cut.
An audio save beside a photo shares the connection, so both take longer.
If the API stops between writing the file and writing the row, the same id is refused until the hourly sweep removes the file; the message then says to discard the photo and add it again.
A recording still has no copy when its save fails.

## Code

- `apps/web/lib/media-uploads.ts`: `createMediaUploads`, `mediaUploads`, `SEND_LIMIT_MS`
- `apps/web/lib/device-key.ts`: `deviceUploadKeys`, `saveDeviceUpload`, `forgetDeviceUploads`
- `apps/api/internal/httpapi/media_routes.go`: `mediaSaveTimeout`
- `apps/web/components/media-strip.tsx`: `MediaStrip`
- `apps/web/components/app-shell.tsx`: the note for failed photos, and the sign-out question
- `apps/web/test/media-uploads.test.ts`, `apps/web/test/media-strip.test.ts`, `apps/web/e2e/media.spec.ts`
