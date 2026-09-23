# Daybook SaaS Migration Phase 5 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the migration stack's readiness page with a complete, accessible Next.js interface for every existing Daybook feature while preserving the legacy browser as the runnable reference and rollback path.

**Architecture:** The Next.js App Router supplies one `@clerk/nextjs`-backed authenticated shell and focused client feature pages. Pages call the existing same-origin Go API through one typed request client; Go remains the only API authentication, authorization, validation, and persistence boundary. Pure state machines stay framework-independent and browser-owned interactions remain client-side.

**Tech Stack:** Node.js 22+, Next.js 16.3.3, React 19.3.0, TypeScript 5.9.3, `@clerk/nextjs`, `tsx` with Node's built-in test runner, Playwright, existing Go 1.27.1 API, PostgreSQL 18.6, Docker Compose, Caddy 2.

**Spec:** `docs/superpowers/specs/2026-09-23-saas-migration-phase-5-design.md`

## Global Constraints

- Keep `public/`, `server.js`, `journal-db.js`, and the Node/SQLite behavior unchanged.
- Keep every existing `/api/*` path and JSON contract unchanged; do not add Next.js API routes or server actions.
- Use `@clerk/nextjs` only for frontend session/account state. Go remains the authoritative API verifier and receives the only Clerk secret.
- Pass only `CLERK_PUBLISHABLE_KEY`, `CLERK_SIGN_IN_URL`, and `CLERK_USER_PROFILE_URL` to the web service.
- Preserve account-scoped `sessionStorage` draft keys, 700 ms serialized autosave, retry behavior, and stale-identity protection.
- Port the existing visual tokens, fonts, copy, breakpoints, native controls, focus behavior, and reduced-motion behavior without redesign.
- Do not add a global state library, query cache, form framework, component library, or second product backend.
- Do not add Phase 6 traffic switching, dual-write, reverse synchronization, destructive cleanup, or legacy removal.
- Never commit secrets, Clerk IDs, databases, migration JSON, authenticated browser storage state, screenshots containing real user data, or operator evidence.
- Before every code/config commit, compare the diff with `docs/CODEBASE.md`; update it when an implemented documented fact changes.
- `npm test` is required after every task. External Docker, PostgreSQL, Caddy, Clerk, and browser gates remain explicitly unpassed when unavailable.

## File Structure

| File | Responsibility |
| --- | --- |
| `apps/web/app/layout.tsx` | Root metadata, local fonts, public Clerk provider, pre-paint theme script. |
| `apps/web/app/page.tsx` | Client redirect from legacy hashes or `/` to the real App Router destination. |
| `apps/web/app/(authenticated)/layout.tsx` | Runtime public Clerk URL validation and `AppShell` wiring. |
| `apps/web/app/(authenticated)/**/page.tsx` | Thin route-to-feature adapters only. |
| `apps/web/components/app-shell.tsx` | Authentication boundary, shell markup, theme, mobile navigation, account controls, shared contexts. |
| `apps/web/components/global-search.tsx` | Delayed grouped search, cancellation, safe result links, keyboard dismissal. |
| `apps/web/components/confirm-dialog.tsx` | Native destructive confirmation and focus restoration. |
| `apps/web/components/page-heading.tsx` | Focusable page heading used after navigation. |
| `apps/web/lib/api.ts` | Typed same-origin fetch, API error parsing, `401` recovery, stale-identity rejection. |
| `apps/web/lib/autosave.ts` | Framework-independent serialized autosaver and small React hook wrapper. |
| `apps/web/lib/dates.ts` | Local dates, calendar cells, prompts, life weeks, display helpers. |
| `apps/web/lib/hash-redirect.ts` | Strict legacy hash-to-path mapping. |
| `apps/web/lib/types.ts` | Existing Go API response and mutation shapes. |
| `apps/web/features/*` | One focused client surface per product feature. |
| `apps/web/public/fonts/*` | Existing self-hosted Newsreader and Plus Jakarta Sans files/licenses. |
| `apps/web/public/theme-bootstrap.js` | Apply the cached valid theme before React paints. |
| `apps/web/test/*.test.ts` | Pure state/helper regression tests through Node's test runner. |
| `apps/web/e2e/daybook.spec.ts` | Authenticated migration-stack browser flows and comparison captures. |
| `apps/web/e2e/fixtures/daybook-backup.json` | Synthetic deterministic schema-version-4 tenant fixture. |
| `apps/web/playwright.config.ts` | Local-only base URL, authenticated storage-state requirement, desktop/mobile projects. |
| `deploy/compose.yaml` | Public Clerk runtime values for the web container; secret remains API-only. |

---

### Task 1: Authenticated shell, theme, account, and compatibility routing

