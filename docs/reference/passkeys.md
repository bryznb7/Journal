# Passkeys

Use this page to look up how passkeys are stored, added, used and removed.
The decision is [ADR 0071](../adr/0071-passkeys.md); for the reasons in short, read [Why sign-in works this way](../explanation/sign-in-and-journal-keys.md).
Each route's parameters, body and answers are in the [HTTP API reference](openapi.yaml).

## Origin and storage

- Passkeys are WebAuthn discoverable credentials, verified by `github.com/go-webauthn/webauthn` in `internal/auth/passkeys.go` (ADR 0071).
- The relying party ID is the host of `DAYBOOK_ORIGIN`, and the only accepted origin is `DAYBOOK_ORIGIN` exactly, so a passkey made for one host never signs in on another.
- WebAuthn refuses an IP address as a relying party ID, so when `DAYBOOK_ORIGIN`'s host is an IP address (the local default `http://127.0.0.1:4318`) passkeys are off: the api logs `passkeys off` at Info on start, the four ceremony routes answer 404 `passkeys_unavailable`, and the web shows no passkey control; `http://localhost:4318` and any domain name work.
- Migration `000018` adds `users.passkey_handle` (32 random bytes made on the first registration: the WebAuthn user handle, never the account id or the email, kept when the last passkey goes), the `passkeys` table (credential id, COSE public key, signature counter, AAGUID, transports, backup-eligible and backed-up flags, a name of 1 to 64 characters, `created_at`, `last_used_at`) and `passkey_ceremonies` (the SHA-256 of a random ceremony id, the purpose, the user for a registration, the library's session data as JSON, `expires_at` five minutes on), both cascading on account deletion.

## Account routes

- `GET /api/account/passkeys` answers `{passkeys: [{id, name, createdAt, lastUsedAt, synced}]}`, oldest first, with `lastUsedAt` null until the first sign-in.
- `POST /api/account/passkeys/begin` (`{password}`) checks the current password (401 `invalid_credentials`), answers 409 `passkey_limit` at 10 passkeys (`passkeyMax`), replaces the account's earlier registration ceremony, and answers `{ceremony, options}`: creation options that require user verification and a discoverable credential, offer EdDSA, ES256 and RS256, ask for no attestation and exclude the account's passkeys.
- `POST /api/account/passkeys/finish` (`{ceremony, credential}`) answers 201 `{passkey}`, 400 `passkey_expired` for a missing, used or expired ceremony, 400 `passkey_failed` for a credential that does not verify (400 rather than 401 on these account routes, because the web app treats 401 as a lost session), 409 `passkey_limit` or `passkey_exists`, and 401 `UNAUTHENTICATED` when its session ended while the request was in flight, which a password change or reset does (the cap and the session are checked after the user row lock).
- A new passkey is named "Passkey on `<system>`" from `deviceLabel`, "Security key or phone" when the authenticator says it is cross-platform, or "Passkey".
- `PUT /api/account/passkeys/{id}` (`{name}`) renames without a password (400 `invalid_input`), and `DELETE /api/account/passkeys/{id}` (`{password}`) removes one (204) and ends no session; another account's id answers 404 `not_found`.

## Signing in

- `POST /api/auth/passkey/begin` (`{}`) answers `{ceremony, options}` for a discoverable sign-in with user verification required and no allowed credentials, so it takes no email and reveals no account.
- `POST /api/auth/passkey/finish` (`{ceremony, credential}`) deletes the sign-in ceremony before anything else (400 `passkey_expired` when it is missing, used or expired), so a ceremony works once whatever the outcome.
  It then checks that the credential is stored, the user handle is its account's, the client data is a `webauthn.get` for the stored challenge at the origin, the RP ID hash matches, user presence and user verification are set, the backup-eligible flag matches the stored one, the signature verifies, and the counter moved forward unless it and the stored one are both 0.
  Every one of those failures answers the same 401 `passkey_failed` ("That passkey didn't work. Try again, or sign in with your email and password."), so the answer never says whether an account or a passkey exists; a counter that went back also logs `passkey counter went back` at Warn with no ids.
- Only after a valid assertion does an account without a verified email get 403 `email_unverified`.
- A passkey sign-in starts the session through `openSession`, which password sign-in shares, in one transaction that inserts the session only while the user row (`FOR SHARE`) has a verified email, then updates the counter, the backed-up flag and `last_used_at` only while the counter is still the one checked, so a passkey removed, used or wiped by a password change at the same moment gets 401 `passkey_failed`.

## Locks

- Every passkey write locks the user row before passkey rows, so sign-in, registration and a password change or reset cannot deadlock.
