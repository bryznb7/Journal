# Sign-in and sessions

Use this page to look up how a password sign-in is checked, what a session holds, and what ends one.
For the reasons, read [Why sign-in works this way](../explanation/sign-in-and-journal-keys.md).
Each route's parameters, body and answers are in the [HTTP API reference](openapi.yaml).

## The auth secret

- Passwords never reach the server: the browser derives an auth secret from the password and the normalized email (`deriveSecrets` in `apps/web/lib/crypto.ts`: PBKDF2-SHA-256 with 600,000 iterations over the salt `SHA-256("dearo-kdf-v1:" + email)`, then HKDF `dearo-auth-v1`) and sends its 32 bytes as 43 base64url characters in every password field, the account routes' `password` and `currentPassword` included (ADR 0076).
- The server accepts only that form (`validSecret` in `internal/auth/password.go`, through `envelope.ValidAuthSecret`) and hashes it with Argon2id (64 MiB, three iterations, one lane, random salt); the 12-character minimum is checked only by the browser's password fields (`minLength`).
- At most two hashes or checks run at once across the server (`maxConcurrentHashes` in `internal/auth/hash_queue.go`), and only one on a server with one or two processors (`hashPlaces`), on every route that takes a password.
  The others wait, and each place that frees goes to the next client address or signed-in account in turn; after `hashWait` (45 s) a request answers 503 `busy` ("Nowment is busy. Try again in a moment.") with nothing changed (ADR 0109).
- The email is the salt, so a new address gives a new auth secret, which an email change carries (see [Journal keys and password resets](journal-keys-and-password-resets.md)).
- Migration `000019` adds `users.auth_version`: 0 while the stored hash is of the raw password, as for every account from before it, and 1 once it is of the auth secret, the column's default for new accounts.
- A password sign-in or verification of a version 0 account answers 409 `password_upgrade` ("Nowment needs your password once more to protect your journal.") unless it carries both the raw `password` and the `authSecret`; `sendPassword` in `apps/web/lib/journal-keys.ts` then sends the request again with both, and `checkLogin` verifies the raw password and hands `startSession` a hash of the auth secret, which replaces the stored hash and sets version 1 in the same transaction as the session, only while the hash is still the one checked.
- A version 1 account that sends `authSecret`, or a `password` that is not an auth secret, gets the usual 401 after a dummy Argon2 check.

## What sign-in answers

- A passkey sign-in of a version 0 account answers 409 `password_upgrade` after the assertion and verified-email checks, so the person signs in once with the password.
- A successful password sign-in or verification answers 200 `{id, email, name, encryption, keys}`: `encryption` is the account's `encryption_state` (`none`, `migrating` or `on`) and `keys` the two wrapped journal keys `{password, recovery}`, or null before setup; a passkey sign-in answers `keys` null, and `GET /api/auth/me` and `PUT /api/account/name` answer the account with `encryption`.

## Sessions

- Sessions use 32 random bytes in an HttpOnly, SameSite=Lax cookie named `nowment_session`; only SHA-256 token digests are stored in PostgreSQL.
- A request that carries only the old `daybook_session` cookie gets `nowment_session` with the same token and attributes and the end the session already had (`ReissueCookie` in `internal/auth/auth.go`), and the old cookie is cleared; the session row does not change.
  An old cookie with no live session, or one sent beside the new cookie, is only cleared, and while the database cannot answer it is left alone (`apps/api/internal/oldnames/`, ADR 0098).
- The web server treats either cookie as the signed-in hint (`hasSessionCookie` in `apps/web/lib/session-cookie.ts`), because the first page after the update loads before any API call.
- Each session row also has an identity `id` (the only handle the browser sees), `created_at`, `last_seen_at` and `device_label` (migration `000012`).
- `device_label` is a coarse "`<browser>` on `<system>`" label from `deviceLabel` in `internal/auth/device.go`, computed from the `User-Agent` when the session starts; the raw header is never stored, and sessions from before `000012` have an empty label, shown as "Unknown device".
- The session lookup moves `last_seen_at` forward when it is at least an hour old (`sessionTouchInterval`), so a busy session writes its row at most once an hour.
- `Middleware` looks the session up once and stores the account and the session's token digest in the request context next to the user ID, so the handlers behind it never look it up again.
- The lookup finds only a session of a verified account with `auth_version` 1, and carries the account's `encryption_state` for the write gate (see [Encryption and envelopes](encryption-and-envelopes.md)).
  It answers 401 `UNAUTHENTICATED` only when there is no live session; when the lookup itself fails it logs `session lookup` and answers 503 `session_unavailable` ("We couldn't check your sign-in right now. Try again in a minute."), because the web app treats 401 as a lost session.
- Sign-out deletes the session row by the cookie's digest and clears the cookie under both names (204); when the delete fails it answers 500 `storage_error` and keeps the cookie.
- Cookies are Secure for HTTPS origins.
- Sessions expire after 30 days.

## Origin

- API mutations require the configured exact `Origin`, including registration and account operations.
- `NOWMENT_ORIGIN` is kept in the browser's form (lowercase host, default port removed); an empty, zero-padded or out-of-range port fails startup, because no browser would ever send that origin.

## Signed-in devices

- `GET /api/account/sessions` answers `{sessions: [{id, label, createdAt, lastSeenAt, current}]}` for the user's live sessions, this device first, then by `lastSeenAt` newest first.
- `DELETE /api/account/sessions/{id}` ends one of the user's live sessions (204, clearing the cookie when it is the current one); any other id, including another user's, answers 404 `not_found`.
- `POST /api/account/sessions/revoke-others` ends every other session of the user and answers 200 `{revoked: n}`.
  Neither write asks for the password, and neither touches push subscriptions, which are not tied to a session.

## What ends a session

- Password changes and resets revoke all sessions and remove every passkey and pending passkey ceremony (`removePasskeys`).
- A sign-in or verification stores its session only while the account still has the email, password hash, two-factor secret and `encryption_state` it checked and `auth_version` 1 (`startSession`, whose `INSERT ... SELECT` locks the user row `FOR SHARE`, so it waits for an uncommitted credential change and then rechecks), so a sign-in racing a reset, password change, email change, key setup or the turning on of two-factor sign-in gets 401 instead of a session that outlives it, skips the second factor or answers stale keys.
- Email changes require the current password, send a confirmation to the new address, and revoke sessions when confirmed; the confirmation also sets the new auth secret's hash and wrapped key (see [Journal keys and password resets](journal-keys-and-password-resets.md)).
- Password change, reset and email-change confirmation also delete all of the user's push subscriptions and pending reset and email-change tokens in the same transaction.
- Turning on two-factor sign-in signs out every other session in the same transaction.