**Files:**
- Modify: `apps/web/package.json`
- Modify: `apps/web/package-lock.json`
- Modify: `apps/web/app/layout.tsx`
- Modify: `apps/web/app/page.tsx`
- Modify: `apps/web/app/globals.css`
- Modify: `deploy/compose.yaml`
- Create: `apps/web/app/(authenticated)/layout.tsx`
- Create: `apps/web/app/(authenticated)/account/page.tsx`
- Create: `apps/web/components/app-shell.tsx`
- Create: `apps/web/components/page-heading.tsx`
- Create: `apps/web/features/account/account-page.tsx`
- Create: `apps/web/lib/api.ts`
- Create: `apps/web/lib/hash-redirect.ts`
- Create: `apps/web/lib/types.ts`
- Create: `apps/web/public/theme-bootstrap.js`
- Copy: `public/fonts/*` to `apps/web/public/fonts/*`
- Test: `apps/web/test/hash-redirect.test.ts`
- Test: `apps/web/test/api.test.ts`

**Interfaces:**
- Consumes: runtime `CLERK_PUBLISHABLE_KEY`, `CLERK_SIGN_IN_URL`, and `CLERK_USER_PROFILE_URL`; existing Clerk session cookie; `GET/PUT /api/settings`.
- Produces: `mapLegacyHash(hash: string): string | null`, `createApiClient(options): ApiClient`, `useDaybook(): DaybookContext`, `PageHeading`, and the authenticated route layout used by every later task.

- [ ] **Step 1: Install only the shell dependencies and add the unit-test script**

Run:

```powershell
npm --prefix apps/web install @clerk/nextjs
npm --prefix apps/web install --save-dev tsx
```

Set these scripts in `apps/web/package.json`:

```json
{
  "test": "tsx --test test/*.test.ts",
  "build": "next build"
}
```

Do not install a state, styling, form, icon, or component package.

- [ ] **Step 2: Write failing hash and API identity tests**

Create `apps/web/test/hash-redirect.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { mapLegacyHash } from "../lib/hash-redirect";

test("legacy hashes map only supported routes and parameters", () => {
  assert.equal(mapLegacyHash("#/dashboard"), "/dashboard");
  assert.equal(mapLegacyHash("#/journal/2026-09-07"), "/journal/2026-09-07");
  assert.equal(mapLegacyHash("#/thoughts/42"), "/thoughts/42");
  assert.equal(mapLegacyHash("#/wishlist?new=1"), "/wishlist?new=1");
  assert.equal(mapLegacyHash("#/wishlist?item=9"), "/wishlist?item=9");
  assert.equal(mapLegacyHash("#/wishlist?item=%5B"), "/wishlist");
  assert.equal(mapLegacyHash("#/journal/not-a-date"), null);
  assert.equal(mapLegacyHash("#/unknown"), null);
});
```

Create `apps/web/test/api.test.ts` with a fake identity getter and fake fetch. Assert successful JSON, API error-message extraction, `204 -> null`, `401` callback invocation, and rejection when the user ID changes while a request is pending:

```ts
test("API responses cannot cross an identity change", async () => {
  let userId: string | null = "user_alice";
  let finish!: (response: Response) => void;
  const client = createApiClient({
    getUserId: () => userId,
    onUnauthenticated: () => {},
    fetch: () => new Promise((resolve) => { finish = resolve; })
  });
  const pending = client("/api/settings");
  userId = "user_bob";
  finish(Response.json({ appearanceMode: "system", accentColor: "green", birthDate: null }));
  await assert.rejects(pending, /account changed/i);
});
```

- [ ] **Step 3: Run the web tests and verify RED**

Run:

```powershell
npm --prefix apps/web test
```

Expected: FAIL because `lib/hash-redirect.ts` and `lib/api.ts` do not exist.

- [ ] **Step 4: Implement strict hash mapping and the identity-safe API client**

Implement these exported interfaces:

```ts
export type ApiClient = <T>(path: string, init?: RequestInit) => Promise<T>;

export function createApiClient(options: {
  getUserId(): string | null;
  onUnauthenticated(): void | Promise<void>;
  fetch?: typeof globalThis.fetch;
}): ApiClient;

export function mapLegacyHash(hash: string): string | null;
```

`createApiClient` must capture a nonempty user ID before `fetch`, parse JSON except on `204`, compare the current ID after the response, call `onUnauthenticated` on `401`, and otherwise throw `body.error?.message ?? "Request failed."`. Only permit API paths assembled from validated route values in feature code.

Seed `lib/types.ts` with the shell's existing API contract:

```ts
export type AppearanceMode = "light" | "dark" | "system";
export type AccentColor = "green" | "blue" | "plum" | "terracotta" | "gold";
export type Settings = {
  appearanceMode: AppearanceMode;
  accentColor: AccentColor;
  birthDate: string | null;
};
```

Use an explicit hash table for fixed routes and these exact parameter patterns:

```ts
/^#\/journal\/(\d{4}-\d{2}-\d{2})$/
/^#\/thoughts\/(\d+)$/
```

