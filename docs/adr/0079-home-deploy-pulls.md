# 0079. The home server pulls its releases from a branch that only passing CI moves

Status: Retired 2026-12-17: the home-server setup and its deploys were removed, so the files and README sections named below no longer exist.
Recorded: 2026-12-09.
Related: [0060](0060-home-overlay-tailscale-socket-directory.md), [0068](0068-postgres-major-upgrades-by-hand.md).

## Context

The owner's laptop holds every journal and is reachable only over their tailnet.
Deploying each green `main` commit by hand is slow, and the usual ways to automate it reach into the machine: a self-hosted Actions runner keeps a docker-group process that runs whatever a workflow says and uploads its logs to GitHub, and a push over Tailscale and SSH stores a tailnet key and an SSH key in GitHub secrets, so a leaked secret or a taken-over account is a shell on the journal server.
A release that adds a migration needs a person's judgement ([Deploy step 5](../how-to/deploy-a-release.md#steps)), and a rollback across one can lose data.

## Decision

GitHub only moves a branch: `.github/workflows/promote-home.yml` force-moves `release/home` to a `main` commit after its CI push run passes, never back to an older one unless the owner runs it by hand for a commit whose CI push run passed, and it holds no secret beyond `GITHUB_TOKEN`.
The laptop pulls: a systemd timer fetches `release/home` with the clone's read-only deploy key and runs `scripts/deploy-home.sh --poll`, which deploys only between 08:00 and 22:00 Asia/Taipei.
The script holds any release whose diff touches `apps/api/db/migrations/` until the owner runs it with `--allow-migrations`, backs up before it changes anything, and rolls back by itself only a release without migrations.
It records held and failed commits so the timer does not repeat them, and it prints step names and counts only.

## Consequences

The worst a taken-over GitHub account can do to the laptop is what a push to `main` can already do, and the laptop opens no port.
A deploy lands up to about 6 minutes after the promotion, and not at night.
Every migration release waits for the owner, and a non-additive one stays a hand-run Deploy with the timer stopped.
The laptop still builds its own images, so a deploy costs minutes of its CPU and some build cache.
Removing the ancestor check lets a late CI run move the laptop back to an older release; removing the hold lets a destructive migration run unattended; and running `up` with two Compose files publishes the proxy to the LAN (ADR 0060).

## Code

- `.github/workflows/promote-home.yml`: the job `if`, the ancestor check and the manual run's CI check
- `scripts/deploy-home.sh`: `poll`, `deploy`, `recover`
- `test/deploy-home.test.js`
- `apps/web/test/operations.test.ts`: "only a passing CI push on main promotes release/home, and the home deploy runs all three Compose files"
