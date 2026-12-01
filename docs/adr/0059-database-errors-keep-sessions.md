# 0059. A database error never ends a session in the browser

Status: Accepted.
Recorded: 2026-12-02, from code comments.
Related: [0003](0003-session-start-rechecks-credentials.md), [0011](0011-purge-unverified-and-expired.md).

## Context

The web app treats any 401 as a lost session and signs the user out (`onUnauthenticated` in `apps/web/lib/api.ts`, `redirectToSignIn` in `apps/web/components/app-shell.tsx`), which drops them to the sign-in page mid-entry.
A database outage has not ended anyone's session, so answering it with 401 would sign every open tab out at once.
Sign-out has the opposite risk: clearing the cookie when the session row could not be deleted would tell the user they are signed out while the session stays live on the server for up to 30 days.

## Decision

`Service.Middleware` answers 401 `UNAUTHENTICATED` only when the session lookup finds no live row (`pgx.ErrNoRows`), and answers any other lookup error with 503 `session_unavailable` after logging `session lookup`.
`Service.signOut` clears the cookie only after `DELETE FROM sessions` succeeds; when the delete fails it answers 500 and keeps the cookie, so the user sees the failure and can retry.

## Consequences

A new route behind `Middleware`, or a new place that reads the session, must not turn a database error into 401.
A new sign-out path deletes the row before it clears the cookie.
`TestSessionLookupFailureIsNotUnauthenticated` and `TestSignOutReportsDeleteFailure` run against `brokenDatabaseService`, whose every query fails.

## Code

- `apps/api/internal/auth/auth.go`: `Service.Middleware`
- `apps/api/internal/auth/routes.go`: `Service.signOut`
- `apps/api/internal/auth/auth_test.go`: `brokenDatabaseService`, `TestSessionLookupFailureIsNotUnauthenticated`, `TestSignOutReportsDeleteFailure`
