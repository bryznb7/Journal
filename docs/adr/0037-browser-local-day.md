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
A stored `YYYY-MM-DD` is shown as that calendar day: the formatters in `lib/dates.ts` (`longDay`, `dayMonth`, `shortDay`, `dayRange`, `monthYear`) read its digits and never build a `Date` from it, so no zone can move the day; `new Date(date)` alone reads UTC midnight and shows the previous day west of UTC.
`dashboardStats` counts missing dates as 0 words, so a browser today one day ahead of the server's activity is safe.

## Consequences

A one-day skew between the browser's today and the server's data is accepted.
Code must not compute a day boundary by adding 86,400,000 ms.

## Code

- `apps/web/lib/dates.ts`: `scheduleMidnight`, `watchLocalDay`, `localDayRange`, `longDay`, `dayMonth`, `shortDay`, `dayRange`
- `apps/web/components/app-shell.tsx`: `useLocalToday`
- `apps/web/features/dashboard/dashboard-page.tsx`: `DashboardPage`
- `apps/web/lib/dashboard-stats.ts`: `dashboardStats`
- `apps/web/features/wishlist/wishlist-dialog.tsx`: the "From … to …" hint
- `apps/web/features/wishlist/wishlist-page.tsx`: `WishlistPage` (its `today`)
- `apps/web/lib/wishlist.ts`: `wishlistDate`, `wishlistMeta`, `wishlistWhen`
