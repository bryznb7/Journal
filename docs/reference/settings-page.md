# Settings page

Use this page to look up how the Settings page is laid out, when a setting saves, and how the daily reminder pane works.
The settings of a server are in [Settings](settings.md).

## Layout

- Settings (`/settings`, h1 "Settings") is one `SettingsFrame` (`features/settings/settings-frame.tsx`, with `settings-model.ts`): a list on a flat panel (navigation "Settings categories") with the profile row, "Writing space" (Appearance, Daily reminder, Life in weeks, Backup and restore, Import, Download as text, Print or save as PDF) and "Account" (Security, Signed-in devices), and one pane at a time chosen by the URL hash (`#appearance`, `#reminder`, `#life`, `#backup`, `#import`, `#markdown`, `#print`, `#profile`, `#security` and `#devices`, `categoryFromHash`); `settings-page.tsx` renders the writing panes and `AccountPanes` (`features/account/account-page.tsx`) the account panes, and Sign out lives in the account menu only.
- `/account` and `/account/manage/…` answer a 307 redirect to `/settings` from `redirects` in `next.config.ts`, before any page renders, so the browser keeps a fragment such as `#security`; the legacy hash `#/account` maps to `/settings` (`lib/hash-redirect.ts`).
- From 768px the list sits beside the pane and an absent hash shows Appearance; below 768px the list shows alone and a category opens as its own screen with a back link "Settings".
- `SettingsFrame` loads `GET /api/account/two-factor`, `GET /api/account/sessions` and `GET /api/reminder` for the row values (the theme, the reminder time or Off, "Two-factor on" or off, the device count) and gives the panes that data through `useSettingsSummary`.

## Saving

- Every setting saves when it changes (the theme on choice, the birth date once its Day, Month and Year fields form a real date not after today, the display name on blur or Enter), except an email change, a password change, a restore and an import, which keep their own buttons.
- The Life in weeks pane keeps the birth date setting and links "Open Life in weeks" to `/life`.

## Daily reminder

- The "Daily reminder" pane (`#reminder`, `features/settings/reminder-card.tsx`, helpers in `lib/push.ts`) saves on change: the "Remind me to write" switch turns the reminder on or off, and the "Reminder time" field (hint "Like 9:30 pm or 21:30.") takes 24-hour or 12-hour text ("21:30", "2130", "9:30 pm", "9.30pm", "9 pm"; `parseTime` in `settings-model.ts`, which stores 24-hour "HH:MM"), shows it back the way it was typed (`showTime`) and saves on blur or Enter when reminders are on.
- "Send a test" shows the service worker's reminder notification on this device only; there is no server test route.
- After a successful sign-out the browser's push subscription is unsubscribed (waiting at most 2 s); a failed sign-out leaves reminders untouched, and the server row stays until the scheduler gets 404 or 410 for that endpoint and removes it.
