# Signed-in Devices Design

## Goal and boundary

**Problem:** a Dearo session lasts 30 days, and today the only way to end one on a lost or shared device is to change the password, which also signs out every other device and deletes every reminder subscription.

**For:** a signed-in user who wants to see where their account is signed in and end one session, or every session but this one.

**In scope:**
- A list of the account's live sessions on the Account page: a coarse device label, when it started, when it was last used, and which one is this device.
- Sign out one listed device.
- Sign out every other device in one action.

**Out of scope:** location or IP address per session (not stored), notifications on a new sign-in, ending reminder subscriptions per device (they are not tied to a session).

## Data

Migration `000012_add_session_details` adds to `sessions`:
- `id bigint GENERATED ALWAYS AS IDENTITY`, unique: the handle the browser uses. The token hash never leaves the server.
- `created_at timestamptz NOT NULL`: existing rows are backfilled as `expires_at - 30 days`, the time they were made.
- `last_seen_at timestamptz NOT NULL`: backfilled from `created_at`; a request moves it forward when it is more than an hour old, so a busy session writes at most once an hour.
- `device_label text NOT NULL DEFAULT ''`: a label such as "Firefox on Windows", derived from the `User-Agent` when the session starts. The raw header is never stored. Existing rows get an empty label and show as "Unknown device".

The down migration drops the four columns; nothing else reads them.

## API

All three routes sit behind `auth.Service.Middleware` with the other account routes, so they need the session cookie and, for writes, the exact `Origin`.
- `GET /api/account/sessions` returns `{sessions: [{id, label, createdAt, lastSeenAt, current}]}`, this device first, then by `lastSeenAt` newest first. Only live sessions (`expires_at` in the future) are listed.
- `DELETE /api/account/sessions/{id}` deletes that session of this user and answers 204; an id that is not one of this user's live sessions answers 404 `not_found`. Deleting the current session also clears the cookie.
- `POST /api/account/sessions/revoke-others` deletes every other session of this user and answers 200 `{revoked: n}`.

Neither write asks for the password: the person holding a session can already sign it out, and anyone who took over a session can be removed by changing the password, which ends every session as before.

## Web

The Account page gets a "Signed-in devices" card between the sign-in details and the delete card. Each row shows the label, "This device" or "Last active …", and "Signed in …". This device's row offers the shell's Sign out (which keeps the existing draft check); other rows offer "Sign out". When other sessions exist, a "Sign out of all other devices" button follows the list, behind a confirm.

## Privacy text

The privacy page's sessions line also states that each session keeps when it started and was last used and a browser-and-system label, shown on the Account page, and that the raw browser string is not stored.

## Acceptance

1. A signed-in user sees every live session of their account and no session of another account.
2. Deleting another device's session makes that device's next request answer 401.
3. "Sign out of all other devices" leaves only the current session.
4. Deleting another user's session id answers 404 and deletes nothing.
5. A session's `last_seen_at` is written at most once an hour.
6. `bash scripts/ci.sh` passes.

## Decisions (Claude's call, owner can override)

- No password prompt for signing devices out.
- The label is coarse (browser and system families only) and computed server-side, so no new personal data beyond it is kept.
- The one-hour `last_seen_at` granularity.
