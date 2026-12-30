# 0035. A new thought's POST is retried automatically only when it surely created nothing

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

Saving a new thought is a `POST /api/thoughts` that creates a row.
When its response is lost, the thought may or may not exist, and an automatic retry could create a duplicate.
A `PUT` to an existing thought is idempotent.

## Decision

Before the POST, `createThoughtSave` sets the draft's `:created` marker to `sending`; on success it stores the new id there, so the id survives a kill and later saves `PUT` to it.
While the marker reads `sending`, no save posts again; only the person clears it, with the editor's "Retry save" or, for the changes of a deleted thought, another "Save as new thought" ([ADR 0102](0102-unsent-changes-outlive-a-deleted-thought.md)).
A 4xx or a 503 `busy` answer created nothing, because the capped transaction rolled back, so the marker is removed and the error passes through; autosave then retries the busy one like an unreachable save.
Any other failure may have created the thought, so it becomes "Save failed." and is never retried automatically.
`PUT` errors pass through unchanged and stay auto-retryable.
On load, a new-thought draft whose marker reads `sending` opens as "Save failed" instead of resuming, and a stale draft never overwrites newer text unasked.
`localStorage` is read inside the save, so saves without a draft key never touch it.
Each save resolves with the saved thought and `created`, true only for the first successful save after it learned the id, from its POST or from the marker, so the editor replaces the route once however many saves follow before it leaves.
The editor records the thought's `updatedAt` and the created id in its autosave callback after the save settles, never in callbacks handed to `createThoughtSave` while rendering (ADR 0038).
Once the create is saved, `ThoughtEditorPage` locks the editor (`setLeaving(true)`) before it forgets the marker and replaces the route, because a keystroke in between would leave a new-thought draft with no `:created` marker, which the next visit posts again.

## Consequences

After a lost response the user presses "Retry save", which can create a duplicate they then delete; the app never does that on its own.
The API's rollback on a 4xx or 503 `busy` thought create is part of this contract.

## Code

- `apps/web/lib/thoughts.ts`: `createThoughtSave`
- `apps/web/features/thoughts/thought-editor-page.tsx`: `ThoughtEditorPage`
