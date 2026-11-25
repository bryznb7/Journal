# Two-factor Sign-in Design

## Goal and boundary

**Problem:** a Dearo account is protected by its password alone. A password reused elsewhere and leaked is enough to read someone's journal, and Dearo is about to open sign-up to strangers.

**For:** a signed-in user who wants sign-in to also need a code from an authenticator app on their phone.

**In scope:**
- Time-based one-time codes (TOTP, RFC 6238: SHA-1, 6 digits, 30-second steps), set up from the Account page with a QR code or a typed key.
- Ten single-use recovery codes, shown once, for a lost phone; a new set can be made at any time.
- Turning two-factor sign-in off.

**Out of scope:** passkeys and WebAuthn, SMS or email codes, "remember this device", forcing two-factor sign-in on anyone, and an admin reset (support handles a locked-out user by hand from the contact address).

## Data

Migration `000013_add_two_factor` adds to `users`:
- `totp_secret bytea` (20 bytes) and `totp_enabled_at timestamptz`, both null while the feature is off.
- `totp_pending_secret bytea`: the secret of a setup the user has not confirmed yet.
- `totp_last_step bigint`: the last time step whose code signed in or confirmed a change, so a code cannot be used twice.

and a `recovery_codes` table (`user_id`, `code_hash` SHA-256, `used_at`), primary key (`user_id`, `code_hash`), cascading on account deletion.

Secrets are stored as they are, like journal text: an application key would sit on the same server. Full database backups are restic-encrypted; the per-account export never includes account records.

## Sign-in

`POST /api/auth/sign-in` takes an optional `code`.
After the password and verified-email checks, an account with two-factor sign-in on:
- without `code` gets 401 `two_factor_required` ("Enter the 6-digit code from your authenticator app.") and no session;
- with `code` is checked against the current, previous and next time step (step greater than `totp_last_step`), or, when the code is not six digits, against the unused recovery codes (case, spaces and hyphens ignored). A good TOTP code moves `totp_last_step`; a recovery code is marked used, both in one conditional update so two requests cannot spend the same code. A bad code gets 401 `invalid_code` ("That code didn't work. Check your authenticator app and try again.").
- Code checks have their own limit, 10 per account per 15 minutes (`totp:<user id>`), answering 429 `rate_limited`.

Password reset does not turn two-factor sign-in off: an email inbox alone must not get past it.

## Account routes

All behind the session middleware and the `manage:` limiter (10 per user per 15 minutes):
- `GET /api/account/two-factor` → `{enabled, recoveryCodesLeft}`.
- `POST /api/account/two-factor/setup` `{password}` → `{secret, uri}`: a new pending secret and its `otpauth://totp/Dearo:<email>?secret=…&issuer=Dearo` link. Refused with 409 `two_factor_on` while enabled.
- `POST /api/account/two-factor/enable` `{code}` → `{recoveryCodes}`: the code must match the pending secret. Turning it on signs out every other session.
- `POST /api/account/two-factor/disable` `{password, code}` → 204; the code may be a recovery code. Deletes the secret and the recovery codes.
- `POST /api/account/two-factor/recovery-codes` `{password}` → `{recoveryCodes}`: replaces every recovery code.

## Web

- Sign-in: after `two_factor_required` the form keeps the email and password and shows an "Authentication code" field (`autocomplete="one-time-code"`, numeric keyboard) with a note that a recovery code also works.
- Account page: a "Two-factor sign-in" card. Turning it on asks for the password, shows the QR code (drawn as SVG from the `otpauth` link with `qrcode-generator`, no image request) and the key for typing, then a code. The recovery codes follow with Copy and Download buttons. When on, the card offers "New recovery codes" and "Turn off".
- Help gains "Lost your phone?": use a recovery code, then turn two-factor sign-in off and on again; with no recovery code, write to the contact address.

## Privacy text

States that turning on two-factor sign-in stores its secret key and hashed recovery codes, removed when it is turned off or the account is deleted.

## Acceptance

1. With two-factor sign-in on, a correct password alone creates no session.
2. A correct current code signs in; the same code a second time is refused.
3. Each recovery code signs in once.
4. Setup is confirmed only by a code from the pending secret; turning it on signs other sessions out.
5. Turning it off needs the password and a code.
6. Code guesses are limited per account.
7. `bash scripts/ci.sh` passes.

## Decisions (Claude's call, owner can override)

- TOTP with recovery codes, no passkeys yet.
- 10 recovery codes of 10 characters, SHA-256 hashed.
- One extra runtime dependency, `qrcode-generator` (MIT, no dependencies), for the QR code.
- A password reset keeps two-factor sign-in on.
