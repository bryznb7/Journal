# Account email

Use this page to look up what the verification, reset and email-change links do, and how Nowment sends mail.
To receive real mail while developing, follow [Send real email from a local stack](../how-to/send-real-email-from-a-local-stack.md).

## Verification and email links

- Verification and email-change links expire after 24 hours; reset links after one hour; each email states its link's lifetime (from `tokenLifetime` in `routes.go`).
- After sign-up the form is replaced by a "Check your email" view (focus moves to its heading; "Use a different email" restores the form).
- The sign-up link (`#token=…&email=…`, the address added because the browser derives the auth secret from it) opens `/verify-email`, which does not post on load: it removes the URL hash, keeps the token and address in state, and asks for the sign-up password ("Verify and sign in"), and for the email too when a link from before this release has none.
- On 200 it goes to `/dashboard`, or first to the recovery key setup when the account has no keys yet (see [Encryption in the app](encryption-in-the-app.md#setting-up-and-renewing-the-recovery-key)); on `wrong_password` it shows the message and keeps the field; on `invalid_token` it shows the message and the resend form.
- An email-change link (`purpose=email`) still verifies on load without a password.
- Verifying a sign-up (`POST /api/auth/verify` with `token` and `password`, the auth secret) needs the password chosen at sign-up, so the link alone never activates an account, and signs the user in: 200 with the account JSON and the `nowment_session` cookie, as sign-in does.
- A wrong password gets 401 `wrong_password` and keeps the link usable; an unknown or expired token gets 400 `invalid_token` without an Argon2 check.
- Email-change confirmation (`purpose: "email"`) takes no password and answers 204.
- Signing up again with an address that is still unverified replaces its name and password and deletes its earlier links in the same transaction (202 like a new sign-up); a verified address still gets 409 `email_in_use`.
- When sign-up or an email change (`PUT /api/account/email`) cannot send its link (the SMTP server is down, goes silent, or refuses, for example over a daily quota), the API logs `send verification` or `send email verification` at Error level and answers 503 `mail_unavailable` ("We couldn't send the email right now. Try again in a while."); a failed SMTP `QUIT` after the server accepted the message counts as sent; the sign-up account stays unverified and signing up again later sends a new link, and the email stays unchanged until a link is confirmed.
- The verify update only applies while the user's password hash equals the one just checked, so a re-registration that lands in between rolls it back with 400 `invalid_token`.
- Resend works from sign-in, or from `/verify-email` when a verification link is missing, invalid or expired; email-change links are not resent there.
- Tokens are random, single use, stored only as hashes, and placed in URL fragments so the browser sends them by POST.

## Sending mail

- `apps/api/internal/auth/mail.go` sends through Mailpit by default.
  It writes the `From` (with the optional `SMTP_FROM_NAME` as the display name), `To`, `Subject`, `Date`, `Message-ID` (random, on the `SMTP_FROM` domain), `MIME-Version` and UTF-8 `Content-Type` headers itself, because providers' spam filters penalise mail without them (this closes the private-launch spec's open `Date` / `Message-ID` item); the envelope sender stays the bare `SMTP_FROM`.
- External SMTP uses STARTTLS and an optional username and password; implicit TLS on port 465 is not supported.
- Opening the connection may take 10 seconds and the whole SMTP conversation after it 30 seconds; a send that takes longer fails like a refused one, unless the server had already accepted the message ([ADR 0013](../adr/0013-smtp-delivery.md)).
- Mailpit is a local capture inbox; no real mail is delivered with defaults.
- Resend returns the same accepted response even on mail failure and logs that failure in the API.
- Forgot-password and resend-verification answer 202 after their rate limits and bot check, and look the account up, issue the link and send it in the background (`mailLinkLater` in `routes.go`), so an existing account is answered as fast as an unknown address.
- Links retain `NOWMENT_ORIGIN`; the default localhost origin works only on the host computer.
- New accounts must verify by email, so `/` must not be publicised until the five required `SMTP_*` values (plus the optional `SMTP_FROM_NAME`) and a non-localhost `NOWMENT_ORIGIN` are set.