The fixed table covers `#/dashboard`, `#/journal`, `#/memories`, `#/thoughts`, `#/thoughts/new`, `#/wishlist`, `#/settings`, and `#/account`. For wishlist query strings, emit only `new=1` or a decimal `item` ID; drop all other values. `app/page.tsx` reads `location.hash` after mount and calls `router.replace(mapLegacyHash(location.hash) ?? "/dashboard")` while exposing an `Opening Daybook…` status message.

- [ ] **Step 5: Build the Clerk shell without moving API authorization into Next.js**

In `app/layout.tsx`, set `export const dynamic = "force-dynamic"`, load both copied fonts with `next/font/local`, include `/theme-bootstrap.js` before hydration, and render:

```tsx
<html lang="en" data-theme="system" data-accent="green" suppressHydrationWarning>
  <body className={`${newsreader.variable} ${jakarta.variable}`}>
    <ClerkProvider publishableKey={process.env.CLERK_PUBLISHABLE_KEY}>{children}</ClerkProvider>
  </body>
</html>
```

The authenticated layout reads the two public account URLs at runtime and passes them to `AppShell`. Missing public config renders an alert without displaying environment values.

`AppShell` must:

- wait for Clerk initialization;
- redirect signed-out visitors to `CLERK_SIGN_IN_URL` with `redirect_url=location.href`;
- expose the current user ID, stable `ApiClient`, and `setStatus(message, state?)` through `useDaybook()`;
- cancel/clear child state and reload when Clerk changes identity;
- render the existing brand, six primary links, mobile drawer/backdrop, theme button, current date, account popover, skip link, `<main id="main-content">`, and polite status region;
- close mobile navigation on link selection, backdrop click, Escape, focus departure, and `(max-width: 760px)` changes;
- fetch settings after authentication, apply `data-theme`/`data-accent`, cache only valid appearance values, and optimistically persist top-bar theme changes with rollback.

Export this exact shared context shape from `app-shell.tsx`:

```ts
export type DaybookContext = {
  userId: string;
  api: ApiClient;
  settings: Settings;
  applySettings(settings: Settings): void;
  setStatus(message: string, state?: "default" | "success" | "error"): void;
};

export function useDaybook(): DaybookContext;
```

`theme-bootstrap.js` accepts only `light|dark|system` and `green|blue|plum|terracotta|gold` from the `daybook:theme` local-storage record before setting document attributes.

- [ ] **Step 6: Port shell styles and implement the account page**

Copy the existing font files and license text. Port the current CSS tokens and shell/account/status selectors into `app/globals.css`; keep the 760 px navigation breakpoint, 44 px target minimums, `:focus-visible`, reduced motion, and dark/system token behavior.

`AccountPage` uses `useUser()` and shows the current name, primary email, avatar/fallback initials, connected provider names, Clerk-managed security copy, hosted profile link, and sign-out action. User strings must remain React text, never HTML.

`PageHeading` renders `<h1 tabIndex={-1}>` and focuses itself after mount unless another explicitly requested focus target is supplied by the page.

- [ ] **Step 7: Pass public Clerk settings to the web container**

Add only these web-service values in `deploy/compose.yaml`:

```yaml
web:
  environment:
    CLERK_PUBLISHABLE_KEY: ${CLERK_PUBLISHABLE_KEY}
    CLERK_SIGN_IN_URL: ${CLERK_SIGN_IN_URL}
    CLERK_USER_PROFILE_URL: ${CLERK_USER_PROFILE_URL}
```

Confirm `CLERK_SECRET_KEY` remains present only under `api`.

- [ ] **Step 8: Verify GREEN and commit the shell**

Run:

```powershell
npm --prefix apps/web test
npm --prefix apps/web run build
npm test
git diff --check
```

Expected: web unit tests, Next build, and all legacy tests pass. Compare the diff with `docs/CODEBASE.md`; update its web/runtime/configuration sections now because the readiness-only description is no longer true.

Commit:

```powershell
git add apps/web deploy/compose.yaml docs/CODEBASE.md
git commit -m "feat: add authenticated Next.js shell"
```

---

### Task 2: Dashboard and global search

**Files:**
- Create: `apps/web/app/(authenticated)/dashboard/page.tsx`
- Create: `apps/web/components/global-search.tsx`
- Create: `apps/web/features/dashboard/dashboard-page.tsx`
- Create: `apps/web/lib/dates.ts`
- Create: `apps/web/lib/search.ts`
- Modify: `apps/web/app/globals.css`
- Modify: `apps/web/components/app-shell.tsx`
- Modify: `apps/web/lib/types.ts`
- Test: `apps/web/test/dates.test.ts`
- Test: `apps/web/test/search.test.ts`

**Interfaces:**
- Consumes: `useDaybook().api`, `/api/dashboard?month=YYYY-MM`, `/api/search?q=...`, `PageHeading`.
- Produces: `localDateString`, `lifeWeeks`, `thoughtLabel`, `searchResultHref`, dashboard route, and shell `GlobalSearch`.

- [ ] **Step 1: Write failing date and result-link tests**

Cover local date formatting without UTC rollover, life-week clamping to `0..5200`, title/content/fallback thought labels, and these links:

