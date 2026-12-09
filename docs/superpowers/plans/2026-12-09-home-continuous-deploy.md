# Continuous Deploy to the Home Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A commit that lands on `main` and passes CI reaches the owner's Tailscale laptop without the hand-run README Deploy, while nothing in GitHub can reach the laptop.

**Architecture:** A `workflow_run` workflow moves `release/home` to each green `main` push. A systemd timer on the laptop fetches that branch with the existing read-only deploy key and runs `scripts/deploy-home.sh`, which backs up, holds releases with migrations, deploys with the three-file `dc`, checks health and rolls back releases without migrations. No Go, web runtime, migration, sqlc or Compose change.

**Tech Stack:** GitHub Actions (`workflow_run`, `GITHUB_TOKEN` with `contents: write`), bash, systemd timers, Healthchecks, `node:test` through `tsx` for the pins.

**Spec:** `docs/superpowers/specs/2026-12-09-home-continuous-deploy-design.md`

## Global Constraints

- Code starts only after the owner has answered the spec's Open questions; the defaults stand for any left unanswered.
- Agents never touch the laptop, the live `daybook-self` stack, SSH, real keys or real data; the deploy script is tested only against a throwaway Git repository and stub commands in the session scratchpad.
- `scripts/backup-postgres.sh`, `scripts/ops-alert.sh`, `deploy/` and `.github/workflows/ci.yml` stay byte-for-byte unchanged.
- No comments in the new script or workflow (ADR 0001); a shebang is allowed.
- Pushing, creating `release/home`, branch protection and installing the units are the owner's steps.

## Review Focus

1. **The promotion `if`.** Only `push` runs on `main` with `conclusion == 'success'` promote; a `schedule` or `pull_request` run must never move `release/home`.
2. **Ancestor check.** A late-finishing run for an older commit must not move the branch back.
3. **Three-file `dc`.** The script must never run `up` with two files (README "Home dc").
4. **`.env` edit.** Only the `DAYBOOK_VERSION` line changes, and the file is never printed.
5. **Rollback order.** Proxy first, then `dc up -d --no-build` (README Rollback).

---

### Task 1: Promotion workflow and its pin

- [x] Add `.github/workflows/promote-home.yml` per spec Behavior 1 (`workflow_run` of `CI`, branches `[main]`, `workflow_dispatch` with input `sha`; job `permissions: contents: write`; fetch `release/home` if it exists, `git merge-base --is-ancestor` check for `workflow_run`, then `git push origin <sha>:refs/heads/release/home --force`).
- [x] Add the AC-1 pin to `apps/web/test/operations.test.ts`.
- [x] Run `npm test`.

### Task 2: Deploy script and its stub test

- [x] Write `test/deploy-home.test.js` first (AC-3 cases, stub `docker`, `curl`, `date`, `sleep` and backup on `PATH`, throwaway repository under the OS temp directory), and wire it into root `npm test`; it fails.
- [x] Write `scripts/deploy-home.sh` per spec Behavior 3, then make the test pass.
- [x] Add the AC-2 pin; run `npm test`.

### Task 3: Units, README, area files and ADR

- [x] README "Home continuous deploy": `daybook-deploy.service` and `.timer` text, `DAYBOOK_DEPLOY_PING_URL`, keeping repository write access to the owner, the hold and `--allow-migrations` steps, stopping the timer for a hand deploy, and gates D-1 to D-3.
- [x] `docs/codebase/operations.md` and `docs/codebase/testing.md` facts; `docs/adr/0079-home-deploy-pulls.md` and its index line.
- [x] Run `npm test`.

### Task 4: Verification gate

- [ ] `bash scripts/ci.sh`; report Go and sqlc as unverified if `docker info` fails.
- [ ] Commit with a Conventional Commits message.

### Task 5: Owner steps (not agents)

- [ ] Push, review and merge; create `release/home` at the deployed sha with a manual Promote home run.
- [ ] On the laptop: write the deployed sha to `data/deploy/current`, add `DAYBOOK_DEPLOY_PING_URL`, install and enable the units, then run gates D-1 to D-3.
