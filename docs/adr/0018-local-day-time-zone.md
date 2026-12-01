# 0018. "Today" is the user's local date in the browser's IANA zone, and only Area/City names or UTC are accepted

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Related: [0037](0037-browser-local-day.md).

## Context

A journal is about local days, but the server runs in UTC and its users live in many zones.
Wishlist goal state, the streak, the month summary, search dates, on this day, the birth-date check, restore and the export file name all depend on which day it is for the user.
`time.LoadLocation` also accepts names such as `EST` that look like a region's zone but are a fixed offset, so a day boundary computed in them can differ from the user's real one.
The zone arrives in a request header the client controls.

## Decision

Every web request carries `X-Daybook-Time-Zone` (`TimeZoneHeader`), the browser's IANA zone, and `Options.today` uses it for "today", falling back to `Options.Today` (the compatibility zone, Asia/Taipei) when it is missing or not accepted.
`readmodels.TimeZone` accepts only `UTC` or a name that contains `/` and that `time.LoadLocation` knows, so a local day boundary is unambiguous; the header, `ParseOnThisDay` and the reminder zone go through it.
The location cache in `today.go` stores only names that passed `readmodels.TimeZone`, so client-chosen header values cannot grow it without bound.

## Consequences

A browser that reports another kind of zone name gets the compatibility zone's day.

## Code

- `apps/api/internal/httpapi/today.go`: `TimeZoneHeader`, `zones`, `Options.today`
- `apps/api/internal/readmodels/readmodels.go`: `TimeZone`, `ParseOnThisDay`
- `apps/web/lib/api.ts`: `browserTimeZone`
