# Workflow lessons

Written by each daybook-* workflow's retro step, consolidated by daybook-retro. One line per lesson, tagged [all], [workflow] or [workflow/stage], each with the run evidence and date. Max 40 lines; edit or delete freely.

- [daybook-verify/go] Probe Docker (`docker info`) before running scripts/test-api.sh or sqlc diff; if unreachable, report go and sqlc as blocked/unverified (not pass) and tell the user to start Docker Desktop rather than spending fix rounds — evidence: 2 of 4 checks blocked (go, sqlc), dockerDesktopLinuxEngine pipe missing, rounds 1/3, green=false (2026-11-04)
- [daybook-review] Dedupe findings across lenses by file+line (or same root cause within a file) before verification; lenses re-raise the same issue and each copy costs verifier votes — evidence: run 1 had 3 lenses on landing-page.tsx:44; run 2 had 4 of 5 confirmed findings (spec, correctness, contract, web, tests) all the year-page.tsx weekday off-by-one at lines 11-13/440; run 3 correctness (autosave.ts:631) and web (autosave.ts:623) raised the same stopped-saver Retry bug, 2 of 6 confirmed (2026-11-06)
- [daybook-review/tests] Tests lens must grep apps/web/test and e2e and name the missing assertion before raising a 'no test covers X' finding; most such claims are refuted — evidence: tests lens 1 confirmed / 4 raised (3 refuted) on a hard web/auth/docs diff (2026-11-06)
