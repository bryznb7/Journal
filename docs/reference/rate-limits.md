# Rate limits

Use this page to look up how often the account routes can be called, how each limit is counted, and when a counted address leaves memory.

## The limits

- Rate limits (HTTP 429 `rate_limited`, "Try again later.") use 15-minute windows: register 10 per IP and refused sign-ups (`signup-closed:<ip>`) 30 per IP; sign-in 50 per IP, 10 per email+IP and 50 per email, and a success clears only its email+IP key, as do a password reset and a password change for the address and the IP they come from; past the per-email cap, sign-in asks for the bot check instead of refusing (429 `bot_check_required`, "Too many sign-in attempts for this email. Complete the bot check, then sign in again."; the sign-in form then shows the widget above Sign in and sends `botCheckToken` with every later attempt), so failures from other addresses cannot lock the owner out, and it still answers 429 `rate_limited` when no bot check is configured; forgot-password and resend-verification 10 per email plus 20 per IP shared between them, answering a silent 202 unless the bot check is on and fails (400) or cannot run (503), and re-registering a still-unverified address spends the same 10-per-email budget (429 once used up, with the password swap rolled back); verify, reset-password and reset-password/key 20 per IP (`token:<ip>`), with reset checked before Argon2; account changes 10 per user, the passkey account routes, `PUT /api/encryption/recovery` and the password check of the encryption setup and begin included; passkey sign-in begin and finish 50 per IP each (`passkey-begin:<ip>`, `passkey:<ip>`), with no bot check; two-factor code checks 10 per account (`totp:<user id>`, `totpAttemptsMax`), at sign-in and when turning it off, cleared by a good code.
- Email-change mail has its own 24-hour budget (`emailChangeMax` 5, `emailChangeWindow`), counted per account and per new address after the password and email-in-use checks, because a successful account change clears the 10-per-user key.
- The per-address key is `email-change-to:` plus an HMAC-SHA256 of the address under a random key the api makes when it starts (`addressDigest`), so the 24-hour budget never holds the address itself.

## How they are counted

- `RunPrune`, which `main.go` starts and the server context stops, deletes expired entries every 30 seconds (`limitPruneInterval`) whether or not requests arrive, so a typed email or IP leaves memory at most 15.5 minutes after it was first counted, and `/privacy` states 16 minutes.
- IPv6 clients are bucketed by /64.
- An attempt is counted before it waits for password hashing, so one that ends in 503 `busy` still counts (see [Sign-in and sessions](sign-in-and-sessions.md)).
- The reminder claim is safe across several instances, and so is the once-a-day logging of the daily mail count, while the account limiter stays process-local.

## Checks and known limits

- `TestStatedLimits` (`internal/auth/stated_limits_test.go`) writes every number Help and `/privacy` quote from the auth code to `internal/auth/testdata/stated-limits.json`, measuring how long a limiter entry stays in memory, and `apps/web/test/help.test.ts` and `legal.test.ts` check both pages against that file; after changing one of those constants, delete the file and run the Go tests twice, then update the pages.
- Known limits: a shared NAT shares the per-IP buckets, and 5 or more IPs can reach one email's 50 cap and block its sign-in for 15 minutes.
