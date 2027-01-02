# Compose stack

Use this page to look up which containers, images, volumes and ports a Nowment stack has, locally and in production.
For the reasons, read [Why the stack and proxy are arranged this way](../explanation/stack-and-proxy.md).

## The base stack

- `start.cmd` starts Docker Compose project `nowment-self` from `deploy/compose.yaml` and `deploy/compose.self.yaml`, stopping the older `daybook-local` project first without deleting its volume.
  It starts nothing and names the [data move](../how-to/move-the-pc-to-the-nowment-names.md) while a `daybook-self` container exists, or while that project's database or media volume exists without both new ones.
- `deploy/compose.self.yaml` sets `restart: unless-stopped` on db, api, web, proxy and Mailpit, so Docker starts them again when Docker Desktop or the PC restarts, unless they were stopped by hand; the one-shot migration has no restart policy ([ADR 0094](../adr/0094-the-pc-stack-starts-again-with-docker.md)).
- `deploy/compose.yaml` sets no restart policy, so the e2e, throwaway and design stacks built from it stay stopped after a restart.
- Compose takes each `NOWMENT_*` value from `deploy/.env`, or from its old `DAYBOOK_*` name when the new one is missing or blank, and passes only new names to the containers ([Old names](settings.md#old-names)).
- The active browser origin defaults to `http://127.0.0.1:4318`.
- `deploy/compose.yaml` runs PostgreSQL 18 (started with `-c log_error_verbosity=terse -c log_min_error_statement=panic`, so error logs drop DETAIL lines such as `Key (email)=(...)` and the failing statement), a one-shot SQL migration container, the Go API, Next.js, Caddy, and Mailpit.
- Caddy routes `/api/*` to Go and all other paths to Next.js.
- Compose sets the api's `NOWMENT_MEDIA_DIR` to `/data/media` and mounts the `nowment-media` named volume there; `apps/api/Dockerfile` creates `/data/media` owned by the `nowment` user (100, group 101, the numbers the `daybook` user had) with mode 700, and Docker copies that owner and mode into a new, empty volume, so the api can write photos and audio there.
  Keep these two numbers: a volume that was filled before holds files that only this owner can read, so another number would hide every photo and recording from the api.
- Mailpit's browser inbox is exposed only on `127.0.0.1:8025` in the base file (the production overlay publishes no Mailpit port); its SMTP port 1025 is internal to Compose.
- `deploy/compose.e2e.yaml` is for the browser tests only: it moves the app to `127.0.0.1:24318` and the inbox to `127.0.0.1:24319`, and keeps the mail in that inbox ([End-to-end tests](end-to-end-tests.md#the-stack)).
- The active PostgreSQL data (`nowment-postgres`), the photo and audio files (`nowment-media`) and the Mailpit data (`nowment-mail`) have separate named volumes.

## Production overlay

- `deploy/compose.prod.yaml` is the production overlay, run as `-f deploy/compose.yaml -f deploy/compose.prod.yaml`: it requires `NOWMENT_VERSION`, `NOWMENT_API_DIGEST`, `NOWMENT_WEB_DIGEST`, `NOWMENT_ORIGIN`, `NOWMENT_SIGNUP_ALLOWLIST` and `POSTGRES_PASSWORD` from `deploy/.env` (`config -q` fails if any is empty under both names), runs the release images `ghcr.io/bryznb7/nowment-api` and `ghcr.io/bryznb7/nowment-web` by digest, sets `restart: unless-stopped` and the `journald` log driver (retention is the host's journald config), makes the API depend only on the finished migration, passes `NOWMENT_ORIGIN` to Caddy as `NOWMENT_SITE_ADDRESS` so it obtains HTTPS certificates itself (volumes `caddy_data` and `caddy_config`), publishes 80, 443 and 443/udp, probes Caddy's admin endpoint on `127.0.0.1:2019` for health (so the proxy stays healthy through a database outage in production), and moves Mailpit to the `dev-mail` profile so it does not run.
- Each release image is named `<image>:${NOWMENT_VERSION}@${NOWMENT_<APP>_DIGEST}`: Compose pulls and runs it by the digest, and the 12-character commit tag only keeps the commit visible in `docker ps`.
  The three values are the lines of the release's `release.env` asset, which the `Images` workflow writes when it pushes the images (see [CI and release workflows](ci-and-release-workflows.md#release-and-images)).
- The overlay resets `build:` with `build: !reset null` and sets `pull_policy: missing`, so the server never builds an image: it pulls a missing one from GitHub Container Registry, which needs the `docker login ghcr.io` that launch step [O3](../how-to/launch-the-production-server.md#launch-in-order) sets up.
- `deploy/compose.load.yaml` runs the same images the same way for the load test, with the values from `~/nowment-load.env`.

## Health

- The db, api, web, proxy and Mailpit health checks in `deploy/compose.yaml` all use the same times: a check every second while a container starts (`start_interval`), a check every 60 s once it is healthy (`interval`), and no failure counted in the first 90 s (`start_period`).
  Each check tries up to five times, 2 s apart, within 30 s, and one failed check marks the container unhealthy (`retries: 1`) ([ADR 0119](../adr/0119-health-checks-are-rare-once-a-service-is-up.md)).
- A service that stops answering shows as unhealthy after 10 to 90 s, and a service that recovers without a restart shows as healthy again within about a minute.
  Until then, `up` can stop with `container ... is unhealthy` although the service answers; run it again a minute later.
- `start_interval` needs Docker Engine 25 or later.
  On an older engine, `up` stops with `can't set healthcheck.start_interval as feature require Docker Engine v25 or later` and leaves the running containers as they are.
- The web check reads `offline.html`, a file the Next.js server sends itself, so it proves that the server answers and not that a page renders.
  In production, `scripts/ops-check.mjs` and the uptime monitor on `/` prove that.
- The db check asks over TCP (`pg_isready -h 127.0.0.1`), because the temporary server of a first start answers on the Unix socket before the real one accepts connections.
- The api turns unhealthy on a database outage in every stack, because its health check calls `/api/health`, which pings the database; the proxy does so only in the local base stack, whose proxy probe also goes through `/api/health`.

## Image pins and version updates

- The proxy image is pinned to an exact `caddy:2.x.y-alpine` tag, and `apps/web/Dockerfile` pins both stages to an exact `node:26.x.y-alpine3.24` tag (Dependabot proposes the bumps).
- `.github/dependabot.yml` opens weekly version-update pull requests for the Docker images in `apps/api`, `apps/web` and `deploy/`.
- A base-image update in `apps/api` or `apps/web` reaches the server only with the next release, because the server runs the images the `Images` workflow built for a release.
- `.github/dependabot.yml` also opens one grouped pull request a month, which `/sdlc deps` works through, for the Go modules in `apps/api`, one for the npm packages in `apps/web`, and monthly ones for the GitHub Actions in `.github/workflows/`; ESLint and TypeScript major versions are ignored, because the plugins that `eslint-config-next` pulls in accept ESLint 9 only and TypeScript below 6.1 only, and TypeScript 7's package no longer exports the compiler API that `scripts/comments.mjs` parses with.
