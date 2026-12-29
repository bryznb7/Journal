# 0094. The PC stack starts again with Docker, and the stacks built from the base file alone do not

Status: Accepted.
Recorded: 2026-12-29.
Related: [0084](0084-releases-are-semver-images-deployed-by-digest.md), [0093](0093-windows-backups-use-restic-in-the-synced-folder.md).
Issue: [#180](https://github.com/bryznb7/Journal/issues/180).

## Context

The `daybook-self` stack that `start.cmd` starts on the owner's Windows PC serves real journals.
`deploy/compose.yaml` set no restart policy, so Docker gave every container the policy `no`, and after Docker Desktop or the PC restarted, every container stayed `Exited (255)` until the owner ran `start.cmd` again.
The same file also starts the e2e stack, throwaway stacks and design stacks, which must stay stopped after a restart: they hold ports the PC stack needs and use memory for nothing.

## Decision

`deploy/compose.self.yaml` sets `restart: unless-stopped` on db, api, web, proxy and mailpit, and only `start.cmd` and the documented `daybook-self` commands load it.

- **An overlay, not the base file.**
  `deploy/compose.yaml` keeps no restart policy, so every other stack built from it stays stopped after a restart without having to opt out.
  The production server's `compose.prod.yaml` sets the same policy for the same reason.
- **`unless-stopped`, not `always`.**
  A stack that the owner stopped, with `docker compose stop` or Docker Desktop's stop button, stays stopped through a restart.
  `scripts/backup-postgres.ps1` starts the database only when it finds it stopped and stops it again afterwards, which Docker also counts as a stop by hand, so a stopped stack stays stopped as before.
- **Not on `migrate`.**
  The migration runs once per `start.cmd`; with no policy it is never run again by Docker, and it cannot loop.
- **No start order after a restart.**
  Docker starts the containers itself, without Compose's `depends_on`.
  The api then exits while PostgreSQL is still starting, and the policy starts it again until it connects: on a test engine killed and started again, the api restarted three times and the whole stack was healthy within a minute.

## Consequences

Docker Desktop starts only when the owner signs in to Windows, and only when its "Start Docker Desktop when you sign in to your computer" setting is on, so after a PC restart Nowment comes back at sign-in, not at boot.
A `docker compose -p daybook-self` command that leaves out `compose.self.yaml` and runs `up` recreates containers without the policy; `apps/web/test/operations.test.ts` checks that every documented command loads it.
The first `start.cmd` after this change recreates the containers to give them the policy.

## Code

- `deploy/compose.self.yaml` and `start.cmd`.
- `apps/web/test/operations.test.ts`: the policy on each service and none in the base and release files, and, in a second test, the overlay in every documented `daybook-self` command.
- `docs/reference/compose-stack.md` and `docs/how-to/run-the-local-stack.md`.