```ts
assert.equal(searchResultHref("journal", { date: "2026-09-07" }), "/journal/2026-09-07");
assert.equal(searchResultHref("thoughts", { id: 7 }), "/thoughts/7");
assert.equal(searchResultHref("wishlist", { id: 9 }), "/wishlist?item=9");
```

Run `npm --prefix apps/web test` and expect missing-module failures.

- [ ] **Step 2: Add exact dashboard/search types and helpers**

Extend `lib/types.ts` with `Thought`, `WishlistItem`, `Dashboard`, and `SearchResult` using the existing camel-case JSON fields; reuse the `Settings` type from Task 1. Implement helpers without browser-global reads except the optional `Date` input:

```ts
export function localDateString(date = new Date()): string;
export function lifeWeeks(birthDate: string, today = localDateString()): number;
export function thoughtLabel(thought: Pick<Thought, "title" | "content">): string;
export function searchResultHref(group: "journal" | "thoughts" | "wishlist", item: SearchItem): string;
```

- [ ] **Step 3: Implement the dashboard route**

`DashboardPage` requests the browser-local current month after mount and reproduces the current life-in-weeks grid, streak, elapsed-month statistics, four quick actions, three recent thoughts, wishlist summary, empty states, and settings link when birth date is absent.

Use semantic `<section>`, `<aside>`, `<dl>`, `<time>`, and links. Keep all 5,200 decorative week cells `aria-hidden` inside one labeled `role="img"`. On request failure, preserve the shell and render an alert with a retry button rather than replacing the entire app.

- [ ] **Step 4: Implement grouped global search in the shell**

`GlobalSearch` uses a 250 ms timer and one `AbortController` per query. It must:

- trim input and never request an empty query;
- abort the previous request before scheduling the next;
- render Journal, Thoughts, and Wishlist only when each group has rows;
- navigate with Next's router, close results, then restore focus to the search box;
- move ArrowDown to the first result;
- close on Escape, outside pointer interaction, focus departure, and route change;
- ignore `AbortError` and show other errors with `role="alert"`;
- render every excerpt as React text.

- [ ] **Step 5: Verify and commit dashboard/search**

Run:

```powershell
npm --prefix apps/web test
npm --prefix apps/web run build
npm test
git diff --check
```

Expected: helper tests and both existing suites pass; `/dashboard` is the working default destination. Compare the diff with `docs/CODEBASE.md` and update the implemented route/component map.

Commit:

```powershell
git add apps/web docs/CODEBASE.md
git commit -m "feat: port dashboard and global search"
```

---

### Task 3: Journal calendar and serialized autosave

**Files:**
- Create: `apps/web/app/(authenticated)/journal/page.tsx`
- Create: `apps/web/app/(authenticated)/journal/[date]/page.tsx`
- Create: `apps/web/features/journal/journal-page.tsx`
- Create: `apps/web/lib/autosave.ts`
- Modify: `apps/web/app/globals.css`
- Modify: `apps/web/lib/dates.ts`
- Modify: `apps/web/lib/types.ts`
- Test: `apps/web/test/autosave.test.ts`
- Test: `apps/web/test/journal.test.ts`

**Interfaces:**
- Consumes: `useDaybook`, `/api/journal/:date`, `/api/journal/month/:month`, `/api/journal/status`, existing draft keys.
- Produces: `createAutosaver`, `useAutosave`, `calendarMonthDays`, `dailyPrompt`, `/journal` and `/journal/[date]`.

- [ ] **Step 1: Write failing autosave and calendar tests**

Use injected storage and timer functions. Prove:

- input stores the latest value under `daybook:user_alice:journal:2026-09-07`;
- only one save runs at a time;
- a newer value saves immediately after the first request settles;
- the draft clears only when its exact saved value remains current;
- failure retains the draft and `flush()` retries;
- `cancel()` prevents queued work;
- calendar validation rejects impossible months and returns correct weekday/date cells.

Run `npm --prefix apps/web test`; expect missing `autosave` exports.

- [ ] **Step 2: Implement one string-valued autosave state machine**

Use this interface:

```ts
export type AutosaveStatus = "Saving" | "Saved securely" | "Save failed";

export function createAutosaver(options: {
  draftKey: string;
  save(value: string): Promise<void>;
  onStatus(status: AutosaveStatus): void;
  delay?: number;
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
}): {
  input(value: string): void;
  flush(): Promise<void>;
  restore(): string | null;
  hasPending(): boolean;
  cancel(): void;
};
```

Port the proven legacy ordering logic, default `delay` to 700, and keep React lifecycle code in a thin `useAutosave` wrapper. Do not add retries with backoff, queues, or background synchronization.

- [ ] **Step 3: Implement journal routes and browser-local today**

`/journal` must select `localDateString()` in the browser and replace the URL with `/journal/<today>`. The date route validates exact round-trip `YYYY-MM-DD`; invalid dates render the not-found boundary without issuing an API request.

