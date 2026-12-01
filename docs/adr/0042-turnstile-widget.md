# 0042. The bot check loads Turnstile once per page and uses the compact widget below 300px

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Related: [0008](0008-turnstile-verdicts.md), [0048](0048-e2e-turnstile-test-key.md).

## Context

The sign-up, sign-in, forgot-password and verify-email forms show Cloudflare's Turnstile widget when a site key is set.
Several forms can mount on one page, the script can fail to load, and Cloudflare's flexible widget size has a 300px minimum width.

## Decision

`loadTurnstile` adds one script tag per page and shares its promise among widgets; a failed load is forgotten and its tag removed, so a later mount can try again.
`botCheckSize` picks the compact widget for a card narrower than 300px and the normal one otherwise.

## Consequences

A narrow phone layout gets the compact widget rather than an overflowing one.

## Code

- `apps/web/features/account/bot-check.tsx`: `loadTurnstile`, `botCheckSize`, `useBotCheck`
