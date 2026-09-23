# Daybook SaaS Migration Phase 5 Design

Status: approved for implementation planning

Branch: `codex/saas-migration-phase-5`

## Goal

Replace the migration stack's readiness page with a complete Next.js interface for every existing Daybook feature while preserving the current API contracts, user-visible behavior, accessibility, and visual design.

Phase 5 changes only the migration-stack frontend and the public Clerk configuration needed by that frontend. The Node/SQLite application remains runnable as the reference and rollback implementation at port 4317, and its unchanged browser remains available at `/legacy/` in the migration stack.

## Context

Phases 1–4 established the isolated PostgreSQL, Go API, Next.js, and Caddy stack; implemented every product API in Go; and added a rehearsable SQLite-to-PostgreSQL migration pipeline. `apps/web` currently contains only a readiness page. The legacy browser in `public/` is therefore the authoritative interaction and visual reference for this phase.

The existing Go API already owns authentication enforcement, tenant isolation, validation, product behavior, and all data persistence. Phase 5 consumes those same-origin endpoints without changing their paths or payloads.

## Decisions

- Use the Next.js App Router and TypeScript with one shared authenticated shell and focused client components for interactive feature pages.
- Add `@clerk/nextjs` for supported React session and account state. Use it only on the frontend; Go remains the authoritative API authenticator and authorization boundary.
- Give the web service only the Clerk publishable key and public hosted-account URLs. The Clerk secret remains exclusive to the Go API.
- Fetch product data directly from the existing same-origin `/api/*` endpoints. Do not add Next.js API routes, server actions, a backend-for-frontend, or duplicate product validation.
- Port the current visual tokens, local fonts, responsive breakpoints, native controls, focus behavior, and copy. Do not redesign the application.
- Keep interactive pages client-side because autosave, browser-local dates, the browser IANA time zone, drafts, dialogs, and optimistic settings are already browser-owned behavior.
- Use one typed request helper and one shared autosave state machine. Do not add a global state library, data cache, form framework, or component library.
- Preserve the existing account-scoped `sessionStorage` draft keys so failed drafts survive the frontend replacement.
- Add a small hash-to-path compatibility handler now, but do not switch production traffic or remove the legacy browser.
- Use Node's built-in test runner for pure state logic and Playwright as the only browser-test dependency.

## Considered approaches

### Selected: client-first App Router pages

Each URL is a real Next.js route, while the shell and feature surfaces use React client components to retain the existing browser-owned interactions. This keeps Go as the sole product backend, avoids forwarding authentication through a second server layer, and provides clear page boundaries without changing behavior.

### Rejected: server-first product fetching

Server components could fetch initial product data, but they would require forwarding the Clerk session from Next.js to Go, introduce another runtime authentication boundary, and split interactive state across server and client code. The current product does not need SEO or public content to justify that complexity.

### Rejected: wrap the legacy DOM application

Embedding `public/app.js` inside Next.js would deliver pages quickly but retain hash routing, manual DOM ownership, and duplicated shell state inside React. It would create a temporary architecture that must be removed before the phase can pass.

## Architecture

Request and identity flow:

```text
browser -> Caddy -> Next.js route and assets
              \-> Go /api/* -> Clerk verification -> PostgreSQL

Next.js ClerkProvider -> authenticated AppShell -> feature client -> typed fetch('/api/*')
```

The root layout loads Newsreader and Plus Jakarta Sans with `next/font/local`, supplies public Clerk configuration to `ClerkProvider`, and installs the pre-paint theme bootstrap. It contains no product fetches.

The authenticated layout renders `AppShell`. Once Clerk finishes loading:

- signed-out visitors are sent to the configured hosted sign-in page with their current path preserved;
- signed-in visitors see the shell and route content;
- an identity change cancels pending autosaves, invalidates in-flight responses, and reloads or redirects before another user's state can render.

The Go API continues accepting the Clerk session cookie or bearer token and enforcing exact-origin checks for mutations. Next.js does not make authorization decisions and never receives the Clerk secret.

## Routes

