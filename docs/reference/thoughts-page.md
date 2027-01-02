# Thoughts page

Use this page to look up how the thought list, its filters, the quick capture and the thought editor behave.

## List and filters

- `/thoughts`, `/thoughts/{id}` and `/thoughts/new` render `ThoughtsScreen` (`features/thoughts/thought-list-page.tsx`, h1 "Thoughts"): a flat panel with a search box ("Search titles, text and tags"), a "Filters" button whose popover holds the types and tags with their counts, a count line, and the thoughts grouped by the day of their last change (Today, Yesterday, then the date), each row a link with a type dot, the title, up to two tags and, for a titled thought, a plain-text preview; Arrow Up and Down move between all rows.
- `ThoughtRows` (`features/thoughts/thought-rows.tsx`) mounts only the first rows, the open thought's day and the days near the view, with empty spacers for the rest (`features/thoughts/thought-window.ts`); Ctrl+F, Cmd+F, F3 and printing mount every row ([ADR 0106](../adr/0106-the-thought-list-mounts-rows-near-the-view.md)).
- Beside the editor the list keeps its scroll position and brings the open thought's row into view; below 1024px the browser's Back returns to the same place in the list.
- The row's title and preview leave out the run of trailing `#tags` that its two tag chips already show (`rowText` in `features/thoughts/thought-view.ts`), keep any other trailing tag, and keep tags inside the text.
- The filters live in the URL as `q`, `typeId` and `tag` (`thoughtsHref` in `features/thoughts/thought-view.ts`); all three filter in the browser, `q` with `thoughtMatches` in `lib/local-search.ts` (the search window's matching, place name included), and the filter counts cover every type and tag of the thoughts that match `q`.
- `openedThoughts` (`features/thoughts/opened-thoughts.ts`) keeps the decrypted thoughts and types in memory for the account's API client: the first visit reads `GET /api/thoughts`, and every later Thoughts page, search, type change, "Retry thoughts" and closed types dialog shows what is held at once and refreshes it through `GET /api/thoughts/stamps`, fetching only the thoughts that changed ([ADR 0107](../adr/0107-the-opened-thoughts-stay-in-memory.md)).
- A failed refresh keeps the rows under the error notice; a different account, a reload and a restore on this device start again from "Loading thoughts…".

## Quick capture

- With no thought open (`/thoughts`) the quick capture is the view's leaf, perforated, in the right-hand column from 1024px and above the list below that (it comes first in the DOM); with a thought open there is no capture and the page head adds a secondary "New thought" link to `/thoughts/new` that keeps the filters.
- The quick capture (`features/thoughts/quick-capture.tsx`, textbox "Your thought", focused by N anywhere on the screen) saves on Enter or Save through `createThoughtSave` on the same `nowment:${userId}:thought:new` draft key as the new-thought editor, and on a first visit offers starters for types named Gratitude, Idea or Question, the three types every new account starts with (`DEFAULT_THOUGHT_TYPES` in `lib/journal-keys.ts`, sealed when the journal keys are set up; see [Encryption in the app](encryption-in-the-app.md#setting-up-and-renewing-the-recovery-key)), coloured blue, amber and green by their place in the type list, which is creation order (`typeChipClass`).
- After a save, the cursor returns to "Your thought" unless the person has moved to a control outside the capture ([ADR 0044](../adr/0044-keyboard-focus.md)).

## Editor

- On `/thoughts/{id}` and `/thoughts/new` the editor shows beside the list from 1024px and alone below it; its perforated leaf has a visually hidden h2 ("Edit thought" or "New thought"), the type as one pill button (its dot and name, or "No type") whose popover lists the types and "No type" as pressed buttons, the save state, a "More" button (three dots and the word) whose popover holds the created time and Delete thought, the title in Figtree above the ruled Literata body (placeholder "Write more here (optional)"), a foot with the tags (a link "Show thoughts tagged #tag" and a "Remove tag" button each, and an "Add a tag" field) and `EditorMode`, and, for a saved thought, one row with the compact `PlaceControl` and `MediaStrip` (see [Photos and audio in the app](photos-and-audio-in-the-app.md) and [Places in the app](places-in-the-app.md)).
- Every popover in the thought editor uses `usePopover` (`components/use-popover.ts`): a click outside closes it, and Escape closes it and returns focus to its button (ADR 0044).
- When `GET /api/thoughts/{id}` answers 404 and this device holds no draft of that thought, the editor is replaced by `ThoughtMissing` (`features/thoughts/thought-missing.tsx`): a leaf with the h2 "Thought not found.", "It may have been deleted, or the link is not quite right.", "Back to thoughts" (keeping the list filters) as the primary link and "New thought"; any other load failure keeps the "Retry thought" notice.
- When it answers 404, this device does hold a draft and the same account is still signed in (`checkAccount`), `UnsentThought` (`features/thoughts/unsent-thought.tsx`) replaces the editor instead: a leaf with the h2 "This thought no longer exists.", the draft's title and text, and "Save as new thought", "Copy text", "Discard draft" and "Back to thoughts" ([ADR 0102](../adr/0102-unsent-changes-outlive-a-deleted-thought.md)).
  A draft that cannot be read is shown as stored, without "Save as new thought"; a draft with no text offers only "Discard draft".
  After "Discard draft" the leaf becomes `ThoughtMissing`, or shows the newer text when another tab wrote one, and focus moves to its heading.
- A trailing line of only tags is shown as those chips instead of in the body and written back as the content's last paragraph.
- Delete thought sends nothing at first: the thought leaves the list and a "Thought deleted." toast with Undo stays about 6 s before the delete is sent (ADR 0062).
