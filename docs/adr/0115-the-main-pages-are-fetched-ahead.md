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

A page opened this way still ends on the offline page when Nowment cannot be reached.
When the first read after a move to a page that reads the journal gets no answer, the shell loads the page in full (`createArrivals` in `lib/open-pages.ts`).
When nothing answers for four seconds, it asks for the page itself and does the same if that gets no answer in ten seconds, which leaves a long list on a slow connection time to arrive.
It stays on the page when no service worker is in control, when writing is unsent or while a field has focus.

While this device holds unsent writing, a tap first asks the server for the page (`HEAD`) and leaves the editor only on the answer (`createPageOpener`), so autosave has as long as before.

## Consequences

Each load fetches about six small payloads later than before, and once per release the other tabs' JavaScript.
The tap shows the page and its "Loading" state at once; its data still takes its own round trips.
A page that is fetched ahead must hold nothing personal in its server render, which `e2e/pages-ahead.spec.ts` checks by comparing each payload with the one a signed-out visitor gets.
What was fetched ahead lives in the tab's memory only and goes with the full page loads of ADR 0033.
A link out of an editor to a page that can be fetched ahead must be a `PageLink`, and a move in code must use `pages.open` from `useNowment`, or text typed just before it stays unsent more often.
Sending that text when the editor closes would make the wait unnecessary; that is a separate decision.

## Code

- `apps/web/lib/open-pages.ts`: `watchReads`, `createArrivals`, `createPageOpener`, `savesData`
- `apps/web/components/page-link.tsx`: `PageLink`
- `apps/web/components/app-shell.tsx`: `AppShell` (`pagesAhead`, `pages`)
- `apps/web/next.config.ts`: `experimental.staleTimes`
- `apps/web/e2e/pages-ahead.spec.ts`, `apps/web/test/open-pages.test.ts`
