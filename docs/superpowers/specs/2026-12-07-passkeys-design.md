# Passkeys Design

Status: approved for build (the owner delegated the product calls; every open question has a decision below, which the owner may override).

## Problem

A Dearo account opens with an email and a password, optionally followed by a TOTP code (`docs/codebase/accounts.md`, "Two-factor sign-in").
Passwords get reused and phished, and typing a password plus a six-digit code on a phone is slow.
A passkey (a WebAuthn discoverable credential) signs in with the device's screen lock, cannot be phished onto another site, and leaves nothing on the server that would let someone sign in if it leaked.

## Users

- A signed-in person who wants to sign in with their fingerprint, face or device PIN instead of typing a password.
- A person with two-factor sign-in on who wants a faster way in that is at least as strong.

## Scope

- Add passkeys from Account → Security, after confirming the current password; at most 10 per account.
- List them with a name, when each was added and last used; rename and remove them (removal needs the password).
- Sign in with a passkey from the sign-in page: a "Sign in with a passkey" button, and the browser's passkey autofill on the email field (conditional mediation) where the browser supports it.
- A passkey sign-in with user verification starts a normal session and does not ask for the two-factor code.

## Non-goals

- Passkey-only accounts (sign-up without a password), or removing the password.
- Passkeys as a second factor after the password.
- The WebAuthn Signal API (`signalUnknownCredential`, `signalAllAcceptedCredentials`, `signalCurrentUserDetails`), related origins, attestation checks against the FIDO Metadata Service, AAGUID allow-lists, and naming passkeys from an AAGUID table.
- Ending sessions when a passkey is removed.
- Including passkeys in the per-account backup.

## Current code this builds on

- Sign-in, sessions and the session recheck: `Service.signIn` and `Service.startSession` in `apps/api/internal/auth/routes.go` (ADR 0003), `deviceLabel` in `device.go` (ADR 0012).
- Two-factor routes, the `manage:` limiter and `manageAllowed` in `twofactor.go` (ADR 0009, 0010).
- Rate limits, `clientIP`, `limited`, `RunPrune` and the purges in `auth.go` (ADR 0005, 0007, 0011, 0066).
- The Origin check on every mutation (`validOrigin`, used by `public` and `Middleware`), and the 8 KiB JSON limit in `readJSON`.
- The web sign-in form `SignInForm` in `apps/web/features/account/auth-forms.tsx`; the Security pane in `account-page.tsx` with `TwoFactorCard` (`two-factor-card.tsx`) and `PasswordBlock`; `ConfirmDialog` in `components/confirm-dialog.tsx`; `dayMonth` in `lib/dates.ts`.

## Behaviour

### Relying party

- The relying party ID is the host of `DAYBOOK_ORIGIN`, and the only accepted origin is `DAYBOOK_ORIGIN` exactly.
- WebAuthn refuses an IP address as a relying party ID: browsers throw `SecurityError` on `http://127.0.0.1:4318`, and `go-webauthn` refuses the configuration.
  So when `DAYBOOK_ORIGIN`'s host is an IP address, passkeys are off: the api logs `passkeys off` once at start, the passkey routes answer 404 `passkeys_unavailable`, and the web hides every passkey control (it checks `location.hostname` the same way).
  `http://localhost:4318` and any domain name work; HTTP is allowed only for `localhost`, as browsers require a secure context.
- The display name sent to authenticators is "Dearo".

### Adding a passkey (Account → Security)

