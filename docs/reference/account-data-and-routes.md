# Account data and routes

Use this page to look up where account data is stored, where the account routes are registered, and the limits on their bodies.
The routes live in `apps/api/internal/auth/`.

## Stored data

- Account data lives in PostgreSQL `users`, `sessions`, and `account_tokens` tables, with passkeys in `passkeys` and `passkey_ceremonies` (see [Passkeys](passkeys.md)) and the wrapped journal keys on `users` (see [Journal keys and password resets](journal-keys-and-password-resets.md)).
- Migration `000006_create_local_accounts` added the account columns and these tables, and migration `000007` dropped the old Clerk ID column from `users`.
- `000006`'s down raises an exception before any drop when a row has a null `clerk_user_id` (a local account), so a rollback past it is refused with nothing dropped, and otherwise restores `NOT NULL`.
- Accounts are local only and use email, display name, Argon2id hash of the auth secret, and email verification state.
- Registration also creates an `app_settings` row and no thought types: the browser seals the default types Gratitude, Idea and Question and sends them when it sets up the journal keys (`POST /api/encryption/setup`, which replaces the account's types), and a restore replaces them with the backup's.

## Routes

- Every account route, with its body, its answers and whether it needs a session, is in the [HTTP API reference](openapi.yaml), under the tags `auth` and `account`.
- `Service.Register` in `apps/api/internal/auth/routes.go` registers them all, `PUT /api/encryption/recovery` included; a route wrapped in `public` needs no session, and one wrapped in `Middleware` does.
- The handlers of the signed-in devices are in `apps/api/internal/auth/sessions.go`, of two-factor sign-in in `apps/api/internal/auth/twofactor.go`, of passkeys in `apps/api/internal/auth/passkeys.go`, and of the recovery key in `apps/api/internal/auth/keys.go`.

## Limits and account deletion

- Auth and account JSON bodies are limited to 8 KiB, which fits the longest legal register body with a 2048-character token; the two passkey finish routes take 16 KiB, because a credential id can be 1023 bytes and appears base64url-encoded up to four times in a registration response.
- Account deletion requires the current password and cascades to content, including subscriptions, journal versions, `media` rows, passkeys and passkey ceremonies; the hourly media sweep removes the account's photo and audio files and then its folder.
- Each user has a 5-device cap.