| Route | Responsibility |
| --- | --- |
| `/` | Client compatibility redirect, then `/dashboard` when no recognized legacy hash exists |
| `/dashboard` | Life weeks, streak, month statistics, quick actions, recent thoughts, wishlist summary |
| `/journal` | Open the browser-local current date |
| `/journal/[date]` | Daily editor, calendar, entry markers, onboarding, autosave, manual retry |
| `/thoughts` | Search, type filter, list, delete |
| `/thoughts/new` | Create-then-update autosaving editor |
| `/thoughts/[id]` | Existing thought editor and delete |
| `/wishlist` | Status tabs, item cards, dialogs, quick actions, query-selected item/new dialog |
| `/memories` | Browser-time-zone timeline and cursor pagination |
| `/settings` | Appearance, accent, birth date, thought types, backup, restore |
| `/account` | Clerk identity, email, connected providers, hosted profile link, sign-out |

The hash compatibility map recognizes the existing routes and query strings, including journal dates, thought IDs, `wishlist?new=1`, and `wishlist?item=:id`. Unknown hashes go to `/dashboard`. The handler replaces browser history rather than retaining the obsolete hash URL.

## Components and boundaries

Keep the shared layer small:

- `AppShell` owns the sidebar, top bar, current date, mobile navigation, skip link, and route focus boundary.
- `GlobalSearch` owns its 250 ms delay, abort controller, grouped safe results, keyboard entry, dismissal, and route navigation.
- `AccountMenu` renders the current Clerk user with the existing account presentation and sign-out behavior.
- `StatusRegion` exposes the shared polite live status used by saves and mutations.
- `ConfirmDialog` uses native `<dialog>`, destructive confirmation, and focus restoration.
- `PageHeading` provides the focusable route heading.
- `useAutosave` wraps a framework-independent serialized autosave state machine.
- `api` provides typed same-origin requests, error-envelope parsing, `401` sign-in recovery, and stale-identity rejection.
- date helpers cover browser-local dates, calendar cells, prompts, and life weeks.

Feature components stay beside their route or in a feature folder only when a page needs multiple focused files. Do not create generic repositories, services, schema layers, form builders, or one-use component wrappers.

## Visual and accessibility compatibility

Port the existing CSS variables and layouts into the Next.js global stylesheet, removing only selectors that are impossible in the new markup. Preserve:

- light, dark, and system appearance modes;
- green, blue, plum, terracotta, and gold accents;
- Newsreader for reading/display text and Plus Jakarta Sans for UI text;
- the 760 px mobile-navigation breakpoint and current desktop/mobile page layouts;
- minimum control targets, focus-visible styles, reduced-motion behavior, and safe wrapping;
- skip navigation, semantic headings/regions, native form labels, live status, and alert regions;
- native dialog, popover, date, and month behavior where supported.

The last successful appearance is cached locally and applied before React hydration to avoid a theme flash. The authenticated server setting remains authoritative and reconciles the cache after sign-in. Theme mutations apply optimistically and roll back to the last confirmed setting on failure.

Route changes close transient shell UI and focus the new page heading. Mobile navigation closes on selection, backdrop interaction, Escape, focus departure, and breakpoint changes. Dialogs restore focus to their invoker. Global search closes on navigation, outside interaction, focus departure, and Escape.

## Data and state behavior

The request helper captures the active Clerk user ID before a request and checks it again after the response. A changed identity rejects the response before it can update React state. `401` responses preserve the current path, initiate hosted sign-in, and leave drafts intact.

Journal and thought drafts keep these exact account-scoped keys:

```text
daybook:<clerk-user-id>:journal:<YYYY-MM-DD>
daybook:<clerk-user-id>:thought:new
daybook:<clerk-user-id>:thought:<id>
```

Autosave retains the existing 700 ms delay, serializes writes, saves the newest value after an in-flight request, clears only the exact successfully saved draft, exposes retry state, warns before unload while pending, and cancels on unmount or identity change.

A new thought sends `POST /api/thoughts` until creation succeeds. It then replaces the route with `/thoughts/<id>` and subsequent saves use `PUT /api/thoughts/<id>`.

Wishlist dialogs and quick actions send complete existing-item payloads. Hidden `category` and `progress` values therefore survive edit, complete, drop, restore, and uncomplete actions. Native tabs retain arrow, Home, and End behavior.

