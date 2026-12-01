# 0007. Rate limits key on X-Real-IP only behind Caddy, and on an IPv6 client's /64

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Related: [0005](0005-sign-in-lockout.md), [0006](0006-mail-and-signup-budgets.md).

## Context

Every per-IP rate limit in `internal/auth` is only as strong as the address it keys on.
Behind the Compose proxy the connection's `RemoteAddr` is Caddy's container address, so all visitors would share one bucket; a forwarded-address header fixes that only when no client can set it.
A header the client controls, such as `X-Forwarded-For` passed through unchanged, lets an attacker pick a new address for every request and skip the per-IP limits entirely.
An IPv6 host usually gets a whole /64 from its provider and can use any address in it, so keying on the full 128-bit address gives one host billions of buckets.

## Decision

`Service.clientIP` uses the connection's `RemoteAddr` and reads `X-Real-IP` only when the service was built with `trustProxy` (`DAYBOOK_TRUST_PROXY`) and the header parses as an IP; it never reads `X-Forwarded-For`.
Trusting `X-Real-IP` is safe only because Caddy sets it with `header_up X-Real-IP {client_ip}`, which overwrites any value the client sent, and because the api publishes no port, so Caddy is its only client.
An IPv6 address is reduced to its /64 prefix, so one host cannot rotate addresses inside its own prefix; an IPv4 address is used whole.

## Consequences

`DAYBOOK_TRUST_PROXY` must stay off for an api that clients can reach directly, and on only behind a proxy that overwrites `X-Real-IP`.
If a CDN or tunnel sits in front of Caddy, Caddy needs `trusted_proxies` for it, or `{client_ip}` becomes the CDN's address and every visitor shares one bucket again.
Everyone on one IPv6 /64, or behind one IPv4 NAT, shares the per-IP buckets.
Because the key is a masked prefix rather than the visitor's address, the bot check does not send it to Cloudflare as `remoteip` (see the ADR on Turnstile verdicts).

## Code

- `apps/api/internal/auth/auth.go`: `Service.clientIP`
- `deploy/Caddyfile`: the `header_up X-Real-IP {client_ip}` line in the `@api` handler
- `apps/api/internal/auth/auth_test.go`: `TestClientIP`
