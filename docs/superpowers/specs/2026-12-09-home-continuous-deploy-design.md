# Continuous Deploy to the Home Server Design

## Goal and boundary

Problem: the owner runs Dearo on their own Linux laptop over Tailscale (README "Home server (Tailscale)"), and every release is the hand-run README Deploy: back up, check out, set `DAYBOOK_VERSION`, build, `up`, recreate the proxy when `deploy/` changed, check, prune.
GitHub Actions already runs `bash scripts/ci.sh`, the security job and the e2e suite on every pull request and every push to `main` (`.github/workflows/ci.yml`).
The owner wants a commit that lands on `main` and passes CI to reach the laptop without the hand-run steps.

In scope:
1. A promotion step in GitHub: when CI passes on a `main` commit, a workflow moves a `release/home` branch to that commit.
2. `scripts/deploy-home.sh`: the README Deploy steps as one script on the laptop, with a lock, a backup first, a migration hold, a health check and an automatic rollback for releases without migrations.
3. A systemd timer on the laptop that polls `release/home` with the read-only deploy key the clone already uses, and runs the script when the branch moved.
4. A fourth Healthchecks check, "deploy", so a failed or held deploy reaches the owner's phone.
5. README, `docs/codebase/operations.md`, `docs/codebase/testing.md` and an ADR for the pull model.

Non-goals: the VPS runbook (it keeps the hand-run Deploy); building images in GitHub or a container registry (Open question 4); automatic deploys of releases that add a migration (Open question 2); automatic rollback of a release with migrations; any change to `scripts/backup-postgres.sh`, `scripts/ops-alert.sh`, the Compose files or the Caddyfile; any action on the laptop or the live stack by agents.

## Current evidence

- README "Home server (Tailscale)": the laptop sits behind the ISP's shared addressing, SSH is allowed only on `tailscale0`, and the stack is reachable only from the owner's tailnet devices.
- README O3: the laptop's `~/daybook` is a clone made with a read-only deploy key, so `git fetch` already works there with no new credential.
- README Deploy steps 1 to 8 are the sequence to automate; step 5 splits additive releases (`dc build --pull`, `dc up -d`) from non-additive ones (`dc stop api web` first), and that judgement is the owner's today.
- README Rollback "No migration in the release": `git checkout <prev>`, set `DAYBOOK_VERSION=<prev>`, `dc up -d --no-deps --force-recreate proxy`, `dc up -d --no-build`, in that order; the last three image tags are kept.
- README "Home dc": on the laptop `dc` is three files, and running `up` with only two publishes 80 and 443 to the LAN; the new script must define the three-file `dc` itself.
- `scripts/backup-postgres.sh` exits 0 and writes an `OK` line as the last line of `data/backups/backup.log` only on a good run, and the first line of the dump's `.counts` is `migration|<v>|f`.
- `apps/api/db/migrations/` holds the numbered `*.up.sql` and `*.down.sql` pairs that the `migrate` service mounts read-only (`deploy/compose.yaml:23-28`).
- `.github/workflows/ci.yml` grants `contents: read` only and has jobs `ci`, `security` and `e2e`; the repository is private.
- README Operations: Healthchecks checks report by phone push, and their ping URLs are secrets kept in `~/.daybook-backup.env`.

## Behavior

1. **Promotion in GitHub.** New `.github/workflows/promote-home.yml`, triggered by `workflow_run` of `CI` with `types: [completed]` on branch `main`.
   It runs only when the run's `conclusion` is `success` and its `event` is `push` (never `schedule` or `pull_request`), and the job holds `contents: write` and `actions: read` and nothing else.
   It force-moves `release/home` to the run's `head_sha` only when that commit is a descendant of the branch's current commit (`git merge-base --is-ancestor`), so an older run finishing late never moves the branch back.
   A `workflow_dispatch` input `sha` lets the owner promote a given `main` commit by hand (to create the branch, or to roll back to an older commit), which skips the ancestor check but requires a successful CI push run for that commit.
   The workflow checks out no code it runs and needs no secret beyond `GITHUB_TOKEN`.
2. **Poll on the laptop.** `daybook-deploy.timer` fires every 5 minutes (`OnUnitActiveSec=5min`, `RandomizedDelaySec=60`) and starts `daybook-deploy.service`, a oneshot running as the `daybook` user in `~/daybook`.
   The service runs `git fetch --quiet origin release/home`, compares `FETCH_HEAD` with the commits recorded in `data/deploy/current`, `held` and `failed`, and does nothing (no ping, no log line) when it equals any of them, so a held or failed release is not retried every 5 minutes.
