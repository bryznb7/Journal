# Offline Shell and Reliable Autosave Design

## Goal and boundary

Problem: the installed app has no service worker, so an offline launch shows the browser's error page. Autosave (`apps/web/lib/autosave.ts`) keeps a draft in `sessionStorage`, which the browser drops when the installed window is killed. Any failed save shows "Not saved" and waits for a manual "Retry save", even when the only problem was a dropped connection.

For: signed-in users of the installed PWA, usually on a phone, who write while the connection comes and goes.

In scope:
- `apps/web/public/sw.js`: a hand-written classic service worker with scope `/`. It precaches only `offline.html` and `icon-192.png`, and answers a failed navigation with `apps/web/public/offline.html`, a static page that is the same for every account.
- `components/service-worker.tsx` registers the worker in production builds only.
- Autosave gets a new `Offline` status for "Daybook cannot be reached". It retries on its own, with backoff and on the `online` and `visibilitychange` events, after checking that the session still belongs to the same user. Drafts move to `localStorage` so a killed app keeps them.
- A restored draft saves on its own when the server copy has not changed since the draft began. When it has changed, the user chooses which version to keep.
- The app shell lists unsaved writing on this device, so a draft is not stranded behind a date the user has forgotten.
- A new thought is never sent twice automatically, even across a kill.
- Sign-out (after asking), account deletion, thought deletion and backup restore remove the drafts they make obsolete.
- Unit tests, e2e changes, and `docs/CODEBASE.md`.

Non-goals:
- Reading or editing entries while offline, and any cached HTML, `/api` data or `/_next/static` files. The editors need `GET /api/auth/me` and their own GET, so an offline cold start shows only the offline page.
- A draft queue or a drafts page beyond the one shell notice.
- Background Sync, or the worker replaying or queueing requests.
- A Go, SQL, migration, backup, Caddy or `next.config.ts` change, and any new dependency, including Serwist or Workbox.
- Auto-retrying 5xx responses other than 502, 503 and 504 (open question b), server-side conflict detection (open question d), and a `storage` listener for cross-tab sync (open question e).
- Automatic expiry of old drafts (open question i).
- Push notifications and `experimental.useOffline`.

This supersedes "Do not add retries with backoff, queues, or background synchronization" (`docs/superpowers/plans/2026-09-23-saas-migration-phase-5.md:408`) for retry and backoff only. Each draft key still holds a single newest value, and there is still no queue.

## Current evidence

- No service worker exists. `app/manifest.ts:3` says "No service worker … online-only" and `docs/CODEBASE.md:15` says "There is no service worker, so the installed app is online-only". The installed app opens at `/dashboard` (`app/manifest.ts:10`).
- `apps/web/Dockerfile:14-19` copies `public/`. Next serves files in `public/` with `Cache-Control: public, max-age=0` (`node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/public-folder.md:27-30`). Caddy sends everything outside `/api/*` to Next (`deploy/Caddyfile:8-14`), so `/sw.js` and `/offline.html` need no route. There is no `proxy.ts` and no CSP.
- `progressive-web-apps.md:616-650` shows an optional `headers()` entry for `/sw.js`. It is not needed: the files above are already served `max-age=0`, and with the default `updateViaCache: "imports"` the browser does not use its HTTP cache for the top-level worker script. `offline-support.md:21` says `experimental.useOffline` leaves direct `fetch()` calls in Client Components alone, and every Daybook save is one of those.
- `app/layout.tsx:27` sets `force-dynamic`. `/` depends on the `daybook_session` cookie and is no-store (`app/page.tsx:10-16`; AC-11 of `specs/2026-11-04-landing-page-design.md`). The Go API sends `Cache-Control: no-store` (`apps/api/internal/httpapi/response.go:35`).
- Autosave today (`lib/autosave.ts`):
  - The status type is `"Saving" | "Saved securely" | "Save failed"` (`:1`).
  - Storage is `sessionStorage` (`:20`). `value` and `dirty` are read from storage once, when the saver is created (`:23-24`). The draft is written synchronously on every input (`:73`), before the status and timer, so a `setItem` throw skips both. It is removed only when the exact saved value is still the stored one (`:52`).
  - Any error emits `Save failed` and schedules no retry (`:57-59`). The `finally` re-flushes at once when the value changed in flight (`:64`). Writes are serialised per key by `activeWrites` (`:3`).
  - `setTimer`, `clearTimer` and `storage` can be injected (`:10-12`).
