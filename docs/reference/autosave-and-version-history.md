# Autosave and version history

Use this page to look up where drafts are kept, what each save state means, and when a version is copied.
For the reasons, read [Writing without a connection](../explanation/offline-writing-and-drafts.md).

## Drafts

- Autosave drafts live in `localStorage` under `nowment:${userId}:journal:<date>` and `nowment:${userId}:thought:<id|new>`, with `:base` and `:created` siblings, as plain text on the device, and are excluded from backups.
- The first script of every page and of the offline page (`moveOldStorageScript` in `lib/old-names.ts`) moves `daybook:*` keys of `localStorage` and `sessionStorage` to `nowment:*` before anything reads them (ADR 0098).
  A draft moves together with its `:base` and `:created`, and only when none of the three exists under the new name; otherwise it stays, and moves on a later load once the newer one is saved.
  For any other key the value under the new name wins, and a value that cannot be written stays under its old name.
- `daybook:offline-user` is copied but kept, with the id also under `nowment:old-tab-user`: a tab that still runs the previous version removes only the old key when someone signs out or deletes the account there.
  The next first script that finds the marker without the old key removes that account's `nowment:` drafts and offline id, and its entries in `nowment-keys`.
  That tab warns about unsaved writing only for drafts under old names, so a draft that has already moved is removed without a warning.
- `userDraftKeys` lists a user's drafts under both names, so signing out warns about, and clears, a draft that has not moved yet.
- A restored draft saves on its own unless the server copy changed, in which case a conflict notice shows.
- A draft with no `:base` (written by the offline page) saves on its own only onto a blank day (`restoredDraftState` gets the server text); otherwise it is a conflict, and on a day with saved text the journal's notice also offers "Add this device's text below", which saves the saved text, a blank line and the draft as one save.
- A save that succeeds after the editor moved to another day still removes that day's draft and `:base` when storage holds exactly the saved text; when another tab wrote a different draft to the same key during the save, the saving tab reports "Saved securely" and leaves that draft's `:base` alone, so it still opens as a conflict; the shell lists unsaved writing.

- Words typed less than 700 ms before leaving a day or a thought, or hiding the page, are sent at once; the next load of that day or thought waits up to 10 s for this last save, and the shell lists the draft as unsaved writing only if it fails (ADR 0034).
  Closing the browser can still cut that save off; the draft stays on the device and the page asks before it closes.

## Save states

- When Nowment cannot be reached the status reads "Can't reach Nowment. Kept on this device, will retry"; the saver retries with a backoff from 2 s capped at 60 s and also on `online` and on visibility, each retry first checking the account with `GET /api/auth/me`.
- A network error, a 502-504 and that check getting no answer within `READ_WAIT_MS` (code `timeout`) all count as unreachable.
- Other failures keep "Retry save".
- A failed account check (401 or a different user) stops the saver and shows "Your account changed. Reload to continue." with no Retry button.
- A 413 `storage_full` shows the server message in the toast, "Not saved" and Retry save, and is not retried automatically.
- A 426 `client_outdated` (see [Version handshake](request-conventions.md#version-handshake)) makes the saver stop and report "Outdated" ("Reload to continue", no Retry button, no toast); it is not pending while its draft is stored, so the `beforeunload` guards stay as they are, and `UpdateBanner` (`components/update-banner.tsx`, rendered by `app-shell.tsx` before `main`) shows "Nowment has been updated. Reload to continue." with a Reload button.

## New thoughts

- A new thought is retried automatically only when nothing was sent or its POST got a 503 `busy`; a 4xx or busy POST created nothing, so it keeps its error and clears the `:created` marker, and a busy one is then retried like an unreachable save.
  Its created id survives a kill; while the `:created` marker reads "sending" no save posts again, and only "Retry save", or "Save as new thought" on a deleted thought's page, clears it.
- Once a new thought is saved, the editor clears the `:created` marker and stays disabled until `/thoughts/{id}` replaces it, so no keystroke can leave a new-thought draft that the next visit would post again.
- A thought draft that cannot be read is shown as text with a "Discard draft" button, which removes the draft with its `:base` and `:created` siblings and unlocks the editor.

## Drafts of deleted thoughts

- A draft of a thought that was deleted elsewhere stays until the person saves it as a new thought or discards it, and nothing sends it on its own.
- "Save as new thought" checks the account (`checkAccount`) and that storage still holds the text that is shown, then posts the draft through `createThoughtSave` under the old thought's draft key, without its type when that type no longer exists (the API answers 404 to an unknown type).
- The draft and its siblings are removed only after that save succeeds, and only when storage still holds the text that was shown; "Discard draft" makes the same comparison and shows the newer text when another tab wrote one.
- After a save with no answer the `:created` marker stays "sending", so the page says that the thought may already be saved, also on a later visit; pressing the button again clears the marker and posts again.

## Leaving and deleting

- Sign-out first sends any pending thought delete, asks when drafts exist, removes drafts only after it succeeds, and stays put on failure; account deletion and restore also remove drafts.
- A thought delete waits about 6 s behind "Thought deleted." and Undo in `thoughtDeletes` (`createDeleteQueue` in `lib/thoughts.ts`), and is sent at once with `fetch` `keepalive` on `pagehide`, when the tab is hidden (`flushOnLeave`, installed by `AppShell`) and before sign-out (`signOutNow` awaits `thoughtDeletes.flush()`); when leaving it removes the thought's drafts before the request, and otherwise after the request succeeds (ADR 0062).

## Version history

- When a journal day is saved from two open devices the later save wins, and the replaced text is kept in Version history (newest 20 per day: previews from `GET /api/journal/versions/{date}/previews`, one full text from `GET /api/journal/versions/{date}/{id}`, and `DELETE /api/journal/versions/{date}` for "Delete history for this day").
- A save that changes a day with words copies the replaced text when the sender's `base` (the `updatedAt` it last saw) differs from the stored `updatedAt`, on restore, "Load the other text" and "Use this device's text" (which send `snapshot`), when the new text has no words or fewer than half the old text's words (the sealed `words` counts), or when the latest copy is 10 minutes old.
- The replacing device is told (`otherDevice`) and can load the other text in one click: "Load the other text" reads the newest version's full text (`loadLatestVersionText`, the previews and then that one version).
