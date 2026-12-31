# 0071. Passkeys sign in on their own, are verified on the server with go-webauthn, and are off on an IP-address origin

Status: Accepted.
Recorded: 2026-12-07.
Related: [0003](0003-session-start-rechecks-credentials.md), [0004](0004-credential-change-revokes.md), [0009](0009-totp-codes.md), [0011](0011-purge-unverified-and-expired.md), [0015](0015-tenant-isolation.md), [0040](0040-account-page-forms.md), [0051](0051-logs-carry-no-personal-data.md).

## Context

A password plus a six-digit code is slow to type on a phone, and a password can be reused or phished.
A WebAuthn discoverable credential (a passkey) signs in with the device's screen lock, is bound to one site, and leaves only a public key on the server.
WebAuthn verification is easy to get subtly wrong (CBOR, COSE keys, the flags, the counter, the origin), and Nowment has no other dependency that does it.
Browsers and `go-webauthn` both refuse an IP address as a relying party ID, and the local default origin is `http://127.0.0.1:4318`.
The web app treats a 401 from an account route as a lost session (ADR 0040), and every failed sign-in answer must not reveal whether an account exists.

## Decision

The api verifies every ceremony with `github.com/go-webauthn/webauthn` (v0.18.2), and the browser calls `navigator.credentials` directly with hand-written base64url and JSON helpers in `apps/web/lib/passkeys.ts`, so the web gains no dependency.
The relying party ID is the host of `DAYBOOK_ORIGIN` and the only accepted origin is `DAYBOOK_ORIGIN` exactly; when that host is an IP address, `relyingParty` returns nothing, the api logs `passkeys off` at Info, the ceremony routes answer 404 `passkeys_unavailable`, and `passkeySupport` in the web hides every passkey control.
Registration needs a session and the current password, requires user verification and a discoverable credential, offers EdDSA, ES256 and RS256, asks for no attestation, checks no AAGUID, and excludes the account's passkeys; an account keeps at most 10 (`passkeyMax`), counted under a `FOR UPDATE` lock on the user row.
The WebAuthn user handle is 32 random bytes in `users.passkey_handle`, made on the first registration and kept, never the account id or the email.
Ceremonies live in `passkey_ceremonies`, keyed by the SHA-256 of a random id, for five minutes; finishing one deletes it before any other check, so it works once whatever the outcome, and a new registration replaces the account's earlier one.
Sign-in is discoverable: begin takes no email and lists no credentials, so it cannot probe accounts.
Finish answers one 401 `passkey_failed` for every verification failure, including an unknown credential, another account's user handle and a counter that did not move forward (allowed only when it and the stored counter are both 0), and 403 `email_unverified` only after a valid assertion.
Passkey sign-in looks the account up by credential id, as password sign-in looks it up by email; that authentication lookup is not a product query, and the one cross-tenant statement this adds is `PurgeExpired`'s ceremony delete (ADR 0015).
A user-verified passkey sign-in skips the two-factor code, because the passkey is already something the person has and the screen lock something they are or know.
The session starts through `openSession`, shared with password sign-in, in one transaction: a session insert that needs the user row `FOR SHARE` with a verified email, keeping ADR 0003's recheck, then a conditional update of the counter, the backed-up flag and `last_used_at` (`... AND sign_count = <the checked value>`).
Every passkey write locks the user row before passkey rows: sign-in as above, registration with `FOR UPDATE`, and a password change or reset with its `UPDATE users` before `removePasskeys`; the opposite order in sign-in deadlocked against a password change.
Registration takes that lock in one statement and counts passkeys and checks that its session still exists in the next, because a statement that waited for a lock keeps its older snapshot for subqueries: the 10-passkey cap holds against two registrations at once, and a session that a password change ended while the request was in flight cannot add a passkey (401 `UNAUTHENTICATED`).
There is no bot check on the passkey routes: there is no secret to guess, every attempt needs a signature from a key on the person's device, and the `passkey-begin:` and `passkey:` limits of 50 per IP per 15 minutes bound the rows and signature checks a client can cause.
The two finish routes read up to 16 KiB, because a credential id can be 1023 bytes and appears base64url-encoded up to four times; every other auth body keeps 8 KiB.
Failed account-route ceremonies answer 400, not 401, and a wrong password 401 `invalid_credentials`, as the two-factor routes do.
Removing a passkey ends no session and adding one ends none.
A password change or reset removes every passkey and pending ceremony of the account (`removePasskeys`) in the transaction that revokes sessions (ADR 0004), because a passkey sign-in skips the two-factor code: a passkey added by someone who knew the password must not outlive the owner's recovery.
An email change keeps passkeys, since it is not a recovery step and the passkeys give the owner a way back in if someone else changed the address.
The Passkeys block, the Password block and Help say so, and the Passkeys block asks the person to remove passkeys they do not recognise.
The web sends `clientExtensionResults: {}`, because Nowment asks for no extension and the library refuses outputs nobody asked for.
The sign-in page starts a conditional request on load when the browser offers one and renews it every four minutes, inside the five-minute ceremony, but only while the tab is visible: a hidden tab starts or renews when it is next seen, so background tabs on a shared address cannot spend its `passkey-begin:` limit; it starts again by itself only after the server refused a passkey the person chose or after an attempt from the "Sign in with a passkey" button ended, so a failing begin can never loop.

