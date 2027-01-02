# 0117. A page seen before shows what it last loaded, and is read-only until the server answers

Status: Accepted.
Recorded: 2027-01-02.
Related: [0033](0033-full-page-load-at-account-boundaries.md), [0034](0034-autosave-drafts.md), [0036](0036-offline-page.md), [0073](0073-instant-shell-and-settled-regions.md), [0115](0115-the-main-pages-are-fetched-ahead.md).

## Context

With [ADR 0115](0115-the-main-pages-are-fetched-ahead.md) a tap shows the next page at once, but with "Loading": its data takes at least one more round trip, even for a day that was on screen a second ago.
With 150 ms of latency that was about 230 to 280 ms, with 400 ms about 630 to 860 ms.
Showing the earlier answer is easy; the risk is in what an old answer can do.
It can be written on and overwrite a newer text, show people their own change undone, outlive the session, or look current when nothing could be checked.

## Decision

Home and the journal day keep the last answer to each of their reads (`createKeptReads` in `lib/kept-reads.ts`), show it at once on the next visit, and always ask the server again.
No other page keeps anything.
The Thoughts list is left out because painting it again is what makes a page slow on a large journal, and the pages where people edit in place (Goals, a thought) would need the same care as the day for a smaller gain.

**An old text cannot be written on.**
The kept entry is never put into the editor's state.
It is only shown, in a disabled field, with its place and photo controls inert or absent and its history closed, and the footer says "Checking for changes…".
Loading, draft restore, conflict and autosave (ADR 0034) start from the server's answer, as before.
So the time until a day can be written on does not change.

**While this device holds any unsent writing, nothing kept is shown,** for any page.

**Every write empties the whole store,** when it starts and when it ends, whether or not it succeeded, and a read that overlaps a write is not kept.
A rule for which write changes which page would keep more, and would be wrong the day a page shows one more thing.
The one answer kept after a write is a saved day's own, because it is the text the server now holds.
A goal's progress waits 600 ms before it is sent, so the Goals page empties the store when it changes.

**The store is page memory only,** never `localStorage`, IndexedDB, Cache Storage or a log.
It goes with every full page load (ADR 0033), is closed at sign-out and at the first 401, and is emptied when the journal key changes.
`nowment:offline-user` in `localStorage` names the account this browser is signed in to; when another tab signs out or signs in to another account, it no longer matches and nothing kept is shown.
It holds at most 2,000,000 characters of answers and drops the oldest first.

**A check that fails is said.**
On a dead connection the shell still loads the page in full, which ends on the offline page (ADR 0115).
Where it does not, the day keeps its text, still read-only, under "Can't reach Nowment. The text below was loaded earlier and may be out of date." with Retry, and the footer says "Not checked, may be out of date".
When the server answers with an error, the old text goes and the error shows, as on a first visit.
Home's other parts give way to the error and Retry.

**Nothing moves when the answer is the same.**
The leaf shows the parts it will have afterwards, and the margin waits for the server unless all of its reads were kept.
The first Home visit puts the caret in the editor (on a fine pointer) only if the person has not moved to a control while the text was being checked.

## Consequences

A day, goal or thought changed on another device shows its old text for one round trip, marked as being checked.
After any save, the next visit to each page waits for the server once, except for the text of the day just saved.
A session ended from another device shows kept text until the first answer, a 401, arrives; an open page did already.
More decrypted text stays in the tab's memory, for as long as the tab is open and nothing is written.
A blank today is shown from before only when the account is known to have entries, so the welcome card cannot appear late.
A new page that wants this uses `kept.api` and `kept.peek` from `useNowment`, must show what it peeks as read-only, and must call `kept.empty()` for a change it sends later; `test/kept-reads.test.ts` lists the pages that may.
A new way to write must go through `api` or `plainApi`, or call `kept.empty()`.

## Code

- `apps/web/lib/kept-reads.ts`: `createKeptReads`, `keptDay`
- `apps/web/components/app-shell.tsx`: `AppShell` (`keptReads`, `kept`)
- `apps/web/features/journal/day-editor.tsx`: `DayEditor` (`earlier`, `old`, `checking`)
- `apps/web/features/journal/journal-page.tsx`, `apps/web/features/dashboard/dashboard-page.tsx`
- `apps/web/features/wishlist/wishlist-page.tsx`: `changeProgress`
- `apps/web/e2e/kept-pages.spec.ts`, `apps/web/test/kept-reads.test.ts`
