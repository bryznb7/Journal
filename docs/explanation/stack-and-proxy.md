# Why the stack and proxy are arranged this way

A Nowment stack is a handful of containers with one door.
Caddy is that door: every page and every API request goes through it, and it sends `/api/*` to the Go API and everything else to the web server.
The API, the web server and the database publish no port of their own.
The one exception is on a developer's computer, where Mailpit also shows its inbox to that computer only.

For the containers, ports and volumes themselves, read [Compose stack](../reference/compose-stack.md); for how the parts fit the encryption boundary, read [Why Nowment is built this way](architecture.md).

## Who the visitor is

Rate limits count by address, so the API has to know whose request it is answering.
Behind a proxy that is not obvious, because every connection the API sees comes from Caddy.
`NOWMENT_TRUST_PROXY` defaults to off, so the API uses the connection's `RemoteAddr` and ignores forwarded headers, the right setting for a directly exposed API.
Compose hard-codes `NOWMENT_TRUST_PROXY` on (the API publishes no port, so Caddy is its only client): Caddy sets `X-Real-IP` from `{client_ip}`, overwriting any client value, and the API reads that header for its rate limits.
Trusting that header is safe only because nothing but Caddy can reach the API ([ADR 0007](../adr/0007-client-address.md)).
Adding another layer in front moves the problem one step out:
A CDN or tunnel in front of Caddy needs a global `servers { trusted_proxies static <its ranges> }` block in `deploy/Caddyfile`, plus `client_ip_headers` when it sends the visitor's address in a header other than `X-Forwarded-For`; without them `{client_ip}` is the CDN's address and every visitor shares one bucket.

## Why the proxy compresses only some answers

The API's answers are JSON, and they shrink a lot: a list of dates to a fifth or less, a list of encrypted thoughts to two thirds.
Caddy compresses them on the way out, so a person on a slow connection waits for fewer bytes.
It leaves out everything under `/api/auth/`, `/api/account/` and `/api/encryption/`, and every answer to a write.
The length of a compressed answer can reveal what is in it when an attacker can mix their own text into it, so an answer that can hold a secret is never compressed ([ADR 0104](../adr/0104-the-proxy-compresses-api-reads-that-hold-no-secret.md)).
Photos and audio are encrypted bytes that would not shrink, so they pass through unchanged.

## Why the server never builds

The images that run in production are the ones built for the release, after its checks passed.
A server that built its own could end up with something slightly different, so the production overlay removes the build step and names each image by its digest ([ADR 0084](../adr/0084-releases-are-semver-images-deployed-by-digest.md)).
The cost is that a fix in a base image waits for a release.

## Why a PostgreSQL major is never automatic

PostgreSQL major versions are ignored in `deploy/` too (ADR 0068): a new major cannot start on the previous major's data directory, so a major upgrade is a dump-and-restore done by hand, never a version-update pull request.

## Why the proxy logs so little

An error line from the proxy would carry the address a visitor asked for, the request headers and the visitor's IP address.
Nowment's logs are meant to hold codes and never people ([ADR 0051](../adr/0051-logs-carry-no-personal-data.md)), so those lines are dropped, and a fault is found through the API and web logs instead.
