# 0036. The service worker caches only a static offline page, which can write today's entry as a draft

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Amended: 2026-12-08, the page's two fonts are precached so it is set in the app's type offline; 2027-01-01, an app page that gets no answer within 4 seconds opens as the offline page.
Related: [0034](0034-autosave-drafts.md).

## Context

An installed app needs to show something when the server cannot be reached.
Caching app code or API responses would keep private journal data in a cache that outlives sign-out, and would serve stale code after a deploy.
Offline, the page cannot know the server's copy of today's entry, so anything written there must not replace saved text unasked.

A phone can also show a connection that carries nothing: a captive network, a train, one bar of signal.
The request then neither fails nor answers, so a worker that waits for it shows a blank page for as long as the browser waits, which was more than 150 seconds in every one of six measured runs.

## Decision

`public/sw.js` precaches only `offline.html`, its two scripts, its two fonts (`/fonts/Figtree-Variable.woff2` and `/fonts/Literata-Variable.woff2`) and one icon, and serves the offline page for navigations that fail; nothing private and no app code is cached.
The page carries its own copy of the Day Leaf tokens and leaf, because the app's CSS is hashed per build and is not cached.
The shell remembers the account last confirmed signed in on this device in `localStorage["daybook:offline-user"]` (`OFFLINE_USER_KEY`), holding only the numeric id; sign-out and account deletion remove it.
With that id, `public/offline.js` writes today's entry, as typed, into that account's normal draft key `daybook:<id>:journal:<YYYY-MM-DD>` with no `:base`.
A draft with no `:base` resumes only onto a blank day (`restoredDraftState`); onto saved text it opens as a conflict, so it never replaces saved text without the user choosing.
Another tab can hold the same day, in the app or on this page.
Until something is typed here, the page shows what the other tab keeps (the `storage` event); text typed here that did not grow from that draft drops the draft's `:base`, so the app asks; and text that another tab replaced is kept again when the page is left.
When nobody is signed in on the device any more, the page writes nothing.
Clearing the text removes a draft this page started, while a draft that has a `:base` came from the app and is kept as it is.
Back online, the page reloads unless the person is writing; then it offers "Save to my journal", a full load of `/journal/<day>`, instead of losing the text.

The worker waits 4 seconds (`WAIT_MS`) for a page of the signed-in app and then serves the offline page, while the request goes on.
4 seconds is room for a new connection on a very slow link: DNS, TCP, TLS and the request are four round trips, 3.2 seconds at the 800 ms of a 2G link and 1.6 seconds at the 400 ms of slow 3G.
When the whole page comes later, `handOver` holds it in the worker's memory and tells that page, which reloads into it unless the person is writing.
So a connection slower than the limit opens the app about when it would have without the limit, and nothing is requested twice.
A page that stops halfway is not handed over, because it would replace the writing box with a blank page.
`handOver` stops listening after 30 seconds (`LATE_MS`), the time after which the app's own reads give up too: Chromium does not replace a worker that still has work, so a request that is never answered would hold back an update or a rollback for more than five minutes.
A browser without `FetchEvent.resultingClientId` has no limit, because that page could not be told of a late answer and a slow server would keep it out of the app.
If the cache cannot be read, the worker goes on waiting for the real page.
The held answer is used once, only for the same address, and dropped after `WAIT_MS`; it is a page without journal data and is never stored.

Only the folders of `app/(authenticated)` have the limit (`APP_PAGE`), because only there is today's entry a fair stand-in for the page.
Public pages, sign-in, and the links in email (`/verify-email`, `/reset-password`, whose token is in the fragment) wait as long as the browser does and get the offline page only when the request fails.
The worker cannot read `localStorage`, so a signed-out visitor to an app page gets the offline page too, without the writing box.

The browser's `online` event does not fire after a stall, so while `navigator.onLine` is true the page shows "Save to my journal" as soon as there is text.
The worker asks for app pages with `cache: "no-store"`: otherwise Chromium queues a second request for the same address behind the stalled one in its HTTP cache for up to 20 seconds, so Try again failed on a connection that had already recovered.
The pages are `no-store` anyway.
Trying costs nothing: another stall brings the same page back within the limit with the text still in it.
The page never polls; the one request already under way and the two buttons are its ways forward.

## Consequences

Each try on a stalled connection reloads the page after 4 seconds, which closes the keyboard but keeps the text.
A connection that needs more than 34 seconds for a page no longer opens the app.
Two tabs that both hold unsent text for one day share one draft, and the one that wrote last keeps it, as with two tabs of the app.
The limit covers the page only: when the page arrives and the API then stalls, the app still waits `READ_WAIT_MS` with no writing box.
A new folder in `app/(authenticated)` needs its name in `APP_PAGE`; a test compares the two.
Offline, the app shows only this page; there is no offline reading.
The fonts add about 165 KB to the worker's install, once per cache version, so the page is set in Figtree and Literata like the app instead of a system font.
The page's tokens are a copy: a change to a `globals.css` colour is made in `offline.html` too, and the theme test checks the ground colours.
A change to any precached file bumps `CACHE` and the `// precache-hash` line in `sw.js`.
`offline.js` is a static page outside Next, so it navigates with `location.assign`, through a local `fullPageLoad` of the same shape as the app's (ADR 0033).

## Code

- `apps/web/public/sw.js`: `PRECACHE`, `APP_PAGE`, `WAIT_MS`, `LATE_MS`, `openAppPage`, `handOver`, the `fetch` listener
- `apps/web/public/offline.js`: `comeBack`, `tryWith`, `keep`, `show`
- `apps/web/lib/drafts.ts`: `OFFLINE_USER_KEY`, `rememberOfflineUser`, `forgetOfflineUser`, `restoredDraftState`
- `apps/web/app/manifest.ts`: `manifest`