## Consequences

`http://127.0.0.1:4318` cannot use passkeys: local testing needs `DAYBOOK_ORIGIN=http://localhost:4318`, `scripts/e2e-ci.sh` uses `http://localhost:24318`, and `e2e/passkeys.spec.ts` skips on an IP-address base URL.
After a password change or reset the person adds their passkeys again; a passkey someone else added is gone with the rest.
Until then, a passkey added by someone who knew the password works, which is why the Passkeys block shows every passkey with when it was added and last used.
The name a password manager shows for a passkey is the email at the time it was added; an email change does not update it, because the WebAuthn Signal API is not used.
Rolling migration `000018` back deletes every passkey, and everyone adds theirs again.
Per-account backups and exports never include passkeys or ceremonies, and account deletion removes them by cascade.
A counter regression logs only `passkey counter went back`, with no ids or emails (ADR 0051), and failed ceremonies are not logged, like wrong passwords.
`PASSKEY_MAX` in the web and the five-minute ceremony quoted on `/privacy` are checked against `stated-limits.json` (ADR 0066).
Changing the relying party ID, the user handle or the accepted origin strands every existing passkey.

## Code

- `apps/api/internal/auth/passkeys.go`: `relyingParty`, `Service.PasskeysOn`, `passkeyUser`, `passkeyRecord.credential`, `defaultPasskeyName`, `Service.storeCeremony`, `Service.consumeCeremony`, `Service.insertPasskey`, `Service.passkeyRegisterBegin`, `Service.passkeyRegisterFinish`, `Service.renamePasskey`, `Service.removePasskey`, `Service.passkeySignInBegin`, `Service.findPasskeyOwner`, `Service.passkeySignInFinish`
- `apps/api/internal/auth/routes.go`: `Service.openSession`, `Service.startSession`, `readJSONLimit`
- `apps/api/internal/auth/auth.go`: `New`, `Service.PurgeExpired`
- `apps/api/db/migrations/000018_create_passkeys.up.sql`
- `apps/api/internal/auth/passkeys_test.go`: `softKey`, `TestPasskeyAddAndSignIn`, `TestPasskeySignInSkipsTwoFactor`, `TestPasskeySignInRefusals`, `TestPasskeySignCounter`, `TestPasskeySignInNeedsVerifiedEmail`, `TestPasskeyRegistrationRefusals`, `TestPasskeyLimitRenameAndRemove`, `TestPasswordChangeRemovesPasskeys`, `TestPasswordResetRemovesPasskeys`, `TestPasskeySignInDuringAPasswordChangeIsRefused`, `TestPasskeyRegistrationDuringAPasswordChangeIsRefused`, `TestPasskeysGoWithTheAccount`, `TestPurgeExpiredDropsPasskeyCeremonies`, `TestPasskeysAreOffForAnIPAddressOrigin`, `TestPasskeySignInLimitsAndBodies`
- `apps/web/lib/passkeys.ts`: `creationOptions`, `requestOptions`, `registrationJSON`, `assertionJSON`, `passkeySupport`, `addPasskey`, `signInWithPasskey`, `passkeyMessage`
- `apps/web/features/account/passkey-sign-in.ts`: `usePasskeySignIn`
- `apps/web/features/account/passkeys-card.tsx`: `PasskeysCard`
- `apps/web/e2e/passkeys.spec.ts`