1. The Passkeys block lists the account's passkeys and offers "Add a passkey".
2. "Add a passkey" opens a form asking for the current password; Continue posts it to `POST /api/account/passkeys/begin`.
3. The browser's create dialog asks the person to verify (fingerprint, face, PIN) and to choose where to save the passkey.
4. The web posts the new credential to `POST /api/account/passkeys/finish`; the list updates, "Passkey added." is announced, and focus moves to the new passkey's Rename button so it can be named.
5. Cancelling the browser dialog keeps the form closed with "No passkey was added." and nothing stored.
- The server asks for user verification (required), a discoverable credential (resident key required), the algorithms EdDSA, ES256 and RS256, no attestation (`none`), and excludes the account's existing passkeys, so the same authenticator cannot be added twice.
- The default name is "Passkey on <system>" from the coarse device label of the browser that added it ("Passkey on iPhone"), "Security key or phone" when the authenticator reported a cross-platform attachment, or "Passkey" when neither is known.
- With 10 passkeys the begin route answers 409 `passkey_limit` and the web shows the message instead of the button.

### Renaming and removing

- Rename opens an inline field (1 to 64 characters); Save sends `PUT /api/account/passkeys/{id}`; no password is asked.
- Remove opens a confirmation dialog that asks for the current password and explains that devices already signed in stay signed in and that the passkey stays in the person's password manager until they delete it there; `DELETE /api/account/passkeys/{id}` removes it.

### Signing in with a passkey

- The sign-in page shows "Sign in with a passkey" (a secondary button below Sign in) when the browser has WebAuthn, the page is a secure context and the host is not an IP address.
- The email field's autocomplete is `username webauthn`; when `PublicKeyCredential.isConditionalMediationAvailable()` is true, the page starts a conditional request on load, so the browser offers saved passkeys in the email field's autofill.
  The conditional request is renewed every four minutes, inside the five-minute ceremony lifetime.
- The button aborts the conditional request and starts a modal one.
- A successful assertion signs in and leaves with a full page load to the return URL (ADR 0033).
- A cancelled or failed attempt shows a message and starts the conditional request again; focus goes back to the button.

### What a passkey sign-in checks

- The ceremony id from the begin response exists, is a sign-in ceremony and has not expired; it is deleted before anything else is checked, so it works once whatever the outcome.
- The credential id names a stored passkey, the user handle in the response is that account's handle, the client data is a `webauthn.get` for the stored challenge at `DAYBOOK_ORIGIN`, the authenticator data's RP ID hash is the configured RP ID, the user-present and user-verified flags are set, the backup-eligible flag matches the stored one, and the signature verifies with the stored public key.
- The signature counter must move forward; a counter at or below the stored one is refused, except when both are 0 (authenticators that do not count, such as synced passkeys).
- Unknown credential, wrong handle, wrong origin or RP ID, missing user verification, a bad signature and a counter regression all answer the same 401 `passkey_failed` ("That passkey didn't work. Try again, or sign in with your email and password."), so the answer never says whether an account or a passkey exists.
- An expired or already used ceremony answers 400 `passkey_expired` ("That took too long. Try your passkey again."); the ceremony is unrelated to any account.
- Only after a valid assertion, an account whose email is not verified answers 403 `email_unverified`, as password sign-in does.
- The counter, the backed-up flag and `last_used_at` are written with one conditional update in the same transaction as the session insert, which needs the user row (`FOR SHARE`) with a verified email; a passkey removed or used concurrently makes the update match nothing and the sign-in fails.
- Two-factor sign-in is not asked: a user-verified passkey is already something the person has (the device) and something they are or know (the screen lock).

## API

All bodies are JSON and every mutation needs the exact `Origin` (`public` and `Middleware` check it).
Begin, rename and remove use the 8 KiB limit; the two finish routes allow 16 KiB, because a credential id may be up to 1023 bytes and appears base64url-encoded up to four times in a registration response.

Public (no session):

- `POST /api/auth/passkey/begin` `{}` → 200 `{ceremony, options}`; `options` is a `PublicKeyCredentialRequestOptionsJSON` (`challenge`, `timeout`, `rpId`, `userVerification: "required"`, no `allowCredentials`).
  Limit `passkey-begin:<ip>`, 50 per 15 minutes.
- `POST /api/auth/passkey/finish` `{ceremony, credential}` → 200 account JSON and the `daybook_session` cookie, as `POST /api/auth/sign-in`.
  Limit `passkey:<ip>`, 50 per 15 minutes.
  Errors: 400 `passkey_expired`, 401 `passkey_failed`, 403 `email_unverified`, 429 `rate_limited`.

