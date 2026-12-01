# 0027. Reminders are empty Web Push requests signed with VAPID by the standard library, sent only to known push services

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

A reminder only has to wake the service worker, which shows fixed text.
A push with a payload needs RFC 8291 encryption and puts content on a third-party service, and a Web Push library would add a dependency for one signed `POST`.
The subscription endpoint comes from the browser, so the server sends requests to a URL a user chose.

## Decision

`push.Sender.Send` posts an empty body with `TTL: 3600`, `Urgency: normal` and an RFC 8292 VAPID `Authorization` header: an ES256 JWT whose `aud` is the endpoint's origin, `exp` 12 hours ahead and `sub` the configured subject, plus `k`, the public key.
Only `crypto/ecdsa` and `net/http` are used; there is no Web Push library.
Keys are P-256 in unpadded base64url: a 65-byte uncompressed public key, the form browsers take as `applicationServerKey`, and a 32-byte private key; `GenerateVAPIDKeys` returns that form (the API prints it for the `vapid-keys` argument) and `ParseKeys` refuses a pair whose public key does not belong to the private key.
`reminder.Parse` accepts an endpoint only over `https`, without user info or port, at `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `web.push.apple.com`, a `.push.apple.com` host or a `.notify.windows.com` host.
`push.NewClient` never follows redirects and gives up after ten seconds, so an allowed host cannot send the server elsewhere and a slow one cannot hold the tick.
`reminder.ParseDevice`, used by `POST` and `DELETE /api/reminder/device`, checks only the length and not the host, because sign-out may send a stale endpoint; those routes only read or delete the caller's own rows.

## Consequences

A new browser push service needs its host added to `pushEndpoint`.
Changing the VAPID key pair makes push services refuse existing subscriptions, so every device has to subscribe again.

## Code

- `apps/api/internal/push/push.go`: `Sender.Send`, `GenerateVAPIDKeys`, `ParseKeys`, `NewClient`
- `apps/api/internal/reminder/reminder.go`: `Parse`, `ParseDevice`, `pushEndpoint`
- `apps/web/public/sw.js`: the `push` listener
