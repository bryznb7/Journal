# Production settings edge cases

Use this page to look up how the invite list, backups and time zones behave at their edges on the production server.

- **Empty allowlist:** unset or `""` means open, so dev, `scripts/test-api.sh` and e2e behave as today.
  A whitespace-only value is a startup error.
  The value `open` (any case) also means open and is the deliberate production setting; `open,ann@example.com` is a startup error.
  Production refuses to start with it unset or empty because of the `:?` guard.
- **Duplicates:** a repeated allowlist entry is harmless.
  A listed address that already has an account still gets 409.
  A restore into a non-empty database stops at the first conflict.
- **Bad entries:** an empty entry (`a@x.com,`), a display-name form, a whitespace-only value, or an address over 254 characters is a startup error.
- **Time zones:** dump names and log times are UTC, and cron runs in server UTC.
  The API's "today" stays Asia/Taipei whatever the host's time zone, so an invitee outside UTC+8 sees streaks and the dashboard's "today" switch on the Taipei day.
- **Deleted items:** removing an email from the allowlist does not delete that account.
  Use account deletion or `DELETE FROM users WHERE id = <id>`, which cascades.
  Deleted content survives in restic for up to 8 weeks, and at the backup provider for about 30 days more, which `/privacy` already discloses.
- **Concurrent tabs:** open tabs keep their drafts through a deploy.
  An invited user may change their email to an unlisted one, because the gate covers creation only.
