# 0040. Account page forms use plain fetch and forget what was typed when they close

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

On the Account page a wrong current password answers HTTP 401.
The shell's API client (`createApiClient`) treats every 401 as a lost session and sends the user to sign-in.
The page's forms take the current password, and typed secrets should not outlive the form they were typed into.

## Decision

The Account page's own requests (`change` in `account-page.tsx`, `post` in `two-factor-card.tsx`) use plain `fetch` and show the server's error message, so a wrong password is just an error on the form.
Only one row's form is open at a time, and closing a row forgets everything typed into it, passwords included (`toggle`).
The two-factor card forgets the password and code whenever it leaves a step (`go`).

## Consequences

These requests do not go through the API client, so they carry neither its headers nor its account check; the account routes are exempt from the web contract check.
A form that reopens always starts empty.

## Code

- `apps/web/features/account/account-page.tsx`: `change`, `AccountPage` (`toggle`)
- `apps/web/features/account/two-factor-card.tsx`: `post`, `TwoFactorCard` (`go`)
