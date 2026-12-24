# Load test

Use this page to look up what `scripts/load-test.mjs` does, what it needs, and how it reports.
To run it, follow [Load test](../how-to/operate-the-server.md#load-test) in Operate the server.

- `scripts/load-test.mjs` is the pre-launch load test: it registers users (50 a minute for 10 minutes by default) with a random 32-byte auth secret as the password, verifies each through Mailpit, sets up its journal keys with random envelopes (`POST /api/encryption/setup`), and keeps them writing random envelopes and reading, checking for 5xx responses, p95 latency and a live `/api/health`.
  It needs a stack with Cloudflare's Turnstile test keys, because every sign-up sends the test pair's dummy token `XXXX.DUMMY.TOKEN.XXXX`, and a Mailpit to read the verification links.
  It prints one JSON line `{registers,verified,requests,statuses,healthFails,p50Ms,p95Ms}` and exits 0 when no request answered 5xx or an unexpected status, every health check passed, every registered user verified and set up keys, and p95 is within `--p95-ms` (default 1500), 1 when a check failed and 2 on bad arguments.
  It runs only against the throwaway Compose project `daybook-1d-load`, never the live stack: `deploy/compose.load.yaml` runs the release's api and web images by digest with `build: !reset null` and `pull_policy: missing`, and it also resets `proxy` and `mailpit` to `ports: !reset []` (Compose 2.24 or later), so the overlay publishes no ports; [Load test](../how-to/operate-the-server.md#load-test) holds the three commands (`up -d --no-build` and `down -v`, both with `--env-file ~/daybook-load.env`, around the `node:24-alpine` run).
  It skips Caddy, TLS and a full database.
