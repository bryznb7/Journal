# 0023. Thought timestamps are stored at millisecond precision

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

The API writes every timestamp as RFC 3339 with milliseconds, and the memories feed pages thoughts with a cursor of `createdAt` and `id`.
PostgreSQL keeps microseconds, so a stored `created_at` with digits the cursor cannot carry would make the "older than the cursor" comparison skip or repeat a thought that shares a millisecond with a page boundary.

## Decision

`Store.CreateThought` stores `created_at` truncated to the millisecond.
Migration `000010` truncated the existing rows; its down does nothing, because the dropped digits cannot be restored.
Restore accepts only the exact millisecond form, so restored rows are already exact.
`ListNextMemoryThoughts` breaks ties on equal `created_at` by `id`, which is exact only because stored values equal the cursor's.

## Consequences

Any new path that writes `thoughts.created_at` truncates to the millisecond too.
`TestMemoriesCursorKeepsSubMillisecondThoughts` covers two thoughts that share one millisecond across the 20-item page boundary.

## Code

- `apps/api/internal/postgres/thoughts.go`: `Store.CreateThought`
- `apps/api/db/migrations/000010_truncate_thought_created_at.up.sql`
- `apps/api/db/queries/read_models.sql`: `ListNextMemoryThoughts`
