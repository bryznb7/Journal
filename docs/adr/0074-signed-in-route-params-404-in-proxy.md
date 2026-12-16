# 0074. Signed-in route params are checked in the proxy, so a bad one answers 404

Status: Accepted.
Recorded: 2026-12-08, from the UX audit of 853a02d and GitHub issue #77.
Related: [0030](0030-page-csp-proxy.md), [0044](0044-keyboard-focus.md).

## Context

`/journal/{date}`, `/year/{year}` and `/thoughts/{id}` call `notFound()` for a malformed param, but they answered HTTP 200.
Next sets the status from an error thrown while it renders the HTML shell, and the `(authenticated)` layout's `AppShell` renders only "Opening Nowment…" on the server, so the page's `notFound()` never runs before the 200 has been sent.
The page's error then reached the browser in the RSC payload and showed the root `app/not-found.tsx`, the public header and footer included, inside the app shell's `main`, which gave the page two `main` landmarks.
Crawlers and monitoring saw an invalid URL as a valid page.

## Decision

`apps/web/proxy.ts` checks the three params with `invalidRouteParam` (`apps/web/lib/route-params.ts`) before rendering starts and answers a document request for a bad one with `NextResponse.next({ status: 404 })`, so the page still renders and only the status changes.
`invalidRouteParam` decodes the segment and uses the validators the pages use (`isValidDate`, `isYearParam`, `isThoughtId`, with `/thoughts/new` allowed), so the proxy and the page cannot disagree.
A request with the `rsc` header, a client navigation or prefetch, keeps its 200, because Next's router answers a non-OK RSC response with a full page load.
The signed-in routes have their own `app/(authenticated)/not-found.tsx`, which renders inside the app shell with no landmark, header or footer of its own, and focuses its h1 like every signed-in page (ADR 0044).
Unknown URLs that match no route keep the public `app/not-found.tsx`.

## Consequences

A new dynamic signed-in route needs its param check in `lib/route-params.ts` as well as in its page; `notFound()` in the page alone still answers 200.
A thought id that is well formed but not the account's (`/thoughts/999999`) answers 200, because only the API knows; the editor shows its own not-found state.
Removing the `rsc` exception makes every client navigation to a bad URL a full reload.

## Code

- `apps/web/proxy.ts`: `proxy`
- `apps/web/lib/route-params.ts`: `invalidRouteParam`, `isYearParam`
- `apps/web/app/(authenticated)/not-found.tsx`: `AppNotFound`
- `apps/web/test/proxy.test.ts`, `apps/web/test/not-found.test.ts`, `apps/web/e2e/public-pages.spec.ts`, `apps/web/e2e/daybook.spec.ts`
