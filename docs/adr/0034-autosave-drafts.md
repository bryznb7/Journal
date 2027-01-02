# 0034. Autosave keeps every draft on the device until the server confirms it, and never overwrites newer text unasked

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Related: [0036](0036-offline-page.md).

## Context

Journal entries and thoughts save as the user types, over connections that drop, from several tabs and devices, in tabs that can be killed at any moment.
A draft that is lost loses writing, and a draft replayed over newer server text silently destroys writing.

## Decision

Every input is written to `localStorage` under the draft key before any request, with a `:base` sibling holding the server `updatedAt` the draft was written against (`createAutosaver`).
A restored draft resumes on its own only when its `:base` equals the server's current `updatedAt` (`restoredDraftState`); otherwise the page shows a conflict and the user chooses.
"Use this device's text" and "Add this device's text below" write the current base to `:base` before saving, so a kill before the save lands does not show the same conflict again.
`putJournalEntry` reads the snapshot flag before the request and clears it only after a save that carried it, so a snapshot requested during a save still reaches the next one; it updates `base` only while the page still shows that day, because another day's load owns `base`.
Writes to one draft key take turns (`activeWrites`), and an attempt that has its turn finishes even if its saver was cancelled meanwhile.
A cancelled saver (the user moved to another day or thought) still removes the draft it just saved when storage holds exactly that text, or the next visit would show a false conflict; it skips the UI callbacks, because `base()` now belongs to another draft.
When another tab wrote a different draft to the same key during a save, this tab reports "Saved securely" but leaves that draft's `:base` alone, so it still opens as a conflict.
When the stored draft disappears while the saver holds it (another tab signed out or deleted the account), the saver drops it rather than writing it back (`purged`).
A failure to write `:base` is ignored: the draft itself is kept, and a stale base only costs a conflict prompt.
While offline the backoff timer owns the next attempt, and only `online`, the tab becoming visible or the person's own typing or retry starts one sooner.
The browser announces neither a server restart nor the end of an outage, so a visible tab with a connection retries every 3 to 5 s; the random gap keeps tabs from retrying in step when the server returns (changed 2027-01-02: every retry used to back off to 60 s, so writing could wait a minute after the server was back).
The gap still doubles up to 60 s while the browser is offline or the tab is hidden, because an event ends that wait (`reconnectWillTell`), and after a 503 `busy`, because that server is up and short of room.
After a 426 `client_outdated`, a stored draft does not count as pending for the `beforeunload` guard, because it survives the update banner's Reload; an unstored one still makes the guard warn.
The shell reads its unsaved-writing list in an effect after commit, once the page's own effects have restored or removed their drafts.
Drafts written to `sessionStorage` before the move to `localStorage` are copied across on load, never overwriting a different value (`adoptSessionDraft`).
`userDraftKeys` collects the keys into an array before anything is removed, because removing an item shifts `Storage.key(i)`.

## Consequences

Drafts stay in the browser's `localStorage` until the server confirms them; sign-out and account deletion remove the account's drafts.
After a kill or a second device a user can see a conflict notice instead of an automatic save; that is the price of never losing or overwriting text.
The `adoptSessionDraft` call can go once no open tab can still hold a pre-migration `sessionStorage` draft.
Any change to the saver must keep `apps/web/test/autosave.test.ts`, `apps/web/test/journal.test.ts` and `apps/web/test/thoughts.test.ts` green.

## Code

- `apps/web/lib/autosave.ts`: `createAutosaver`, `activeWrites`, `reconnectWillTell`, `watchReconnect`
- `apps/web/lib/drafts.ts`: `restoredDraftState`, `adoptSessionDraft`, `userDraftKeys`, `signOutDevice`
- `apps/web/features/journal/use-autosave.ts`: `useAutosave`
- `apps/web/features/journal/day-editor.tsx`: `putJournalEntry`, `DayEditor`
- `apps/web/features/thoughts/thought-editor-page.tsx`: `ThoughtEditorPage`
- `apps/web/components/app-shell.tsx`: `AppShell` (unsaved-writing list)
