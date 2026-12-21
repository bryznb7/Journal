# Verify

Run the checks locally, then report each one as **passed**, **failed** or **unverified** with its reason.

1. `bash scripts/ci.sh`: `npm test`, then the Go checks, sqlc drift and the web production build. When `docker info` fails, the Go, sqlc and build steps are **unverified (Docker is not running)**; ask the owner to start Docker Desktop and run it again.
2. When the change is visible or touches a browser flow: `bash scripts/e2e-ci.sh`, then a screenshot of the changed screen from that throwaway stack for the pull request's "after" evidence. When the script refuses to start (Docker down, or the owner's `daybook-self` stack holds its ports), report e2e **unverified** with that reason; CI's `e2e` job on the pull request is then the run that counts.

A failed check is fixed before the run moves on.
Use only the throwaway stacks these scripts create; a stack with real data is never a test target.

On the pull request, CI's `ci`, `security` and `e2e` jobs are the checks that decide readiness ([pr.md](pr.md)).
