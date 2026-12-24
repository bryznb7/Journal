# Two-factor sign-in

Use this page to look up how authenticator codes and recovery codes are stored, checked and replaced.
For the reasons, read [Why sign-in works this way](../explanation/sign-in-and-journal-keys.md).

## Method and storage

- Two-factor sign-in is opt-in TOTP (RFC 6238: HMAC-SHA-1, 6 digits, 30-second steps, one step of skew either side) with recovery codes, in `internal/auth/totp.go` and `twofactor.go`.
- Migration `000013` adds `totp_secret`, `totp_pending_secret` (20 bytes each), `totp_enabled_at` and `totp_last_step` to `users`, with a check that `totp_enabled_at` and `totp_secret` are set together, and the `recovery_codes` table (`user_id`, SHA-256 `code_hash`, `used_at`), which cascades on account deletion.
- Per-account backups never include account records, so the secret and recovery codes are only in full database dumps.

## At sign-in

- `POST /api/auth/sign-in` takes an optional `code`; for an account with a secret, after the password and verified-email checks, a missing code answers 401 `two_factor_required` with no session, and a wrong one 401 `invalid_code`.
- A six-digit code must match a step in the window that is later than `totp_last_step`, and the update that moves `totp_last_step` is conditional on it, so a code works once even under concurrent requests; any other code is normalised (lower case, no spaces or hyphens) and checked against the unused recovery codes, which a conditional update marks used.

## Turning it on, off and renewing codes

- Setup (`{password}`) stores a new pending secret and answers `{secret, uri}`, the base32 key and its `otpauth://totp/Nowment:<email>` link, or 409 `two_factor_on`; enable (`{code}`) needs a code from the pending secret (400 `invalid_code`, or 400 `setup_expired` without one), moves it to `totp_secret`, makes ten recovery codes (`xxxxx-xxxxx` from an alphabet without `0`, `1`, `i`, `l` or `o`, each character drawn uniformly by rejection sampling: random bytes of 248 or more are skipped) and answers `{recoveryCodes}`.
- Disable (`{password, code}`) accepts a TOTP or recovery code (400 `invalid_code` on these account routes, because the web app treats 401 as a lost session) and clears the secret and the recovery codes; recovery-codes (`{password}`) replaces every code.
  These routes use the `manage:` limiter, and a wrong password answers 401 `invalid_credentials`.
