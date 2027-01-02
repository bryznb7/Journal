# 0016. Expensive requests are bounded per account and across the server

Status: Accepted.
Recorded: 2026-12-01, from code comments; amended 2027-01-01 to send a backup after its slot is released.

## Context

The API runs on one small server.
A restore buffers and decodes up to 50 MiB, several times that in memory; a backup export or a day's version history reads a large part of an account.
A slow client can trickle a request body and hold a goroutine, and `/api/health` is public and touches the database.
One device's long request must not break another device's conflict recovery, which reads version history.
Until 2027-01-01 a backup export held the account's slot until its last byte was sent, so a phone on a slow link made the search on another device wait 10 s and fail, for a minute and a half of a two-minute download of a 25 MB journal.
It also held the whole document in memory until then, 50 MB or more for each waiting client.

## Decision

`newServer` sets `ReadTimeout` to 5 minutes: long enough for a 50 MiB restore body on a slow link, finite so a trickled body frees its goroutine; `TestServerTimeouts` keeps it at least 2 minutes.
`POST /api/restore` and `POST /api/import` read at most `maxRestoreBodyBytes` (50 MiB).
`heavyReads` gives each account one slot shared by `GET /api/backup` (both forms), `POST /api/restore`, `POST /api/import`, `GET /api/journal/versions/{date}` and `GET /api/journal/versions/{date}/previews`.
`GET /api/journal/versions/{date}/{id}` reads one text and takes no slot, like `GET /api/journal/{date}` (ADR 0064).
`GET /api/backup` holds that slot only while it reads the database: the 304 to a matching `If-None-Match` is answered before the slot (one counter read), and the document is built into a temporary file, after which the slot is released and the file is sent (`serveDownload`).
A second request queues for up to `heavyReadWait` (10 s) and then gets 429 `rate_limited` without a store call; queueing rather than refusing at once means one device's export does not break another device's conflict recovery.
A restore or an import also takes one of `maxConcurrentRestores` (2) server-wide slots, waiting up to `heavyReadWait` and then answering 503 `busy`.
A build also takes one of `maxConcurrentBuilds` (2) server-wide slots, with the same wait and the same 503, so that builds leave half of the four database connections of a small server to other requests: with 32 accounts exporting 25 MB at once on four cores, a settings read took 2 s without this limit and 4 ms with it, and the server finished a third fewer exports per second.
The temporary file loses its name before the first byte is written, so the system frees it when the download ends and when the process dies, and no cleanup is needed.
An account has at most `maxDownloadsPerAccount` (4) downloads under way (a fifth queues, then gets 429), and all the files together hold at most `maxDownloadFileBytes` (1 GiB), after which a build gets 503 `busy`.
A download ends when the client takes none of the next 256 KiB for `downloadStall` (5 minutes).
The limit is on progress and not on the whole time, because a 25 MB journal takes over two minutes on a slow link, and it is long because Caddy and the sockets read ahead by megabytes, so a very slow client leaves the API waiting between two reads; a download at 10 KB/s was measured to go on.
A restore or an import takes both slots before it reads its body, because reading and decoding the body is what uses the memory.
An import is first counted by `importLimiter` (30 requests per account in 15 minutes, ADR 0069), so a refused import holds no slot and sends no body to decode.
`GET /api/health` holds its mutex during the 1 s database ping and reuses the result for 5 s, so a flood of health checks costs at most one pool connection every 5 s.

### Alternatives to the file

- The document in memory, in chunks or compressed, still grows with every waiting client, and sealed text shrinks by only about a quarter.
- Only a write deadline, with the document still in memory and the slot still held, cannot tell a slow client from a stalled one early enough: the slow one needs the two minutes.
- Writing rows straight to the client keeps a database connection and the slot for the whole download, and a failure or the 72 MiB limit would come after the 200.

## Consequences

Memory no longer grows with the size of a journal or with the number of waiting clients; a build holds one batch of 200 rows (`backupBatchRows`).
A download uses disk space instead, in the temporary folder of the API container, which is on the server's disk unless the container gives `/tmp` a memory file system.
The file holds what the document holds: sealed text, and the plain dates, word counts and settings.
When the disk is full, the answer is 500 `storage_error` before any 200, and the log line `download file` gives the system's reason.
A second download of the same account no longer waits for the first to be sent, so two on one device share its link and each takes longer; avoiding the second is the browser's part.
A second device's export, restore, import or version list can wait up to 10 s, then be refused; a third concurrent restore or import on the server is refused with 503.
The version previews are bounded by size (ADR 0064); the full-text version list that only older web builds read is bounded by the slot until its contract step removes it.
A new request that reads a whole account takes the same per-account slot, and releases it before it waits for the client.

## Code

- `apps/api/cmd/api/main.go`: `newServer`
- `apps/api/internal/httpapi/heavy_reads.go`: `heavyReads`, `heavyReadWait`, `maxConcurrentRestores`, `maxConcurrentBuilds`, `maxDownloadsPerAccount`, `heavyReads.acquire`, `heavyReads.acquireRestore`, `heavyReads.acquireBuild`, `heavyReads.acquireDownload`
- `apps/api/internal/httpapi/download_files.go`: `downloadFiles`, `downloadStall`, `maxDownloadFileBytes`
- `apps/api/internal/postgres/backup.go`: `Store.WriteBackup`, `backupBatchRows`
- `apps/api/internal/httpapi/backup_routes.go`: `maxRestoreBodyBytes`, `serveDownload`, `registerBackupRoutes`
- `apps/api/internal/httpapi/import_routes.go`: `importLimiter`, `registerImportRoutes`
- `apps/api/internal/httpapi/journal_routes.go`: the `GET /api/journal/versions/{date}` and `GET /api/journal/versions/{date}/previews` routes
- `apps/api/internal/httpapi/handler.go`: `New` (the `GET /api/health` handler)
