# 0029. Server pages read runtime settings per request

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Amended: 2027-01-02, the listed pages are rendered once per web container, so a setting is read on that render instead of every request ([ADR 0121](0121-a-page-is-rendered-once-per-web-container.md)).

## Context

The web image is built once and configured at start through environment variables that `deploy/compose.yaml` passes to the `web` service: `DAYBOOK_CONTACT_EMAIL`, the `DAYBOOK_LEGAL_*` values, `TURNSTILE_SITE_KEY`, `DAYBOOK_NOTICE`, `DAYBOOK_ANDROID_PACKAGE` and `DAYBOOK_ANDROID_CERT_SHA256`.
Next.js may prerender a server component that reads no request data during `next build`, where these variables are unset, and serve that output from then on.
A value read that way would be baked into the image, and an owner's change would need a rebuild.

## Decision

Every server page or route handler that reads a runtime setting from `process.env` first calls `await connection()` from `next/server`.
That makes it dynamic, so the setting is read from the environment on every request.
The pages are `/` (the site notice), `/privacy` and `/terms` (legal and contact settings), `/help` and `/delete-account` (the contact address), `/sign-in`, `/sign-up`, `/forgot-password` and `/verify-email` (the Turnstile site key), and the `/.well-known/assetlinks.json` route (the Android settings).

## Consequences

Changing one of these settings needs a web restart, never a rebuild.
These pages are rendered per request and are never served as static files.
The call's result is unused, so it looks removable; removing it can freeze the build-time (empty) value into the page.
A new page or route that reads `process.env` needs the same call.

## Code

- `apps/web/app/page.tsx`: `Home`
- `apps/web/app/privacy/page.tsx`: `PrivacyPage`
- `apps/web/app/terms/page.tsx`: `TermsPage`
- `apps/web/app/help/page.tsx`: `HelpPage`
- `apps/web/app/delete-account/page.tsx`: `DeleteAccountPage`
- `apps/web/app/sign-in/[[...sign-in]]/page.tsx`: `SignInPage`
- `apps/web/app/sign-up/[[...sign-up]]/page.tsx`: `SignUpPage`
- `apps/web/app/forgot-password/page.tsx`: `ForgotPasswordPage`
- `apps/web/app/verify-email/page.tsx`: `VerifyEmailPage`
- `apps/web/app/.well-known/assetlinks.json/route.ts`: `GET`
