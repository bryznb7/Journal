# Offline Shell and Reliable Autosave Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The installed app gets a static offline page in place of the browser error page. Autosave keeps drafts in `localStorage` and retries on its own after a dropped connection. Restored drafts save themselves when they are safe to save. New thoughts are never sent twice automatically. Sign-out, account deletion, thought deletion and restore remove the drafts they make obsolete.

**Architecture:** The change is limited to `apps/web`.
- A hand-written classic worker (`public/sw.js`, scope `/`) precaches only `offline.html` and `icon-192.png`. It answers a failed or 502–504 navigation with `offline.html` and touches nothing else. `components/service-worker.tsx` registers it in production builds.
- `lib/autosave.ts` gains an `Offline` status, exponential backoff, a `verify()` account check before every non-typing attempt, a `retry()` hooked to `online` and `visibilitychange` by `watchReconnect`, `:base` sibling keys, purge detection and quota tolerance.
- A new `lib/drafts.ts` holds the pure helpers for draft keys: listing, links, restore state, session-draft adoption, removal and sign-out.
- `lib/thoughts.ts` persists the created thought id in `localStorage`.
- `lib/api.ts` attaches `status` to thrown errors and adds `checkAccount`.
- The pages wire these together: the editors, the shell notice and sign-out, the account page, the thought list and settings.

Nothing changes in the Go API, SQL, migrations (the latest stays `000007`), the backup format (schema version 4), Caddy, `next.config.ts` or `package.json`.

**Tech Stack:** Next.js 16.3.3 App Router, React 19.3, TypeScript 5.9, browser `localStorage`, the Service Worker and Cache Storage APIs, node:test via `tsx` (unit tests, source-read tests, and `node:vm` for the worker), and Playwright 1.63 against the Compose stack. No new dependency, no Serwist or Workbox.

**Spec:** `docs/superpowers/specs/2026-11-05-offline-shell-design.md`

## Global Constraints (from the spec and docs/CODEBASE.md)

- Work on the current feature branch. Commit each task once its tests are green. Never push.
- Read `docs/CODEBASE.md` and `apps/web/AGENTS.md` first. Next 16 differs from older versions; read `apps/web/node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/public-folder.md` and the PWA guide (`progressive-web-apps.md`) before Task 5.
- AC-28: `git diff main -- apps/api deploy apps/web/next.config.ts apps/web/package.json` stays empty. The `apps/web/lib/api.ts` diff only adds `status` to thrown errors and `checkAccount`.
- There is no migration, sqlc, domain, store or HTTP task, because no Go code changes. The spec says `bash scripts/test-api.sh` is not needed. If you run the Go gate anyway, use `PKG=./internal/<pkg>/... bash scripts/test-api.sh`. The sqlc check is `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff`. There are no queries, so `generate` is never needed.
- Tenant scoping is the key prefix `daybook:${userId}:`. `userDraftKeys` matches only `daybook:${userId}:journal:` and `daybook:${userId}:thought:`, siblings included. It never matches `journal-onboarding-dismissed`, `prompt-shuffle`, `daybook:theme`, `daybook:sidebar-collapsed` or another user's keys (`daybook:70:` must not match user `7`).
- Draft value formats do not change: the journal stores a plain string, and a thought stores the JSON checked by `parseThoughtDraft`. The base and the created id live in sibling keys `${draftKey}:base` and `daybook:${userId}:thought:new:created`, never inside the value.
- Unreachable means one of: the fetch rejects with a `TypeError`; an `Error` with `status` 502, 503 or 504 comes back from a PUT or the account check; or a POST is skipped while `navigator.onLine === false`. Everything else is a plain failure: "Not saved", the toast, and the manual "Retry save".
- Every automatically retried request is an idempotent PUT, a POST that was never sent, or `GET /api/auth/me`. A sent POST is never retried automatically.
- The worker calls `respondWith` only for same-origin GET navigations and for `/icon-192.png` image requests. Only `install` writes to the cache, and it writes nothing but the two public files. It never caches HTML, `/api/*`, RSC payloads or `/_next/static`.
- The cleanup paths are confirmed sign-out, account deletion, thought deletion, restore, a successful save and "Keep saved version". A 401 or an expired session never purges drafts.
- Copy is verbatim from the spec:
  - "Can't reach Daybook. Kept on this device, will retry"
  - "This device has unsaved text from before the latest saved version."
  - "Keep saved version" and "Use this device's text"
  - "Unsaved writing on this device:"
  - "This device has unsaved writing. Signing out deletes it from this device."
  - "Sign out and delete unsaved writing"
  - "Could not sign out. Check your connection and try again."
  - "Restore this backup? Current data will be replaced, and unsaved writing on this device will be deleted."
  - On the offline page: "Can't reach Daybook", "Check your connection and try again. Anything you typed is still on this device, and Daybook will list it when it opens." and "Try again"
- Accessibility and layout:
  - The footer status stays in the existing `<span className="saved" role="status">`.
  - The conflict notice is `role="alert"` and takes focus when it appears.
  - The unsaved writing notice is `role="status"`.
  - Buttons are 44 px tall.
  - There is no horizontal scroll at 390 px or 360 px.
  - No new CSS is needed beyond what the spec names: reuse `.thought-draft-error`, `.saved`, `.opening-status` and the existing link styles.
- Unit-test commands, from the repository root:
  - one file: `cd apps/web && npx tsx --test test/<file>.test.ts`;
  - the package: `npm --prefix apps/web test`;
  - everything: `npm test`.

## Review Focus

1. No sent POST is ever retried automatically, and the created id survives a kill (AC-15, AC-16, AC-29).
2. Every non-typing attempt runs `verify()` first, and an account mismatch stops the saver for good (AC-30, AC-31).
3. A stale draft never overwrites newer server text without the user choosing (AC-35, AC-36).
4. The worker's routing table and its single `cache.put` path (AC-1 to AC-4, AC-26).
5. Sign-out removes drafts only after the server confirms it, and stays put on failure (AC-37, AC-38).