Signed in (behind `Middleware`):

- `GET /api/account/passkeys` → `{passkeys: [{id, name, createdAt, lastUsedAt, synced}]}`, oldest first; `lastUsedAt` is null until the first sign-in.
- `POST /api/account/passkeys/begin` `{password}` → 200 `{ceremony, options}` (a `PublicKeyCredentialCreationOptionsJSON`); `manage:` limiter, 401 `invalid_credentials` for a wrong password, 409 `passkey_limit` at 10.
- `POST /api/account/passkeys/finish` `{ceremony, credential}` → 201 `{passkey}`; `manage:` limiter; 400 `passkey_expired`, 400 `passkey_failed`, 409 `passkey_limit`, 409 `passkey_exists`.
- `PUT /api/account/passkeys/{id}` `{name}` → 200 `{passkey}`; 400 `invalid_input`; 404 `not_found` for another account's id.
- `DELETE /api/account/passkeys/{id}` `{password}` → 204; `manage:` limiter; 401 `invalid_credentials`; 404 `not_found`.

Account routes answer 400 rather than 401 for a failed ceremony, because the web treats a 401 from an account route as a lost session (ADR 0009, ADR 0040).
These routes are new, so no older web build calls them, and no existing response changes (expand-only).

## Data

Migration `000018_create_passkeys`:

