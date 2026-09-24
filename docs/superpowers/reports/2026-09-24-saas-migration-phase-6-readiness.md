# Daybook Phase 6 readiness — 2026-09-24

This is a pre-cutover gate report, not evidence that production traffic or writes have moved. The existing Node/SQLite installation remains unchanged. Full private import artifacts are ignored under `data/` and are not included here.

| Gate | Result | Evidence / next requirement |
| --- | --- | --- |
| 1. Static release checks | Pass | Root and web tests each passed 64/64; web production build, Go tests, importer build, Compose config, Caddy validation, and `git diff --check` exited 0. |
| 2. PostgreSQL integration | Pass | Product tests ran against a migrated disposable database; six importer integration cases ran and passed against a separately migrated disposable database. Their exact test projects and volumes were removed afterward. |
| 3. Clerk return, origin, two-user isolation | Open | The development loopback stack was healthy and a signed-out Chromium deep link preserved its hosted sign-in return URL. Authenticated return, exact-origin mutation, and two-user isolation still require two disposable Clerk accounts. |
| 4. Authenticated browser and visual review | Open | Chromium is installed, but the restore-capable desktop/mobile suite and capture review require a confirmed disposable signed-in state. Never run it against the real account. |
| 5. Source migration and rollback | Partial | A read-only SQLite online backup passed schema-version-5, integrity, and foreign-key checks. One export (2 users, 2 settings, 336 daily entries, 3 thought types, 3 thoughts, 14 wishlist items) imported into two independently empty local PostgreSQL projects. Per-user/per-table counts and SHA-256 reports matched except elapsed time (132 ms, 130 ms). Exact rehearsal start/end timestamps were not captured and must be recorded on the next run. The original SQLite remains unchanged; no traffic-switch rollback has been rehearsed because no destination exists. The two rehearsal database volumes were removed; the protected copy, export, and reports remain ignored under `data/`. |
| 6. Production recovery and operations | Open | Hosting, PostgreSQL provider, domain, backup/PITR and retention policy, private artifact disposal, secret handling, alert destination, and maintenance window have not been selected or tested. |
| 7. Traffic switch and post-write boundary | Open | Exact host-specific switch/stop procedure cannot be written or exercised until the destination is selected. No production PostgreSQL writes or traffic switch occurred. |

No-go for production cutover. The isolated browser-test stack is stopped, with its disposable local volume retained for follow-up. Once two disposable Clerk accounts are available, restart it and finish gates 3–4 through the local proxy. Once the production destination and operating choices are made, write the host-specific cutover runbook and test gates 5–7 before opening real-user PostgreSQL writes.
