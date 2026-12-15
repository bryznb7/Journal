# 0040. Account page forms use plain fetch and forget what was typed when they close

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

In the account panes of Settings (once the Account page) a wrong current password answers HTTP 401.
The shell's API client (`createApiClient`) treats every 401 as a lost session and sends the user to sign-in.
The page's forms take the current password, and typed secrets should not outlive the form they were typed into.

## Decision

The account panes' own requests (`change` in `account-page.tsx`, `post` in `two-factor-card.tsx`) use plain `fetch` and show the server's error message, so a wrong password is just an error on the form.
The display name has no form: it saves through `change` when the field loses focus or on Enter (`saveName`).
In the Profile pane only one of the email change and account deletion forms is open at a time, and opening or closing either forgets everything typed into both, passwords included (`toggle` in `ProfilePane`).
The Security pane's password form forgets both passwords whenever it opens or closes (`toggle` in `PasswordBlock`).
The two-factor card forgets the password and code whenever it leaves a step (`go`).

## Consequences

These requests do not go through the API client, so they carry neither its headers nor its account check; the account routes are exempt from the web contract check.
A form that reopens always starts empty.

## Code

- `apps/web/features/account/account-page.tsx`: `change`, `ProfilePane` (`toggle`, `saveName`), `PasswordBlock` (`toggle`)
- `apps/web/features/account/two-factor-card.tsx`: `post`, `TwoFactorCard` (`go`)
