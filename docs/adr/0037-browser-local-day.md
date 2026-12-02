# 0037. Days are the browser's local days, re-checked when the device wakes

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Related: [0018](0018-local-day-time-zone.md).

## Context

Journal days, the streak and "today" are the writer's local calendar days, not the server's.
A tab or an installed app stays open across midnight, timers pause while a laptop sleeps or a PWA is suspended, and a day with a daylight-saving change lasts 23 or 25 hours.
The API dates its own "today" by the `X-Daybook-Time-Zone` header the web client sends.

## Decision

`scheduleMidnight` arms a timer to the next local midnight with `setHours(24)`, which stays correct on daylight-saving days.
`watchLocalDay` also re-checks the day and re-arms that timer on `visibilitychange`, `focus` and `pageshow`, because timers pause while the device sleeps.
The shell exposes the result as `today` (`useLocalToday`), and pages that depend on the day, such as `DashboardPage`, take the shell's `today`, so a tab left open past midnight or woken from sleep refetches for the new day.
`localDayRange` builds a day from local midnight to the next local midnight with the `Date` constructor and never adds 24 hours.
A stored `YYYY-MM-DD` is shown as that calendar day: either parsed as local midnight with no zone (`new Date(\`${date}T00:00:00\`)`) and formatted in the browser's zone, parsed with `Z` and formatted with `timeZone: "UTC"`, or formatted from its digits without a `Date` (`wishlistDate`); `new Date(date)` alone reads UTC midnight and shows the previous day west of UTC.
`dashboardStats` counts missing dates as 0 words, so a browser today one day ahead of the server's activity is safe.

## Consequences

A one-day skew between the browser's today and the server's data is accepted.
Code must not compute a day boundary by adding 86,400,000 ms.

## Code

- `apps/web/lib/dates.ts`: `scheduleMidnight`, `watchLocalDay`, `localDayRange`
- `apps/web/components/app-shell.tsx`: `useLocalToday`
- `apps/web/features/dashboard/dashboard-page.tsx`: `DashboardPage`
- `apps/web/lib/dashboard-stats.ts`: `dashboardStats`
- `apps/web/features/wishlist/wishlist-dialog.tsx`: `rangeDate`
- `apps/web/features/wishlist/wishlist-page.tsx`: `WishlistPage` (its `today`)
- `apps/web/lib/wishlist.ts`: `wishlistDate`, `wishlistMeta`, `wishlistWhen`
