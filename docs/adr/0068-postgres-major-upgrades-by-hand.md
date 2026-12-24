# 0068. PostgreSQL major upgrades are done by hand, never by a version-update pull request

Status: Accepted.
Recorded: 2026-12-07.

## Context

The database keeps its files in the `daybook-postgres` volume, and a PostgreSQL server refuses to start on a data directory written by another major version.
Dependabot's weekly Docker update for `deploy/` offered `postgres:18.6` to `19.0` as an ordinary pull request, so one merge and one deploy would have left production with a database that does not start.
Minor versions share the data directory format and are safe to take as they come.

## Decision

`.github/dependabot.yml` ignores PostgreSQL semver-major updates in `deploy/`, and minor updates keep arriving weekly.
A major upgrade is its own planned release: a full dump (`scripts/backup-postgres.sh`), a new volume on the new image, a restore and the `db-counts.sql` comparison, following [Restore production](../how-to/restore-production.md), then the stored-zone check of [Deploy step 6](../how-to/deploy-a-release.md#steps).

## Consequences

A new major version never shows up as a pull request; the owner chooses when to plan one.
Removing the ignore rule brings back one-click major bumps that break the database on deploy.

## Code

- `.github/dependabot.yml`: the `docker-compose` entry's `ignore`
- `apps/web/test/operations.test.ts`: "Dependabot and the node image are pinned"
