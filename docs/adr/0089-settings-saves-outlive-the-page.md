# 0089. Settings saves outlive the page

Status: Accepted.
Recorded: 2026-12-23, issue #127.

## Context

Choosing Light, Dark or System applies the choice at once (`createSettingsSaver`'s `apply`, which also writes `localStorage["daybook:theme"]`) and then sends `PUT /api/settings`.
A reload or a closed tab before that request finishes aborted it, so the server kept the old appearance.
After the reload the shell read `GET /api/settings`, applied the old appearance and wrote it back to `localStorage`, so the choice was lost.
The e2e test "shell, search, account, and mobile navigation" reloaded right after choosing Light and failed whenever the reload won.

## Decision

Both settings saves, the account menu's `chooseTheme` and the `settingsWriter` save used by Settings' Appearance pane, send `PUT /api/settings` with `fetch` `keepalive: true`, as the thought delete does (ADR 0062), so the request outlives the page that sends it.
E2E tests that reload after a settings change wait for the `PUT` to answer first.

## Consequences

A choice made just before a reload or a closed tab is stored.
When the save is slower than the reload itself, the first page after the reload can read the old appearance before the save lands and show it until the next load; the stored choice is right.
A keepalive request body is capped at 64 KiB per page, far above a settings body.
The e2e test "a theme picked just before a reload is still stored" holds the `PUT` for 400 ms, reloads, and expects the server to answer with the new appearance.

## Code

- `apps/web/components/app-shell.tsx`: `AppShell` (`settingsWriter`, `chooseTheme`)
- `apps/web/lib/settings.ts`: `createSettingsSaver`
- `apps/web/e2e/daybook.spec.ts`: "a theme picked just before a reload is still stored", "shell, search, account, and mobile navigation"
