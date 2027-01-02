# 0119. Health checks are rare once a service is up, and quick while it starts

Status: Accepted.
Recorded: 2027-01-02.
Related: [0016](0016-request-resource-bounds.md), [0084](0084-releases-are-semver-images-deployed-by-digest.md), [0094](0094-the-pc-stack-starts-again-with-docker.md).

## Context

`deploy/compose.yaml` checked db, api, web and proxy every 5 s, for as long as the stack ran.
Docker starts a process in the container for each check, which costs about 55 ms of CPU, and the web check also rendered the landing page.
On an idle stack that was about 29 s of CPU in 10 minutes, 4.8% of one core, and nine tenths of it was the checks.

Nothing acts on an unhealthy container once the stack runs: Docker restarts a container when it exits, `scripts/ops-alert.sh` reads the restart count, and the outside monitors ask `/` and `/api/health`.
The status is read in two places: `docker compose up` waits for it (`depends_on: service_healthy` and `up --wait`), and a person reads it in `docker ps`.

## Decision

Each check runs every 60 s once its service is healthy (`interval: 60s`), and every second while the service starts (`start_interval: 1s`).
Four services at 60 s cost a tenth of what they cost at 5 s; 30 s would save only about 5 times.

- **One failed check is enough, and each check tries five times.**
  Ten failed checks, as before, would take 10 minutes at this interval, and two would take up to 2 minutes.
  A single try would call a service unhealthy after one slow moment, and `up` refuses to go on past an unhealthy container.
  So `retries` is 1 and the command itself tries five times, 2 s apart, which ignores a failure shorter than about 8 s.
- **Ninety seconds to start.**
  Before, a service that did not answer was unhealthy 55 to 90 s after its start.
  `start_period: 90s` is never shorter than that, so a slow database recovery has at least as long as it had.
- **The web check reads `offline.html`.**
  The Next.js server sends that file itself, so a stopped or stuck server fails the check.
  A rendered page would prove more, and cost 0.2 s of CPU in 10 minutes, which brings the saving just under 10 times.
  `/` is rendered by `scripts/ops-check.mjs` after each deploy and by the uptime monitor every 5 minutes.
- **The database check asks over TCP.**
  On a first start, the postgres image runs a temporary server that listens on the Unix socket only, and `pg_isready` without `-h` calls it ready.
  The migration then connects too early and `up` fails, which a check every second would meet more often.
- **Explicit `start_interval`, so Docker Engine 25 or later.**
  Without it, engines before 27 wait 60 s for the first check, and each later service waits for the one before it.

## Consequences

A service that stops answering shows as unhealthy after 10 to 90 s; before, it was 45 to 85 s.
A service that recovers without a restart shows as unhealthy for up to 60 s more; before, it was 5 s.
So `docker compose up` can stop with `container ... is unhealthy` just after a database outage that the api lived through, although the app works; a minute later the same command passes.
No documented procedure does that, because each one stops or recreates the api too.
A service that runs but never answers makes the first `up` give up after about 100 s; before, it was about 60 s.
On a Docker Engine older than 25, `up` refuses the file and leaves the running containers alone.
The first visitor after a web restart waits about 150 ms longer for a page, because no check has rendered one before.

## Code

- `deploy/compose.yaml`: the `healthcheck` of db, api, web, proxy and mailpit.
- `deploy/compose.prod.yaml`: the `healthcheck` of proxy, which takes its times from the base file.
- `apps/web/test/operations.test.ts`: "health checks are rare once a service is up, quick while it starts, and report a failure on the first failed check".