---

### Task 1: `status` on API errors and `checkAccount`

**Files:**
- Modify: `apps/web/lib/api.ts`
- Modify: `apps/web/test/api.test.ts`

**Covers:** AC-31 (and the `api.ts` half of AC-28)

**Difficulty:** easy

- [ ] **Write the failing tests** in `test/api.test.ts`:
  - `API client attaches the HTTP status to errors`: a 503 response rejects with an `Error` whose `status === 503` and whose message is still `"Request failed."`. A 404 with `{error:{message:"No settings."}}` keeps its message and has `status === 404`.
  - `checkAccount accepts only the shell's user` (AC-31) asserts each outcome:
    - `checkAccount("7", fetchStub)` resolves for `Response.json({ id: "7" })`;
    - it rejects with `/Your account changed\. Reload to continue\./` for `{ id: "8" }` and for a 401;
    - it rejects with a `TypeError` when the stub throws `new TypeError("Failed to fetch")`;
    - it rejects with an error whose `status === 503` for a 503.
    - The stub also asserts that it was called with `"/api/auth/me"` and `cache: "no-store"`.
- [ ] **Run it and see it fail:** `cd apps/web && npx tsx --test test/api.test.ts`. It fails because `checkAccount` is not exported and the errors carry no `status`.
- [ ] **Implement:**
  - In `createApiClient`, replace the final throw with `throw Object.assign(new Error(body?.error?.message ?? "Request failed."), { status: response.status });`. Leave the rest of the client alone.
  - Add `export async function checkAccount(userId: string, request: typeof fetch = globalThis.fetch): Promise<void>`. It calls `request("/api/auth/me", { cache: "no-store" })`, so a fetch `TypeError` propagates as is. On a 401 it throws `new Error("Your account changed. Reload to continue.")`. Any other non-ok response throws `Object.assign(new Error("Request failed."), { status })`. A 200 whose `(await response.json()).id !== userId` also throws the account-changed error.
- [ ] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test`.

### Task 2: `lib/drafts.ts` key helpers

**Files:**
- Create: `apps/web/lib/drafts.ts`
- Create: `apps/web/test/drafts.test.ts`

**Covers:** AC-13, AC-14, AC-35 (`restoredDraftState`), AC-37, AC-40

**Difficulty:** medium

- [ ] **Write the failing tests** in `test/drafts.test.ts`, using a small Map-backed storage helper `memoryStorage(entries)` that implements `getItem`, `setItem`, `removeItem`, `key(i)` and `length`:
  - `adoptSessionDraft copies, dedupes and never clobbers` (AC-13) covers three cases:
    - `to` is empty: the value is copied and removed from `from`;
    - both hold the same value: `from` is removed;
    - `to` holds a different value: `from` is untouched and `to` is unchanged.
  - `userDraftKeys returns only this user's draft keys and siblings` (AC-14): with the keys listed in AC-14 plus the decoys `daybook:70:journal:2026-11-05`, `daybook:7:journal-onboarding-dismissed`, `daybook:7:prompt-shuffle`, `daybook:theme` and `daybook:sidebar-collapsed`, the result, sorted, equals exactly the four `daybook:7:` draft keys.
  - `restoredDraftState resumes only on a matching base` (AC-35): `("t1","t1")` and `("", null)` give `"resume"`; `("t0","t1")` and `(null,"t1")` give `"conflict"`.
  - `pendingDraftLinks maps drafts to editor links` (AC-40):
    - `daybook:7:journal:2026-11-05` maps to `{ href: "/journal/2026-11-05", label: "Journal, 5 November 2026" }`;
    - `daybook:7:thought:42` maps to `{ href: "/thoughts/42", label: "Thought 42" }`;
    - `daybook:7:thought:new` maps to `{ href: "/thoughts/new", label: "New thought" }`;
    - `:base` and `:created` keys produce no link.
  - `signOutDevice removes drafts only after a confirmed sign-out` (AC-37):
    - With a fetch that rejects with a `TypeError`, or answers 500, it rejects with `"Could not sign out. Check your connection and try again."` and every key stays.
    - With 200, 204 or 401, it resolves. User 7's draft keys are gone, and `daybook:theme` and `daybook:8:journal:2026-11-05` remain.
    - The stub asserts `POST /api/auth/sign-out`.
- [ ] **Run it and see it fail:** `cd apps/web && npx tsx --test test/drafts.test.ts`. It fails because the module does not exist.
- [ ] **Implement** `lib/drafts.ts`, with no React and no globals so it stays testable:
  - `type KeyStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">`.
  - `userDraftKeys(storage, userId)`: loop `storage.key(i)` for `i < storage.length`. Keep a key that starts with `daybook:${userId}:journal:` or `daybook:${userId}:thought:`. The trailing colon after the section is what excludes `journal-onboarding-dismissed`.
  - `pendingDraftLinks(keys, userId)`: skip keys ending in `:base` or `:created`.
    - A journal key's suffix is a date. Label it `Journal, ${new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`))}`.
    - A thought key's suffix is `new` or a valid `isThoughtId` value (from `lib/thoughts.ts`). Ignore anything else.
  - `restoredDraftState(storedBase: string | null, serverUpdatedAt: string | null)`: return `storedBase !== null && storedBase === (serverUpdatedAt ?? "") ? "resume" : "conflict"`.
  - `adoptSessionDraft(key, from, to)`: `from` and `to` are `Pick<Storage, "getItem" | "setItem" | "removeItem">`. Implement it exactly as AC-13 describes.
  - `removeDraft(storage, draftKey)`: removes `draftKey`, `${draftKey}:base` and `${draftKey}:created`.
  - `signOutDevice(request: typeof fetch, storage, userId)`: POST `/api/auth/sign-out`.
    - If the fetch throws, or the response is neither ok nor 401, throw the sign-out message.
    - Otherwise `for (const key of userDraftKeys(storage, userId)) storage.removeItem(key)`. Collect the keys first, then remove them, because removal shifts `key(i)`.
