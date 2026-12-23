# 0088. A lost session sends the browser to sign-in once

Status: Accepted.
Recorded: 2026-12-23, issue #126.
Related: [0033](0033-full-page-load-at-account-boundaries.md), [0059](0059-database-errors-keep-sessions.md), [0073](0073-instant-shell-and-settled-regions.md).

## Context

`AppShell` checks the session with `GET /api/auth/me` when it mounts.
A 401 calls `signedOutElsewhere`, which forgets the device key and calls `redirectToSignIn`.
The check then marked the shell loaded, and the effect that sends a loaded, signed-out shell to sign-in called `redirectToSignIn` a second time.
Both calls start a full page load of the same `/sign-in?redirect_url=…`, and the second aborts the first while it is still loading.
A visitor still ends up on sign-in, but the aborted load made the stale-cookie e2e test fail at random (`net::ERR_ABORTED`), and any slow network paid for two page requests.

## Decision

A 401 from the session check marks the shell as leaving, and the check does not mark it loaded.
The 401 branch's `signedOutElsewhere` is then the only call to `redirectToSignIn`, so one navigation starts.
The redirect effect still handles a shell that loaded without an account by another route.

## Consequences

After a 401 the shell keeps its loading state until the browser leaves, so it renders nothing that depends on `isLoaded`.
The e2e test "stale cookie on / lands on sign-in without a loop" holds the `/sign-in` document for 400 ms and counts the navigations to it, so a second redirect shows up on every run, not only when timing allows.

## Code

- `apps/web/components/app-shell.tsx`: `AppShell` (the session check effect and its `leaving` flag), `signedOutElsewhere`, `redirectToSignIn`
- `apps/web/e2e/public-pages.spec.ts`: "stale cookie on / lands on sign-in without a loop"