- `users.passkey_handle bytea UNIQUE` (32 random bytes, set on the first passkey begin): the WebAuthn user handle, never the numeric id or the email, kept when the last passkey goes, so a passkey added again on the same authenticator replaces the old one there.
- `passkeys`: `id` identity, `user_id` (FK to `users`, `ON DELETE CASCADE`, indexed), `credential_id bytea UNIQUE` (1 to 1023 bytes), `public_key bytea` (COSE), `sign_count bigint` (0 to 2^32−1), `aaguid bytea` (16 bytes), `transports text[]`, `backup_eligible`, `backed_up`, `name text` (1 to 64 characters), `created_at`, `last_used_at` (null until used).
- `passkey_ceremonies`: `token_hash bytea` primary key (SHA-256 of a random 32-byte ceremony id), `user_id` (FK, cascade, set only for registration), `purpose` (`register` or `sign-in`, checked against `user_id`), `session jsonb` (the library's `SessionData`: challenge, RP ID, user handle, verification and algorithm choices), `expires_at` (five minutes after begin).
- The down drops both tables and the column.

`Service.PurgeExpired` also deletes expired ceremonies every hour; it is the only cross-tenant statement added, and ADR 0015 and `docs/codebase/api.md` list it.

## Security and privacy

- Nothing on the server lets someone sign in: a passkey row holds a public key, and a ceremony holds a public challenge that works once.
- Registration needs a session and the current password, so a stolen session cookie alone cannot add a passkey.
- A password change or reset keeps passkeys, as it keeps two-factor sign-in (ADR 0004): a passkey is a separate credential bound to the person's device, and someone with only the inbox cannot use it.
  The Passkeys block says so and asks the person to remove passkeys they do not recognise.
- Removing a passkey does not end sessions; the Signed-in devices pane does that.
- The bot check is not asked for: there is no shared secret to stuff or guess, each attempt needs a signature from a private key on the person's device, and begin takes no email, so it cannot probe accounts.
  The per-IP limits bound the challenge rows and signature checks a client can cause.
- Logs: a counter regression logs `passkey counter went back` at Warn with no ids; failed ceremonies are not logged, like wrong passwords.
- The rate-limit keys hold only the client address, which leaves memory with the others (`/privacy`'s 16 minutes still holds).
- `/privacy` lists what a passkey stores: its public key and credential id, the name, when it was added and last used, the authenticator model id and whether it is synced, and says the private key never leaves the person's device or password manager.
- The CSP and the proxy headers are unchanged: WebAuthn needs no external origin.
- Account deletion deletes passkeys and ceremonies by cascade; per-account backups never include them.

## Accessibility

- Every control is a native button or input with a visible label; errors are `role="alert"`, results `role="status"`.
- Focus moves on purpose (ADR 0044): to the password field when the add form opens, to the new passkey's Rename button after adding, to the rename field when renaming and back to Rename after it, to the Passkeys heading after a removal, and back to the passkey button after a failed passkey sign-in.
- The list works at 360px; names wrap.

## Acceptance criteria

1. A signed-in person adds a passkey with their password; a wrong password adds nothing (401).
2. The same authenticator cannot be added twice; an 11th passkey is refused (409).
3. Signing out and signing in with the passkey starts a session without a password, also on an account with two-factor sign-in on.
4. An assertion for the wrong origin, the wrong RP ID, another account's handle, an unknown credential, a replayed or expired ceremony, or a counter that went back starts no session, and the unknown-credential answer equals the bad-signature answer.
5. An unverified account gets no session from a passkey.
6. Renaming changes only the person's own passkey; removing needs the password, leaves sessions alone, and the removed passkey no longer signs in.
7. Deleting the account deletes its passkeys and ceremonies; a password change or reset keeps them.
8. With an IP-address origin the routes answer 404 and the web shows no passkey control.
9. The gate passes: Go tests (store and routes against PostgreSQL with a software authenticator), `go vet`, staticcheck, gofmt, migrations up/down/up, sqlc diff, `npm test`, the web build; `govulncheck` reports no vulnerability.

## Risks

- The default local origin `http://127.0.0.1:4318` cannot use passkeys; local testing needs `DAYBOOK_ORIGIN=http://localhost:4318`, and the e2e stack in `scripts/e2e-ci.sh` uses `127.0.0.1`, so the passkey e2e spec skips there until that stack moves to `localhost`.
- `go-webauthn` brings `fxamacker/cbor`, `go-webauthn/x`, `golang-jwt/jwt`, `google/go-tpm`, `google/uuid`, `tinylib/msgp` and `go-viper/mapstructure` into the api.
- A password manager that returns client extension outputs nobody asked for is refused by the library's default; the web sends an empty `clientExtensionResults`, since Dearo asks for none.
- Conditional mediation varies between browsers; the button works without it.

## Decisions (owner may override)

1. Library `github.com/go-webauthn/webauthn` v0.18.2, the latest release, which builds with Go 1.27.4.
2. RP ID from `DAYBOOK_ORIGIN`; passkeys off for an IP-address host, because WebAuthn cannot work there (this corrects the assumption that `127.0.0.1` works).
3. A random 32-byte user handle per account on `users`, never the account id or email.
4. Algorithms EdDSA, ES256 and RS256 (the FIDO Level 3 recommendation), no attestation, no metadata service, no AAGUID filter.
5. User verification and a discoverable credential required for registration; user verification required for sign-in.
6. A passkey sign-in skips the TOTP code.
7. No bot check for passkey sign-in; per-IP limits of 50 per 15 minutes on begin and on finish.
8. Ceremonies last five minutes, work once and are deleted before verification; a new registration begin replaces the account's earlier one.
9. At most 10 passkeys; names 1 to 64 characters with a default from the device label.
10. Rename needs no password; removal needs the password and ends no session.
11. A password change or reset keeps passkeys; account deletion removes them; backups exclude them.
12. A counter regression is refused, except 0/0.
13. One 401 `passkey_failed` for every verification failure; 400 `passkey_expired` for a missing ceremony; 403 `email_unverified` only after a valid assertion.
14. The finish routes accept 16 KiB bodies; everything else keeps 8 KiB.
15. The Passkeys block sits between Two-factor sign-in and Password in the Security pane, with "Add a passkey" as a secondary button, so the pane keeps one primary action.
16. The passkey e2e spec runs only against a non-IP origin; moving `scripts/e2e-ci.sh` to `http://localhost:4318` is left to the owner.
