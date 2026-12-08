# 0017. API logs carry codes and types, never row values or push endpoints

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Related: [0051](0051-logs-carry-no-personal-data.md), [0014](0014-redact-email-shapes.md).

## Context

Every running stack holds real journals, and its logs leave the database's access control: Docker keeps them and `scripts/ops-alert.sh` reads them, raising an alert on any `"level":"ERROR"` line.
A `pgconn.PgError` can quote row values in `Detail`, and a `*url.Error` prints its URL, which for a push endpoint is a capability for that device.
`net/http` prints a handler panic through `http.Server.ErrorLog`, which by default is plain stderr.

## Decision

`writeStorageError` logs a database error as its SQLSTATE and constraint name only, and any other error as its Go type.
`ErrStorageFull` (413 `storage_full`) and `ErrBusy` (503 `busy`) are answers to the user, not storage failures, so they are not logged, and an ERROR line stays something an operator has to look at.
A request the client left is not a failure either: when the error wraps `context.Canceled` and the request's own context is cancelled (`auth.ClientGone`), `writeStorageError`, the auth service's internal error, its session lookup and touch, and its bot check write nothing to the log and answer 499 `client_closed_request`, which only the proxy's access log sees.
A `context.Canceled` from a request that is still open is still logged, so a cancellation the server caused stays visible.
`push.Sender.Send` unwraps a `*url.Error` before returning, so the error no longer carries the endpoint.
The reminder scheduler logs user IDs, status codes, a timeout flag and, for a tick that overran, its user count and seconds, never endpoints or send errors, which can contain them.
`newServer` sets `ErrorLog` to the JSON logger at error level, so a handler panic and its stack become one `"level":"ERROR"` line that the alert sees.

## Consequences

Diagnosing a storage error takes the code, the constraint and a reproduction, not the log.
A new log call follows the same rule, and a new user-facing refusal does not log at error level.

## Code

- `apps/api/internal/httpapi/handler.go`: `writeStorageError`
- `apps/api/internal/auth/auth.go`: `ClientGone`, `Service.Middleware`, `Service.session`
- `apps/api/internal/auth/routes.go`: `Service.internalError`, `Service.botCheckPassed`
- `apps/api/internal/push/push.go`: `Sender.Send`
- `apps/api/internal/push/scheduler.go`: `Scheduler`
- `apps/api/cmd/api/main.go`: `newServer`
- `apps/api/cmd/api/main_test.go`: `TestServerLogsPanicsAsJSONError`
