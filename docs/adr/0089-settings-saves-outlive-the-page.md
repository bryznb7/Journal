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
When the next page reads an appearance from the server that differs from a choice the same user made within the last minute (`THEME_SAVE_WAIT_MS`), `accept` keeps the choice and saves it again.
The page that made the choice drops the mark when its save is answered.
A page being left sees its unanswered save fail although the request goes on: Chromium fires `pagehide`, rejects the `fetch`, and still runs promise callbacks, but no timers.
So a failed save rolls back, and drops the mark, only after a timer has run (`stillOpen`), which happens only on a page that stays open.
A page that found a mark keeps it with its first time, even when its read matched or its own save was answered, because a save from the page before can still land; the mark then stops counting after the minute.
A mark nobody dropped stays in the key, unused, until the next appearance is written there, and sign-out and account deletion remove it with the offline user ID (`forgetOfflineUser`).

A save carries the birth date only while the page has a birth date change of its own to save (`birthDateChanged`), and the API leaves an omitted one as it is.
The birth date a page has just read can be older than one the page before is still saving, and sending it back would erase that one.

## Consequences

A choice made just before a reload or a closed tab is stored, also when it was still queued, and the next page shows it.
The copy sent on leaving and the save in flight can reach the server in either order; when the older one lands last, the next page loaded within a minute of the choice repairs the appearance, and without one the older appearance stays.
The birth date has no such mark, because it is not kept on the device: the next page can show the old one until it is loaded again, and of two birth dates saved at once the one that lands last wins.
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
