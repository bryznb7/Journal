# Daybook SaaS Migration Phase 6 Design

## Goal and boundary

Move the existing single-user Daybook installation from Node/SQLite to the completed Next.js/Go/PostgreSQL stack without losing data or weakening account isolation. The public site keeps one HTTPS origin. The old Node application and its original SQLite database remain intact through a defined rollback window; legacy removal is a later change.

Phase 6 follows the already implemented migration pipeline and interfaces in `docs/SAAS_MIGRATION_PLAN.md`. It adds only the deployment-specific configuration and operating instructions needed for a verified cutover. A hosting platform, production PostgreSQL service, public domain, backup and artifact-retention policy, maintenance window, rollback-window length, and alert destination must be selected and recorded before production deployment commands can be finalized. No platform is assumed while those choices are open. The Go compatibility date zone stays `Asia/Taipei`; adding a user time-zone setting is a separate product change.

## Current evidence

- PR #11 is merged into `main` at `1c88e1e4b68a0bc4c31237055929fcc94ddf43b8`.
- The current SQLite source is outside this worktree. A read-only check on September 24, 2026 found schema version 5, `integrity_check=ok`, and zero foreign-key errors. This is a source-health observation, not a migration rehearsal.
- The local host has Node.js 22 and an installed Docker Desktop CLI, but the Docker engine is stopped; Go is not installed natively. This worktree has no deployment environment file, authenticated browser state, or PostgreSQL test URL. Earlier Phase 4 and Phase 5 live gates remain unpassed until run with real disposable infrastructure and credentials.

## Approach

Use the existing version-1 SQLite exporter and empty-target PostgreSQL importer. First prove the stack with disposable data and two Clerk accounts. Next, make one protected, consistent copy of the source database and run two imports into independently empty disposable PostgreSQL targets. Preserve exact per-user/per-table count and SHA-256 report equality, elapsed times, command exit statuses, and the rollback action in a private operator record. Do not commit the source, copy, export, credentials, browser state, or reports with personal identifiers.

Add host-specific deployment configuration only after the destination is chosen. It must route `/api/*` and `/auth/config.js` to Go, web paths to Next.js, use the exact HTTPS `DAYBOOK_ORIGIN`, keep the Clerk secret in Go only, run schema migrations once before API startup, provide persistent PostgreSQL storage with tested backups and point-in-time recovery, and expose health and alerting. Validate Clerk redirects and cookie/header forwarding through the actual public route.

No second migration pipeline, dual-write path, reverse synchronization, or new product feature is part of this phase. Fix a demonstrated gate failure at its owning layer and rerun the affected gate.

## Go/no-go gates

Cutover is blocked until all of the following have recorded results:

1. Legacy `npm test`, web unit tests and production build, Go tests and importer build, Compose/Caddy validation, and `git diff --check` pass on the release commit.
2. Dedicated disposable PostgreSQL product and importer integration tests pass.
3. Hosted Clerk return, exact-origin mutation behavior, and a two-user tenant-isolation smoke pass through the intended proxy.
4. Authenticated desktop and mobile browser flows pass on disposable accounts, including keyboard/focus behavior and reviewed comparisons with `/legacy/`.
5. Two independent imports of the same protected source copy into empty PostgreSQL targets have exactly matching counts and hashes, with measured elapsed times and a rehearsed rollback procedure.
6. The chosen production destination has a tested recoverable backup, point-in-time recovery and retention policy, a private migration-artifact disposal policy, documented secret handling, health monitoring, an alert destination, and a maintenance window long enough for the measured migration plus verification.
7. The operator has an exact traffic-switch procedure and a named stop point before the first PostgreSQL write. Any post-write rollback requires an explicit export/reconciliation plan; the original SQLite file cannot represent writes accepted by PostgreSQL.

An unavailable tool, account, source copy, service, or decision is an unpassed gate, not a passing result.

## Cutover sequence

1. Announce the agreed maintenance window. Block new writes to Node and confirm the freeze before taking the source snapshot. Preserve a separate recoverable copy of the original SQLite database.
2. Export from the frozen schema-version-5 source with the existing exporter. Verify the protected artifact and keep the original database unchanged.
3. Apply the five PostgreSQL migrations to a new, empty production database. Import once with the existing importer; require source counts and rehearsal count/hash reports to match the production import report.
4. Start Go and Next.js behind the selected same-origin proxy. Check service health and public configuration before changing public traffic.
5. Switch public traffic while real-user writes remain frozen. Through the actual HTTPS origin, check sign-in return, tenant isolation, journal and thought create/edit, wishlist actions, search, memories, and backup download using disposable accounts. Validate rejection of an invalid restore on a disposable account; do not perform a live restore of the real user's data. The host-specific runbook must define controlled test access during this maintenance interval.
6. Open real-user writes only after the smoke checks pass and the operator accepts the post-write recovery boundary. Record the time and retain the old app and original SQLite database without modifying either through the agreed rollback window.

If any step before real-user writes fails, keep or return traffic to Node with the original SQLite database; disposable test-account writes in PostgreSQL can be discarded. After PostgreSQL accepts real-user writes, do not route traffic to stale SQLite; preserve PostgreSQL and follow the separately approved reconciliation or recovery plan. Legacy runtime deletion is outside Phase 6.

## Verification and documentation

The operator runbook must give exact commands for the selected host, expected successful output, failure/stop conditions, and private evidence fields without embedding secrets or personal data. `README.md` and `docs/CODEBASE.md` must match any changed commands, runtime responsibilities, or operational requirements. Phase 6 is complete only when the production cutover and its rollback-window entry have actual evidence; a prepared runbook alone is not completion.
