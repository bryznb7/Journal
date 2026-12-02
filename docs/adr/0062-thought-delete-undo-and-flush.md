# 0062. A thought delete waits behind Undo and is flushed when the page is left

Status: Accepted.
Recorded: 2026-12-02, Day Leaf redesign.

## Context

Deleting a thought used to ask first in a confirm dialog, and the Day Leaf thoughts screen offers Undo instead, so the delete cannot be sent the moment it is chosen.
A delete that only waits on a timer is lost when the tab closes, the page is navigated away in a full load, or the person signs out before the timer fires, and the thought would come back on the next visit.
A thought being deleted may still have an autosave draft under `daybook:${userId}:thought:<id>`, which would otherwise outlive the thought.

## Decision

Choosing Delete thought under More hands the delete to one module-level queue, `thoughtDeletes` (`createDeleteQueue` in `lib/thoughts.ts`), and the editor goes back to the thought list at once.
The queue holds one pending delete for about 6 s (`delay`, 6000 ms) while the list hides the thought and `ThoughtDeleteToast` shows "Thought deleted." with Undo, which cancels the delete and reopens the thought.
Scheduling a second delete sends the first one at once.
`flushOnLeave`, installed by `AppShell`, sends the pending delete at once on `pagehide` and when the document becomes hidden, and `signOutNow` awaits `thoughtDeletes.flush()` before it signs out; a flushed delete can no longer be undone.
The request is a `DELETE /api/thoughts/{id}` with `keepalive: true`, so it outlives the page that sends it.
When the delete is flushed because the page is being left, the thought's draft is removed before the request, since the page may be gone before the answer arrives; otherwise the draft is removed after the request succeeds.
A failed delete shows its error in the status toast and the thought appears in the list again.

## Consequences

Hiding the tab, even briefly, ends the Undo window for a pending delete.
The toast shows only on the thoughts screens; after a client-side move elsewhere in the app the timer still sends the delete, with no Undo on screen.
A delete flushed on leaving removes the draft even when the request then fails, so that thought keeps its saved text but loses any unsaved edits on this device.
A new kind of delayed delete should go through a queue of the same shape and be flushed in the same places.

## Code

- `apps/web/lib/thoughts.ts`: `createDeleteQueue`, `thoughtDeletes`, `flushOnLeave`
- `apps/web/features/thoughts/thought-editor-page.tsx`: `ThoughtEditor` (`deleteThought`)
- `apps/web/features/thoughts/thought-list-page.tsx`: `ThoughtDeleteToast`, `ThoughtsScreen`
- `apps/web/components/app-shell.tsx`: `AppShell` (`signOutNow`, the `flushOnLeave` effect)