Memories derive the IANA time zone in the browser, keep the server cursor opaque, append pages without reordering, and focus the first newly appended group or item after keyboard activation.

Restore reads and parses the selected JSON file in the browser, previews the four record counts, and sends it only after explicit destructive confirmation. Go remains responsible for strict validation and atomic tenant replacement.

## Failure behavior

- Initial page failures render an alert with a retry or stable navigation path rather than an empty shell.
- Mutation failures retain user input, announce the failure, and re-enable the initiating control.
- Autosave failures retain the account-scoped draft and expose manual retry.
- Optimistic appearance failures restore the last server-confirmed settings.
- Aborted search and stale route requests do not display errors.
- Invalid route parameters render the normal not-found boundary or return to the safe list page; they are never interpolated into API paths without validation.
- No frontend failure bypasses Go authentication, validation, origin checks, or tenant scoping.

## Delivery sequence

Implement and verify seven dependency-ordered slices:

1. Clerk provider, authenticated shell, fonts, tokens, theme, navigation, status, account, API helper, and hash redirects.
2. Dashboard and global search.
3. Journal calendar and autosave.
4. Thought list/editor and create-then-update autosave.
5. Wishlist dialogs, tabs, selection links, and quick actions.
6. Memories pagination.
7. Settings, thought types, backup, and restore.

Each slice starts with its smallest failing state or interaction test, changes only the files needed for that behavior, runs the legacy regression suite, and leaves the Next.js production build green. Reviewable commits may follow these slice boundaries, but no push, pull request, or merge occurs without explicit authorization.

## Testing and phase gate

Pure tests use Node's built-in runner for:

- legacy hash mapping;
- local date, calendar, prompt, label, and life-week helpers;
- serialized autosave ordering, recovery, cancellation, and account scoping;
- new-thought POST-to-PUT transition;
- backup preview validation;
- wishlist complete-payload preservation.

Playwright is the only browser-test dependency. Against the migration stack it covers:

- hosted sign-in return and account controls;
- desktop and mobile navigation, Escape behavior, focus movement, and skip navigation;
- global-search debounce, stale cancellation, grouped results, safe links, and dismissal;
- journal draft recovery, delayed response ordering, retry, date/calendar navigation, and unload protection;
- thought creation followed by update;
- wishlist dialog focus, tab keyboard behavior, and quick actions;
- memories pagination focus;
- optimistic settings rollback, thought-type management, backup download, restore preview, and confirmation.

For every page, capture desktop and mobile views of the new route and `/legacy/` with equivalent fixture data, then review layout, overflow, text hierarchy, focus visibility, and native-control behavior. Screenshot review is evidence, not pixel-equality automation.

Required available-host checks converge on:

```powershell
npm test
go -C apps/api test ./...
npm --prefix apps/web test
npm --prefix apps/web run build
npm --prefix apps/web run test:e2e
git diff --check
```

The live browser gate requires the Go/PostgreSQL stack and suitable Clerk users. Docker, PostgreSQL, Clerk, Caddy, or browser checks that cannot run on the current host remain explicitly unpassed; absence is never reported as success. Phase 4's outstanding operational gates remain outstanding unless independently completed with real evidence.

Before every code or configuration commit, compare the diff with `docs/CODEBASE.md`. Update it when an implemented architecture, contract, workflow, file responsibility, command, or operational requirement changes. `npm test` remains mandatory throughout Phase 5.

## Files and boundaries

Expected implementation areas:

- replace the placeholder files under `apps/web/app/` with the authenticated route tree;
- add only the shared `apps/web/components/`, `apps/web/lib/`, and feature files justified above;
- copy the existing font files into `apps/web` for `next/font/local`;
- update `apps/web/package.json` and lockfile for Clerk and browser testing;
- pass public Clerk values to the web service through `deploy/compose.yaml` without exposing the secret;
- update `docs/CODEBASE.md`, `README.md`, and the Phase 5 roadmap text when implementation makes their facts stale.

Do not change product API shapes, PostgreSQL schema, migration artifacts, customer backup versions, Node/SQLite runtime behavior, or legacy browser files. Do not add cutover routing, dual-write, reverse synchronization, destructive cleanup, subscriptions, storage, organizations, multiple journals, or unrelated visual redesign.
