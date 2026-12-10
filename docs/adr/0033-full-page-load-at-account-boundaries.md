# 0033. Account boundaries use a full page load, never client navigation

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

The signed-in shell (`AppShell`) keeps the account, its settings, the API client, the unsaved-writing list and each page's state in memory.
A client-side navigation keeps all of that, so after the session ends or changes, the next page could show or act on the previous account's state.

## Decision

Whenever the session ends or a new one starts, the browser leaves with `fullPageLoad(path)`, which calls `location.assign` with a same-origin path, a full page load that drops all client state:
after sign-out (`signOutNow`, once the server confirmed it), after a password change (which ended this session), after account deletion (the account is gone), and after verifying a sign-up link (the shell must start with the new session).
Sign-in also leaves with `location.assign(returnTo())`.
When another account signs in under an open shell, for example in another tab, the shell sees its remembered user differ from the current one and reloads the page rather than mix two accounts.

## Consequences

Next's `@next/next/no-location-assign-relative-destination` rule flags a relative path passed straight to `location.assign`, so a new boundary calls `fullPageLoad`, whose name states the intent, instead of suppressing the rule.
Replacing any of them with `router.push` would keep the previous account's state in memory.
A new flow that ends or starts a session must leave the same way.

## Code

- `apps/web/lib/full-page-load.ts`: `fullPageLoad`
- `apps/web/components/app-shell.tsx`: `AppShell` (`signOutNow`, `invalidated`)
- `apps/web/features/account/account-page.tsx`: `PasswordBlock` and `ProfilePane` (password change and account deletion, in the account panes of Settings)
- `apps/web/features/account/auth-forms.tsx`: `VerifyEmailForm` (`verify`), `SignInForm` (`submit`)
- `apps/web/lib/api.ts`: `createShellIdentity`
