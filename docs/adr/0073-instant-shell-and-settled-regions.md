# 0073. The signed-in shell paints before the account check, and data regions appear once their first load settles

Status: Accepted.
Recorded: 2026-12-08, from the UX audit of Home and the signed-in shell (cold start, layout shift, stale Home after a save, repeated reads).
Related: [0019](0019-blank-entry-charset.md), [0033](0033-full-page-load-at-account-boundaries.md), [0038](0038-react-render-rules.md), [0044](0044-keyboard-focus.md), [0059](0059-database-errors-keep-sessions.md), [0061](0061-feature-css-modules.md), [0074](0074-signed-in-route-params-404-in-proxy.md).

## Context

Every hard load of a signed-in page showed a blank "Opening Nowment…" until `GET /api/auth/me` answered, then swapped in the whole shell, which moved the page by a layout shift score of 0.15 on a phone and 0.094 on a desktop.
Sections then pushed content down as their reads arrived: Home scored up to 0.30 and Memories 0.46, where the target is below 0.05.
Cumulative Layout Shift counts elements that were already on screen and moved; an element that appears for the first time, or grows, does not count.
Home read its dashboard only when the date changed, so after a save its footer said "Saved" while "Last 7 days" and "Your year" still counted no page for today.
Home asked for `GET /api/journal/{today}` twice per load, once for its leaf and once for the shell's "today not written" mark, and `/week` asked for it a second time as well.
Next.js sends a not-found boundary with every route under its segment, so the stylesheets the root `app/not-found.tsx` imported were hinted as `<link rel="preload" as="style">` on every signed-in page and never applied, and the browser warned about an unused preload.

## Decision

`AppShell` renders its frame (skip link, top bar, sidebar with the wordmark, the section and Reviews navigation, Settings, the tab bar) in the server HTML and while the account check runs, with a disabled, `aria-hidden` account button that holds no name; `main` is `aria-busy` and holds `ShellSkeleton`, a neutral leaf shaped by the path, until the check succeeds.
Nothing user-specific (the account name and email, the unsaved-writing note, the today mark, the context and the page itself) renders before a successful `GET /api/auth/me`, so one person's data can never paint for another.
A 401 still leaves with a full page load to `/sign-in` with the return URL (ADR 0033), and a failed check, including a 503 `session_unavailable` and a check with no answer after `READ_WAIT_MS`, keeps the frame and shows "Unable to load your account." with Retry inside `main`, never signing out (ADR 0059).
The sidebar's collapsed preference is applied before the first paint by the theme bootstrap (ADR 0039) as `html[data-sidebar="collapsed"]`, and `app-shell.module.css` keys the rail on that attribute, because a React-state attribute arrives after hydration and moves the page.
A page that already reads a day's entry claims that date with `claimDay` and reports `setTodayWritten`; the shell reads `GET /api/journal/{today}` for its mark only while no page claims today.
`DayEditor` claims its date and reports on load and on every save, and `/week` claims today and reports from its dashboard; child effects run before the shell's, so the claim is in place when the shell's effect runs in the same commit.
Home applies each successful save of today to the dashboard it already holds with `withSavedDay` from `lib/dashboard-stats.ts`, replacing today's word count or dropping today when the text is blank, instead of reading the dashboard again.
Blank and word counts in the browser use `entryWords`, which splits on JavaScript whitespace and U+0085, the same characters as the server's word count and blank rule (ADR 0019).
A data region renders when its first load has settled, success or failure, and until then a fixed-height placeholder holds its place: `DayEditor` shows the corner and date with a pending block until the day's entry and, on today, the first-run status have answered; Home's rail and the parts below wait for today's leaf and for the dashboard, On this day and wishlist reads; Memories waits for the day's memories and the first timeline page; Week waits for its excerpts.
No not-found boundary imports a stylesheet: `app/not-found.tsx` reads the cookie hint and renders `LazyNotFound`, and `app/(authenticated)/not-found.tsx` (ADR 0074) renders `LazyAppNotFound`, `next/dynamic` imports of `NotFoundView` and `AppNotFoundView`, whose stylesheets are emitted only when a 404 renders.

## Consequences

The slowest first read gates its region, so an optional read that hangs delays its region until it fails; a failed optional read still shows the region without it.
Because a region waits for its reads, every GET through the API client, the shell's own session check and `checkAccount` fail after `READ_WAIT_MS` (30 s) without an answer, as an ordinary error the page retries, not an `AbortError` it ignores; the limit stops once the answer starts, so a large export still streams, and writes have no limit, because cutting off a save whose request may already have reached the server would turn a slow save into a false failure.
Showing a region piece by piece as reads arrive, or adding a status line above content that is already on screen, brings the layout shift back.
Home's numbers after a save come from the browser's word count, which can differ from the server's only where ADR 0019's character lists differ; the next date change or load reads the server's numbers again.
Another page that reads today's entry should claim it too, or the shell reads it a second time.
Importing a stylesheet, or a component that imports one, in any not-found boundary puts it back into every page under that segment as an unused preload; the 404 views are tested through their own modules because a static render of the boundary shows only its title.
The account button cannot be used during the check, and a slow check shows the skeleton longer, but the frame no longer moves when the check answers.

## Code

- `apps/web/components/app-shell.tsx`: `AppShell`, `DaybookContext.claimDay`, `setTodayWritten`
- `apps/web/lib/api.ts`: `READ_WAIT_MS`, `readWithLimit`, `checkAccount`
- `apps/web/components/shell-skeleton.tsx`: `ShellSkeleton`, `skeletonKind`
- `apps/web/app/(authenticated)/layout.tsx`: the server date passed as `today`
- `apps/web/components/theme-bootstrap.tsx`: `themeBootstrap`; `apps/web/lib/sidebar.ts`: `showCollapsed`
- `apps/web/lib/dashboard-stats.ts`: `entryWords`, `isBlankEntry`, `withSavedDay`
- `apps/web/features/journal/day-editor.tsx`: `DayEditor` (`onSaved`, `onSettled`, the pending block)
- `apps/web/features/dashboard/dashboard-page.tsx`, `apps/web/features/dashboard/home-view.tsx`: `DashboardPage`, `HomeView`
- `apps/web/features/memories/memories-page.tsx`, `apps/web/features/review/week-page.tsx`
- `apps/web/app/not-found.tsx`, `apps/web/app/(authenticated)/not-found.tsx`, `apps/web/features/not-found/lazy-not-found.tsx`: `LazyNotFound`, `LazyAppNotFound`
- `apps/web/features/not-found/not-found-view.tsx`, `apps/web/features/not-found/app-not-found-view.tsx`: `NotFoundView`, `AppNotFoundView`
- `apps/web/e2e/instant.spec.ts`, `apps/web/test/dashboard-stats.test.ts`, `apps/web/test/sidebar.test.ts`, `apps/web/test/landing.test.ts`