- `features/journal/use-autosave.ts:12-17` creates one saver per `draftKey` and cancels it in cleanup. No code listens for `online` or `visibilitychange`.
- `lib/api.ts:25-47`: a failed `fetch` rejects with the browser's `TypeError`. Any response that is not ok, and a missing or changed user, throws a plain `Error` with no status. A 401 also calls `onUnauthenticated`. The identity it checks is the tab's own `createShellIdentity` (`:3-23`), set from the one `GET /api/auth/me` at shell mount (`app-shell.tsx:111-122`); it does not notice a sign-in as someone else in another tab.
- `lib/thoughts.ts:24-45` `createThoughtSave` POSTs while `id === null` and records the new id only in the in-memory `createdDrafts` map (`:4`, `:41`), which a kill loses. Commit `067b785` fixed this class of duplicate within one page life.
- Draft keys are `daybook:${userId}:journal:${date}` (`journal-page.tsx:61`) and `daybook:${userId}:thought:${id ?? "new"}` (`thought-editor-page.tsx:20`). Editor routes are `/journal/[date]`, `/thoughts/[id]` and `/thoughts/new`.
- Load prefers the draft over the server copy: `journalContentAfterGet` returns `draft ?? entry` (`journal-page.tsx:18-19`) and the thought editor uses `parseThoughtDraft(rawDraft)` over `saved` (`thought-editor-page.tsx:56-58`). A restored draft shows `Save failed` and waits for a manual Retry (`journal-page.tsx:103-106`, `thought-editor-page.tsx:57-61`; commit `59b49a3`). `JournalEntry.updatedAt` is `string | null` (`lib/types.ts:57`); the journal PUT and thought PUT/POST responses carry `updatedAt`.
- Footer status ternaries are at `journal-page.tsx:247` and `thought-editor-page.tsx:102`. The toast fires only for `Save failed` (`journal-page.tsx:88`, `thought-editor-page.tsx:34`). The thought editor warns on `beforeunload` while `hasPending()` (`:72-79`).
- `signOut` (`components/app-shell.tsx:124-127`) navigates in a `finally`, so it leaves even when the POST fails, and clears no drafts. Both the account menu (`:407`) and the account page (`account-page.tsx:59`) call it. Account deletion is at `account-page.tsx:99-102` and uses native `confirm()`. Every other destructive confirm uses `ConfirmDialog` (`thought-editor-page.tsx:107`, `thought-list-page.tsx:111`, `settings-page.tsx:146`), which shows a rejected `onConfirm` as an inline error and stays open (`components/confirm-dialog.tsx:42-43`).
- Thought deletion (`thought-editor-page.tsx:108`, `thought-list-page.tsx:112`) leaves drafts alone. A restore deletes and reinserts every entry and thought with new thought and type ids (`apps/api/internal/postgres/backup.go:143-196`), through `restoreAndReload` (`lib/settings.ts:71-81`, `settings-page.tsx:151`).
- Reused: `createAutosaver`, `useAutosave`, `ConfirmDialog`, the `.saved` footer spans (`globals.css:396-399`), the `.opening-status` and `.configuration-error` layout (`globals.css:500-501`), the `.thought-draft-error` notice with its `<pre>` (`thought-editor-page.tsx:88`), the `public/theme-bootstrap.js` logic, the injected-timer harness in `test/autosave.test.ts`, the `test/manifest.test.ts` file-existence pattern, and the `test/docs.test.ts` key-term list.

## Behavior

1. **Daybook cannot be reached while writing.** The user types and the draft is written to `localStorage`. After 700 ms the debounce flush calls `save()`, and it fails as *unreachable*: the fetch rejects with a `TypeError`, or the response is 502, 503 or 504 (a deploy or restart behind Caddy). The saver keeps the draft and sets `offline = true`. The footer shows "Can't reach Daybook. Kept on this device, will retry" with no toast and no Retry button. This is true both when the phone is offline and when only the server is down.
   - Backoff: after the n-th consecutive unreachable failure, a timer is set for `min(2000 × 2^(n−1), 60000)` ms: 2 s, 4 s, 8 s and so on, capped at 60 s. A failure from a typing debounce counts the same as a timer failure. `Offline` is emitted on every unreachable failure.
   - Typing while offline cancels the pending backoff timer and starts the 700 ms debounce, so each pause in typing tries once. While offline, neither typing nor a retry shows "Saving…".
   - While offline, the `finally` does not re-flush at once when the value changed in flight; the backoff timer covers it.
2. **Account check before automatic and manual attempts.** Every attempt except the typing debounce (and its in-flight re-flush) first runs `verify()`: `checkAccount(userId)` in `lib/api.ts` calls `GET /api/auth/me` with `cache: "no-store"` and resolves only when the returned `id` equals the shell's `userId`, which is also the `userId` in the draft key. This covers the backoff timer, `online`, `visibilitychange`, the manual "Retry save" and the save at load (flow 4).
   - A network failure, or 502, 503 or 504, is unreachable: back off as in flow 1.
   - A 401 or a different `id` rejects with `Error("Your account changed. Reload to continue.")`. The saver cancels its timer, keeps the draft, emits `Save failed`, and from then on never calls `save`, even after typing. The draft is still written on input.
   - This stops a stale window from writing one user's draft into another user's journal after a sign-in elsewhere in the same browser, because the session cookie is shared but `createShellIdentity` is per tab.
