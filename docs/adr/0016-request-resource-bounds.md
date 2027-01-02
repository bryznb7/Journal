# 0016. Expensive requests are bounded per account and across the server

Status: Accepted.
Recorded: 2026-12-01, from code comments; amended 2027-01-02 to send a backup after its slot is released.

## Context

The API runs on one small server.
A restore buffers and decodes up to 50 MiB, several times that in memory; a backup export or a day's version history reads a large part of an account.
A slow client can trickle a request body and hold a goroutine, and `/api/health` is public and touches the database.
One device's long request must not break another device's conflict recovery, which reads version history.
Until 2027-01-02 a backup export held the account's slot until its last byte was sent, so a phone on a slow link made the search on another device wait 10 s and fail, for more than a minute of a two-minute download of a 25 MB journal.

## Decision

`newServer` sets `ReadTimeout` to 5 minutes: long enough for a 50 MiB restore body on a slow link, finite so a trickled body frees its goroutine; `TestServerTimeouts` keeps it at least 2 minutes.
`POST /api/restore` and `POST /api/import` read at most `maxRestoreBodyBytes` (50 MiB).
`heavyReads` gives each account one slot shared by `GET /api/backup` (both forms), `POST /api/restore`, `POST /api/import`, `GET /api/journal/versions/{date}` and `GET /api/journal/versions/{date}/previews`.
`GET /api/journal/versions/{date}/{id}` reads one text and takes no slot, like `GET /api/journal/{date}` (ADR 0064).
`GET /api/backup` holds that slot only while it reads the database and encodes the document (`buildBackup`): the 304 to a matching `If-None-Match` is answered before the slot, after one counter read, and the slot is released before the first byte is sent.
Because a document being sent then no longer blocks the next one, downloads have bounds of their own (`heavyReads.acquireDownload`): one at a time for a signed-in device, and one for an account, each with the wait and the 429 below; a further device of an account takes one of `maxExtraDownloads` (2) places that the whole server shares.
One for a device, because two downloads over one slow link both take twice as long; the extra places are shared, because each download keeps its document in memory, so the server never holds more than two documents above what the older rule allowed.
A download whose client takes none of the next 256 KiB for `downloadStall` (5 minutes) is cut off, so a client that vanished frees its place; the limit is on progress and not on the whole time, because a slow download that moves must finish.
A second request queues for up to `heavyReadWait` (10 s) and then gets 429 `rate_limited` without a store call; queueing rather than refusing at once means one device's export does not break another device's conflict recovery.
A restore or an import also takes one of `maxConcurrentRestores` (2) server-wide slots, waiting up to `heavyReadWait` and then answering 503 `busy`.
A restore or an import takes both slots before it reads its body, because reading and decoding the body is what uses the memory.
An import is first counted by `importLimiter` (30 requests per account in 15 minutes, ADR 0069), so a refused import holds no slot and sends no body to decode.
`GET /api/health` holds its mutex during the 1 s database ping and reuses the result for 5 s, so a flood of health checks costs at most one pool connection every 5 s.

A temporary file or a document written row by row would make the memory independent of the journal and of the number of clients.
Both were built and measured on 2027-01-01 and left out: the file puts up to 1 GiB on the disk that the database writes to, and neither changes what a person sees.

## Consequences

A document stays in memory until its client has read it, as before, so many slow clients of large journals still cost memory.
A second device's export, restore, import or version list can wait up to 10 s, then be refused; a third concurrent restore or import on the server is refused with 503.
The version previews are bounded by size (ADR 0064); the full-text version list that only older web builds read is bounded by the slot until its contract step removes it.
A new request that reads a whole account takes the same per-account slot, and releases it before it waits for the client.

## Code

- `apps/api/cmd/api/main.go`: `newServer`
- `apps/api/internal/httpapi/heavy_reads.go`: `heavyReads`, `heavyReadWait`, `maxConcurrentRestores`, `maxExtraDownloads`, `heavyReads.acquire`, `heavyReads.acquireDownload`, `heavyReads.acquireRestore`
- `apps/api/internal/httpapi/response.go`: `writeJSONBytes`, `downloadStall`
- `apps/api/internal/httpapi/backup_routes.go`: `maxRestoreBodyBytes`, `buildBackup`, `registerBackupRoutes`
- `apps/api/internal/httpapi/import_routes.go`: `importLimiter`, `registerImportRoutes`
- `apps/api/internal/httpapi/journal_routes.go`: the `GET /api/journal/versions/{date}` and `GET /api/journal/versions/{date}/previews` routes
- `apps/api/internal/httpapi/handler.go`: `New` (the `GET /api/health` handler)
