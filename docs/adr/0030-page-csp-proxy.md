# 0030. Page CSP comes from proxy.ts with a per-request nonce and no strict-dynamic

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Amended: 2027-01-02, a kept page carries the hashes of its own inline scripts in place of the nonce ([ADR 0121](0121-a-page-is-rendered-once-per-web-container.md)).

## Context

Pages get their `Content-Security-Policy` from `apps/web/proxy.ts`, which mints a nonce per request, while static files and the API keep Caddy's default policy.
The bot check loads Cloudflare Turnstile, whose runtime script is allowed by its host, `https://challenges.cloudflare.com`.
Next reads the proxy's `config` statically at build time.

## Decision

`script-src` lists `'self'`, the nonce and the Turnstile host, without `'strict-dynamic'`, because browsers that honour `'strict-dynamic'` ignore host allowlists and would block Turnstile.
The matcher excludes the real static files by name, not by a generic dot rule, because any other path, dotted or not, is a page (an unknown one renders `not-found.tsx`) that needs the nonce.
The matcher stays a string literal, because Next cannot evaluate an expression there.

## Consequences

A script loaded from another host must be added to `script-src` by host.
A new file in `public/` must be added to the matcher; `apps/web/test/proxy.test.ts` fails otherwise.

## Code

- `apps/web/proxy.ts`: `proxy`, `config`
