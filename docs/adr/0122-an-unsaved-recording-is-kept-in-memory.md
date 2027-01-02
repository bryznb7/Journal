# 0122. A recording that could not be saved is kept in the tab's memory until it is saved, downloaded or discarded

Status: Accepted.
Recorded: 2027-01-02.
Related: [0033](0033-full-page-load-at-account-boundaries.md), [0036](0036-offline-page.md), [0076](0076-end-to-end-encryption.md), [0077](0077-photos-and-audio.md).

## Context

A voice recording exists nowhere but in the page that made it.
When its upload failed, the strip showed the error and dropped the recording, so up to ten minutes of speech were lost with no second try.

## Decision

`lib/recordings.ts` holds each finished recording from the moment it stops until the server has it, outside the component, so leaving the day or thought does not end the upload or lose the recording.
A failed one shows "Recording not saved" on its day or thought with Try again, Download and Discard (which asks first), and the shell links to it from every other page.
Every try sends the same media id, and an answer of `media_exists` counts as saved only when the owner's list holds that id with the same size, so a lost answer cannot store it twice.
A later try first checks that the same account is signed in, because another tab may have changed it.
A send with no answer ends after 5.5 minutes, longer than the 5 minutes the server gives an upload, so a silent connection ends in the same choices.
While a recording is held, the browser asks before the page closes or reloads; signing out asks too, then clears it, and deleting the account clears it.
Nothing is written to the device: the recording is plain sound, and keeping private content in browser storage, sealed or not, is a separate decision.

## Consequences

Closing the tab after the browser's question, a crash, or a phone that ends the page in the background still loses an unsaved recording; the strip says it is kept only while Nowment stays open in this tab.
A connection too slow to send a recording within the server's 5 minutes fails every time, and Download is the way to keep it.
Leaving a day while the microphone is still recording stops and drops that recording, as before.

## Code

- `apps/web/lib/recordings.ts`: `createRecordings`, `recordings`, `recordingFileName`
- `apps/web/components/media-strip.tsx`: `MediaStrip`
- `apps/web/components/app-shell.tsx`: `AppShell` (the "Recordings not saved" line and the sign-out question)
- `apps/web/features/account/account-page.tsx`
