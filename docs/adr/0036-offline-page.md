# 0036. The service worker caches only a static offline page, which can write today's entry as a draft

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Related: [0034](0034-autosave-drafts.md).

## Context

An installed app needs to show something when the server cannot be reached.
Caching app code or API responses would keep private journal data in a cache that outlives sign-out, and would serve stale code after a deploy.
Offline, the page cannot know the server's copy of today's entry, so anything written there must not replace saved text unasked.

## Decision

`public/sw.js` precaches only `offline.html`, its two scripts and one icon, and serves the offline page for navigations that fail; nothing private and no app code is cached.
The shell remembers the account last confirmed signed in on this device in `localStorage["daybook:offline-user"]` (`OFFLINE_USER_KEY`), holding only the numeric id; sign-out and account deletion remove it.
With that id, `public/offline.js` writes today's entry, as typed, into that account's normal draft key `daybook:<id>:journal:<YYYY-MM-DD>` with no `:base`.
A draft with no `:base` resumes only onto a blank day (`restoredDraftState`); onto saved text it opens as a conflict, so it never replaces saved text without the user choosing.
Clearing the text removes a draft this page started, while a draft that has a `:base` came from the app and is kept as it is.
Back online, the page reloads unless the person is writing; then it offers "Save to my journal", a full load of `/journal/<day>`, instead of losing the text.

## Consequences

Offline, the app shows only this page; there is no offline reading.
A change to any precached file bumps `CACHE` and the `// precache-hash` line in `sw.js`.
`offline.js` is a static page outside Next, so it navigates with `location.assign`, through a local `fullPageLoad` of the same shape as the app's (ADR 0033).

## Code

- `apps/web/public/sw.js`: `PRECACHE`, the `fetch` listener
- `apps/web/public/offline.js`
- `apps/web/lib/drafts.ts`: `OFFLINE_USER_KEY`, `rememberOfflineUser`, `forgetOfflineUser`, `restoredDraftState`
- `apps/web/app/manifest.ts`: `manifest`
