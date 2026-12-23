# 0012. The signed-in devices list shows coarse labels and hourly last-seen times

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

The signed-in devices list lets a person recognise their own devices and sign out the ones they do not recognise.
A raw `User-Agent` header carries browser and system versions and other detail that helps fingerprint a person, and storing it would keep that detail for as long as the session lives.
Showing when each device was last used invites writing `last_seen_at` on every authenticated request, which turns every read into a database write.
The browser needs a handle for each session to sign it out, and the session's token hash is the credential lookup key.

## Decision

`deviceLabel` reduces the `User-Agent` to a coarse "`<browser>` on `<system>`" label, naming only a fixed set of browser and system families, so the stored `device_label` never carries versions or other detail from the header; the raw header is never stored.
An iPhone or iPad `User-Agent` with `AppleWebKit` but no `Safari` token is labelled Safari, because a Home Screen web app on iOS sends no Safari token.
`DeviceSession` exposes a session's identity `id`, label, `createdAt`, `lastSeenAt` and whether it is the current device; the token hash never leaves the server.
`Service.session` moves `last_seen_at` forward only when it is at least `sessionTouchInterval` (one hour) old, and the update repeats that condition in its `WHERE`, so concurrent requests write the row at most once and a busy session writes it at most once an hour.
`Service.revokeOtherSessions` deletes and counts only unexpired sessions; expired rows are left to the hourly purge, so the `revoked` count is the number of devices that were still signed in.

## Consequences

`lastSeenAt` is accurate to about an hour, and `lastActiveText` in `apps/web/lib/sessions.ts` relies on that: anything under an hour reads as "Active in the last hour".
A device last active a week or more ago, and every sign-in time, is shown as a day and month through `dayMonth` in `apps/web/lib/dates.ts` ("Active 2 November", "Signed in 2 November"), with the year added only when it is not the current year.
A shorter `sessionTouchInterval` means more session writes, and a longer one makes that web text wrong.
A new browser or system family shows as "Browser" or without a system until `deviceLabel` names it, and labels must stay within the 64-character column.
Sessions from before migration `000012` have an empty label, shown as "Unknown device".

## Code

- `apps/api/internal/auth/device.go`: `deviceLabel`
- `apps/api/internal/auth/sessions.go`: `DeviceSession`, `Service.listSessions`, `Service.revokeSession`, `Service.revokeOtherSessions`
- `apps/api/internal/auth/auth.go`: `Service.session`, `sessionTouchInterval`
- `apps/web/lib/sessions.ts`: `lastActiveText`, `signedInText`
- `apps/api/internal/auth/device_test.go`: `TestDeviceLabel`
- `apps/api/internal/auth/sessions_test.go`: `TestSignedInDevices`, `TestSessionLastSeenIsWrittenAtMostHourly`
