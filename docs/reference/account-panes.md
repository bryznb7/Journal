# Account panes

Use this page to look up how the Security and Signed-in devices panes behave.

## Where they live

- Account and auth forms live in `apps/web/features/account/`.

## Signed-in devices

- The Signed-in devices pane (`features/account/sessions-card.tsx`, helpers in `lib/sessions.ts`) lists the sessions that `SettingsFrame` loaded and reads them through `useSettingsSummary`; older activity and sign-in times read as a day and month through `dayMonth` ("2 November", the year only when it is not this year), this device's row signs out through the shell's `signOut`, so the unsaved-drafts check still runs, and "Sign out of all other devices" asks in a neutral `ConfirmDialog` first.

## Security

- The Security pane holds the two-factor card (`features/account/two-factor-card.tsx`, helpers in `lib/two-factor.ts`), whose status `SettingsFrame` loads; it posts with plain `fetch` like the rest of the account panes, shows the setup QR code as an inline SVG path built by `lib/qr.ts` with `qrcode-generator` (kept out of `lib/two-factor.ts`, so the sign-in page does not load it; `.qr` in `features/account/account.module.css`), and shows new recovery codes once with Copy and Download (`nowment-recovery-codes.txt`); the Passkeys block follows it, then the password block (Change password) and the Recovery key block (Make a new key).

## Passkeys

- The Passkeys block (`features/account/passkeys-card.tsx`, its own `passkeys-card.module.css`, helpers in `lib/passkeys.ts`) loads `GET /api/account/passkeys` itself through the API client and sends its changes with plain `fetch`; it is not drawn when the page's host is an IP address (`passkeySupport` answers `off`), and in a browser without WebAuthn or outside a secure context it lists, renames and removes but cannot add.
  It lists each passkey with its name, "Synced" when backed up, and "Added `<day month>` · Last used `<day month>`" or "Not used yet" (`passkeyDates`, through `dayMonth`), with a "`<n>` of 10" badge.
- "Add a passkey" is a secondary button, so the pane keeps one primary action; it opens a "Current password" form (focused), Continue runs `addPasskey` (begin, `navigator.credentials.create`, finish), and on success the list gains the passkey, "Passkey added. You can rename it here." is announced and focus moves to its Rename button.
- A wrong password keeps the form open, empties the field and focuses it; a cancelled browser dialog closes the form with "No passkey was added."; at 10 passkeys the button gives way to "You have 10 passkeys, the most Nowment keeps. Remove one to add another."
- Rename swaps the row for a "Name for this passkey" field (focused, at most 64 characters, Escape cancels) and returns focus to Rename; Remove asks in a red `ConfirmDialog` with a "Current password" field, and after removal focus moves to the Passkeys heading.
