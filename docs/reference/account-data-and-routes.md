# Account data and routes

Use this page to look up where account data is stored, which routes the accounts area answers, and the limits on their bodies.
The routes live in `apps/api/internal/auth/`.

## Stored data

- Account data lives in PostgreSQL `users`, `sessions`, and `account_tokens` tables, with passkeys in `passkeys` and `passkey_ceremonies` (see [Passkeys](passkeys.md)) and the wrapped journal keys on `users` (see [Journal keys and password resets](journal-keys-and-password-resets.md)).
- Migration `000006_create_local_accounts` added the account columns and these tables, and migration `000007` dropped the old Clerk ID column from `users`.
- `000006`'s down raises an exception before any drop when a row has a null `clerk_user_id` (a local account), so a rollback past it is refused with nothing dropped, and otherwise restores `NOT NULL`.
- Accounts are local only and use email, display name, Argon2id hash of the auth secret, and email verification state.
- Registration also creates an `app_settings` row and no thought types: the browser seals the default types Gratitude, Idea and Question and sends them when it sets up the journal keys (`POST /api/encryption/setup`, which replaces the account's types), and a restore replaces them with the backup's.

## Routes

- Public account endpoints are `POST /api/auth/register`, `/verify`, `/resend-verification`, `/sign-in`, `/forgot-password`, `/reset-password` and `/reset-password/key`.
- `POST /api/auth/sign-out` and `GET /api/auth/me` require a session.
- Authenticated account endpoints are `PUT /api/account/name`, `/password`, `/email`, `PUT /api/encryption/recovery` (registered by `internal/auth`, in `keys.go`), and `DELETE /api/account`.
- The signed-in devices endpoints are `GET /api/account/sessions`, `DELETE /api/account/sessions/{id}` and `POST /api/account/sessions/revoke-others` (`internal/auth/sessions.go`).
  The two-factor endpoints are `GET /api/account/two-factor` and `POST /api/account/two-factor/setup`, `/enable`, `/disable` and `/recovery-codes` (`internal/auth/twofactor.go`).
- The passkey endpoints are the public `POST /api/auth/passkey/begin` and `/finish`, and, behind a session, `GET /api/account/passkeys`, `POST /api/account/passkeys/begin` and `/finish`, and `PUT` and `DELETE /api/account/passkeys/{id}` (`internal/auth/passkeys.go`).

## Limits and account deletion

- Auth and account JSON bodies are limited to 8 KiB, which fits the longest legal register body with a 2048-character token; the two passkey finish routes take 16 KiB, because a credential id can be 1023 bytes and appears base64url-encoded up to four times in a registration response.
- Account deletion requires the current password and cascades to content, including subscriptions, journal versions, `media` rows, passkeys and passkey ceremonies; the hourly media sweep removes the account's photo and audio files and then its folder.
- Each user has a 5-device cap.
