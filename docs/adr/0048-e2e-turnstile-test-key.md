# 0048. The bot check e2e tests work around Cloudflare's test key and widget

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Related: [0008](0008-turnstile-verdicts.md), [0042](0042-turnstile-widget.md).

## Context

The bot check e2e tests run only with `DAYBOOK_E2E_TURNSTILE=1`, against an app started with Cloudflare's always-pass test site key `1x00000000000000000000AA`.
That key hands out the same token, `XXXX.DUMMY.TOKEN.XXXX`, every time, so a renewed token cannot be told apart from the spent one.
Cloudflare's script breaks when a page traps `window.turnstile` before the script has run.
The widget draws its iframe inside a closed shadow root, so a test cannot reach or measure the iframe.
The compact widget is 150×140 and the normal one 300×65.
The widget's iframe keeps a `blob:` request open, so a page that shows the widget never reaches Playwright's `networkidle`.

## Decision

The renewal test proves that `spent()` ran by counting `turnstile.reset` calls in a page global (`__resets`), not by comparing tokens.
It wraps `turnstile.reset` with `page.evaluate` after the page has loaded and the widget has rendered, never with an init script.
The size test measures the widget's host element (`.daybook-auth-form .bot-check > div`) and treats a height above 100px as the compact widget.
With the flag set, `settle` in `public-pages.spec.ts` waits for a non-empty `turnstile.getResponse()` on the pages in `WIDGET_PAGES` instead of `networkidle`; the token proves the script and the iframe loaded.

## Consequences

Comparing tokens, installing the reset wrapper in `addInitScript`, or measuring the iframe makes these tests fail or prove nothing.
A new page that shows the widget goes into `WIDGET_PAGES`.
If Cloudflare changes the widget sizes, the 100px threshold changes with them, together with `botCheckSize` in `features/account/bot-check.tsx`.

## Code

- `apps/web/e2e/auth.spec.ts`: tests "bot check token is sent and renewed after an error" and "bot check widget fits the sign-up card at …px"
- `apps/web/e2e/public-pages.spec.ts`: `settle`, `WIDGET_PAGES`
- `apps/web/features/account/bot-check.tsx`: `useBotCheck` (`spent`), `botCheckSize`
