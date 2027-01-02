# 0107. The opened thoughts stay in memory and are checked with stamps

Status: Accepted.
Recorded: 2027-01-01.
Related: [0052](0052-runtime-contract.md), [0076](0076-end-to-end-encryption.md), [0106](0106-the-thought-list-mounts-rows-near-the-view.md).

## Context

Each Thoughts page, filter and search downloaded and decrypted every thought again: 4.2 MB for 3,000 thoughts, more than 20 seconds on a slow connection, to open one thought or to go back.
An `ETag` from the account's `content_rev`, as `GET /api/backup` has, would save the download only until the next write of anything: one autosave, of a thought or of a day, would bring back all 4.2 MB.

## Decision

The opened thoughts and types are kept in a `WeakMap` under the sealed API client, which exists once for each journal key and page load.
They are never stored on the device.
Signing out, a lost session, another account and deleting the account all load a new page, and the old page goes with its memory: its `Cache-Control: no-store` answer keeps it out of the browser's cache for Back.
They are only shown in the list: the editor downloads its own thought before it can be edited, so a held copy is never saved over a newer one.
Every Thoughts page shows them at once and then refreshes them; type, tag and search filters, counts and type names are worked out from them in the browser.

Each thought the API answers carries a `stamp`, a short hash of its `updatedAt` and its sealed place, and `GET /api/thoughts/stamps` lists the stamp of every thought.
A refresh reads the stamps and the types, drops thoughts that are gone, and fetches the thoughts whose stamp differs: up to 20 one by one, more than that as the whole list.
A save answers with the new stamp, so the person's own edits need no download.
A type that was renamed or deleted moves no stamp, because the browser takes names and missing types from the list of types.
A thought saved during a refresh wins over an older answer of that refresh.

When a refresh fails or its answer is cut short, the held thoughts stay, with the error and "Retry thoughts" above them.
When none of the held thoughts exist any more, as after a restore on another device, the page shows "Loading thoughts…" instead of them, and a restore on this device lets them go at once.

## Consequences

The first visit after a page load still downloads and decrypts everything before the first row shows, because counts, tags and search must cover every thought.
The decrypted thoughts stay in the tab's memory while it shows other pages, as the journal opened by search already does.
A change made on another device shows after the refresh of the next Thoughts page, as before, but until then the page shows the older list instead of "Loading thoughts…".
A refresh costs about 18 bytes for each thought, and nothing for the thoughts themselves when nothing changed.
A web build that meets an API without the stamps route gets 404 and downloads the whole list behind the one on screen; an older web build ignores `stamp`.

## Code

- `apps/web/features/thoughts/opened-thoughts.ts`: `openedThoughts`, `forgetOpenedThoughts`
- `apps/api/internal/thoughts/thoughts.go`: `Stamp`
- `apps/api/internal/httpapi/thought_routes.go`: `GET /api/thoughts/stamps`
