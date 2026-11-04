# Workflow lessons

Written by each daybook-* workflow's retro step, consolidated by daybook-retro. One line per lesson, tagged [all], [workflow] or [workflow/stage], each with the run evidence and date. Max 40 lines; edit or delete freely.

- [daybook-verify/go] Probe Docker (`docker info`) before running scripts/test-api.sh or sqlc diff; if unreachable, report go and sqlc as blocked/unverified (not pass) and tell the user to start Docker Desktop rather than spending fix rounds — evidence: 2 of 4 checks blocked (go, sqlc), dockerDesktopLinuxEngine pipe missing, rounds 1/3, green=false (2026-11-04)
- [daybook-review] Dedupe findings across lenses by file+line before verification; correctness, tests and web each re-raised the same landing-final CTA issue, so one root cause cost three verifier votes — evidence: 4 confirmed, 3 on landing-page.tsx:44 (2026-11-04)