Use Next.js 16's async route parameters in the thin adapter:

```tsx
export default async function JournalDateRoute({ params }: {
  params: Promise<{ date: string }>;
}) {
  return <JournalPage date={(await params).date} />;
}
```

The journal page reproduces:

- month input, previous/next month, selected-day marker, entry markers, previous day, and Today;
- current-day prompt and one-session onboarding using `daybook:<user>:journal-onboarding-dismissed`;
- entry, month, and current-day status requests in parallel;
- word count, 700 ms autosave, manual save/retry, live status, and unload warning;
- draft key `daybook:<user>:journal:<date>`;
- month marker refresh after a successful save.

Cancel the saver and pending month request on unmount or identity change. Never discard a failed draft when navigation occurs.

- [ ] **Step 4: Verify and commit journal behavior**

Run web tests, web build, `npm test`, and `git diff --check`. Compare the diff with `docs/CODEBASE.md`; document the new route and autosave ownership.

Commit:

```powershell
git add apps/web docs/CODEBASE.md
git commit -m "feat: port journal autosave and calendar"
```

---

### Task 4: Thoughts and create-then-update autosave

**Files:**
- Create: `apps/web/app/(authenticated)/thoughts/page.tsx`
- Create: `apps/web/app/(authenticated)/thoughts/new/page.tsx`
- Create: `apps/web/app/(authenticated)/thoughts/[id]/page.tsx`
- Create: `apps/web/components/confirm-dialog.tsx`
- Create: `apps/web/features/thoughts/thought-list-page.tsx`
- Create: `apps/web/features/thoughts/thought-editor-page.tsx`
- Create: `apps/web/lib/thoughts.ts`
- Modify: `apps/web/app/globals.css`
- Modify: `apps/web/lib/types.ts`
- Test: `apps/web/test/thoughts.test.ts`

**Interfaces:**
- Consumes: `useAutosave`, thought and thought-type endpoints, `ConfirmDialog`.
- Produces: `createThoughtSave(request, initialId, onCreated)`, thought list/editor routes, shared destructive confirmation.

- [ ] **Step 1: Write the failing POST-to-PUT test**

```ts
test("new thoughts create once then update the returned ID", async () => {
  const calls: string[] = [];
  const save = createThoughtSave(async (path) => {
    calls.push(path);
    return { id: 17 };
  }, null, () => {});
  await save(JSON.stringify({ typeId: null, title: null, content: "First" }));
  await save(JSON.stringify({ typeId: null, title: "Named", content: "Second" }));
  assert.deepEqual(calls, ["/api/thoughts", "/api/thoughts/17"]);
});
```

Also reject malformed draft JSON before requesting and validate route IDs as positive decimal integers. Run the focused test and verify RED.

- [ ] **Step 2: Implement the thought saver and confirmation dialog**

`createThoughtSave` sends `POST` without an ID, stores the returned positive ID, invokes `onCreated(id)` once, and uses `PUT` thereafter. `ConfirmDialog` accepts `{title, description, confirmLabel, onConfirm}`; it uses native `showModal`, disables repeat confirmation while pending, announces errors inside the dialog, removes itself on close, and restores focus when the invoker remains connected.

- [ ] **Step 3: Implement thought list and editor routes**

The list loads types and filtered thoughts, reflects `q` and `typeId` in URL search parameters, shows type badges/update dates/excerpts, supports delete confirmation, and renders the current empty states. Search executes on form submission or change as the current UI does; do not add speculative live search.

The editor loads types plus the saved thought when editing. It serializes `{typeId, title, content}` through `useAutosave`, uses `daybook:<user>:thought:new` or `daybook:<user>:thought:<id>`, replaces the URL after creation, keeps retry/delete controls, and retains an unparseable failed draft instead of silently overwriting it.

The `[id]` adapter awaits `params: Promise<{ id: string }>` and passes only a positive decimal ID to the client editor. Invalid IDs call Next's `notFound()` before rendering the client component.

- [ ] **Step 4: Verify and commit thoughts**

Run web tests, build, legacy tests, and whitespace check. Update `docs/CODEBASE.md` for the implemented thought routes and shared confirmation behavior, then commit:

```powershell
git add apps/web docs/CODEBASE.md
git commit -m "feat: port thought pages and autosave"
```

---

### Task 5: Wishlist dialogs, tabs, and quick actions

**Files:**
- Create: `apps/web/app/(authenticated)/wishlist/page.tsx`
- Create: `apps/web/features/wishlist/wishlist-page.tsx`
- Create: `apps/web/features/wishlist/wishlist-dialog.tsx`
- Create: `apps/web/lib/wishlist.ts`
- Modify: `apps/web/app/globals.css`
- Modify: `apps/web/lib/types.ts`
- Test: `apps/web/test/wishlist.test.ts`

**Interfaces:**
- Consumes: wishlist endpoints, `ConfirmDialog`, URL `new`/`item` parameters.
- Produces: `wishlistMatchesFilter`, `wishlistUpdatePayload`, accessible wishlist page/dialog.

