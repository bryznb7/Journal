# 0102. Unsent changes outlive a thought deleted elsewhere

Status: Accepted.
Recorded: 2026-12-30.
Related: [0034](0034-autosave-drafts.md), [0035](0035-new-thought-post-retry.md), [0062](0062-thought-delete-undo-and-flush.md).

## Context

A device can hold unsent changes to a thought that is then deleted on another device.
The thought's page asked the server first and, on a 404, showed "Thought not found." without reading the draft, so the text sat in the browser with no way to read, copy or discard it, while the list of unsaved writing kept linking to that page (issue #196).
A journal day has no such gap: the API cannot delete a day, and a draft whose base differs from the server copy already opens as a conflict.

## Decision

When a saved thought answers 404 and this device holds a draft of it, the page says the thought no longer exists and shows the draft's text.
The person chooses between "Save as new thought", "Copy text" and "Discard draft"; until then the draft stays, and nothing is sent on its own.
The owner decided on 30 December 2026 that the text can be saved as a new thought, instead of only copied.
The deleted thought is never created again without a click, because its deletion was also the person's choice.

A 404 can also mean that another account is signed in, so the page checks the account before it calls the thought deleted.
"Save as new thought" checks the account again just before it posts, as every save of a restored draft does, so the text cannot land in another account.
It posts only while storage still holds the text that is shown, so a page left open after another tab saved the text does not save it again.
It uses `createThoughtSave` under the deleted thought's own draft key, so the `:created` marker of ADR 0035 also protects this POST, and an existing `new` draft is never touched.
The API answers 404 to an unknown type, so the types are read first and a type that is gone is left out.
A draft is removed only after the save succeeds or on "Discard draft", and only when storage still holds the text that was shown, because another tab may have written newer text.

## Consequences

The deleted thought's photos, audio and place do not come back with its text.
After a lost answer the page says the thought may already be saved, also on a later visit, because the marker stays until the next press; pressing the button again can create a duplicate, as "Retry save" can (ADR 0035).
Signing out still removes these drafts after its warning.

## Code

- `apps/web/features/thoughts/unsent-thought.tsx`: `UnsentThought`
- `apps/web/features/thoughts/thought-editor-page.tsx`: `ThoughtEditor`
- `apps/web/lib/thoughts.ts`: `createThoughtSave`, `thoughtDraftText`
