# Auth forms

Use this page to look up how the sign-up, sign-in, verification and reset forms behave, with the bot check and passkeys.

## The forms

- `AuthPage` (`features/account/auth-page.tsx`) draws one leaf inside `PublicShell` with `accountLinks={false}`, and each form renders its own h1 through `AuthHead` (id `auth-title`, which labels the leaf and the form): "Welcome back", "Enter your code", "Create your Nowment", "Check your email", "Reset your password", "Choose a new password" and "Confirm your email"; each auth page sets its own `<title>`.
- Form errors are `role="alert"` and notices ("Verification email sent. Check your inbox.", the forgot-password and reset messages) are `role="status"`; sign-in shows "That email and password don’t match." for `invalid_credentials`, and sign-up words `signup_closed` and `email_in_use` its own way, other errors keeping the server's message.

## Two-factor code

- After `two_factor_required` the sign-in form hides the email and password (kept mounted, so they are sent again) and shows "Enter your code" with Back, "Signing in as `<email>` · Change" and an "Authentication code" field (`autocomplete="one-time-code"`) that also takes a recovery code; "Use a recovery code" swaps it for a "Recovery code" field and "Use your authenticator app" swaps it back.

## Bot check

- The sign-up, sign-in, forgot-password and verify-email pages call `await connection()` and pass `TURNSTILE_SITE_KEY` (trimmed, unset when empty) to their form per request, so changing the key needs a web restart but no rebuild.
- When it is set, `useBotCheck` (`features/account/bot-check.tsx`) loads Cloudflare's Turnstile script once per page and each form shows the widget just above its submit or resend button (sign-in only while unverified or after `bot_check_required`, verify-email only in the resend form).
- The button stays disabled until a token arrives, the token is sent as `botCheckToken`, and every response, success or failure, renews it with `spent()` because tokens are single use.
- A blocked script shows a message in `role="alert"` instead of a silently disabled button.
- Without the key the forms render no widget and the button is enabled.

## Passkey sign-in

- The sign-in email field's `autocomplete` is `username webauthn`, and when `passkeySupport` answers `ready` the form shows a secondary "Sign in with a passkey" button under Sign in (`usePasskeySignIn` in `features/account/passkey-sign-in.ts`).
- When the browser offers conditional mediation, the page starts a conditional request on load, so saved passkeys appear in the email field's autofill, and renews it every four minutes (`PASSKEY_RENEW_MS`), inside the five-minute ceremony.
  Both the first request and each renewal wait until the tab is visible (`whenSeen` in `lib/passkeys.ts`), so sign-in tabs left in the background do not use up the 50-per-IP limit on starting a passkey sign-in for everyone behind the same address.
- The button aborts that request and starts a modal one; a success leaves with a full page load to the return URL, and a failure shows the message in the form's alert, focuses the button and starts the conditional request again.
- A conditional request starts again by itself only after the server refused a passkey the person chose or after a button attempt ends, so a failing begin never loops.
- Browser errors read as plain words (`passkeyMessage`): a cancel says "No passkey was used. Try again, or sign in with your email and password.", an abort says nothing, and server refusals keep the server's message.

## Sign-up

- The sign-up form asks for a "Display name" (`autocomplete="nickname"`), the email and a password, and has a required age checkbox (13 or older, with parent or guardian agreement under the age of digital consent; it sends `ageConfirmed: true`) and, for the terms, a notice (not a checkbox) that creating an account means agreeing to both pages.
- After a `signup_closed` answer it also shows a note to sign up with the address the person who runs this Nowment added; the web app has no allowlist of its own, so the note cannot show before a refusal.

## Appearance

- The public toggle writes only `localStorage["daybook:theme"] = {appearanceMode}` through `savePublicTheme` in `lib/theme.ts`, and the signed-in shell overwrites that key at sign-in.