- [ ] **Step 1: Write failing payload and filter tests**

```ts
const item = {
  id: 7, title: "Trip", notes: "Notes", category: "Travel", progress: 35,
  startsOn: "2026-09-01", endsOn: "2026-09-30", completedAt: null,
  droppedAt: null, state: "active", createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt: "2026-09-01T00:00:00.000Z"
};
assert.deepEqual(wishlistUpdatePayload(item, { completedAt: "2026-09-07T00:00:00.000Z" }), {
  title: "Trip", notes: "Notes", category: "Travel", progress: 35,
  startsOn: "2026-09-01", endsOn: "2026-09-30",
  completedAt: "2026-09-07T00:00:00.000Z", droppedAt: null
});
```

Prove the `active` tab includes active/upcoming/overdue and excludes complete/dropped. Run and verify RED.

- [ ] **Step 2: Implement full-payload helpers**

`wishlistUpdatePayload(item, changes)` must pick only the nine accepted mutation fields and then apply terminal changes. Never spread server-only `id`, `state`, `createdAt`, or `updatedAt` into the request.

`wishlistMatchesFilter(item, filter)` accepts `all|active|complete|dropped`; `active` maps to the three nonterminal derived states.

- [ ] **Step 3: Implement the page, tab keyboard model, and native dialog**

Port the four counted tabs and roving tab index. ArrowLeft/ArrowRight wrap; Home/End select the edge tab. Each mutation disables only its initiating control and refreshes while restoring focus to the affected card or selected tab.

The item dialog keeps title, notes, status, start, and end fields only. It preserves hidden category/progress, enforces `endsOn.min = startsOn`, supports create/edit/delete, displays request errors inside the dialog, and restores focus. Completion and drop remain mutually exclusive; reticking completion uses a fresh canonical `new Date().toISOString()`.

On `?new=1`, remove the query with `router.replace("/wishlist")`, focus Add item, and open the dialog. On a valid `?item=<id>`, force the All tab, focus the card, and remove the query. Invalid/missing item IDs return to the stable list without a selector exception.

- [ ] **Step 4: Verify and commit wishlist**

Run web tests, build, legacy tests, and whitespace check. Update `docs/CODEBASE.md`, then commit:

```powershell
git add apps/web docs/CODEBASE.md
git commit -m "feat: port wishlist interactions"
```

---

### Task 6: Memories timeline and cursor pagination

**Files:**
- Create: `apps/web/app/(authenticated)/memories/page.tsx`
- Create: `apps/web/features/memories/memories-page.tsx`
- Create: `apps/web/lib/memories.ts`
- Modify: `apps/web/app/globals.css`
- Modify: `apps/web/lib/types.ts`
- Test: `apps/web/test/memories.test.ts`

**Interfaces:**
- Consumes: `GET /api/memories?timeZone=&cursor=`, thought/date helpers.
- Produces: `memoryHref`, `memoryDayLabel`, grouped append-only timeline with focus-safe pagination.

- [ ] **Step 1: Write failing memory helper tests**

Assert journal/thought destinations, stable day labels at local noon, and that `appendMemoryPage(existing, next)` preserves server order while reporting the first newly introduced day:

```ts
assert.equal(memoryHref({ kind: "journal", date: "2026-09-07" }), "/journal/2026-09-07");
assert.equal(memoryHref({ kind: "thought", id: 5 }), "/thoughts/5");
```

Run the focused test and verify RED.

- [ ] **Step 2: Implement the timeline**

Resolve `Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"` once per mounted timeline. Request the first page, group contiguous results by `occurredOn`, render journal before thought exactly as returned, and retain the opaque cursor without decoding it.

Load older behavior must set `aria-busy`, disable/rename the button, append without replacing existing items, remove the button at the end, and focus the first new day heading or item when activation came from the load button. Errors leave existing memories visible and change the action to Retry. The empty state links to today's journal and a new thought.

- [ ] **Step 3: Verify and commit memories**

Run web tests, build, legacy tests, and whitespace check. Update `docs/CODEBASE.md`, then commit:

```powershell
git add apps/web docs/CODEBASE.md
git commit -m "feat: port memories timeline"
```

---

### Task 7: Settings, thought types, backup, and restore

**Files:**
- Create: `apps/web/app/(authenticated)/settings/page.tsx`
- Create: `apps/web/features/settings/settings-page.tsx`
- Create: `apps/web/lib/backup.ts`
- Modify: `apps/web/app/globals.css`
- Modify: `apps/web/lib/types.ts`
- Test: `apps/web/test/backup.test.ts`
- Test: `apps/web/test/settings.test.ts`

**Interfaces:**
- Consumes: settings, thought-type, backup, and restore endpoints; shell theme context; `ConfirmDialog`.
- Produces: `backupPreview`, serialized optimistic settings saves, complete settings route.

- [ ] **Step 1: Write failing backup and settings-queue tests**

