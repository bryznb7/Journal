# Company decisions

Why the CEO chose each task and department. One row per task, written before launch.

| Date | Task | Department | Why | Serial/parallel |
|---|---|---|---|---|
| 2026-11-13 | bug-hunt-2026-11-13 | QA (daybook-bug-hunt) | Owner asked to fix one bug but had none in mind; chose "Run a bug hunt first" so a finding can become the bugfix. Report only, maxAgents 40, estimate 3.0m | serial |
| 2026-11-13 | auth-unverified-squatter | Engineering (daybook-bugfix) | Owner: "fix all of them" (bug hunt wf_da0df4ef-e3f, item 1/16): Unverified squatter account blocks the real owner and gets taken over when the owner verifies it. maxAgents 25 | serial |
| 2026-11-13 | password-change-revokes-tokens | Engineering (daybook-bugfix) | Owner: "fix all of them" (bug hunt wf_da0df4ef-e3f, item 2/16): Password change/reset does not revoke outstanding email-change or reset tokens. maxAgents 25 | serial |
| 2026-11-13 | backup-export-restore-size | Engineering (daybook-bugfix) | Owner: "fix all of them" (bug hunt wf_da0df4ef-e3f, item 3/16): A backup that exports fine can be too big to restore (50 MiB restore limit, no matching export limit). maxAgents 25 | serial |
| 2026-11-13 | http-body-timeouts | Engineering (daybook-bugfix) | Owner: "fix all of them" (bug hunt wf_da0df4ef-e3f, item 4/16): HTTP server sets only ReadHeaderTimeout; request bodies can be sent slowly with no limit. maxAgents 25 | serial |
| 2026-11-13 | memories-cursor-precision | Engineering (daybook-bugfix) | Owner: "fix all of them" (bug hunt wf_da0df4ef-e3f, item 5/16): Memories cursor cuts thought createdAt to milliseconds, but the DB stores microseconds, so thoughts at a page boundary can be skipped. maxAgents 25 | serial |
| 2026-11-13 | rename-thought-type-404 | Engineering (daybook-bugfix) | Owner: "fix all of them" (bug hunt wf_da0df4ef-e3f, item 6/16): RenameThoughtType reports a missing or other-user type as a duplicate (409) instead of not found (404). maxAgents 25 | serial |
| 2026-11-13 | wishlist-state-zone | Engineering (daybook-bugfix) | Owner: "fix all of them" (bug hunt wf_da0df4ef-e3f, item 7/16): Wishlist create/update compute the item state from the UTC date, but the list uses the CompatibilityZone date. maxAgents 25 | serial |
| 2026-11-13 | clear-reminder-lock | Engineering (daybook-bugfix) | Owner: "fix all of them" (bug hunt wf_da0df4ef-e3f, item 8/16): ClearReminder skips the per-user lock that SaveReminder takes, so a concurrent save can leave a push subscription behind with the reminder off. maxAgents 25 | serial |
| 2026-11-13 | down-migration-000006 | Engineering (daybook-bugfix) | Owner: "fix all of them" (bug hunt wf_da0df4ef-e3f, item 9/16): Down migrations cannot run past 000006 once local accounts exist. maxAgents 25 | serial |
| 2026-11-13 | blank-entry-nel | Engineering (daybook-bugfix) | Owner: "fix all of them" (bug hunt wf_da0df4ef-e3f, item 10/16): Blank-entry rules differ between Go and SQL for U+0085 (NEL), so streak, calendar and dashboard counts disagree. maxAgents 25 | serial |
| 2026-11-13 | reminder-sent-before-delivery | Engineering (daybook-bugfix) | Owner: "fix all of them" (bug hunt wf_da0df4ef-e3f, item 11/16): Reminder is marked sent before delivery, so any send failure loses that day's reminder. maxAgents 25 | serial |
| 2026-11-13 | reminder-midnight-window | Engineering (daybook-bugfix) | Owner: "fix all of them" (bug hunt wf_da0df4ef-e3f, item 12/16): Reminder times near midnight get a send window shorter than an hour and are missed when a tick is late. maxAgents 25 | serial |
| 2026-11-13 | reminder-rearm-on-change | Engineering (daybook-bugfix) | Owner: "fix all of them" (bug hunt wf_da0df4ef-e3f, item 13/16): Changing or turning the reminder back on later the same day does not re-arm it (reminder_sent_on never reset). maxAgents 25 | serial |
| 2026-11-13 | restore-utf16-length | Engineering (daybook-bugfix) | Owner: "fix all of them" (bug hunt wf_da0df4ef-e3f, item 14/16): Backup restore counts length in UTF-16 units, but the services count code points, so a valid export can fail to restore. maxAgents 25 | serial |
| 2026-11-13 | origin-normalize | Engineering (daybook-bugfix) | Owner: "fix all of them" (bug hunt wf_da0df4ef-e3f, item 15/16): DAYBOOK_ORIGIN is not normalized (host case, default port), but auth compares it exactly to the browser Origin header. maxAgents 18 | serial |
