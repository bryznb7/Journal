# 0115. The main pages are fetched ahead, so a tap opens them at once

Status: Accepted.
Recorded: 2027-01-02.
Related: [0033](0033-full-page-load-at-account-boundaries.md), [0034](0034-autosave-drafts.md), [0036](0036-offline-page.md), [0073](0073-instant-shell-and-settled-regions.md).

## Context

Every page renders per request, because its nonce does (`force-dynamic` in `app/layout.tsx`).
For such a page Next.js prefetches only the route tree, so a tap on a tab or a day step fetched the page's payload, and on a first visit its JavaScript, before anything on screen moved.
The Journal tab made one more trip, because `/journal` finds today in the browser and then replaces itself with `/journal/{date}`.
With 150 ms of latency the new heading took about 200 to 500 ms.
The payload holds no journal data: the shell and the pages read that through the API after they open.

Opening a page without asking the server removes things the trip did by accident.
Offline, the failed trip made Next.js load the page in full, which the service worker answers with the offline page, where today can be written.
It also left autosave time to send text typed just before the tap, because a closed editor sends nothing more.
And it sent an open tab to a new release at its first tap.

## Decision

The five tabs, the day steps and the Today link carry `atOnce` on `PageLink` (`components/page-link.tsx`), which sets Next's full `prefetch`, once the page has loaded and a second has passed with no read open, so the first load goes first.
`/journal` itself does not count as loaded: on slow 3G its hop to today's page is quiet for more than a second, and fetching ahead in that gap made the day usable 0.3 s later.
Nothing is fetched ahead with data saver on or on a 2G connection.
From then on the Journal tab links to `/journal/{today}` and works out today again at the tap, so a tab left open all night opens the new day even if its timers slept.

`experimental.staleTimes.static` in `next.config.ts` keeps a page for one hour instead of five minutes, so a person who wrote for ten minutes does not wait again.
Next.js 16.5 has no stable setting for it: the stable alternative is Cache Components, a different way to render.
If an update drops the setting, the limit goes back to five minutes and nothing breaks.
One hour is also how long a tab can keep opening the previous release's pages, which the N-1 rule for the API already allows.
Their JavaScript ran when it was fetched ahead, so they open after the old files are gone, and the first page that was not fetched ahead loads the new release in full.

A tap opens such a page at once only when Nowment answered something in the last 20 seconds (`createLine` in `lib/open-pages.ts`).
Otherwise it first asks the server for the page (`HEAD`) and leaves only on the answer, so on a connection that accepts requests and never answers, the editor stays on screen and can be written in, as it did before.
Scrolling, pointing or typing checks a connection that has been quiet for ten seconds with one small request, so a person who reads before tapping does not wait.
While this device holds unsent writing, every tap asks first, so autosave has as long as before.

A page opened at once still ends on the offline page when Nowment cannot be reached.
When its first read gets no answer, the shell loads the page in full (`createWayOut`).
When nothing answers for four seconds, it asks for the page itself, and after six more silent seconds it tells the service worker, which answers that one page load with the offline page without trying the network.
So the offline page and its text box come about ten seconds after the tap at the latest.
The shell does not load the page while a write is under way, while anything on the page would ask before leaving, while writing is unsent, or once the person has used a control on the page.

When a script or style of a page fetched ahead did not load, the browser keeps the failure and the page would open as an error.
From the first such failure on, links make a full page load, which also brings a tab from a deleted release to the new one.

All of this code is one file that loads only when pages are about to be fetched ahead, so the first load stays as it was.
If it does not load, or with data saver on, moves work as they did before.

## Consequences

Each load fetches about six small payloads later than before, and once per release the other tabs' JavaScript.
The tap shows the page and its "Loading" state at once; its data still takes its own round trips.
A page that is fetched ahead must hold nothing personal in its server render, which `e2e/pages-ahead.spec.ts` checks by comparing each payload with the one a signed-out visitor gets.
What was fetched ahead lives in the tab's memory only and goes with the full page loads of ADR 0033.
`e2e/pages-ahead.spec.ts` also fails when a Next.js update drops or changes the one-hour setting.
A link out of an editor to a page that can be fetched ahead must be a `PageLink`, and a move in code must use `pages.open` from `useNowment`, or text typed just before it stays unsent more often.
Sending that text when the editor closes would make the wait unnecessary; that is a separate decision.

## Code

- `apps/web/lib/page-reads.ts`: `watchReads`, `createArrivals`, `savesData`
- `apps/web/lib/open-pages.ts`: `openPagesAhead`, `createLine`, `createWayOut`, `createPageOpener`, `watchWindow`, `loadOffline`
- `apps/web/public/sw.js`: the `unreachable` message
- `apps/web/components/page-link.tsx`: `PageLink`
- `apps/web/components/app-shell.tsx`: `AppShell` (`pagesAhead`, `pages`)
- `apps/web/next.config.ts`: `experimental.staleTimes`
- `apps/web/e2e/pages-ahead.spec.ts`, `apps/web/test/open-pages.test.ts`