3. **Reconnect.** `window` `online`, or `document` `visibilitychange` to `visible`, calls `saver.retry()`. `retry()` does nothing unless `offline` is set, and does nothing while a request is in flight (that request's own failure schedules the backoff). Otherwise it resets the failure count, verifies and flushes at once. On success `offline` and the count reset. If the exact value was saved, the draft is removed and the footer shows "Saved". The wiring lives in `watchReconnect(win, doc, retry)` in `lib/autosave.ts`, which returns its cleanup; `use-autosave.ts` calls it.
4. **Draft found at load (app killed, navigated away, or opened later).** Each draft has a sibling key `${draftKey}:base` holding the server `updatedAt` the user was editing on top of, or `""` when the server had none.
   - The saver takes a `base()` getter from the page. On an input that finds no stored draft, it writes `:base` from `base()`. After a successful save it removes `:base` with the draft, or, when a newer draft remains, rewrites `:base` from `base()`. Each page keeps `base` in a ref: the GET's `updatedAt` at load, then the `updatedAt` from each successful save response.
   - At load, `restoredDraftState(storedBase, serverUpdatedAt)` in `lib/drafts.ts` returns `"resume"` when the stored base equals `serverUpdatedAt ?? ""`, else `"conflict"`. A missing `:base` (a draft migrated from `sessionStorage`) is a conflict.
   - **Resume:** the editor shows the draft and calls `saver.flush()` at once: verify, then save. The footer shows "Saving…" then "Saved", or flow 1 or flow 5's outcome. There is no toast unless that save is rejected.
   - **Conflict:** the editor shows the server text and stays disabled. A shared `components/draft-conflict.tsx` notice (`role="alert"`, `.thought-draft-error` layout) says "This device has unsaved text from before the latest saved version." and shows the draft in a `<pre>`. "Keep saved version" removes the draft and its siblings and enables the editor. "Use this device's text" puts the draft in the editor, sets `base` to the server `updatedAt` and calls `saver.flush()`, which replaces the server copy. Nothing is sent before the user chooses.
   - A `thought:new` draft has no server copy. It resumes, except when its `:created` key is `"sending"` (flow 6): then it keeps today's "Not saved" and manual "Retry save", because the first POST may have succeeded.
5. **The server rejects the save.** A 400, 403, 404, 413, 500 or other 5xx that is not 502–504, or "You are signed out." or "Your account changed. Reload to continue.", is a plain failure. The result is "Not saved", the `Save failed` toast and the manual "Retry save" button, as today, with no timer. A 401 also redirects to `/sign-in`. In every case the draft stays.
6. **New thought.** The created id is persisted in `daybook:${userId}:thought:new:created`, replacing the in-memory `createdDrafts` map. `createThoughtSave` takes a `storage` (default `localStorage`).
   - Before deciding to POST, it reads that key. A numeric id means the thought exists: it PUTs to `/api/thoughts/{id}` and calls `onCreated`, so a relaunch or a second tab never POSTs again.
   - When it would POST and `globalThis.navigator?.onLine === false`, it throws `new TypeError("Offline")` before sending anything, so flow 1 retries it safely.
   - Otherwise it writes `"sending"` to the key, then POSTs. On success it writes the new id. Any failure of a POST that was sent is rethrown as a plain `new Error("Save failed.")` with no status, so it is never auto-retried. A 4xx response removes the `"sending"` marker, because nothing was created; any other failure keeps it.
   - `forgetThoughtCreate(draftKey, storage)` removes the key; it is still called after the redirect to `/thoughts/{id}` and when `/thoughts/new` loads with no draft.
   - PUTs keep their unreachable classification, because they are idempotent.
7. **Unsaved writing notice.** On mount and on every pathname change, the app shell reads `pendingDraftLinks(userDraftKeys(localStorage, userId), userId)`. When it returns links other than the current page, a single `role="status"` notice above the page content reads "Unsaved writing on this device:" followed by links such as "Journal, 5 November 2026" (`/journal/2026-11-05`), "Thought 42" (`/thoughts/42`) and "New thought" (`/thoughts/new`). Sibling keys (`:base`, `:created`) are not links. Opening a link runs flow 4.
8. **Offline navigation.** A full navigation that fails at the network level, or is answered 502, 503 or 504, gets `/offline.html` at the requested URL. Its "Try again" button, and the `online` event, call `location.reload()`. A soft navigation's RSC fetch is not handled by the worker; Next falls back to a hard navigation, which lands on the offline page (open question f).
9. **Worker routing table.** In the `fetch` handler, in this order:
   - Not a same-origin GET, or a path under `/api/`: no `respondWith`.
   - `request.mode === "navigate"`: network-first. A rejected fetch, or a 502, 503 or 504 response, is answered with the cached `/offline.html`. Any other response, including 500, passes through. Navigations never reach `cache.put`.
   - `/icon-192.png` with `request.destination === "image"`: cache-first from the precache, network on a miss, never written.
   - Everything else (`/_next/static/*`, RSC requests with `RSC: 1` or `?_rsc=`, `/manifest.webmanifest`, `/theme-bootstrap.js`, `/icon-512.png`, `/sw.js`): no `respondWith`.
   The worker's only `cache.put` path is `install`.
10. **Worker lifecycle.**
    - `install` caches `["/offline.html", "/icon-192.png"]` in `daybook-static-v1`, then calls `skipWaiting()`.
    - `activate` deletes every other cache whose name starts with `daybook-`, then calls `clients.claim()`.
    - `sw.js` holds `// precache-hash: <sha256 of offline.html then icon-192.png>` next to `CACHE`. A unit test fails until both the hash and the `CACHE` version are bumped whenever either file changes. A change to `sw.js` itself also bumps `CACHE`.
    - Taking over at once is safe because no HTML or app JS is cached.
    - Kill switch: deploy a `sw.js` whose `activate` deletes the `daybook-*` caches and calls `self.registration.unregister()`.
11. **Sign-out.**
    - `signOut` collects `userDraftKeys(localStorage, userId)`. With none, it calls `signOutDevice` at once. With some, the shell opens a `ConfirmDialog`: title "Please confirm", description "This device has unsaved writing. Signing out deletes it from this device.", confirm label "Sign out and delete unsaved writing". Cancel keeps the user signed in with the drafts intact.
    - `signOutDevice(fetch, storage, userId)` in `lib/drafts.ts` POSTs `/api/auth/sign-out`. Only when the response is ok, or 401 (already signed out), does it remove that user's draft keys and resolve; the shell then runs `identity.sync(null)` and `location.assign("/sign-in")`.
    - On a `TypeError` or any other response it removes nothing and rejects with "Could not sign out. Check your connection and try again." The dialog shows it inline and stays open; without a dialog the shell shows it in the `#status` toast. The user stays on the page, still signed in, with the drafts. This replaces today's navigate-in-`finally`, so a failed sign-out never looks like a successful one.
    - Once the keys are removed, `hasPending()` is false (flow 12), so the thought editor's `beforeunload` warning does not add a second prompt.
12. **Purged drafts stop the saver.** When the saver is dirty, its last `setItem` succeeded, nothing is in flight, and `storage.getItem(draftKey) === null`, the draft was saved by another tab or purged. Then `hasPending()` is false and every attempt except the typing debounce makes no `save` call and cancels the timer.
13. **Other cleanup.**
    - After a successful `DELETE /api/account`, the account page removes the user's draft keys before `location.assign("/sign-up")`.
    - After a successful thought `DELETE` (editor and list), the page removes `daybook:${userId}:thought:${id}` and its `:base`.
    - After a successful restore (the `onRestored` callback in `settings-page.tsx`), the page removes all of the user's draft keys, because every thought and type id changes. The restore dialog description becomes "Restore this backup? Current data will be replaced, and unsaved writing on this device will be deleted."
    - A 401 or an expired session never purges.

Edge cases:
- Empty text: `""` is a valid draft and a valid journal PUT, as today.
- Duplicates: only a POST that was never sent is auto-retried, and a stored created id turns every later save into a PUT, across kills and tabs. A POST whose outcome is unknown keeps the `"sending"` marker and goes to the manual Retry, which may duplicate (open question c).
- Long text: a body over 2 MiB is a 413, so "Not saved" with the draft kept. A `localStorage` quota error from `setItem` is caught in `input()`: the value stays in memory, the debounce still runs, and the saver marks itself `unstored`. While `unstored`, an unreachable failure emits `Save failed` (toast and manual Retry) instead of `Offline`, because the text is not on the device.
- Date and time zone: the date is part of the draft key and the URL, so a retry after midnight still saves to the day the text was written for.
- Stale drafts: a phone draft from last week for a date later edited on a laptop, or restored from a backup, has a `:base` older than the server's `updatedAt`. It is a conflict (flow 4): nothing is sent until the user chooses, and auto-retry never PUTs a draft whose base differs from the server copy it loaded against.
- Deleted items: a thought deleted on another device answers 404 at load, so the editor shows its error and the draft stays listed in the shell notice. A thought deleted on this device has its draft removed (flow 13).
- Concurrent edits from two devices on the same entry while both are open remain last-write-wins (open question d).
- Concurrent tabs: two windows on the same key share one draft and one `:base`. Each tab clears the draft only when the stored value equals what it saved (`autosave.ts:52`). `activeWrites` still serialises writes only within a tab (open question e).
- Account switch: keys carry the user id, `api.ts:37,40` rejects any response that arrives after a tab identity change, and flow 2 checks the cookie's real user before every non-typing attempt.
- Migration: `use-autosave.ts` calls `adoptSessionDraft(draftKey, sessionStorage, localStorage)` inside its effect, before `createAutosaver`, so the new saver reads the adopted draft as dirty. It copies the value when `localStorage` has none, and removes the `sessionStorage` copy only when it was copied or equals the `localStorage` value; a different value stays in `sessionStorage`. Adopted drafts have no `:base`, so they load as conflicts.
- Every automatically retried request is an idempotent PUT, a POST that was never sent, or the `GET /api/auth/me` check.

## Data model

There are no tables, columns, indexes or migrations; the latest migration stays `000007`. Backup `schemaVersion` stays at 4 and `apps/api/internal/backup` is untouched. All new state lives in the browser:
- `localStorage["daybook:${userId}:journal:${YYYY-MM-DD}"]`: the journal content string (moved from `sessionStorage`).
- `localStorage["daybook:${userId}:thought:${id|"new"}"]`: the JSON string `{"typeId":number|null,"title":string|null,"content":string}`, unchanged and still validated by `parseThoughtDraft`.
- `localStorage["<draft key>:base"]`: the server `updatedAt` the draft started from, or `""`. Present only while the draft is.
- `localStorage["daybook:${userId}:thought:new:created"]`: `"sending"` or the created thought id.
- Cache Storage `daybook-static-v1`: `/offline.html` and `/icon-192.png` only. These are public files, the same for every account.

Drafts are device-local and intentionally excluded from backups. Tenant scoping is the `daybook:${userId}:` key prefix. `userDraftKeys` returns every key starting with `daybook:${userId}:journal:` or `daybook:${userId}:thought:`, siblings included, never `journal-onboarding-dismissed`, `prompt-shuffle`, `daybook:theme`, `daybook:sidebar-collapsed` or another user's keys.

## API contract

No route is added or changed. The routes the saver calls, and how each outcome maps to a status:

| Route | Request JSON | Success | Status |
|---|---|---|---|
| `GET /api/auth/me` (account check, `no-store`) | none | 200 `{"id","email","name"}` | proceed only if `id` matches |
| `PUT /api/journal/{date}` | `{"content":"…"}` | 200 `{"date","content","createdAt","updatedAt"}` | Saved |
| `POST /api/thoughts` | `{"typeId":1,"title":null,"content":"…"}` | 201 `{"id":42,…,"updatedAt"}` | Saved |
| `PUT /api/thoughts/{id}` | same as POST | 200 Thought | Saved |

| Outcome | Status and behaviour |
|---|---|
| `fetch` rejects with a `TypeError`, a 502/503/504 to a PUT or the account check, or a POST skipped while `onLine === false` | Offline; automatic retry |
| Account check answers 401 or another `id` | Not saved; saver stops sending |
| 401 `{"error":{"code":"UNAUTHENTICATED","message":"Sign in required."}}` to a save | Not saved; redirect to sign-in; no retry |
| 403 `FORBIDDEN_ORIGIN`, 400 `invalid_*`, 404 `NOT_FOUND`, 413 `request_too_large`, other 5xx, or any failure of a sent POST | Not saved; manual Retry save |

`lib/api.ts` attaches the HTTP `status` to the `Error` it throws for a non-ok response. The message and every other behaviour stay the same, so existing callers see no change.

Static files served by Next from `public/`: `GET /sw.js` (JavaScript, `max-age=0`) and `GET /offline.html`. The worker never touches `/api/*`.

## UI

- Editor footers (`journal-page.tsx:247`, `thought-editor-page.tsx:102`) add `saveStatus === "Offline" ? "Can't reach Daybook. Kept on this device, will retry"` to the existing `<span className="saved" role="status">`, which announces it politely. There is no icon and no new CSS; the text wraps inside `.saved` at 360 px.
- The global `#status` toast stays `Save failed` only. "Retry save" stays gated on `Save failed`.
- Draft conflict notice (flow 4): reuses the `.thought-draft-error` layout and `<pre>`, with two 44 px buttons, "Keep saved version" and "Use this device's text". Focus moves to the notice when it appears.
- Unsaved writing notice (flow 7): one `role="status"` line in the shell with inline links, using existing text and link styles; it wraps at 360 px with no horizontal scroll.
- Sign-out confirm: `ConfirmDialog` as in flow 11.
- `public/offline.html` (`lang="en"`, title `Can't reach Daybook`):
  - Inline CSS copies the `--page`, `--surface`, `--border` and `--text` tokens for `:root`, `[data-theme="dark"]` and `prefers-color-scheme` with `[data-theme="system"]`. It uses the `.opening-status` box (centred, `margin: 15vh auto`, `min(32rem, 100% - 2rem)`) and the system font stack.
  - A three-line inline script copies `theme-bootstrap.js`: it reads `daybook:theme` and sets `data-theme`.
  - It shows `<img src="/icon-192.png" alt="" width="48" height="48">` and `<main role="alert">` with `<h1>Can't reach Daybook</h1>`.
  - The text reads "Check your connection and try again. Anything you typed is still on this device, and Daybook will list it when it opens."
  - A `<button type="button">Try again</button>` reloads the page. It is the only focusable element and keeps the 44 px button height. There is no private data and no `/api` call.
- There is no loading or empty state: the page is static.

## Security and privacy

- The worker calls `respondWith` only for navigations and for `/icon-192.png` image requests, as listed in flow 9. Mutations, cross-origin requests, export downloads, RSC payloads, `/_next/static` and every `/api/*` request go straight to the network, so the `Origin` check (`auth.go:99-106`) and the cookie flow are unchanged.
- Only `install` writes to the cache, and only the two precached public files. A crafted navigation to any path, `/_next/static/...` included, can never be stored. `offline.html` contains nothing user-specific, so a shared device can show it to anyone.
- Retries run in page code through `createApiClient` with the session cookie, and the worker never replays a request. `api.ts` only checks the tab's own cached identity, so every attempt except the typing debounce first confirms the cookie's user with `GET /api/auth/me` (flow 2). After a mismatch the saver never sends again.
- New exposure: drafts now live in `localStorage` with no expiry, where `sessionStorage` dropped them when the window closed. They are removed on a confirmed, successful sign-out, on account deletion, on restore, on thought deletion, when saved, or when the user picks "Keep saved version". Signing in again purges nothing.
- Residual risk, accepted by default (open question i): changing or resetting the password from another device revokes the sessions but cannot reach this device's `localStorage`, so a lost or shared device keeps that user's unsaved drafts until someone signs in as that user there and resolves them. Clearing site data removes them.
- Residual risk (open question e): a second window for the same user that is still open after a sign-out elsewhere writes its draft back to `localStorage` on its next keystroke. Its save then answers 401 and redirects it to sign-in, but the text stays on the device.
- On an insecure context, such as a LAN HTTP origin, registration fails silently. Autosave resilience still works there.

## Acceptance criteria

- AC-1 (web-unit, `test/service-worker.test.ts`, `public/sw.js` run in `node:vm` with a fake `self`, `caches` and `fetch`): fetch events for `POST /api/journal/2026-11-05`, `PUT /x`, `GET https://other.example/a.js`, `GET /api/auth/me`, `GET /journal/2026-11-05?_rsc=abc` with header `RSC: 1`, `GET /manifest.webmanifest` and `GET /_next/static/chunks/a.js` (destination `script`) never call `respondWith` or `cache.put`.
- AC-2 (web-unit): a `navigate` request whose fetch rejects, or is answered 502, 503 or 504, is answered with the cached `/offline.html`. Navigations answered 200 or 500 pass through unchanged and call no `cache.put`.
- AC-3 (web-unit): `GET /icon-192.png` with destination `image` returns the cache hit without a fetch, and a miss is fetched and not stored. A `navigate` request to `/_next/static/x.js` or `/icon-192.png` makes no `cache.put` call.
- AC-4 (web-unit): `install` calls `addAll(["/offline.html","/icon-192.png"])` and then `skipWaiting`. `activate` deletes `daybook-static-v0`, keeps `daybook-static-v1` and `other-cache`, and calls `clients.claim`. Every precached path exists in `public/`.
- AC-5 (web-unit, source read): `public/offline.html` contains `Can't reach Daybook`, `role="alert"`, `Try again`, `daybook:theme` and `addEventListener("online"`, and does not contain `/api/`.
- AC-6 (web-unit, source read): `components/service-worker.tsx` contains `navigator.serviceWorker.register("/sw.js")` under `process.env.NODE_ENV === "production"`. `app/layout.tsx` renders `<ServiceWorker />`, and `app/manifest.ts` no longer contains `No service worker`.
- AC-7 (web-unit, `test/autosave.test.ts`): a `save` that rejects with a `TypeError` four times emits `Offline` each time and schedules delays `[2000, 4000, 8000, 16000]`; after six more failures the delay is 60000. A `save` that rejects with an `Error` whose `status` is 503 behaves the same. The draft stays in the injected storage.
- AC-8 (web-unit): a `save` that rejects with `new Error("Request failed.")`, an `Error` with `status` 500, or `new Error("You are signed out.")` emits `Save failed` and schedules no timer.
- AC-9 (web-unit): while offline, `input()` and timer-driven flushes emit no `Saving`. After two unreachable failures, `input("x")` followed by a failing debounce flush schedules 8000, and a value changed during a failing in-flight request causes no immediate second `save`.
- AC-10 (web-unit): `retry()` makes no `save` call when not offline, or while a request is in flight; in the latter case the in-flight failure schedules the backoff timer. When offline and idle it verifies and calls `save` once at once, and the next failure is scheduled at 2000.
- AC-11 (web-unit): after `Offline`, a save that succeeds with the exact stored value emits `Saved securely` and removes the draft key and its `:base`, and a later failure is delayed 2000.
- AC-12 (web-unit): `cancel()` during backoff clears the timer, and the captured callback then makes no `save` call.
- AC-13 (web-unit): `adoptSessionDraft(key, from, to)` copies a value when `to` has none and removes it from `from`; removes `from` when the values are equal; and leaves `from` untouched when `to` holds a different value.
- AC-14 (web-unit): `userDraftKeys(storage, "7")` returns `daybook:7:journal:2026-11-05`, `daybook:7:journal:2026-11-05:base`, `daybook:7:thought:new` and `daybook:7:thought:new:created`, and not `daybook:70:journal:…`, `daybook:7:journal-onboarding-dismissed`, `daybook:7:prompt-shuffle` or `daybook:theme`.
- AC-15 (web-unit, `test/thoughts.test.ts`): with `navigator.onLine` stubbed to `false` and no stored created id, a new-thought save rejects with a `TypeError`, the request stub is never called, and no `:created` key is written.
- AC-16 (web-unit): a POST whose request rejects with a `TypeError` or an `Error` with `status` 503 rejects with a plain `Error("Save failed.")` with no `status` and leaves `"sending"` in the `:created` key; a POST answered with a 400 error removes it. A PUT whose request rejects with a `TypeError` still rejects with a `TypeError`.
- AC-17 (web-unit, source read): `journal-page.tsx` and `thought-editor-page.tsx` each contain `Can't reach Daybook. Kept on this device, will retry`, and neither toast condition mentions `Offline`.
- AC-18 (web-unit, source read): inside its effect, `use-autosave.ts` calls `adoptSessionDraft(draftKey, sessionStorage, localStorage)` before `createAutosaver`, and calls `watchReconnect(` with cleanup.
- AC-19 (web-unit, source read): `app-shell.tsx` renders a `ConfirmDialog` with `confirmLabel="Sign out and delete unsaved writing"` and calls `signOutDevice`; it no longer calls `location.assign("/sign-in")` inside a `finally`. `account-page.tsx` removes `userDraftKeys` between the `DELETE` and `location.assign("/sign-up")`.
- AC-20 (web-unit, `test/docs.test.ts`): `docs/CODEBASE.md` contains `service worker`, `offline.html` and `Can't reach Daybook. Kept on this device, will retry`, and does not contain `There is no service worker`.
- AC-21 (web-unit and build): `npm test` passes and `npm --prefix apps/web run build` succeeds.
- AC-22 (e2e, `daybook.spec.ts`): with the journal PUT routed on the context to answer 500 `{}`, type on `/journal`, see "Not saved", then close the page and open a new page in the same context (empty `sessionStorage`) at the same date. The draft is restored, saved again on its own and shows "Not saved". After `unrouteAll`, "Retry save" leads to "Saved".
- AC-23 (e2e): on `/journal`, `page.clock.install()`, then `context.setOffline(true)`, type and `page.clock.runFor(700)`. The footer shows "Can't reach Daybook. Kept on this device, will retry" and `#status` is empty. `setOffline(false)` alone, with no clock advance, shows "Saved" without a click, and the `daybook:<id>:journal:<date>` key is gone from `localStorage`.
- AC-24 (e2e, 390×844): while the Offline label, the draft conflict notice and the unsaved writing notice show, `document.documentElement.scrollWidth <= innerWidth` holds on `/journal` and `/thoughts/new`.
- AC-25 (e2e, `public-pages.spec.ts`): after `navigator.serviceWorker.ready`, `setOffline(true)` and `goto("/sign-in")` show the heading "Can't reach Daybook". After `setOffline(false)`, "Try again" shows the sign-in hero. If open question (h) blocks this, the manual check in Verification is required instead.
- AC-26 (e2e): after signed-in visits to `/dashboard` and `/journal`, the only URLs in any `daybook-` cache are `/offline.html` and `/icon-192.png`.
- AC-27 (e2e, HTTP): `GET /sw.js` through Caddy returns 200 with a `content-type` containing `javascript`.
- AC-28 (review): `git diff main -- apps/api deploy apps/web/next.config.ts apps/web/package.json` is empty, and the `apps/web/lib/api.ts` diff only adds `status` to thrown errors and `checkAccount`.
- AC-29 (web-unit, `test/thoughts.test.ts`): with `"42"` stored in `daybook:7:thought:new:created`, a new-thought save PUTs to `/api/thoughts/42`, calls `onCreated(42)` and never POSTs. A successful POST writes the new id to that key, and `forgetThoughtCreate` removes it.
- AC-30 (web-unit): a saver whose `verify` rejects with `Error("Your account changed. Reload to continue.")` on a timer retry makes no `save` call, emits `Save failed`, schedules no timer, and makes no `save` call after a later `input()` and debounce. A `verify` that rejects with a `TypeError` emits `Offline` and schedules the backoff. The typing debounce never calls `verify`.
- AC-31 (web-unit): `checkAccount("7", fetch)` resolves for `{"id":"7"}`, rejects with the account-changed message for `{"id":"8"}` and for 401, rejects with a `TypeError` when fetch does, and rejects with an error whose `status` is 503 for 503.
- AC-32 (web-unit): after adopting a session draft and then creating the saver, `hasPending()` is true and `flush()` calls `save` with the adopted value.
- AC-33 (web-unit): a dirty saver whose draft key is removed from storage reports `hasPending()` false, and its timer and `retry()` make no `save` call.
- AC-34 (web-unit): a `setItem` that throws a quota error does not make `input()` throw; the debounce still calls `save`, and an unreachable failure then emits `Save failed`, not `Offline`.
- AC-35 (web-unit): the first `input()` writes `:base` from `base()` and later inputs do not change it; a successful save that leaves a newer draft rewrites `:base` from `base()`. `restoredDraftState` returns `"resume"` for `("t1","t1")` and `("", null)`, and `"conflict"` for `("t0","t1")` and for a missing base.
- AC-36 (e2e): seed `daybook:<id>:journal:<date>` with "device text" and its `:base` with an old timestamp for a date that has a saved entry. `/journal/<date>` shows the saved text, the conflict notice with "device text", and sends no PUT. "Keep saved version" removes both keys. Repeating with "Use this device's text" saves "device text" and shows "Saved".
- AC-37 (web-unit): `signOutDevice` with a fetch that rejects with a `TypeError`, or answers 500, rejects with "Could not sign out. Check your connection and try again." and leaves every key. Answered 200 or 401, it removes user 7's draft keys and keeps `daybook:theme` and `daybook:8:journal:2026-11-05`.
- AC-38 (e2e): seed `daybook:<id>:journal:<date>` and `daybook:theme`, then click "Sign out". "Cancel" keeps the URL and both keys. "Sign out and delete unsaved writing" lands on `/sign-in` with the draft key gone and `daybook:theme` kept. Run it last in a context it is allowed to sign out.
- AC-39 (web-unit, source read): after a successful thought `DELETE`, `thought-editor-page.tsx` and `thought-list-page.tsx` remove that thought's draft key; `settings-page.tsx` removes `userDraftKeys` in `onRestored`, and its restore description contains "unsaved writing on this device will be deleted".
- AC-40 (web-unit): `pendingDraftLinks` maps `daybook:7:journal:2026-11-05`, `daybook:7:thought:42` and `daybook:7:thought:new` to `/journal/2026-11-05`, `/thoughts/42` and `/thoughts/new`, and ignores `:base` and `:created` keys.
- AC-41 (web-unit): `watchReconnect` calls `retry` on an `online` event and on `visibilitychange` with `visibilityState` `"visible"`, not when `"hidden"`, and its cleanup removes both listeners.
- AC-42 (web-unit, `test/service-worker.test.ts`): the SHA-256 of `public/offline.html` followed by `public/icon-192.png` equals the `// precache-hash:` value in `public/sw.js`.

## Alternatives considered

- Serwist or a post-build precache manifest: it would precache hashed chunks at install, which an offline page that loads no app JS does not need, and it adds a dependency and a build step.
- Runtime caching of `/_next/static/*`: Next already serves those files as immutable, so the HTTP cache keeps them; nothing offline needs them; and the cache would grow with every deploy until a `CACHE` bump.
- `experimental.useOffline`: experimental, and it skips direct `fetch()` (`offline-support.md:21`), so it cannot retry saves.
- A `headers()` entry for `/sw.js` in `next.config.ts`: redundant, because Next already serves `public/` with `max-age=0` and `updateViaCache` defaults to `"imports"`.
- An `OfflineError` or `ApiError` class in `api.ts`: more than needed. A `status` property on the existing `Error` plus the native `TypeError` mark an unreachable server without changing what callers see.
- Caching the authenticated shell HTML for offline-first editing: it would store private, cookie-dependent HTML and contradicts the no-store design of `/`.
- Background Sync or worker replay: not available on iOS, and it moves mutations out of the page's identity checks.
- IndexedDB for drafts: asynchronous, so the synchronous write on every keystroke would no longer be guaranteed; `localStorage` keeps the existing contract.
- Auto-flushing every restored draft at load: lets a stale long-lived draft silently overwrite newer server text, which is why `59b49a3` stopped it. The `:base` check auto-flushes only drafts the server has not moved past.
- Wrapping the draft value in JSON with its base: changes the stored format that `restore()`, the equality check at `autosave.ts:52` and `parseThoughtDraft` rely on. A sibling key leaves them alone.
- Native `confirm()` for sign-out: every other destructive confirm uses `ConfirmDialog`, which can also show a sign-out failure inline.
- Silently purging drafts at sign-out loses text. Never purging leaves private text on a shared device.
- A `pagehide` flush is redundant because the draft is written on every input. `serviceWorkers: "block"` in Playwright would hide worker regressions.

## Open questions

- (a) Should restored drafts save on their own? Default: yes when `:base` matches the server `updatedAt`; a conflict waits for the user's choice; a `thought:new` draft marked `"sending"` keeps the manual Retry.
- (b) Which 5xx responses count as unreachable? Default: 502, 503 and 504 to a PUT or the account check, because a deploy or restart behind Caddy answers those for a few seconds in this self-hosted setup. Other 5xx, and any status to a sent POST, keep the manual Retry.
- (c) Should creates also get a server idempotency key (migration `000008`)? Default: no. The persisted created id covers a kill after the POST succeeds; only a POST whose outcome is unknown goes to the manual Retry, which may duplicate.
- (d) Should `PUT /api/journal/{date}` get a server-side conditional save on `updatedAt`? Default: no. The client `:base` check covers long-lived drafts; two devices saving at the same moment remain last-write-wins, and the docs say so.
- (e) Should windows on one key sync through a `storage` listener? Default: no. Each window saves its own newest value, and the residual in Security and privacy is accepted.
- (f) What does an offline soft navigation do on the built image? Default assumption: Next falls back to a hard navigation, and the offline page shows. Check it on the built stack and record the result.
- (g) Resolved: after a confirmed sign-out the keys are gone, so `hasPending()` is false and no `beforeunload` prompt follows.
- (h) Do `context.setOffline` and the existing `page.route` mocks reach requests that pass through the worker in Playwright 1.63 Chromium? Default: keep `serviceWorkers: "allow"`. If either fails, block workers in the affected spec only and run the manual check in Verification.
- (i) Should drafts expire, or be purged when the password is changed on this device? Default: no expiry and no purge, because silent deletion loses writing; the shell notice keeps drafts visible so they get saved or discarded. The residual risk after a remote password reset is stated in Security and privacy.
- (j) In a draft conflict, should the user see both texts side by side instead of the draft in a `<pre>`? Default: no; the `<pre>` reuses the corrupt-draft pattern.

## Verification and documentation

Commands:
- `npm test` from the repo root.
- `npm --prefix apps/web run build`.
- Rebuild and restart the web image: `docker compose -p daybook-self -f deploy/compose.yaml up -d --build web`.
- `curl -I http://127.0.0.1:4318/sw.js`.
- The Playwright suite against the live stack with `DAYBOOK_E2E_BASE_URL`, a throwaway account in an empty `.auth`, and cleanup afterwards.
- Manual check on the rebuilt image, recorded in the change notes whatever AC-25's outcome: (1) after the worker activates, DevTools Network "Offline" and reload `/dashboard`: "Can't reach Daybook" shows; back online, "Try again" returns to the dashboard. (2) `docker compose -p daybook-self -f deploy/compose.yaml stop web`, reload `/dashboard`: the offline page shows instead of Caddy's 502; `start web`, "Try again" returns. (3) An offline soft navigation, for open question (f).
- `bash scripts/test-api.sh` is not needed, because no Go code changes.

`docs/CODEBASE.md` changes:
- Line 15: replace "There is no service worker, so the installed app is online-only" with:
  - `public/sw.js` (scope `/`, registered by `components/service-worker.tsx` in production and in a secure context only) precaches `/offline.html` and `/icon-192.png`, serves the offline page for navigations that fail or get 502–504, and caches nothing else.
  - `skipWaiting`, the `CACHE` and `precache-hash` bump rule, and the kill-switch procedure.
  - An offline cold start shows only `offline.html`.
- Line 11: add:
  - Drafts live in `localStorage` under `daybook:${userId}:journal:<date>` and `daybook:${userId}:thought:<id|new>`, with `:base` and `:created` siblings, and are excluded from backups.
  - The status "Can't reach Daybook. Kept on this device, will retry", automatic retry on backoff (2 s capped at 60 s), `online` and visibility, each after an account check. Other failures keep "Retry save".
  - Restored drafts save on their own unless the server copy changed, which shows the conflict notice. The shell lists unsaved writing.
  - New thoughts auto-retry only when nothing was sent, and the created id survives a kill.
  - Sign-out confirms, succeeds before removing drafts, and stays put on failure; account deletion, thought deletion and restore remove drafts.
  - Journal saves by two open devices are last-write-wins.
- Verification paragraph: name `test/service-worker.test.ts` and the manual offline check. Update the `app/manifest.ts:3` comment to match.
