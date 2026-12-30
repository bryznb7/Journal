# Sign-up and the bot check

Use this page to look up who may register, in which order the checks run, and what the bot check answers.

## Invite-only sign-up

- Registration can be invite-only: `NOWMENT_SIGNUP_ALLOWLIST` is a comma-separated list of email addresses (each trimmed, lowercased, valid, at most 254 characters; the single word `open`, any case, means anyone may sign up; unset or empty also means open for local development; any bad entry, including `open` mixed with addresses, is a startup error; the production overlay requires a non-empty value, so the owner writes either the list or `open`, and an explicit `open` is a startup error without Turnstile keys and without the seven legal values valid as `legal.ts` reads them (after trimming Unicode white space: non-empty, at most 120 code points, no control character, `<` or `>`, and a real `YYYY-MM-DD` date), so placeholder legal text never ships and `/privacy` and `/terms` cannot answer 500; unset or empty stays open without them).
- `config_test.go` and `apps/web/test/legal.test.ts` both run the cases in `apps/api/internal/config/testdata/legal-values.json`, so the API check and `legal.ts` cannot drift apart.
- Only `POST /api/auth/register` reads it.
- `register` also requires `"ageConfirmed": true`, else 400 `age_required` ("Confirm you are 13 or older to create an account."), checked after input validation and before the allowlist, so it costs no Argon2 or database work.
- After those checks and before the register limiter, an address not on the list gets 403 `signup_closed` (counted in its own `signup-closed:<ip>` limit of 30 per 15 minutes, then 429), without Argon2 or any database access.
- Registration is invite-only when the allowlist holds addresses; an address not listed gets 403 `signup_closed`.

## Bot check

- A bot check guards the three public endpoints that send mail, and sign-in past its per-email cap: `register`, `forgot-password`, `resend-verification` and `sign-in` take an optional `"botCheckToken"` that the server redeems through the `BotCheck` interface (Cloudflare Turnstile, `internal/auth/turnstile.go`).
- The check is off, and the field ignored, unless `RequireBotCheck` sets one; `main.go` does so when `TURNSTILE_SECRET_KEY` is set.
- `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` must both be set or both be empty (a startup error otherwise; the api reads the site key only for that check).
- When the secret is one of Cloudflare's three test secrets (`1x`, `2x` or `3x` followed by `0000000000000000000000000000000AA`), `Config.TurnstileTestKeys` is true and the api logs `Turnstile test secret in use` at Error level on start, because the always-pass secret silently turns the check off.
- In `register` it runs after the `register:<ip>` limiter and before Argon2 and the database.
- In `forgot-password` and `resend-verification` it runs after email validation and the `mail:<ip>` limiter (a reached IP limit still answers a silent 202 without calling Cloudflare) and before the per-email `reset:`/`verify:` limiter, so a failed check spends no per-email budget.
- A bad, missing or reused token gives 400 `bot_check_failed` ("The bot check didn't pass. Try it again.").
- Any other verify error, such as a Cloudflare outage, a timeout or a non-visitor error code, fails closed with 503 `bot_check_unavailable` ("The bot check isn't responding. Try again in a minute.") and logs `bot check` at Error level.
