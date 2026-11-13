| reminder-rearm-on-change | Engineering | fix/reminder-rearm-on-change | in progress | launching daybook-bugfix (review follow-up) | 2026-11-13 || down-migration-000006 | Engineering | fix/down-migration-000006 | done | review follow-up: refuses 000006 down when local accounts exist, committed 3987f14; open medium: README gives no recovery step for the dirty version a refused rollback leaves; wf_46d1db0b-8a0 | 2026-11-13 |

Written only by the daybook-company CEO. State, never a source of work.

Cycle cap: 10m (default)
Cycle spent: 1489031

Status is one of: `in progress`, `waiting for owner`, `blocked`, `done`.

| Task | Department | Branch | Status | Step reached | Updated |
|---|---|---|---|---|---|
| bug-hunt-2026-11-13 | QA | (current branch, report only) | done | capped 40/40 at Judge: 10 confirmed, 6 unjudged, 18 agents skipped; run wf_da0df4ef-e3f | 2026-11-13 |
| auth-unverified-squatter | Engineering | fix/auth-unverified-squatter | blocked | parked as wip commit 2728ce3 (not green; open high review finding: last registrant's password wins); needs a redesign; wf_97e2310b-736 | 2026-11-13 |
| password-change-revokes-tokens | Engineering | fix/password-change-revokes-tokens | done | green, committed dee97d7; wf_3e0d52a7-c92 | 2026-11-13 |
| backup-export-restore-size | Engineering | fix/backup-export-restore-size | done | green, committed 2a0235e; open medium review: export now 413s past 50 MiB (also blocks Markdown export), test vacuous; wf_66dfed5f-fd4 | 2026-11-13 |
| http-body-timeouts | Engineering | fix/http-body-timeouts | done | rerun with cause located in cmd/api: green, committed d535a34, no review findings; wf_602150d5-8df | 2026-11-13 |
| memories-cursor-precision | Engineering | fix/memories-cursor-precision | done | green, committed e99c961 (adds a data migration truncating thoughts.created_at to ms); wf_20838adb-839 | 2026-11-13 |
| rename-thought-type-404 | Engineering | fix/rename-thought-type-404 | done | green, committed 679271c; wf_d2250b4a-d4c | 2026-11-13 |
| wishlist-state-zone | Engineering | fix/wishlist-state-zone | done | green, committed ab346d7; open medium review: route test can't tell Today() from Now(); wf_2b769aa1-717 | 2026-11-13 |
| clear-reminder-lock | Engineering | fix/clear-reminder-lock | done | green, committed 66ebbcb; wf_029d28b4-893 | 2026-11-13 |
| down-migration-000006 | Engineering | fix/down-migration-000006 | done | green, committed c9cae54; OPEN medium review: rollback past 000006 now succeeds and wipes local-account credentials instead of aborting - do not merge without owner review; wf_9947040a-bb1 | 2026-11-13 |
| blank-entry-nel | Engineering | fix/blank-entry-nel | done | green, committed 65fcc23; open medium review: test covers 4 of 10 changed queries; wf_8b1b5ab0-ae1 | 2026-11-13 |
| reminder-sent-before-delivery | Engineering | fix/reminder-sent-before-delivery | done | confirmed real; green, committed c24ad32; open medium review: permanent 4xx not tested, cancelled-ctx release untested; wf_4b611987-8aa | 2026-11-13 |
| reminder-midnight-window | Engineering | fix/reminder-midnight-window | done | confirmed real; green, committed 66d48e4; open medium review: after-midnight reminder says 'today' but is for yesterday; no double-send test; wf_4fa6a6aa-de0 | 2026-11-13 |
| reminder-rearm-on-change | Engineering | fix/reminder-rearm-on-change | done | confirmed real; green, committed fec9155; open medium review: off/on resends same day, CODEBASE.md 'at most once per day' now stale; wf_b883a8e2-8dd | 2026-11-13 |
| restore-utf16-length | Engineering | fix/restore-utf16-length | done | confirmed real; green, committed 04748ae; wf_be5a27c7-876 | 2026-11-13 |
| origin-normalize | Engineering | fix/origin-normalize | done | confirmed real; green, committed 28e901f; wf_1429b8da-b60 | 2026-11-13 |
| shell-today-midnight | Engineering | fix/shell-today-midnight | done | confirmed real; green, committed 431d08b; open medium review: midnight test greps source, not behaviour; wf_5e3a3993-0c8 | 2026-11-13 |
