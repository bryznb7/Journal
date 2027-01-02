# 0016. Expensive requests are bounded per account and across the server

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

The API runs on one small server.
A restore buffers and decodes up to 50 MiB, several times that in memory; a backup export or a day's version history reads a large part of an account.
A slow client can trickle a request body and hold a goroutine, and `/api/health` is public and touches the database.
One device's long request must not break another device's conflict recovery, which reads version history.

## Decision

`newServer` sets `ReadTimeout` to 5 minutes: long enough for a 50 MiB restore body on a slow link, finite so a trickled body frees its goroutine; `TestServerTimeouts` keeps it at least 2 minutes.
`POST /api/restore` and `POST /api/import` read at most `maxRestoreBodyBytes` (50 MiB).
`heavyReads` gives each account one slot shared by `GET /api/backup` (both forms), `POST /api/backup/changes` (ADR 0111), `POST /api/restore`, `POST /api/import`, `GET /api/journal/versions/{date}` and `GET /api/journal/versions/{date}/previews`.
`GET /api/journal/versions/{date}/{id}` reads one text and takes no slot, like `GET /api/journal/{date}` (ADR 0064).
A second request queues for up to `heavyReadWait` (10 s) and then gets 429 `rate_limited` without a store call; queueing rather than refusing at once means one device's export does not break another device's conflict recovery.
A restore or an import also takes one of `maxConcurrentRestores` (2) server-wide slots, waiting up to `heavyReadWait` and then answering 503 `busy`.
A restore or an import takes both slots before it reads its body, because reading and decoding the body is what uses the memory.
An import is first counted by `importLimiter` (30 requests per account in 15 minutes, ADR 0069), so a refused import holds no slot and sends no body to decode.
`GET /api/health` holds its mutex during the 1 s database ping and reuses the result for 5 s, so a flood of health checks costs at most one pool connection every 5 s.

## Consequences

A second device's export, restore, import or version list can wait up to 10 s, then be refused; a third concurrent restore or import on the server is refused with 503.
The version previews are bounded by size (ADR 0064); the full-text version list that only older web builds read is bounded by the slot until its contract step removes it.
A new request that reads a whole account takes the same per-account slot.

## Code

- `apps/api/cmd/api/main.go`: `newServer`
- `apps/api/internal/httpapi/heavy_reads.go`: `heavyReads`, `heavyReadWait`, `maxConcurrentRestores`, `heavyReads.acquire`, `heavyReads.acquireRestore`
- `apps/api/internal/httpapi/backup_routes.go`: `maxRestoreBodyBytes`, `registerBackupRoutes`
- `apps/api/internal/httpapi/import_routes.go`: `importLimiter`, `registerImportRoutes`
- `apps/api/internal/httpapi/journal_routes.go`: the `GET /api/journal/versions/{date}` and `GET /api/journal/versions/{date}/previews` routes
- `apps/api/internal/httpapi/handler.go`: `New` (the `GET /api/health` handler)
