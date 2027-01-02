# Security headers and logs

Use this page to look up which security headers a response carries, who sets them, and what the logs may hold.

## Security headers

- Caddy's site address is `{$NOWMENT_SITE_ADDRESS::8080}` (plain `:8080` when unset) and every response carries a one-year `Strict-Transport-Security` and an enforcing `Content-Security-Policy`.
- Page responses get theirs from `apps/web/proxy.ts`, which mints a per-request nonce for `script-src` (`'unsafe-eval'` only in development); its matcher lists the real static files (`public/` and the three metadata routes), so an unknown dotted path such as `/index.html` renders the 404 page with a nonce, and a new `public/` file must be added to the matcher (`proxy.test.ts` fails otherwise).
- A page on the list in `apps/web/server/rendered-once.ts` is rendered once and kept, so its policy carries no nonce: in its place stand the SHA-256 hashes of the inline scripts that carried that render's own nonce, and nothing else changes in the policy ([ADR 0121](../adr/0121-a-page-is-rendered-once-per-web-container.md)).
  Every other page, and a kept one that has to be rendered for one visitor, has the nonce.
- The proxy also answers 404 for an invalid signed-in route param (see [404 pages](public-pages.md#404-pages) and ADR 0074).
- Caddy's `?Content-Security-Policy` is only the default for responses without one (the API, static files and `offline.html`), so a page never gets two.
  Both policies allow `blob:` in `img-src` (with `'self' data:`) and in `media-src 'self' blob:`, for the decrypted photos and audio the browser shows (ADR 0077).
- Caddy sets `Permissions-Policy: camera=(), microphone=(self), geolocation=(self), payment=(), usb=()` on every response and `proxy.ts` sets the same value on pages, so only this site may use the microphone and location and nothing may use the camera; `operations.test.ts` keeps the two equal and `proxy.test.ts` checks the page header.
- `script-src` has no `'unsafe-inline'` in either policy (`style-src` still allows it).
  Both policies pin Cloudflare Turnstile's host `https://challenges.cloudflare.com` for `script-src` and `frame-src`; `apps/web/features/legal/privacy-text.tsx` names the same host, so change both together.

## Logs

- A global Caddy `log default { exclude http.log.error http.handlers.reverse_proxy http.stdlib }` drops the proxy's error lines, which carry the URI, headers and client IP, so diagnose from `dc logs api web` and not from the proxy.
- Server logs are built to keep out your journal text and email address, and are deleted after 14 days.
- The 14 days come from `MaxRetentionSec=14day` and `SystemMaxUse=500M` in the owner's `/etc/systemd/journald.conf.d/dearo.conf`, and `/privacy` says the same.
- The log rule is kept by code: `auth.redactEmails` wraps the error text at the four auth log sites (resend, forgot, mail unavailable, internal error), `writeStorageError` logs only the SQLSTATE `code` and `constraint` for a Postgres error or the Go error type otherwise, and the web app has no `console.` calls (a test pins this).
- A request the client cancelled (a closed tab, an aborted fetch) is not an error: `auth.ClientGone` (the error wraps `context.Canceled` and the request's context is cancelled) makes `writeStorageError`, the auth internal error, the session lookup and touch, and the bot check answer 499 `client_closed_request` with no log line, so it never raises the ops alert (ADR 0017).
- Some error lines still carry raw non-request error text: the hourly purge, the mail count, the bot-check call, the session lookup and the push scheduler.
- A Postgres primary error message can also quote a value, which the terse setting does not remove.