3. **Deploy script.** `scripts/deploy-home.sh <sha>`, also usable by hand, uses `set -eu`, umask 077, an EXIT trap and a lock directory `data/deploy/lock` holding its pid (a second run exits 0 at once; a lock whose pid is gone is taken over), rather than `flock`, so the root test runs the same in Git Bash on the owner's PC.
   It defines `dc` with all three Compose files.
   In order:
   1. Refuses a dirty working tree (`git status --porcelain` not empty) and a `<sha>` that is not a 40-hex commit.
   2. Lists the migration files the release adds, changes or removes: `git diff --name-only <current> <sha> -- apps/api/db/migrations/`.
      If the list is not empty, the release is held (Open question 2), before any backup: the script writes `<sha>` to `data/deploy/held`, appends `HELD migrations=<count> <sha>` to `data/deploy/deploy.log`, pings the deploy check's `/fail` with the body `held migrations=<count>`, and exits 0 without checking out anything.
      `scripts/deploy-home.sh --allow-migrations <sha>`, run by the owner after reading the release, skips the hold and treats the release as additive (README Deploy step 5); a non-additive release stays a hand-run Deploy.
   3. Runs `scripts/backup-postgres.sh`; a non-zero exit stops the deploy before any change.
   4. `git checkout --detach <sha>`, then writes `DAYBOOK_VERSION=<sha12>` into `deploy/.env` by replacing that one line (a missing line is an error, so no other setting is touched or printed).
   5. `dc build --pull`, then `dc up -d`; if `git diff --quiet <current> <sha> -- deploy/` fails, also `dc up -d --no-deps --force-recreate proxy`.
   6. Health: within 180 seconds, `curl -fsS https://<ts host>/api/health` (host read from `DAYBOOK_ORIGIN` in `deploy/.env`) must return a body holding `"ok":true` (it may also hold `mailNearLimit`), and `docker run --rm --network host -v "$PWD/scripts:/s:ro" node:24-alpine node /s/ops-check.mjs <origin>` must exit 0.
   7. On success: writes `<sha>` to `data/deploy/current`, keeps the previous value in `data/deploy/previous`, clears `held` and `failed`, removes `daybook-api` and `daybook-web` tags beyond the newest three (never the new or previous one), runs `docker builder prune -f`, appends `<UTC time> OK <sha>` to `data/deploy/deploy.log` and pings the deploy check.
   8. On a failure: a build failure restores the previous checkout and `DAYBOOK_VERSION` (`restored`); a stack or health failure in a release with no migrations runs the README "No migration in the release" rollback to `data/deploy/current` (checkout, `DAYBOOK_VERSION`, proxy first, then `dc up -d --no-build`; `rolled-back`); a failure before the checkout changes nothing (`unchanged`).
      With `--allow-migrations` there is no automatic rollback after the stack starts (`needs-owner`), and the owner follows README Rollback.
      Each failure appends `<UTC time> FAILED <step> <outcome> <sha>`, pings `/fail`, and in a timer run writes `<sha>` to `data/deploy/failed`.
   The whole script body runs from `main "$@"; exit` on its last line, so the checkout in step 4, which may replace the script itself, cannot change what bash reads next.
   The script prints step names, the short sha and counts only: never `dc config`, the env file, a log line from the stack or a ping URL.
4. **Alerting.** A Healthchecks check "deploy" with no schedule expectation beyond a long period (Open question 5); its URL is `DAYBOOK_DEPLOY_PING_URL` in `~/.daybook-backup.env`.
   A held or failed deploy turns it red with a phone push, and the next good deploy turns it green.
5. **Hand deploys still work.** README Deploy stays the procedure for the VPS and for non-additive releases on the laptop; on the laptop the owner stops the timer first (`sudo systemctl stop daybook-deploy.timer`) and starts it again after writing the deployed sha to `data/deploy/current`.

## Data model

None. `data/deploy/` (ignored with the rest of `data/`) holds `current`, `previous`, `held`, `failed`, `deploy.log` and `lock` on the laptop only.

## API contract

None. Releases still follow expand-then-contract and the `X-Daybook-Contract` switch (README Deploy step 2); automation makes them land sooner, not differently.

## UI

None.

## Security and privacy

- **Nothing reaches into the laptop.** GitHub holds no SSH key, Tailscale auth key or OAuth client, and the laptop opens no new port; it pulls over the deploy key it already has. A compromise of the GitHub account or of Actions can at worst move `release/home` to a commit in the repository, which is the same power as pushing to `main`.
- **What runs on the laptop is only reviewed code from `main`.** The promotion workflow accepts only `push` runs on `main`; pull requests, forks and scheduled runs never promote. Keeping write access to the repository to the owner alone is an owner step: anyone who can push to `main` or run the workflow decides what the laptop runs.
- **`workflow_run` runs the default-branch copy of the promotion workflow** with a write token; it checks out nothing and runs no repository script, so a pull request cannot change what it does.
- **Docker group.** The service runs as `daybook`, already in the docker group (README O2: accepted, root-equivalent); no sudo rule is added.
- **Journals stay unread.** The script reads no table, prints no log line from the stack, and its only database access is the existing backup.
- **Supply chain.** `dc build --pull` already pulls the pinned base images on every hand deploy; automation does not widen that.

