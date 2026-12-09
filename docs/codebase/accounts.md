# Accounts and security

## Account data and endpoints

Account data lives in PostgreSQL `users`, `sessions`, and `account_tokens` tables, with passkeys in `passkeys` and `passkey_ceremonies` (see Passkeys) and the wrapped journal keys on `users` (see Journal keys and password resets).
Migration `000006_create_local_accounts` added the account columns and these tables, and migration `000007` dropped the old Clerk ID column from `users`.
`000006`'s down raises an exception before any drop when a row has a null `clerk_user_id` (a local account), so a rollback past it is refused with nothing dropped, and otherwise restores `NOT NULL`.
Accounts are local only and use email, display name, Argon2id hash of the auth secret, and email verification state.
Registration also creates an `app_settings` row and no thought types: the browser seals the default types Gratitude, Idea and Question and sends them when it sets up the journal keys (`POST /api/encryption/setup`, which replaces the account's types), and a restore replaces them with the backup's.

Public account endpoints are `POST /api/auth/register`, `/verify`, `/resend-verification`, `/sign-in`, `/forgot-password`, `/reset-password` and `/reset-password/key`.
`POST /api/auth/sign-out` and `GET /api/auth/me` require a session.
Authenticated account endpoints are `PUT /api/account/name`, `/password`, `/email`, `PUT /api/encryption/recovery` (registered by `internal/auth`, in `keys.go`), and `DELETE /api/account`.
The signed-in devices endpoints are `GET /api/account/sessions`, `DELETE /api/account/sessions/{id}` and `POST /api/account/sessions/revoke-others` (`internal/auth/sessions.go`).
The two-factor endpoints are `GET /api/account/two-factor` and `POST /api/account/two-factor/setup`, `/enable`, `/disable` and `/recovery-codes` (`internal/auth/twofactor.go`).
The passkey endpoints are the public `POST /api/auth/passkey/begin` and `/finish`, and, behind a session, `GET /api/account/passkeys`, `POST /api/account/passkeys/begin` and `/finish`, and `PUT` and `DELETE /api/account/passkeys/{id}` (`internal/auth/passkeys.go`).

## Passwords, sessions and origin

Passwords never reach the server: the browser derives an auth secret from the password and the normalized email (`deriveSecrets` in `apps/web/lib/crypto.ts`: PBKDF2-SHA-256 with 600,000 iterations over the salt `SHA-256("dearo-kdf-v1:" + email)`, then HKDF `dearo-auth-v1`) and sends its 32 bytes as 43 base64url characters in every password field, the account routes' `password` and `currentPassword` included (ADR 0076).
The server accepts only that form (`validSecret` in `internal/auth/password.go`, through `envelope.ValidAuthSecret`) and hashes it with Argon2id (64 MiB, three iterations, one lane, random salt); the 12-character minimum is checked only by the browser's password fields (`minLength`).
The email is the salt, so a new address gives a new auth secret, which an email change carries (see Journal keys and password resets).
Migration `000019` adds `users.auth_version`: 0 while the stored hash is of the raw password, as for every account from before it, and 1 once it is of the auth secret, the column's default for new accounts.
A password sign-in or verification of a version 0 account answers 409 `password_upgrade` ("Dearo needs your password once more to protect your journal.") unless it carries both the raw `password` and the `authSecret`; `sendPassword` in `apps/web/lib/journal-keys.ts` then sends the request again with both, and `checkLogin` verifies the raw password and hands `startSession` a hash of the auth secret, which replaces the stored hash and sets version 1 in the same transaction as the session, only while the hash is still the one checked.
A version 1 account that sends `authSecret`, or a `password` that is not an auth secret, gets the usual 401 after a dummy Argon2 check.
A passkey sign-in of a version 0 account answers 409 `password_upgrade` after the assertion and verified-email checks, so the person signs in once with the password.
A successful password sign-in or verification answers 200 `{id, email, name, encryption, keys}`: `encryption` is the account's `encryption_state` (`none`, `migrating` or `on`) and `keys` the two wrapped journal keys `{password, recovery}`, or null before setup; a passkey sign-in answers `keys` null, and `GET /api/auth/me` and `PUT /api/account/name` answer the account with `encryption`.
Sessions use 32 random bytes in an HttpOnly, SameSite=Lax cookie named `daybook_session`; only SHA-256 token digests are stored in PostgreSQL.
Each session row also has an identity `id` (the only handle the browser sees), `created_at`, `last_seen_at` and `device_label` (migration `000012`).
`device_label` is a coarse "<browser> on <system>" label from `deviceLabel` in `internal/auth/device.go`, computed from the `User-Agent` when the session starts; the raw header is never stored, and sessions from before `000012` have an empty label, shown as "Unknown device".
The session lookup moves `last_seen_at` forward when it is at least an hour old (`sessionTouchInterval`), so a busy session writes its row at most once an hour.
`Middleware` looks the session up once and stores the account and the session's token digest in the request context next to the user ID, so the handlers behind it never look it up again.
The lookup finds only a session of a verified account with `auth_version` 1, and carries the account's `encryption_state` for the write gate (see API and storage).
It answers 401 `UNAUTHENTICATED` only when there is no live session; when the lookup itself fails it logs `session lookup` and answers 503 `session_unavailable` ("We couldn't check your sign-in right now. Try again in a minute."), because the web app treats 401 as a lost session.
Sign-out deletes the session row by the cookie's digest and clears the cookie (204); when the delete fails it answers 500 `storage_error` and keeps the cookie.
Cookies are Secure for HTTPS origins.
Sessions expire after 30 days.
API mutations require the configured exact `Origin`, including registration and account operations.
`DAYBOOK_ORIGIN` is kept in the browser's form (lowercase host, default port removed); an empty, zero-padded or out-of-range port fails startup, because no browser would ever send that origin.

## Rate limits

Rate limits (HTTP 429 `rate_limited`, "Try again later.") use 15-minute windows: register 10 per IP and refused sign-ups (`signup-closed:<ip>`) 30 per IP; sign-in 50 per IP, 10 per email+IP and 50 per email, and a success clears only its email+IP key, as do a password reset and a password change for the address and the IP they come from; past the per-email cap, sign-in asks for the bot check instead of refusing (429 `bot_check_required`, "Too many sign-in attempts for this email. Complete the bot check, then sign in again."; the sign-in form then shows the widget above Sign in and sends `botCheckToken` with every later attempt), so failures from other addresses cannot lock the owner out, and it still answers 429 `rate_limited` when no bot check is configured; forgot-password and resend-verification 10 per email plus 20 per IP shared between them, answering a silent 202 unless the bot check is on and fails (400) or cannot run (503), and re-registering a still-unverified address spends the same 10-per-email budget (429 once used up, with the password swap rolled back); verify, reset-password and reset-password/key 20 per IP (`token:<ip>`), with reset checked before Argon2; account changes 10 per user, the passkey account routes, `PUT /api/encryption/recovery` and the password check of the encryption setup and begin included; passkey sign-in begin and finish 50 per IP each (`passkey-begin:<ip>`, `passkey:<ip>`), with no bot check; two-factor code checks 10 per account (`totp:<user id>`, `totpAttemptsMax`), at sign-in and when turning it off, cleared by a good code.
Email-change mail has its own 24-hour budget (`emailChangeMax` 5, `emailChangeWindow`), counted per account and per new address after the password and email-in-use checks, because a successful account change clears the 10-per-user key.
The per-address key is `email-change-to:` plus an HMAC-SHA256 of the address under a random key the api makes when it starts (`addressDigest`), so the 24-hour budget never holds the address itself.
`RunPrune`, which `main.go` starts and the server context stops, deletes expired entries every 30 seconds (`limitPruneInterval`) whether or not requests arrive, so a typed email or IP leaves memory at most 15.5 minutes after it was first counted, and `/privacy` states 16 minutes.
`TestStatedLimits` (`internal/auth/stated_limits_test.go`) writes every number Help and `/privacy` quote from the auth code to `internal/auth/testdata/stated-limits.json`, measuring how long a limiter entry stays in memory, and `apps/web/test/help.test.ts` and `legal.test.ts` check both pages against that file; after changing one of those constants, delete the file and run the Go tests twice, then update the pages.
IPv6 clients are bucketed by /64.
Known limits: a shared NAT shares the per-IP buckets, and 5 or more IPs can reach one email's 50 cap and block its sign-in for 15 minutes.

## Session revocation

Password changes and resets revoke all sessions and remove every passkey and pending passkey ceremony (`removePasskeys`).
`GET /api/account/sessions` answers `{sessions: [{id, label, createdAt, lastSeenAt, current}]}` for the user's live sessions, this device first, then by `lastSeenAt` newest first.
`DELETE /api/account/sessions/{id}` ends one of the user's live sessions (204, clearing the cookie when it is the current one); any other id, including another user's, answers 404 `not_found`.
`POST /api/account/sessions/revoke-others` ends every other session of the user and answers 200 `{revoked: n}`.
Neither write asks for the password, and neither touches push subscriptions, which are not tied to a session.
A sign-in or verification stores its session only while the account still has the email, password hash, two-factor secret and `encryption_state` it checked and `auth_version` 1 (`startSession`, whose `INSERT ... SELECT` locks the user row `FOR SHARE`, so it waits for an uncommitted credential change and then rechecks), so a sign-in racing a reset, password change, email change, key setup or the turning on of two-factor sign-in gets 401 instead of a session that outlives it, skips the second factor or answers stale keys.
Email changes require the current password, send a confirmation to the new address, and revoke sessions when confirmed; the confirmation also sets the new auth secret's hash and wrapped key (see Journal keys and password resets).
Password change, reset and email-change confirmation also delete all of the user's push subscriptions and pending reset and email-change tokens in the same transaction.
Turning on two-factor sign-in signs out every other session in the same transaction.

## Journal keys and password resets

The journal key is wrapped twice in the browser, by the wrap key derived from the password and by the recovery key, and migration `000019` stores the two as `users.key_password` and `key_recovery`, with `key_version` 1, set only together with an `encryption_state` other than `none` (ADR 0076; the setup routes are in API and storage).
The server cannot unwrap either, so every change of password or email sends the journal key wrapped again by the browser.
`PUT /api/account/password` takes `{currentPassword, newPassword, keys: {password}}` (`passwordChange` in `apps/web/lib/journal-keys.ts`); an account with keys that sends none gets 400 `keys_required` ("Reload the page and unlock your journal, then try again."), checked in the update after the current password.
`PUT /api/account/email` takes `{email, currentPassword, newPassword, keys: {password}}` (`emailChange`): `newPassword` is the auth secret for the new address and `keys.password` the journal key wrapped by that address's wrap key, kept on the email token (`account_tokens.pending_password_hash` and `pending_key_password`, migration `000019`) until the confirmation sets the email, the hash and the wrapped key together, so the same password works with the new address.
An account with keys that sends no `keys` gets 400 `keys_required` before the password check, and a confirmation whose token lacks the hash, or the wrapped key for an account with keys, answers 400 `invalid_token`.
`PUT /api/encryption/recovery` (`{currentPassword, recovery}`) replaces `key_recovery` with a new wrapped key and answers 204, 400 `invalid_input` for a malformed key, or 409 `encryption_state` for an account without keys.
`POST /api/auth/reset-password/key` (`{token}`) answers `{email, recovery}` for a live reset token, the address the browser derives the new auth secret from and the recovery-wrapped key (null for an account without keys), or 400 `invalid_token`.
`POST /api/auth/reset-password` takes `{token, password, keys?, erase?}`: an account with keys must send `keys.password` (the journal key, unwrapped in the browser with the recovery key and wrapped by the new password) or `erase: true`, an account without keys neither, and otherwise gets 409 `reset_choice` ("Use your recovery key to keep your journal, or confirm that it will be erased.") with the token still usable; both at once is 400 `invalid_input`.
`erase` deletes the account's journal versions, entries, thoughts, thought types, wishlist items and `media` rows (`eraseJournal` in `internal/auth/keys.go`; the hourly media sweep then removes the files) and clears the keys and sets `encryption_state` back to `none` in the transaction that stores the new hash, so the next sign-in sets up new keys on an empty journal.
A reset and an email-change confirmation also set `auth_version` 1.

## Two-factor sign-in

Two-factor sign-in is opt-in TOTP (RFC 6238: HMAC-SHA1, 6 digits, 30-second steps, one step of skew either side) with recovery codes, in `internal/auth/totp.go` and `twofactor.go`.
Migration `000013` adds `totp_secret`, `totp_pending_secret` (20 bytes each), `totp_enabled_at` and `totp_last_step` to `users`, with a check that `totp_enabled_at` and `totp_secret` are set together, and the `recovery_codes` table (`user_id`, SHA-256 `code_hash`, `used_at`), which cascades on account deletion.
The secret is stored as it is, because an application key would sit on the same server.
`POST /api/auth/sign-in` takes an optional `code`; for an account with a secret, after the password and verified-email checks, a missing code answers 401 `two_factor_required` with no session, and a wrong one 401 `invalid_code`.
A six-digit code must match a step in the window that is later than `totp_last_step`, and the update that moves `totp_last_step` is conditional on it, so a code works once even under concurrent requests; any other code is normalised (lower case, no spaces or hyphens) and checked against the unused recovery codes, which a conditional update marks used.
Setup (`{password}`) stores a new pending secret and answers `{secret, uri}`, the base32 key and its `otpauth://totp/Dearo:<email>` link, or 409 `two_factor_on`; enable (`{code}`) needs a code from the pending secret (400 `invalid_code`, or 400 `setup_expired` without one), moves it to `totp_secret`, makes ten recovery codes (`xxxxx-xxxxx` from an alphabet without 0, 1, i, l or o, each character drawn uniformly by rejection sampling: random bytes of 248 or more are skipped) and answers `{recoveryCodes}`.
Disable (`{password, code}`) accepts a TOTP or recovery code (400 `invalid_code` on these account routes, because the web app treats 401 as a lost session) and clears the secret and the recovery codes; recovery-codes (`{password}`) replaces every code.
These routes use the `manage:` limiter, and a wrong password answers 401 `invalid_credentials`.
A password reset leaves two-factor sign-in on, so an email inbox alone does not get past it.
Per-account backups never include account records, so the secret and recovery codes are only in full database dumps.

## Passkeys

Passkeys are WebAuthn discoverable credentials, verified by `github.com/go-webauthn/webauthn` in `internal/auth/passkeys.go` (ADR 0071).
The relying party ID is the host of `DAYBOOK_ORIGIN`, and the only accepted origin is `DAYBOOK_ORIGIN` exactly, so a passkey made for one host never signs in on another.
WebAuthn refuses an IP address as a relying party ID, so when `DAYBOOK_ORIGIN`'s host is an IP address (the local default `http://127.0.0.1:4318`) passkeys are off: the api logs `passkeys off` at Info on start, the four ceremony routes answer 404 `passkeys_unavailable`, and the web shows no passkey control; `http://localhost:4318` and any domain name work.
Migration `000018` adds `users.passkey_handle` (32 random bytes made on the first registration: the WebAuthn user handle, never the account id or the email, kept when the last passkey goes), the `passkeys` table (credential id, COSE public key, signature counter, AAGUID, transports, backup-eligible and backed-up flags, a name of 1 to 64 characters, `created_at`, `last_used_at`) and `passkey_ceremonies` (the SHA-256 of a random ceremony id, the purpose, the user for a registration, the library's session data as JSON, `expires_at` five minutes on), both cascading on account deletion.
`GET /api/account/passkeys` answers `{passkeys: [{id, name, createdAt, lastUsedAt, synced}]}`, oldest first, with `lastUsedAt` null until the first sign-in.
`POST /api/account/passkeys/begin` (`{password}`) checks the current password (401 `invalid_credentials`), answers 409 `passkey_limit` at 10 passkeys (`passkeyMax`), replaces the account's earlier registration ceremony, and answers `{ceremony, options}`: creation options that require user verification and a discoverable credential, offer EdDSA, ES256 and RS256, ask for no attestation and exclude the account's passkeys.
`POST /api/account/passkeys/finish` (`{ceremony, credential}`) answers 201 `{passkey}`, 400 `passkey_expired` for a missing, used or expired ceremony, 400 `passkey_failed` for a credential that does not verify (400 rather than 401 on these account routes, because the web app treats 401 as a lost session), 409 `passkey_limit` or `passkey_exists`, and 401 `UNAUTHENTICATED` when its session ended while the request was in flight, which a password change or reset does (the cap and the session are checked after the user row lock).
A new passkey is named "Passkey on <system>" from `deviceLabel`, "Security key or phone" when the authenticator says it is cross-platform, or "Passkey".
`PUT /api/account/passkeys/{id}` (`{name}`) renames without a password (400 `invalid_input`), and `DELETE /api/account/passkeys/{id}` (`{password}`) removes one (204) and ends no session; another account's id answers 404 `not_found`.
`POST /api/auth/passkey/begin` (`{}`) answers `{ceremony, options}` for a discoverable sign-in with user verification required and no allowed credentials, so it takes no email and reveals no account.
`POST /api/auth/passkey/finish` (`{ceremony, credential}`) deletes the sign-in ceremony before anything else (400 `passkey_expired` when it is missing, used or expired), so a ceremony works once whatever the outcome.
It then checks that the credential is stored, the user handle is its account's, the client data is a `webauthn.get` for the stored challenge at the origin, the RP ID hash matches, user presence and user verification are set, the backup-eligible flag matches the stored one, the signature verifies, and the counter moved forward unless it and the stored one are both 0.
Every one of those failures answers the same 401 `passkey_failed` ("That passkey didn't work. Try again, or sign in with your email and password."), so the answer never says whether an account or a passkey exists; a counter that went back also logs `passkey counter went back` at Warn with no ids.
Only after a valid assertion does an account without a verified email get 403 `email_unverified`.
A passkey sign-in does not ask for the two-factor code, because a user-verified passkey is already something the person has and something they are or know.
It starts the session through `openSession`, which password sign-in shares, in one transaction that inserts the session only while the user row (`FOR SHARE`) has a verified email, then updates the counter, the backed-up flag and `last_used_at` only while the counter is still the one checked, so a passkey removed, used or wiped by a password change at the same moment gets 401 `passkey_failed`.
Every passkey write locks the user row before passkey rows, so sign-in, registration and a password change or reset cannot deadlock.
Password changes and resets remove passkeys, unlike two-factor sign-in, which they keep; an email change keeps them, and per-account backups never include them.

## Invite-only sign-up

Registration can be invite-only: `DAYBOOK_SIGNUP_ALLOWLIST` is a comma-separated list of email addresses (each trimmed, lowercased, valid, at most 254 characters; the single word `open`, any case, means anyone may sign up; unset or empty also means open for local development; any bad entry, including `open` mixed with addresses, is a startup error; the production overlay requires a non-empty value, so the owner writes either the list or `open`, and an explicit `open` is a startup error without Turnstile keys and without `DAYBOOK_LEGAL_STATUS=final` (trimmed, exact) plus the seven other legal values valid as `legal.ts` reads them (after trimming Unicode white space: non-empty, at most 120 code points, no control character, `<` or `>`, and a real `YYYY-MM-DD` date), so placeholder legal text never ships and `/privacy` and `/terms` cannot answer 500; unset or empty stays open without them).
`config_test.go` and `apps/web/test/legal.test.ts` both run the cases in `apps/api/internal/config/testdata/legal-values.json`, so the API check and `legal.ts` cannot drift apart.
Only `POST /api/auth/register` reads it.
`register` also requires `"ageConfirmed": true`, else 400 `age_required` ("Confirm you are 13 or older to create an account."), checked after input validation and before the allowlist, so it costs no Argon2 or database work.
After those checks and before the register limiter, an address not on the list gets 403 `signup_closed` (counted in its own `signup-closed:<ip>` limit of 30 per 15 minutes, then 429), without Argon2 or any database access.

## Bot check

A bot check guards the three public endpoints that send mail, and sign-in past its per-email cap: `register`, `forgot-password`, `resend-verification` and `sign-in` take an optional `"botCheckToken"` that the server redeems through the `BotCheck` interface (Cloudflare Turnstile, `internal/auth/turnstile.go`).
The check is off, and the field ignored, unless `RequireBotCheck` sets one; `main.go` does so when `TURNSTILE_SECRET_KEY` is set.
`TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` must both be set or both be empty (a startup error otherwise; the api reads the site key only for that check).
When the secret is one of Cloudflare's three test secrets (`1x`, `2x` or `3x` followed by `0000000000000000000000000000000AA`), `Config.TurnstileTestKeys` is true and the api logs `Turnstile test secret in use` at Error level on start, because the always-pass secret silently turns the check off.
In `register` it runs after the `register:<ip>` limiter and before Argon2 and the database.
In `forgot-password` and `resend-verification` it runs after email validation and the `mail:<ip>` limiter (a reached IP limit still answers a silent 202 without calling Cloudflare) and before the per-email `reset:`/`verify:` limiter, so a failed check spends no per-email budget.
A bad, missing or reused token gives 400 `bot_check_failed` ("The bot check didn't pass. Try it again.").
Any other verify error, such as a Cloudflare outage, a timeout or a non-visitor error code, fails closed with 503 `bot_check_unavailable` ("The bot check isn't responding. Try again in a minute.") and logs `bot check` at Error level.

## Limits and account deletion

Auth and account JSON bodies are limited to 8 KiB, which fits the longest legal register body with a 2048-character token; the two passkey finish routes take 16 KiB, because a credential id can be 1023 bytes and appears base64url-encoded up to four times in a registration response.
Account deletion requires the current password and cascades to content, including subscriptions, journal versions, `media` rows, passkeys and passkey ceremonies; the hourly media sweep removes the account's photo and audio files and then its folder.
Each user has a 5-device cap.
The reminder claim is safe across several instances, and so is the once-a-day logging of the daily mail count, while the account limiter stays process-local.

## Verification and email links

Verification and email-change links expire after 24 hours; reset links after one hour; each email states its link's lifetime (from `tokenLifetime` in `routes.go`).
After sign-up the form is replaced by a "Check your email" view (focus moves to its heading; "Use a different email" restores the form).
The sign-up link (`#token=…&email=…`, the address added because the browser derives the auth secret from it) opens `/verify-email`, which does not post on load: it removes the URL hash, keeps the token and address in state, and asks for the sign-up password ("Verify and sign in"), and for the email too when a link from before this release has none.
On 200 it goes to `/dashboard`, or first to the recovery key setup when the account has no keys yet (see the web app); on `wrong_password` it shows the message and keeps the field; on `invalid_token` it shows the message and the resend form.
An email-change link (`purpose=email`) still verifies on load without a password.
Verifying a sign-up (`POST /api/auth/verify` with `token` and `password`, the auth secret) needs the password chosen at sign-up, so the link alone never activates an account, and signs the user in: 200 with the account JSON and the `daybook_session` cookie, as sign-in does.
A wrong password gets 401 `wrong_password` and keeps the link usable; an unknown or expired token gets 400 `invalid_token` without an Argon2 check.
Email-change confirmation (`purpose: "email"`) takes no password and answers 204.
Signing up again with an address that is still unverified replaces its name and password and deletes its earlier links in the same transaction (202 like a new sign-up); a verified address still gets 409 `email_in_use`.
When sign-up or an email change (`PUT /api/account/email`) cannot send its link (the SMTP server is down or refuses, for example over a daily quota), the API logs `send verification` or `send email verification` at Error level and answers 503 `mail_unavailable` ("We couldn't send the email right now. Try again in a while."); a failed SMTP `QUIT` after the server accepted the message counts as sent; the sign-up account stays unverified and signing up again later sends a new link, and the email stays unchanged until a link is confirmed.
The verify update only applies while the user's password hash equals the one just checked, so a re-registration that lands in between rolls it back with 400 `invalid_token`.
Resend works from sign-in, or from `/verify-email` when a verification link is missing, invalid or expired; email-change links are not resent there.
Tokens are random, single use, stored only as hashes, and placed in URL fragments so the browser sends them by POST.

## Sending mail

`apps/api/internal/auth/mail.go` sends through Mailpit by default.
It writes the `From` (with the optional `SMTP_FROM_NAME` as the display name), `To`, `Subject`, `Date`, `Message-ID` (random, on the `SMTP_FROM` domain), `MIME-Version` and UTF-8 `Content-Type` headers itself, because providers' spam filters penalise mail without them (this closes the private-launch spec's open `Date` / `Message-ID` item); the envelope sender stays the bare `SMTP_FROM`.
External SMTP uses STARTTLS and optional username/password; implicit TLS on port 465 is not supported.
Mailpit is a local capture inbox; no real mail is delivered with defaults.
To deliver real email during local development, fill the five required `SMTP_*` values (plus the optional `SMTP_FROM_NAME`, `Dearo` in `deploy/.env.example`) in ignored `deploy/.env`, restart the stack, and resend verification from sign-in for an existing unverified account.
Resend returns the same accepted response even on mail failure and logs that failure in the API.
Forgot-password and resend-verification answer 202 after their rate limits and bot check, and look the account up, issue the link and send it in the background (`mailLinkLater` in `routes.go`), so an existing account is answered as fast as an unknown address.
Links retain `DAYBOOK_ORIGIN`; the default localhost origin works only on the host computer.
Registration is invite-only when the allowlist holds addresses; an address not listed gets 403 `signup_closed`.
New accounts must verify by email, so `/` must not be publicised until the five required `SMTP_*` values (plus the optional `SMTP_FROM_NAME`) and a non-localhost `DAYBOOK_ORIGIN` are set.