`backupPreview` must reject nonobjects and missing arrays and return only four counts:

```ts
assert.deepEqual(backupPreview({
  dailyEntries: [{}], thoughtTypes: [{}, {}], thoughts: [], wishlistItems: [{}, {}, {}]
}), { dailyEntries: 1, thoughtTypes: 2, thoughts: 0, wishlistItems: 3 });
```

Extract `createSettingsSaver` and test two rapid choices where the first response arrives last: the UI must retain the second choice. Test failure of the latest choice rolls back to the last confirmed server value. Run and verify RED.

- [ ] **Step 2: Implement backup preview and serialized settings saves**

Use these exports:

```ts
export function backupPreview(value: unknown): RestoreCounts;
export function createSettingsSaver(options: {
  initial: Settings;
  save(next: Settings): Promise<Settings>;
  apply(next: Settings): void;
  onError(error: Error): void;
}): { update(changes: Partial<Settings>): Promise<void>; current(): Settings };
```

Serialize requests through one promise chain. Apply each choice immediately, accept confirmed server responses only when they still represent the current requested value, and roll back only when the failed value remains current.

- [ ] **Step 3: Implement all settings sections**

Port appearance mode, five accent choices, birth date, backup/export, restore, and thought-type management with current copy and native inputs.

- Appearance changes use the shared shell apply/cache function and the serialized saver.
- Birth date submits a complete settings payload and uses the browser-local today as `max`.
- Export remains a same-origin link to `/api/backup`.
- Restore accepts `.json,application/json`, parses with `file.text()`, previews counts, retains the chosen value on parsing failure, and posts only after destructive confirmation.
- Successful restore announces exact counts, reloads settings and thought types into the mounted settings page, and reapplies the restored theme. Other feature pages already fetch fresh data when mounted, so no global invalidation layer is added.
- Thought types support add, rename, duplicate-error focus, and delete confirmation explaining that writing becomes Uncategorized.

- [ ] **Step 4: Verify and commit settings**

Run web tests, build, legacy tests, and whitespace check. Update `docs/CODEBASE.md`, then commit:

```powershell
git add apps/web docs/CODEBASE.md
git commit -m "feat: port settings and data controls"
```

---

### Task 8: Browser flows, visual parity, documentation, and Phase 5 gate

**Files:**
- Modify: `apps/web/package.json`
- Modify: `apps/web/package-lock.json`
- Create: `apps/web/playwright.config.ts`
- Create: `apps/web/e2e/daybook.spec.ts`
- Create: `apps/web/e2e/fixtures/daybook-backup.json`
- Modify: `README.md`
- Modify: `docs/CODEBASE.md`
- Modify: `docs/SAAS_MIGRATION_PLAN.md`

**Interfaces:**
- Consumes: complete Next.js UI, local migration stack, one disposable signed-in Clerk test account, optional second account for the existing isolation smoke.
- Produces: runnable desktop/mobile browser checks, comparison captures, current operations/documentation, and explicit Phase 5 gate status.

- [ ] **Step 1: Install Playwright and add browser scripts**

Run:

```powershell
npm --prefix apps/web install --save-dev @playwright/test
```

Add:

```json
{
  "test:e2e": "playwright test"
}
```

Do not commit browser binaries or authenticated state.

- [ ] **Step 2: Create deterministic synthetic tenant data**

Create a schema-version-4 backup fixture with no Clerk IDs or personal data. Include one entry, one thought type, two thoughts, active/completed/dropped wishlist rows, dark/blue settings, and a birth date. Use canonical timestamps and valid cross-references accepted by the existing restore contract.

Browser setup posts the fixture to `/api/restore` only when `DAYBOOK_E2E_ALLOW_RESTORE=1` and the configured base URL is loopback. Otherwise it aborts before mutation with this message:

```text
E2E restore requires DAYBOOK_E2E_ALLOW_RESTORE=1 and a loopback DAYBOOK_E2E_BASE_URL.
```

- [ ] **Step 3: Configure authenticated desktop and mobile projects**

Require:

```text
DAYBOOK_E2E_BASE_URL=http://127.0.0.1:4318
DAYBOOK_E2E_STORAGE_STATE=<ignored path to a signed-in test account state>
```

Configure Chromium desktop at 1440×1000 and mobile at 390×844. Set `baseURL`, `storageState`, `trace: "retain-on-failure"`, and an output directory under Playwright's ignored default. Throw a redacted configuration error when the storage-state path is absent; never print its contents.

- [ ] **Step 4: Write critical browser flows**

Cover these exact outcomes:

- dashboard shell, skip link, active navigation, account popover, theme persistence, and sign-out control visibility;
- mobile menu open/close by backdrop and Escape with focus returned to the toggle;
- global-search grouped results, ArrowDown, Escape, and safe navigation;
- journal calendar navigation, delayed autosave, draft recovery after forced request failure, retry, and pending unload hook;
- new thought route changes to its created ID and later edits remain on that ID;
- wishlist `new` dialog focus, tab Arrow/Home/End behavior, complete/drop/restore, and focus after refresh;
- memories load-more focus and terminal empty/end behavior;
- settings optimistic rollback, type add/rename/delete, backup response, restore preview, cancel, and confirmed restore.

