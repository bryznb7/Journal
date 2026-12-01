# 0025. Year review and dashboard activity read date-ordered rows

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

The year review (days written, longest entry, busiest weekday, longest streak) and the dashboard's `activity` array are computed in Go from the rows `ListDashboardEntries` returns.

## Decision

`ListDashboardEntries` returns non-blank entries in ascending date order, and `readmodels.SummarizeYear` relies on it: a streak grows only when a row is the day after the previous row.
Ties keep the earliest: the first longest entry, the first longest streak, and the busiest weekday counted from Monday.
`readmodels.Activity` keeps the input order, so the dashboard's activity is oldest first.

## Consequences

Changing the query's `ORDER BY`, or feeding these functions rows from another query, breaks streaks and the tie rules unless the rows are sorted by date first.

## Code

- `apps/api/internal/readmodels/readmodels.go`: `SummarizeYear`, `Activity`
- `apps/api/db/queries/read_models.sql`: `ListDashboardEntries`
- `apps/api/internal/postgres/read_models.go`: `Store.GetYearReview`, `Store.GetDashboard`
