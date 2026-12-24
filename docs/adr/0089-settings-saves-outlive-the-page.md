# 0089. Settings saves outlive the page

Status: Accepted.
Recorded: 2026-12-23, issue #127; amended 2026-12-24 for a queued choice and a stale read after the reload (issue #128).
Related: [0062](0062-thought-delete-undo-and-flush.md).

## Context

Choosing Light, Dark or System applies the choice at once (`createSettingsSaver`'s `apply`, which also writes `localStorage["daybook:theme"]`) and then sends `PUT /api/settings`.
A reload or a closed tab before that request finished aborted it, so the server kept the old appearance.
After the reload the shell read `GET /api/settings`, applied the old appearance and wrote it back to `localStorage`, so the choice was lost.
The e2e test "shell, search, account, and mobile navigation" reloaded right after choosing Light and failed whenever the reload won.

## Decision

Every settings save sends `PUT /api/settings` with `fetch` `keepalive: true`, as the thought delete does (ADR 0062), so the request outlives the page that sends it.
That covers the account menu's `chooseTheme` and the `settingsWriter` save, which every Settings pane change goes through (`change` in `features/settings/settings-page.tsx`: Appearance, and the birth date in Life in weeks).
The e2e tests that reload after a settings change wait for the `PUT` to answer first, except the two that test leaving early.

`createSettingsSaver` sends one save at a time, so a choice made while another is saving waits in a queue.
When the page is left or its tab is hidden, `flush` sends the newest queued settings at once, without waiting for the save in flight.
The queue itself is left alone: a tab that comes back waits for that copy, then sends the queued choice in its turn, so the last choice is also the last save.

While an appearance choice is not confirmed, `localStorage["daybook:theme"]` also carries `saving: {userId, at}`.
When the next page reads an appearance from the server that differs from a choice marked by the same user within the last minute (`THEME_SAVE_WAIT_MS`), `accept` keeps the choice and saves it again.
That save leaves the birth date out, because the birth date the page just read can be as stale as the appearance.
The mark goes when the save is answered, and at sign-out and account deletion with the offline user ID (`forgetOfflineUser`).

## Consequences

A choice made just before a reload or a closed tab is stored, also when it was still queued, and the next page shows it.
The copy sent on leaving and the save in flight can reach the server in either order; when the older one lands last, the next page within a minute repairs the appearance.
The birth date has no such mark, because it is not kept on the device: the next page can show the old one until it is loaded again, and an older save that lands last wins.
A choice made on another device within that minute can be replaced by the marked one.
A choice still queued at the moment of signing out is not sent first, so it can be lost.
A keepalive request body is capped at 64 KiB per page, far above a settings body.
The e2e test "a theme picked just before a reload is still stored" holds the `PUT` for 400 ms, reloads, and expects the page to keep the new appearance and the server to answer with it.
`apps/web/test/settings-leave.test.ts` runs two page lives against one slow server, with saves landing in either order.

## Code

- `apps/web/components/app-shell.tsx`: `AppShell` (`settingsWriter`, `chooseTheme`)
- `apps/web/lib/settings.ts`: `createSettingsSaver` (`flush`, `accept`)
- `apps/web/lib/theme.ts`: `rememberTheme`, `themeStillSaving`, `forgetThemeSaver`
- `apps/web/lib/drafts.ts`: `forgetOfflineUser`
- `apps/web/features/settings/settings-page.tsx`: `change`
- `apps/web/e2e/daybook.spec.ts`: "a theme picked just before a reload is still stored", "a second theme picked before the first is saved survives a reload", "shell, search, account, and mobile navigation"