Use visible roles and labels rather than implementation selectors unless a stable semantic ID is already part of the compatibility contract.

- [ ] **Step 5: Capture and review desktop/mobile parity**

For each feature route, use the same restored fixture and attach screenshots for the Next route and equivalent `/legacy/#/...` route. Review Dashboard, Journal, Thoughts list/editor, Wishlist, Memories, Settings, and Account for layout, overflow, hierarchy, focus visibility, dialogs, and mobile navigation. Keep captures in Playwright output only; do not commit images with authenticated data.

Record only pass/fail and non-sensitive observations in the task report. Do not claim visual or keyboard checks ran when the authenticated stack was unavailable.

- [ ] **Step 6: Synchronize current documentation**

Update `docs/CODEBASE.md` so it describes the implemented Next.js product routes, Clerk frontend/Go backend boundary, component/helper responsibilities, public web configuration, draft/autosave behavior, test commands, and unchanged legacy fallback.

Update Phase 5 in `docs/SAAS_MIGRATION_PLAN.md` from planned wording to the implemented boundaries without changing Phase 6. Update `README.md` with local web tests, authenticated browser prerequisites, synthetic restore safeguard, and the fact that the legacy app remains the rollback reference.

- [ ] **Step 7: Run fresh static gates**

Run:

```powershell
npm test
go -C apps/api test ./...
npm --prefix apps/web test
npm --prefix apps/web run build
git diff --check
```

Expected: every available static command exits 0. Go PostgreSQL tests may report their documented skips when dedicated URLs are absent; report those as unpassed integration gates, not success.

- [ ] **Step 8: Run available stack/browser gates**

When Docker, Caddy, Clerk, and a disposable local PostgreSQL stack are available:

```powershell
docker compose --env-file deploy/.env -f deploy/compose.yaml up --build -d
$env:DAYBOOK_E2E_BASE_URL='http://127.0.0.1:4318'
$env:DAYBOOK_E2E_STORAGE_STATE='<ignored-local-path>'
$env:DAYBOOK_E2E_ALLOW_RESTORE='1'
npm --prefix apps/web run test:e2e
docker compose --env-file deploy/.env -f deploy/compose.yaml config
docker run --rm -v "${PWD}/deploy:/etc/caddy:ro" caddy:2-alpine caddy validate --config /etc/caddy/Caddyfile
```

Use only disposable test-user data for restore. Do not run against live or production-like data without explicit authorization.

- [ ] **Step 9: Final diff and documentation review**

Run:

```powershell
git status --short
git diff --stat 048eabbc8ee37d2683a69d0c2a1b990a90cb3602
git diff --check
```

Confirm no `.env`, storage state, database, migration JSON, screenshot, browser trace, Clerk ID, or operator evidence is tracked. Compare every changed code/config fact against `docs/CODEBASE.md` and remove obsolete readiness-page statements.

- [ ] **Step 10: Commit the Phase 5 gate and documentation**

```powershell
git add apps/web README.md docs/CODEBASE.md docs/SAAS_MIGRATION_PLAN.md
git commit -m "test: verify Next.js feature migration"
```

## Final Branch Verification

- [ ] Branch starts from merged Phase 4 commit `048eabbc8ee37d2683a69d0c2a1b990a90cb3602`.
- [ ] The Next.js migration UI implements every current route and behavior in the approved order.
- [ ] `@clerk/nextjs` manages frontend identity while the Clerk secret and API authorization remain Go-only.
- [ ] Every owned request still reaches the existing authenticated same-origin Go endpoint.
- [ ] Account-scoped drafts, serialized autosave, retry, unload warning, and identity-change cancellation pass.
- [ ] Desktop/mobile navigation, dialogs, search, tabs, headings, live regions, keyboard behavior, and focus restoration pass available checks.
- [ ] Wishlist quick actions preserve hidden category/progress values.
- [ ] Memories retain browser-time-zone cursor behavior and stable focus.
- [ ] Backup remains schema version 4; restore remains Go-validated and tenant-atomic.
- [ ] `npm test`, web unit tests, Next build, Go tests, and `git diff --check` pass with fresh output.
- [ ] Available Docker/Caddy/PostgreSQL/Clerk/browser gates have real recorded outcomes; unavailable gates are explicitly unpassed.
- [ ] Phase 4's unrelated outstanding operational gates are not represented as completed.
- [ ] `docs/CODEBASE.md`, `README.md`, and `docs/SAAS_MIGRATION_PLAN.md` match the implemented behavior and commands.
- [ ] The legacy Node/SQLite app and `/legacy/` remain runnable and unchanged.
- [ ] No Phase 6 cutover, dual-write, reverse synchronization, destructive cleanup, unrequested SaaS module, secret, or private artifact is included.