## Acceptance criteria

- [ ] AC-1: `promote-home.yml` declares `permissions: contents: write` at job level only, triggers on `workflow_run` of `CI` for `main`, and its job `if` requires `conclusion == 'success'` and `event == 'push'`; a pin in `apps/web/test/operations.test.ts` reads these.
- [ ] AC-2: `scripts/deploy-home.sh` defines `dc` with the three Compose files in the README "Home dc" order (pinned), passes `bash -n` and `shellcheck` if present, and never calls `dc config`.
- [ ] AC-3: run against a throwaway repository with stub `docker`, `curl`, `date`, `sleep` and backup script on `PATH` (`test/deploy-home.test.js`, run by `npm test`): a release with no migrations deploys and writes `current`; a release that adds a migration file holds, pings `/fail` and leaves the checkout and `.env` alone; a failing health check rolls back to the previous sha and is not retried; a failing build or backup changes nothing that runs; a second concurrent run, quiet hours and a dirty tree stop it.
- [ ] AC-4 to AC-6 are the owner's gates D-1 to D-3 in README "Home continuous deploy": a documentation-only release lands and turns the check green; a throwaway local commit with a migration is held with an alert and no change; and a hand run with the api stopped during the health wait rolls back.

## Alternatives considered

1. **Self-hosted GitHub Actions runner on the laptop.** Rejected: a long-lived runner registration with a docker-group user on the machine that holds every journal, job logs uploaded to GitHub (one careless `dc config` or `dc logs` prints secrets or personal data into them), and any workflow change in the repository runs there.
2. **Tailscale GitHub Action plus SSH from GitHub.** Rejected: it stores a tailnet auth key or OAuth client and an SSH key in GitHub secrets, so anyone with the GitHub account or a leaked secret gets a shell on the journal server; ACL tags and a forced command narrow it but do not remove it.
3. **Poll GitHub's check status from the laptop.** Rejected: it needs a GitHub token on the laptop with API access; the `release/home` branch carries the same "CI passed" fact through the deploy key the clone already has.
4. **Watchtower or a registry pull.** Rejected for now: it needs images built and pushed off the laptop and does not run the backup, migration hold or rollback.

## Open questions

**Owner's answer (2026-12-09): the defaults below are accepted for all six questions.**

1. Promote every green `main` commit automatically, or only on a button press (`workflow_dispatch`) so the owner chooses when the laptop changes? Default: automatic, with the button for holds and rollbacks.
2. Releases that add or change a migration: hold for the owner (Behavior 3.3), or deploy automatically when every new up file passes an allow-list of additive statements (`CREATE TABLE`, `CREATE INDEX`, `ADD COLUMN` without `NOT NULL` unless it has a `DEFAULT`)? Default: hold; a statement allow-list is easy to get wrong on the one database that holds real journals.
3. System unit (`/etc/systemd/system`, `User=daybook`) or user unit with `loginctl enable-linger daybook`? Default: system unit, so it runs from boot with no login, like Docker and Tailscale.
4. Keep building images on the laptop (`dc build --pull`, minutes of CPU and the build cache on the laptop's disk), or build in Actions and push to GitHub Container Registry, which needs a read token on the laptop? Default: keep building on the laptop.
5. Deploy check schedule in Healthchecks: a period of 30 days (it only turns red on `/fail` or after a month with no release), or no period at all? Default: 30 days, grace 1 day.
6. Quiet hours: should the timer skip deploys at night in Asia/Taipei (the owner's day), so a broken release does not wait hours for them? Default: deploy only between 08:00 and 22:00 Asia/Taipei.

## Verification and documentation

- Gate: `bash scripts/ci.sh` (the pins and the stub test are under `apps/web/test` and `scripts/`); if `docker info` fails, report the Go and sqlc checks as unverified.
- README: a "Home continuous deploy" section under "Home server (Tailscale)" with the units, the env line, the write-access step, the hold and rollback procedures and gates D-1 to D-3; Deploy keeps its hand-run steps and points to it for the laptop.
- `docs/codebase/operations.md`: the promotion workflow, `scripts/deploy-home.sh`, `data/deploy/` and the deploy check.
- `docs/codebase/testing.md`: the new workflow file and the stub test.
- New ADR `0079-home-deploy-pulls.md`: the laptop pulls a branch that only CI moves; nothing in GitHub can reach the laptop.