- [ ] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test`.

### Task 3: Autosave backoff, account check, reconnect, base and purge

**Files:**
- Modify: `apps/web/lib/autosave.ts`
- Modify: `apps/web/test/autosave.test.ts`

**Covers:** AC-7, AC-8, AC-9, AC-10, AC-11, AC-12, AC-30, AC-32, AC-33, AC-34, AC-35 (the saver side), AC-41

**Difficulty:** hard (autosave)

- [ ] **Write the failing tests** in `test/autosave.test.ts`:
  - Extend `setup(save, extra?)` so that:
    - `setTimer` records `{ callback, delay }` in a `delays` array and keeps the latest callback;
    - `extra` passes `verify`, `base` and a throwing storage through;
    - the result also returns `delays`;
    - `fire()` runs the latest callback and awaits two `setImmediate` ticks.
  - Keep every existing test green. `throw Error("offline")` is still a plain failure.
  - Add one test per AC, named after its behaviour:
    - AC-7: four `TypeError` failures (the first from `flush()`, then `fire()` three times) give `Offline` each time and `delays` `[2000, 4000, 8000, 16000]`. After six more, the last delay is `60000`. The draft is still in storage. Repeat with `Object.assign(new Error("x"), { status: 503 })`.
    - AC-8: each of `new Error("Request failed.")`, `{status:500}` and `new Error("You are signed out.")` gives `Save failed` with no new delay recorded.
    - AC-9:
      - After `Offline`, `input()` and `fire()` emit no `Saving`.
      - After two unreachable failures, `input("x")` plus a failing debounce `fire()` records `8000`.
      - A value changed during a failing in-flight request causes no immediate second `save`.
    - AC-10:
      - `retry()` calls nothing when the saver is not offline.
      - While a request is in flight, `retry()` calls nothing, and that request's failure records a backoff delay.
      - When offline and idle, `retry()` calls `verify` and `save` once, and the next failure records `2000`.
    - AC-11: after `Offline`, a successful save of the exact stored value emits `Saved securely`, removes `draftKey` and `${draftKey}:base`, and a later failure records `2000`.
    - AC-12: `cancel()` during backoff clears the timer; calling the captured callback makes no `save` call.
    - AC-30:
      - On a backoff `fire()`, `verify` rejects with the account-changed error. Then there is no `save`, the status is `Save failed`, and no delay is recorded. A later `input("y")` and `fire()` still make no `save`.
      - When `verify` rejects with a `TypeError`, the status is `Offline` and a backoff is recorded.
      - A plain `input()` and debounce `fire()` never call `verify`.
    - AC-32: `adoptSessionDraft(draftKey, session, local)`, then `createAutosaver({ storage: local, … })`. `hasPending()` is true and `flush()` calls `save` with the adopted value.
    - AC-33: a dirty saver whose key is removed from storage reports `hasPending() === false`, and `fire()` and `retry()` make no `save` call.
    - AC-34: a `setItem` that throws `DOMException("full","QuotaExceededError")` does not make `input()` throw. The debounce still calls `save`, and a `TypeError` failure then emits `Save failed`, not `Offline`.
    - AC-35 (saver side):
      - The first `input()` writes `${draftKey}:base` from `base()`; a later `input()` with a different `base()` leaves it alone.
      - A save that succeeds while a newer value is stored rewrites `:base` from the current `base()`.
    - AC-41: `watchReconnect(win, doc, retry)` with fake event targets calls `retry` on `online` and on `visibilitychange` with `visibilityState === "visible"`, not when it is `"hidden"`. Its cleanup removes both listeners.
- [ ] **Run it and see it fail:** `cd apps/web && npx tsx --test test/autosave.test.ts`. The new tests fail because there is no `Offline`, `retry`, `verify`, `base` or `watchReconnect`.
- [ ] **Implement** in `lib/autosave.ts`, keeping the `activeWrites` serialisation, the exact-value clear and the injection points:
  - `AutosaveStatus` adds `"Offline"`. The options add `verify?: () => Promise<void>` (default: resolve), `base?: () => string` (default: `""`), and `storage` defaults to `localStorage`. The returned object adds `retry(): void`.
  - Add state: `offline`, `failures`, `stopped` (the account changed), and `stored` (the last `setItem` succeeded; true at creation when a draft exists).
  - `const unreachable = (e: unknown) => e instanceof TypeError || [502, 503, 504].includes((e as { status?: number })?.status ?? 0);`
  - `const purged = () => dirty && stored && !inFlight && storage.getItem(key) === null;`
  - `hasPending()` returns `active() && !purged() && (dirty || inFlight)`.
  - Split `flush` into `attempt(check: boolean)`:
    - The debounce timer and the in-flight re-flush in `finally` call `attempt(false)`. The backoff timer, the public `flush()` and `retry()` call `attempt(true)`.
    - When `check` is true and `purged()`, stop the timer and return.
    - When `stopped`, return without calling `save`.
    - Emit `Saving` only when `!offline`. When `check` is true, `await options.verify()` after taking the `activeWrites` turn and before `save`.
  - On failure:
    - If the error came from `verify`, is not unreachable, and its message is `"Your account changed. Reload to continue."`, set `stopped = true`, stop the timer and emit `Save failed`.
    - Else if it is unreachable and `stored`, set `offline = true`, `failures++`, emit `Offline` and `timer = setTimer(() => void attempt(true), Math.min(2000 * 2 ** (failures - 1), 60000))`.
    - Otherwise emit `Save failed` with no timer. This covers an unreachable failure while unstored (AC-34).
  - On success, set `offline = false` and `failures = 0`.
    - If the exact value was saved and is still stored, remove `draftKey` and `${draftKey}:base`, then emit `Saved securely`. When `!stored` and `value === savingValue`, also treat the save as clean and remove the stale key: the text is safe on the server.
    - Else, if a newer draft is stored, `setItem(`${draftKey}:base`, base())`.
  - In `finally`, re-flush at once only when `!offline`. While offline, the backoff timer covers it.
  - `input(next)`:
    - If `storage.getItem(key) === null` before the write, also write `:base` from `base()`.
    - Wrap both writes in `try { …; stored = true } catch { stored = false }`.
    - Then stop any timer, including a backoff, and start the 700 ms debounce with `attempt(false)`.
    - Skip `Saving` when `offline`.
  - `retry()`: return unless `active() && offline && !inFlight && !stopped`. Otherwise reset `failures = 0`, stop the timer and call `void attempt(true)`.
  - `cancel()`: unchanged. The callbacks check `active()`, so a captured timer is a no-op.
  - `export function watchReconnect(win: Pick<Window, "addEventListener" | "removeEventListener">, doc: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState">, retry: () => void): () => void`. It adds `online` to `win` and `visibilitychange` to `doc` (`if (doc.visibilityState === "visible") retry()`), and returns a cleanup that removes both.
- [ ] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test`.

### Task 4: New thoughts persist their created id and never auto-retry a sent POST

**Files:**
- Modify: `apps/web/lib/thoughts.ts`
- Modify: `apps/web/test/thoughts.test.ts`

**Covers:** AC-15, AC-16, AC-29

**Difficulty:** hard (duplicate creates across kills)

- [ ] **Write the failing tests** in `test/thoughts.test.ts`, using a Map-backed `storage` and the key `daybook:7:thought:new`:
  - AC-15: stub `navigator` with `Object.defineProperty(globalThis, "navigator", { value: { onLine: false }, configurable: true, writable: true })` and restore it in `t.after`. With no stored created id, the save rejects with a `TypeError`, the request stub is never called, and `daybook:7:thought:new:created` is absent.
  - AC-16:
    - A POST whose request rejects with a `TypeError`, or with `Object.assign(new Error("x"), { status: 503 })`, rejects with an `Error` whose message is `"Save failed."`, that is not a `TypeError`, and that has `status === undefined`. The `:created` key holds `"sending"`.
    - A POST rejected with `{ status: 400 }` removes the key.
    - A PUT (`initialId` 5) whose request rejects with a `TypeError` still rejects with a `TypeError`.
  - AC-29:
    - With `"42"` stored under `:created`, a save with `initialId` null PUTs `/api/thoughts/42`, calls `onCreated(42)` and never POSTs.
    - A successful POST answered `{ id: 17 }` stores `"17"`.
    - `forgetThoughtCreate(draftKey, storage)` removes the key.
  - Update `revisiting a new draft after its POST completes updates the created thought` so it passes the shared Map storage. The in-memory map is gone.
- [ ] **Run it and see it fail:** `cd apps/web && npx tsx --test test/thoughts.test.ts`.
- [ ] **Implement** in `lib/thoughts.ts`:
  - Delete `createdDrafts`.
  - Change the signature to `createThoughtSave(request, initialId, onCreated, draftKey?, storage?: Pick<Storage,"getItem"|"setItem"|"removeItem">)`. Read the storage lazily as `storage ?? localStorage`, and only when `draftKey` is set, so the existing tests without a key never touch `localStorage`. The created key is `${draftKey}:created`.
  - Before a POST, read the key. If `isThoughtId(stored)`, set `id = Number(stored)` and call `onCreated(id)`, which turns the request into a PUT.
  - When a POST is next:
    - If `globalThis.navigator?.onLine === false`, throw `new TypeError("Offline")`.
    - Otherwise `setItem(createdKey, "sending")` and send the POST.
    - In a `catch` around the POST only:
      - If `status` is between 400 and 499, `removeItem(createdKey)`.
      - Then `throw new Error("Save failed.")`.
    - On success, validate the id (keep the `"Invalid thought ID."` check) and `setItem(createdKey, String(id))`.
  - A PUT keeps its errors untouched, so it stays auto-retryable.
  - Change the signature to `forgetThoughtCreate(draftKey, storage = localStorage)`. It removes `${draftKey}:created`.
- [ ] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test`.

### Task 5: Service worker and offline page

**Files:**
- Create: `apps/web/public/sw.js`
- Create: `apps/web/public/offline.html`
- Create: `apps/web/test/service-worker.test.ts`
- Modify: `.gitattributes` (add `apps/web/public/offline.html text eol=lf`, so `core.autocrlf=true` checkouts hash the same bytes)

**Covers:** AC-1, AC-2, AC-3, AC-4, AC-5, AC-42

**Difficulty:** medium

- [ ] **Write the failing tests** in `test/service-worker.test.ts`:
  - Add a helper `loadWorker({ fetch, cached })`:
    - It reads `public/sw.js` (path from `new URL("../public/sw.js", import.meta.url)`) and runs it with `vm.runInNewContext` in a sandbox.
    - The sandbox has `URL` and `Response`, and a `self` with `addEventListener`, `skipWaiting`, `clients.claim`, `location.origin = "http://127.0.0.1:4318"` and `registration.unregister`.
    - It has a fake `caches` (`open → { addAll, match, put }`, `match`, `keys`, `delete`) that records `put`, `addAll`, `delete` and `match` calls.
    - It has the given `fetch` stub, which records its calls.
  - It returns `dispatch(type, init)`. That builds an event with `request` (`url`, `method`, `mode`, `destination`, `headers: new Headers(...)`), `respondWith(p)` that records `p`, and `waitUntil(p)`. It then awaits what was recorded.
  - Tests:
    - AC-1: each request listed in AC-1 gets no `respondWith` and no `put`.
    - AC-2:
      - A `navigate` request to `/dashboard` whose fetch rejects, or answers 502, 503 or 504, resolves to the cached `/offline.html` response object.
      - A navigation answered 200 or 500 resolves to that same response. There is no `put`.
    - AC-3:
      - `GET /icon-192.png` (destination `image`) returns the cache hit and makes no fetch.
      - On a miss it fetches and makes no `put`.
      - A `navigate` request to `/_next/static/x.js` or `/icon-192.png` makes no `put`.
    - AC-4:
      - `install` calls `addAll(["/offline.html","/icon-192.png"])` and then `skipWaiting`, in that order.
      - With `keys()` returning `daybook-static-v0`, `daybook-static-v1` and `other-cache`, `activate` deletes only `daybook-static-v0` and calls `clients.claim`.
      - Each precached path exists under `public/`.
    - AC-5: `offline.html` contains `Can't reach Daybook`, `role="alert"`, `Try again`, `daybook:theme` and `addEventListener("online"`, and does not contain `/api/`.
    - AC-42: `createHash("sha256")` over `readFileSync(offline.html)` and then `readFileSync(icon-192.png)` equals the hex value after `// precache-hash: ` in `sw.js`.
- [ ] **Run it and see it fail:** `cd apps/web && npx tsx --test test/service-worker.test.ts`. It fails because the files are missing.
- [ ] **Implement:**
  - `public/offline.html`:
    - Static, `lang="en"`, `<title>Can't reach Daybook</title>`, with the viewport meta.
    - Inline CSS copies `--page`, `--surface`, `--border` and `--text` from `globals.css` for `:root`, `[data-theme="dark"]`, and `@media (prefers-color-scheme: dark) { [data-theme="system"] { … } }`. It uses the system font stack and the `.opening-status` box: centred, `margin: 15vh auto`, `width: min(32rem, 100% - 2rem)`.
    - A three-line script copies the `theme-bootstrap.js` read of `daybook:theme` into `data-theme`, inside try/catch.
    - The body holds `<img src="/icon-192.png" alt="" width="48" height="48">` and `<main role="alert">`. The `main` contains `<h1>Can't reach Daybook</h1>`, the spec's sentence, and `<button type="button">Try again</button>` with `min-height: 44px`.
    - A script wires `button.addEventListener("click", () => location.reload())` and `addEventListener("online", () => location.reload())`.
    - There is no `/api/` reference and no other focusable element.
  - `public/sw.js`, a classic script:
    ```js
    // precache-hash: <sha256 of offline.html then icon-192.png>
    const CACHE = "daybook-static-v1"; // bump with precache-hash, and on any sw.js change
    const PRECACHE = ["/offline.html", "/icon-192.png"];
    self.addEventListener("install", (event) => {
      event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()));
    });
    self.addEventListener("activate", (event) => {
      event.waitUntil(caches.keys()
        .then((keys) => Promise.all(keys.filter((key) => key.startsWith("daybook-") && key !== CACHE).map((key) => caches.delete(key))))
        .then(() => self.clients.claim()));
    });
    const offline = () => caches.match("/offline.html").then((page) => page ?? Response.error());
    self.addEventListener("fetch", (event) => {
      const { request } = event;
      const url = new URL(request.url);
      if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
      if (request.mode === "navigate") {
        event.respondWith(fetch(request).then((response) => [502, 503, 504].includes(response.status) ? offline() : response, offline));
        return;
      }
      if (url.pathname === "/icon-192.png" && request.destination === "image") {
        event.respondWith(caches.match("/icon-192.png").then((hit) => hit ?? fetch(request)));
      }
    });
    ```
  - Compute the hash after `offline.html` is final, and paste it into `sw.js`:
    ```bash
    node -e "const c=require('crypto').createHash('sha256');for(const f of ['apps/web/public/offline.html','apps/web/public/icon-192.png'])c.update(require('fs').readFileSync(f));console.log(c.digest('hex'))"
    ```
  - Add the `.gitattributes` line, then run `git add --renormalize apps/web/public/offline.html`.
- [ ] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test`.

### Task 6: Register the worker

**Files:**
- Create: `apps/web/components/service-worker.tsx`
- Modify: `apps/web/app/layout.tsx`
- Modify: `apps/web/app/manifest.ts` (the comment on line 3)
- Create: `apps/web/test/offline-shell.test.ts` (the source-read tests for this and later tasks)

**Covers:** AC-6

**Difficulty:** easy

- [ ] **Write the failing test** in `test/offline-shell.test.ts`, with a `read(path)` helper using `readFileSync(new URL(`../${path}`, import.meta.url), "utf8")`.
  - `the worker is registered in production only` (AC-6) checks four things:
    - `components/service-worker.tsx` contains `navigator.serviceWorker.register("/sw.js")`;
    - it contains `process.env.NODE_ENV === "production"`;
    - `app/layout.tsx` contains `<ServiceWorker />`;
    - `app/manifest.ts` does not contain `No service worker`.
- [ ] **Run it and see it fail:** `cd apps/web && npx tsx --test test/offline-shell.test.ts`.
- [ ] **Implement:**
  - `service-worker.tsx` is a `"use client"` component that returns `null`. Its `useEffect` does `if (process.env.NODE_ENV === "production" && window.isSecureContext && "serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});`, leaving the default `updateViaCache` (see the spec's evidence).
  - Render `<ServiceWorker />` in `app/layout.tsx` after `{children}`.
  - Replace the manifest comment with: "public/sw.js serves only an offline page; nothing private or app code is cached."
- [ ] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test`. The existing `manifest.test.ts` stays green.

### Task 7: Editors: wiring, the Offline label, resume or conflict, and the created id

**Files:**
- Modify: `apps/web/features/journal/use-autosave.ts`
- Modify: `apps/web/features/journal/journal-page.tsx`
- Modify: `apps/web/features/thoughts/thought-editor-page.tsx`
- Create: `apps/web/components/draft-conflict.tsx`
- Modify: `apps/web/test/offline-shell.test.ts`

**Covers:** AC-17, AC-18 (behaviour is end-to-end in AC-22, AC-23 and AC-36)

**Difficulty:** hard (autosave, draft restore)

- [ ] **Write the failing source-read tests** in `test/offline-shell.test.ts`:
  - AC-17: both `journal-page.tsx` and `thought-editor-page.tsx` contain `Can't reach Daybook. Kept on this device, will retry`. No `setStatus(` line in either file mentions `Offline`; match `/setStatus\([^\n]*Offline/` and assert it does not match.
  - AC-18: in `use-autosave.ts`, the index of `adoptSessionDraft(draftKey, sessionStorage, localStorage)` is greater than the index of `useEffect(` and less than the index of `createAutosaver(`. The file contains `watchReconnect(`, and the effect's return calls the cleanup that `watchReconnect` returned.
- [ ] **Run it and see it fail:** `cd apps/web && npx tsx --test test/offline-shell.test.ts`.
- [ ] **Implement:**
  - `use-autosave.ts`: add a fourth parameter, `extra: { base(): string; verify(): Promise<void> }`, kept in the same `callbacks` ref. The effect then:
    1. Calls `try { adoptSessionDraft(draftKey, sessionStorage, localStorage); } catch {}`.
    2. Creates the saver with `storage: localStorage`, `base: () => current.extra.base()` and `verify: () => current.extra.verify()`.
    3. Runs `const stop = watchReconnect(window, document, () => saver.retry());`.
    4. Returns `() => { stop(); saver.cancel(); }`.
  - `components/draft-conflict.tsx`, with props `{ text, onKeep, onUse }`, renders:
    - `<div role="alert" className="thought-draft-error" tabIndex={-1} ref={…}>`, focused in a mount effect;
    - `<p>This device has unsaved text from before the latest saved version.</p><pre>{text}</pre>`;
    - two buttons, "Keep saved version" and "Use this device's text", using the existing button styles, which are 44 px.
  - `journal-page.tsx`:
    - Add `const base = useRef("")` and `const [conflict, setConflict] = useState<string | null>(null)`.
    - Pass `{ base: () => base.current, verify: () => checkAccount(userId) }` to `useAutosave`.
    - In the save callback, keep the PUT result: `const saved = await api<JournalEntry>(…); base.current = saved.updatedAt ?? "";`.
    - In the load `.then`:
      - Set `base.current = entry.updatedAt ?? ""` and `const draft = saver.restore()`.
      - When `draft !== null`, `const state = restoredDraftState(localStorage.getItem(`${draftKey}:base`), entry.updatedAt)`.
      - On resume, keep `journalContentAfterGet(…, draft)` and then call `void saver.flush()`.
      - On conflict, pass `null` as the draft so the server text shows, and call `setConflict(draft)`.
      - Delete the old `setSaveStatus("Save failed"); setStatus("Save failed", "error")` restore branch.
    - `ready` becomes `loadedDate === date && !!saver && conflict === null`.
    - Render `<DraftConflict>` above the textarea. "Keep saved version" calls `removeDraft(localStorage, draftKey)` and `setConflict(null)`; the saver now sees the draft as purged (AC-33). "Use this device's text" sets `setContent(conflict)`, `localStorage.setItem(`${draftKey}:base`, base.current)`, `setConflict(null)` and `void saver?.flush()`. Writing `:base` keeps a later kill from showing the same conflict again.
    - Add `saveStatus === "Offline" ? "Can't reach Daybook. Kept on this device, will retry"` to the footer ternary. The toast condition and the `Retry save` gate stay on `Save failed` only.
  - `thought-editor-page.tsx`:
    - Wrap the request so every save updates the base: `useMemo(() => createThoughtSave((path, init) => api<Thought>(path, init).then((t) => { base.current = t.updatedAt; return t; }), id, …, draftKey), …)`.
    - Pass `{ base, verify }` as the journal page does.
    - In the onStatus redirect, call `forgetThoughtCreate(draftKey)`. The default storage is `localStorage`.
    - At load:
      - Set `base.current = saved?.updatedAt ?? ""`. Parse the draft and keep the corrupt-draft path as is.
      - For `id === null`, if `localStorage.getItem(`${draftKey}:created`) === "sending"`, keep today's `Save failed`, toast and Retry. Otherwise resume: `setValue(draft)` and `void saver.flush()`.
      - For an existing id, use `restoredDraftState(localStorage.getItem(`${draftKey}:base`), saved.updatedAt)`. Resume as above. On conflict, show `saved` and `setConflict({ raw, draft })`.
      - The `<pre>` shows `[draft.title, draft.content].filter(Boolean).join("\n\n")`, not the JSON.
    - `ready` also requires `conflict === null`.
    - The two buttons behave as on the journal page. "Use" calls `setValue(conflict.draft)`.
    - Add the `Offline` footer text in the same place.
- [ ] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test`. `test/journal.test.ts` (`journalContentAfterGet`) must stay green. Then run `npx tsc --noEmit -p apps/web` to catch the hook signature change.

### Task 8: Shell notice, confirmed sign-out, and draft cleanup on delete and restore

**Files:**
- Modify: `apps/web/components/app-shell.tsx`
- Modify: `apps/web/features/account/account-page.tsx`
- Modify: `apps/web/features/thoughts/thought-editor-page.tsx`
- Modify: `apps/web/features/thoughts/thought-list-page.tsx`
- Modify: `apps/web/features/settings/settings-page.tsx`
- Modify: `apps/web/test/offline-shell.test.ts`

**Covers:** AC-19, AC-39 (behaviour is end-to-end in AC-24 and AC-38)

**Difficulty:** hard (sign-out / auth)

- [ ] **Write the failing source-read tests** in `test/offline-shell.test.ts`:
  - AC-19:
    - `app-shell.tsx` contains `confirmLabel="Sign out and delete unsaved writing"`, `signOutDevice(`, `Unsaved writing on this device:` and `pendingDraftLinks(`.
    - It does not match `/finally\s*\{[^}]*location\.assign\("\/sign-in"\)/`.
    - In `account-page.tsx`, the `"/api/account", "DELETE"` index is less than the `userDraftKeys(` index, which is less than the `location.assign("/sign-up")` index.
  - AC-39:
    - In both `thought-editor-page.tsx` and `thought-list-page.tsx`, `removeDraft(` appears after `method: "DELETE"`.
    - `settings-page.tsx` contains `userDraftKeys(` after `onRestored`'s `(counts) =>`, and contains `unsaved writing on this device will be deleted`.
- [ ] **Run it and see it fail:** `cd apps/web && npx tsx --test test/offline-shell.test.ts`.
- [ ] **Implement:**
  - `app-shell.tsx`:
    - Notice:
      - Add `const [drafts, setDrafts] = useState<{ href: string; label: string }[]>([])`.
      - Add an effect on `[pathname, userId, today]`: `try { setDrafts(userId ? pendingDraftLinks(userDraftKeys(localStorage, userId), userId).filter((l) => l.href !== pathname && !(pathname === "/journal" && l.href === `/journal/${today}`)) : []); } catch {}`.
      - Render inside `<main id="main-content">`, before `{children}`: `{drafts.length > 0 && <p role="status" className="note">Unsaved writing on this device: {drafts.map((l, i) => <Fragment key={l.href}>{i ? ", " : ""}<Link href={l.href}>{l.label}</Link></Fragment>)}</p>}`.
      - Use only existing classes, so it wraps at 360 px.
    - Sign-out:
      - Add `const [confirmSignOut, setConfirmSignOut] = useState(false)`.
      - Add `const signOutNow = useCallback(async () => { await signOutDevice(fetch, localStorage, userId!); identity.sync(null); location.assign("/sign-in"); }, [identity, userId])`.
      - `signOut` opens the dialog when `userDraftKeys(localStorage, userId).length > 0`. Otherwise it runs `try { await signOutNow(); } catch (e) { setStatus((e as Error).message, "error"); }`.
      - Render `{confirmSignOut && <ConfirmDialog title="Please confirm" description="This device has unsaved writing. Signing out deletes it from this device." confirmLabel="Sign out and delete unsaved writing" onClose={() => setConfirmSignOut(false)} onConfirm={signOutNow} />}`. A rejection shows inline and the dialog stays open, as `confirm-dialog.tsx:42-43` already does.
      - Remove the `try/finally` navigation.
  - `account-page.tsx`: get `userId` from `useDaybook()`. After `await change("/api/account", "DELETE", …)`, run `for (const key of userDraftKeys(localStorage, userId)) localStorage.removeItem(key);`, then `location.assign("/sign-up")`. Keep the native `confirm()`; it is out of scope.
  - Thought deletion:
    - In `thought-editor-page.tsx`, after the `DELETE` succeeds and before `router.push`, call `removeDraft(localStorage, draftKey)`.
    - In `thought-list-page.tsx`, take `userId` from `useDaybook()` and, after the `DELETE`, call `removeDraft(localStorage, `daybook:${userId}:thought:${deleting.id}`)`.
  - `settings-page.tsx`:
    - Take `userId` from `useDaybook()`. At the start of the `(counts) =>` `onRestored` callback, add `for (const key of userDraftKeys(localStorage, userId)) localStorage.removeItem(key);`.
    - Change the dialog description to "Restore this backup? Current data will be replaced, and unsaved writing on this device will be deleted."
    - Check `e2e/daybook.spec.ts` for the old text. The grep found none.
- [ ] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test` and `npx tsc --noEmit -p apps/web`.

### Task 9: End-to-end checks on the live stack

**Files:**
- Modify: `apps/web/e2e/daybook.spec.ts`
- Modify: `apps/web/e2e/public-pages.spec.ts`

**Covers:** AC-22, AC-23, AC-24, AC-25, AC-26, AC-27, AC-36, AC-38

**Difficulty:** hard (live stack, timers, worker in Playwright)

- [ ] **Write the failing e2e tests.** Read the user id with `(await (await page.request.get("/api/auth/me")).json()).id` and build keys from it. Use the synthetic backup date `2026-09-02`, which has a saved entry.
  - AC-22 replaces the `route.abort()` half of `journal draft recovery and thought create then update`. A dropped connection is now `Offline` with no Retry.
    - Run `context.route("**/api/journal/2026-09-02", …)` and answer PUTs with `route.fulfill({ status: 500, json: {} })`.
    - Type, and expect "Not saved".
    - Close the page, then open `context.newPage()` at `/journal/2026-09-02`.
    - Expect the draft text, an automatic PUT (counted), and "Not saved".
    - Run `context.unrouteAll()`, click "Retry save", and expect "Saved".
    - Keep the `beforeunload` assertion and the thought create-then-update half unchanged.
  - AC-23 (`offline autosave retries on reconnect`):
    1. Open `/journal/2026-09-02` and call `page.clock.install()`.
    2. Call `context.setOffline(true)`, fill the editor, and run `page.clock.runFor(700)`.
    3. Expect the footer status "Can't reach Daybook. Kept on this device, will retry" and an empty `#status`.
    4. Call `context.setOffline(false)` with no clock advance.
    5. Expect "Saved", and that `localStorage.getItem(key)` is null.
  - AC-36 (`stale draft shows a conflict and sends nothing until the user chooses`):
    - On `/dashboard`, seed the draft key with "device text" and `:base` with `"2000-01-01T00:00:00Z"`.
    - Count PUTs with `page.on("request")`.
    - At `/journal/2026-09-02`, expect the saved text in the disabled editor, the alert containing "device text", and a PUT count of 0.
    - "Keep saved version" removes both keys.
    - Seed again and choose "Use this device's text". The PUT carries "device text", and the page shows "Saved".
  - AC-24 (mobile project only, `testInfo.project.name === "mobile"`):
    - Seed a draft for `2026-09-01`, so the shell notice shows on other pages, and a conflict draft for `2026-09-02`.
    - On `/journal/2026-09-02`, the conflict notice and the shell notice are visible.
    - Choose "Use this device's text", go offline and type, until the Offline label is visible.
    - On `/thoughts/new`, the shell notice and, after going offline and typing, the Offline label are visible.
    - At each point, `document.documentElement.scrollWidth <= innerWidth`.
  - AC-38 (`sign-out confirms and deletes only after success`). Put it last in `daybook.spec.ts`.
    - It needs its own session, because sign-out revokes the session it runs in. Use `test.skip(!process.env.DAYBOOK_E2E_EMAIL || !process.env.DAYBOOK_E2E_PASSWORD, "needs the throwaway account's credentials")`.
    - Create `browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } })`, then `context.request.post("/api/auth/sign-in", { headers: { origin }, data: { email, password } })`.
    - Seed the draft key and `daybook:theme`, then click "Sign out" through the account menu.
    - "Cancel" keeps the URL and both keys.
    - "Sign out and delete unsaved writing" lands on `/sign-in`, with the draft key gone and `daybook:theme` kept.
  - In `public-pages.spec.ts`:
    - AC-27: `request.get("/sw.js")` returns 200 and a `content-type` containing `javascript`.
    - AC-25:
      1. In a fresh context at `/sign-in`, run `page.evaluate(() => navigator.serviceWorker.ready.then(() => true))`.
      2. Call `context.setOffline(true)`, then `page.goto("/sign-in")`, and expect the heading "Can't reach Daybook".
      3. Call `context.setOffline(false)`, click "Try again", and expect the heading "Write a better tomorrow.".
      If open question (h) blocks this, mark it `test.fixme` with the reason and record the manual check from the Final Task.
    - AC-26: in a signed-in context (`DAYBOOK_E2E_STORAGE_STATE`), visit `/dashboard` and `/journal` and wait for `serviceWorker.ready`. Then collect the paths of every `daybook-` cache's `keys()`, as `new URL(r.url).pathname`. Sorted, they equal `["/icon-192.png", "/offline.html"]`.
- [ ] **Run them and see them fail** against the current image, before the rebuild. Follow the live-stack procedure in the user's memory: an empty `.auth`, a throwaway account verified via psql, and cleanup afterwards. Run:
  ```bash
  DAYBOOK_E2E_ALLOW_RESTORE=1 DAYBOOK_E2E_BASE_URL=http://127.0.0.1:4318/ DAYBOOK_E2E_STORAGE_STATE=<ignored state> npm --prefix apps/web run test:e2e
  ```
  They fail because there is no worker, no Offline label and no conflict notice.
- [ ] **Implement:** rebuild the web image with `docker compose -p daybook-self -f deploy/compose.yaml up -d --build web`. Adjust selectors only. If `setOffline` or the `page.route` mocks do not reach requests that pass through the worker, set `serviceWorkers: "block"` in the affected spec only and record it (open question h).
- [ ] **Run them and see them pass:** run the same command for both projects, then `npm test`.

### Final Task: verification and documentation

**Files:**
- Modify: `docs/CODEBASE.md`
- Modify: `apps/web/test/docs.test.ts`

**Covers:** AC-20, AC-21, AC-28

**Difficulty:** easy

- [ ] **Write the failing test** in `test/docs.test.ts` (AC-20): add `"service worker"`, `"offline.html"` and `"Can't reach Daybook. Kept on this device, will retry"` to the key-term list, and add `assert.ok(!doc.includes("There is no service worker"))`.
- [ ] **Run it and see it fail:** `cd apps/web && npx tsx --test test/docs.test.ts`.
- [ ] **Update `docs/CODEBASE.md`** as the spec's "Verification and documentation" section lists:
  - Line 15 (PWA paragraph): replace "There is no service worker, so the installed app is online-only" with the facts below.
    - `public/sw.js` has scope `/`. `components/service-worker.tsx` registers it in production and only in a secure context.
    - It precaches `/offline.html` and `/icon-192.png`, serves the offline page for navigations that fail or get 502–504, and caches nothing else.
    - It calls `skipWaiting` and `clients.claim`.
    - When either precached file changes, bump `CACHE` and `// precache-hash`; a unit test checks the hash. A change to `sw.js` itself also bumps `CACHE`.
    - Kill switch: deploy a `sw.js` whose `activate` deletes the `daybook-*` caches and calls `registration.unregister()`.
    - An offline cold start shows only `offline.html`.
  - Line 11 (web app paragraph):
    - Drafts live in `localStorage` under `daybook:${userId}:journal:<date>` and `daybook:${userId}:thought:<id|new>`, with `:base` and `:created` siblings. They are excluded from backups.
    - The status "Can't reach Daybook. Kept on this device, will retry" appears when Daybook cannot be reached.
    - Automatic retry uses a backoff from 2 s capped at 60 s and also fires on `online` and on visibility. Each retry first checks the account with `GET /api/auth/me`. Other failures keep "Retry save".
    - A restored draft saves on its own unless the server copy changed, in which case the conflict notice shows. The shell lists unsaved writing.
    - A new thought is retried automatically only when nothing was sent, and the created id survives a kill.
    - Sign-out asks first, removes drafts only after it succeeds, and stays put when it fails. Account deletion, thought deletion and restore remove drafts.
    - Journal saves from two open devices are last-write-wins.
  - Verification paragraph: name `test/service-worker.test.ts` and the manual offline check, and the e2e env `DAYBOOK_E2E_EMAIL` / `DAYBOOK_E2E_PASSWORD` for the sign-out test.
- [ ] **Run it and see it pass:** run the same command.
- [ ] **daybook-verify:** run `npm test` and `npm --prefix apps/web run build` (AC-21). Go and sqlc are unchanged; probe `docker info` first, and report them as unverified rather than failed if Docker is down.
- [ ] **AC-28 review:**
  - `git diff main -- apps/api deploy apps/web/next.config.ts apps/web/package.json` must print nothing.
  - `git diff main -- apps/web/lib/api.ts` shows only the `status` assignment and `checkAccount`.
- [ ] **Manual check** on the rebuilt image. Record the results in the commit message or change notes.
  1. Once the worker is active, set DevTools Network to Offline and reload `/dashboard`. "Can't reach Daybook" shows; back online, "Try again" returns to the dashboard.
  2. Run `docker compose -p daybook-self -f deploy/compose.yaml stop web` and reload `/dashboard`. The offline page shows instead of Caddy's 502. Then `start web`, and "Try again" returns.
  3. Try an offline soft navigation (open question f) and record what happens.
  4. `curl -I http://127.0.0.1:4318/sw.js` returns 200 and a JavaScript content type.
