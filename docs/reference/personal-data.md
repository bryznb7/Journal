# Personal data register

This page is Nowment's record of processing activities, the record that Article 30 of the GDPR asks a controller to keep.
Nowment also answers to Taiwan's Personal Data Protection Act.
For each kind of personal data, the page gives its purpose, where it is stored, who can read it, how long it is kept and how it is deleted.

The controller is the operator named in the `NOWMENT_LEGAL_OPERATOR` setting, which the `/privacy` page shows.
This page describes what the code does.
Where `/privacy`, `/delete-account` or the Google Play Data safety answers in [Publish on Google Play](../how-to/publish-on-google-play.md) say something else, this page follows the code, and [Known differences](#known-differences) lists the difference with its issue.
A `privacy-impact` change updates this page in its own pull request, as the [privacy check](../../.claude/skills/sdlc/references/privacy.md) requires.

The page covers the production stack, `deploy/compose.yaml` with `deploy/compose.prod.yaml`.
It is written from the code, the migrations and the docs, never from a stack with real data.
The tables and columns it names are described in [Database schema](database-schema.md).

## Terms

- **End-to-end encrypted:** the browser seals the value with the journal key before it sends it, so the server, its backups and the operator hold only ciphertext, apart from writing saved before encryption.
- **Writing saved before encryption:** journal entries, their earlier versions, thoughts, thought type names and goal texts saved before the account turned on encryption can stay readable in PostgreSQL free space and the write-ahead log until that space is reused, and in local dumps and restic snapshots taken before the account turned on encryption until they expire, after about 8 weeks (see unconfirmed U2); nothing sets a time limit for the database part, and `/privacy` says so.
  An account that has not turned on encryption yet still has that writing in plain text.
- **Operator:** the person who runs the server and has database and disk access.
- **Deleted with the account:** account deletion runs `DELETE FROM users` (`apps/api/internal/auth/account.go`), which cascades to every table that holds the account's rows; copies in backups follow the backup rows below.
- **Purge:** the API's hourly job (`PurgeExpired` and `PurgeUnverified` in `apps/api/internal/auth/auth.go`) that deletes expired sessions, account tokens, passkey challenges, old reminder claims and mail counts, and accounts never verified within 7 days, and empties the two unused reminder columns.

## Account and sign-in

| Data | Purpose | Where it is stored | Who can read it | How long | How it is deleted | Code |
| --- | --- | --- | --- | --- | --- | --- |
| Email address, lower-cased | Sign-in, account mail | `users.email` | The person; the operator; the email provider when mail is sent | Life of the account | Deleted with the account; unverified accounts by the purge after 7 days | `apps/api/internal/auth/routes.go`, `apps/api/internal/auth/auth.go` |
| Display name | Shown to the person | `users.display_name` | The person; the operator | Life of the account | Changed by the person; deleted with the account | `apps/api/internal/auth/account.go` |
| Account details: when it was created and verified, encryption state, storage and media byte counts, content revision | Run the account, the storage cap, the purge and the daily usage counts | `users` columns `created_at`, `email_verified_at`, `encryption_state`, `storage_bytes`, `media_bytes`, `content_rev` | The operator | Life of the account | Deleted with the account | `apps/api/internal/auth/auth.go`, `scripts/usage-counts.sql` |
| Sign-in verifier: an Argon2 hash of the sign-in key the browser derives from the password (older accounts: of the password) | Sign-in | `users.password_hash`, `auth_version` | The operator sees the hash only | Life of the account | Replaced on a password change, a reset or an email change; deleted with the account | `apps/api/internal/auth/account.go`, `apps/api/internal/auth/routes.go` |
| Journal key, wrapped once by the password and once by the recovery key | Unlock the journal | `users.key_password`, `key_recovery`, `key_version` | The person; the operator sees ciphertext only | Life of the account | Wrapped again on a password change, a reset or an email change; cleared by a reset without the recovery key; deleted with the account | `apps/api/internal/httpapi/encryption_routes.go`, `apps/api/db/queries/encryption.sql` |
| Two-factor secret, a pending secret while it is set up, when it was turned on, the last code step used | Second sign-in factor | `users.totp_secret`, `totp_pending_secret`, `totp_enabled_at`, `totp_last_step` | The operator, in plain text | Until two-factor sign-in is turned off | Turned off by the person; deleted with the account | `apps/api/internal/auth/twofactor.go` |
| Two-factor recovery codes, as hashes, and when each was used | Fallback for the second factor | `recovery_codes` | The operator sees hashes only | Until replaced or two-factor sign-in is turned off | Replaced; turned off; deleted with the account | `apps/api/internal/auth/twofactor.go` |
| Passkeys: user handle, credential ID, public key, sign count, authenticator model ID, transports, sync flags, name (by default from the browser's system name), when added and last used | Passkey sign-in | `users.passkey_handle`, `passkeys` | The person; the operator | Until removed, or until a password change or reset | Removed by the person; removed by a password change or reset; deleted with the account | `apps/api/internal/auth/passkeys.go` |
| Passkey challenge, with the user ID for a registration | One passkey ceremony | `passkey_ceremonies` | The operator | Valid 5 minutes; an unused row stays until the next purge, up to about 65 minutes | Deleted when used; the purge; deleted with the account | `apps/api/internal/auth/passkeys.go`, `apps/api/internal/auth/auth.go` |
| Sessions: token hash, start, last use (to the hour), expiry, device label such as "Firefox on Windows" | Stay signed in; the device list | `sessions` | The person sees the device list; the operator sees all but the token | 30 days, then until the next purge | Sign-out; signing out a device; a password or email change or reset; the purge; deleted with the account | `apps/api/internal/auth/routes.go`, `apps/api/internal/auth/device.go`, `apps/api/internal/auth/sessions.go` |
| Session cookie `daybook_session`, HttpOnly, SameSite=Lax | Stay signed in | The browser | The browser sends it; page scripts cannot read it | 30 days | Sign-out; account deletion | `apps/api/internal/auth/auth.go` |
| Account tokens: hash, purpose, a new email address waiting for confirmation, a new password hash and wrapped key waiting for it | Email verification, password reset, email change | `account_tokens` | The operator, the pending address in plain text | 1 hour for a reset, 24 hours otherwise, then until the next purge | Used; replaced; the purge; deleted with the account | `apps/api/internal/auth/routes.go` |
| IP address (IPv6 cut to its /64), the typed email address and the user ID, as rate-limit keys; a keyed hash of a new email address | Limit repeated attempts | API process memory only | Nobody in normal operation | 15-minute windows, pruned every 30 seconds; email-change counts 24 hours; a restart clears them | Expiry; restart | `apps/api/internal/auth/auth.go`, `apps/api/internal/httpapi/import_routes.go` |
| Daily count of sent mail, not personal | Stay under the email provider's daily limit | `mail_daily_counts` | The operator | About 2 days | The purge | `apps/api/internal/auth/mail.go` |

## Journal

| Data | Purpose | Where it is stored | Who can read it | How long | How it is deleted | Code |
| --- | --- | --- | --- | --- | --- | --- |
| Journal entries, their excerpts and places, end-to-end encrypted | The journal | `daily_entries.content`, `excerpt`, `place` | The person; the operator sees ciphertext only, apart from writing saved before encryption (see [Terms](#terms)) | Until changed or deleted | Edited by the person; replaced by a restore; erased by a reset without the recovery key; deleted with the account | `apps/api/internal/postgres/journal.go`, `apps/api/internal/auth/keys.go` |
| Up to 20 earlier versions of each day, end-to-end encrypted | Undo | `journal_versions` | The person; the operator sees ciphertext only, apart from writing saved before encryption (see [Terms](#terms)) | Until newer versions replace them | "Delete history for this day"; a restore; erased by a reset without the recovery key; deleted with the account | `apps/api/internal/postgres/journal.go` |
| Thoughts, their titles, excerpts and places, and thought type names, end-to-end encrypted | Notes | `thoughts`, `thought_types.name` | The person; the operator sees ciphertext only, apart from writing saved before encryption (see [Terms](#terms)) | Until deleted | Deleted by the person; replaced by a restore; erased by a reset without the recovery key; deleted with the account | `apps/api/internal/postgres/thoughts.go` |
| Goal titles, notes and categories, end-to-end encrypted | Goals | `wishlist_items` | The person; the operator sees ciphertext only, apart from writing saved before encryption (see [Terms](#terms)) | Until deleted | Deleted by the person; replaced by a restore; erased by a reset without the recovery key; deleted with the account | `apps/api/internal/httpapi/wishlist_routes.go` |
| Writing details in plain text: the dates written on, word counts, creation, change and save times of days, versions, thoughts and goals, which type each thought has, whether a day or thought has a place, goal start and end dates, progress, completion and drop times | Calendar, streak, reviews, Life in weeks, reminders, sync | Columns of `daily_entries`, `journal_versions`, `thoughts` and `wishlist_items` | The person; the operator | As the row they belong to | As the row they belong to | `apps/api/db/migrations/000003_create_daily_entries.up.sql`, `apps/api/db/migrations/000005_create_wishlist.up.sql`, `apps/api/db/migrations/000009_create_journal_versions.up.sql` |
| Place: a typed name, a position to 4 decimal places (about 11 m) and its accuracy, end-to-end encrypted inside the entry's or thought's `place` | Attach a place | Inside the `place` envelopes above | The person; the operator sees ciphertext only; OpenStreetMap sees the position only when the person opens the link | As the entry or thought | Removed by the person; deleted with the row | `apps/web/lib/place.ts` |
| Photos, thumbnails, audio, captions and file names, end-to-end encrypted | Attachments | Files on the `nowment-media` volume under the account's user ID; `media.meta` | The person; the operator sees ciphertext only | Until deleted; after account deletion the files stay until the hourly sweep, up to about 2 hours | Deleted by the person (row and file together); rows erased by a reset without the recovery key; the hourly sweep removes files whose rows are gone | `apps/api/internal/httpapi/media_routes.go`, `apps/api/internal/media/files.go` |
| Media details in plain text: photo or audio, sizes, the day or thought, upload time | Listing, the 1 GiB cap | `media` columns `kind`, `bytes`, `thumb_bytes`, `entry_date`, `thought_id`, `created_at` | The person; the operator | As the media row | As the media row | `apps/api/internal/postgres/media.go` |

## Settings and reminders

| Data | Purpose | Where it is stored | Who can read it | How long | How it is deleted | Code |
| --- | --- | --- | --- | --- | --- | --- |
| Appearance, accent colour, birth date | Appearance; Life in weeks | `app_settings.appearance_mode`, `accent_color`, `birth_date` | The person; the operator | Life of the account | Changed or cleared by the person; deleted with the account | `apps/api/internal/httpapi/handler.go`, `apps/api/db/queries/backup.sql` |
| Reminder time and time zone | Daily reminder, consent-based | `app_settings.reminder_time`, `reminder_time_zone` | The person; the operator | Until reminders are turned off | Turning reminders off; deleted with the account | `apps/api/db/queries/reminders.sql` |
| Last reminder sent, from before reminder claims | None since migration 000015; nothing fills it | `app_settings.reminder_sent_on`, `reminder_sent_time` | The operator | Until the next purge, which empties both columns | The purge; deleted with the account | `apps/api/db/migrations/000011_add_reminder_sent_time.up.sql`, `apps/api/internal/auth/auth.go` |
| Reminder claims: day, reminder time, when claimed, whether sent | Send one reminder a day | `reminder_claims` | The operator | Up to 4 days, also after reminders are turned off | The next reminder claimed; the purge, for days more than 2 before today in UTC; deleted with the account | `apps/api/db/queries/reminders.sql`, `apps/api/internal/auth/auth.go` |
| Push endpoint for each device, up to 5, and when it was added | Deliver reminders | `push_subscriptions` | The operator; the push service that issued it | Until reminders are turned off, a password or email change or reset, or the push service answers 404 or 410 | Those events; deleted with the account; sign-out unsubscribes in the browser only | `apps/api/internal/postgres/reminders.go`, `apps/api/internal/push/scheduler.go` |
| Browser time zone sent with requests | Decide "today" for that device | Not stored, apart from the reminder time zone | The server while it answers | The request | Not stored | `apps/web/lib/api.ts` |

## Logs, backups and operator files

| Data | Purpose | Where it is stored | Who can read it | How long | How it is deleted | Code |
| --- | --- | --- | --- | --- | --- | --- |
| Server logs: errors with email addresses redacted on sign-in paths, user IDs in reminder lines, status codes; no access log | Run the service | journald on the host (Docker `journald` log driver) | The operator; the hosting provider | 14 days, set by the owner's journald file on the server, which the repository does not hold (unconfirmed) | journald rotation | `deploy/compose.prod.yaml`, `deploy/Caddyfile`, `apps/api/internal/auth/redact.go` |
| Local database dump of every table above: email addresses, names, birth dates, two-factor secrets, hashes and push endpoints in plain form, writing as ciphertext, apart from writing saved before encryption (see [Terms](#terms)) | Recovery | `data/backups/` on the server, a `pg_dump` file that is not encrypted as a file, readable by its owner only | The operator; the hosting provider | About 8 days; without limit while the off-server copy fails | Deleted by the nightly backup's prune; on a machine that stops being production, by hand ([steps](../how-to/retire-a-production-machine.md)) | `scripts/backup-postgres.sh` |
| `media.tar`: every encrypted photo and recording, in folders named by user ID | Recovery | `data/backups/media.tar` on the server | The operator sees ciphertext only | Until the next successful night | Replaced each night | `scripts/backup-postgres.sh` |
| Off-server backup of the dump, its counts and `media.tar` | Disaster recovery | The restic repository at the backup provider | The provider sees restic ciphertext only; the operator, with the restic password, as the local copies, writing saved before encryption included | 14 daily and 8 weekly snapshots, about 8 weeks (see unconfirmed U2) | `restic forget --prune` in the nightly backup; on a machine that stops being production, by hand ([steps](../how-to/retire-a-production-machine.md)) | `scripts/backup-postgres.sh` |
| On a stack on a Windows PC: the same dump, and every encrypted photo and recording in folders named by user ID | Recovery | `data/backups/` on the PC, the dump not encrypted as a file | The operator; other administrators of the PC. The photos and recordings are ciphertext to all of them | The dump about 8 days, longer while the encrypted copy fails; the media folder until the next run | Deleted or replaced by the backup run; on a machine that stops being production, by hand ([steps](../how-to/retire-a-production-machine.md)) | `scripts/backup-postgres.ps1` |
| On a stack on a Windows PC: the encrypted copy of both | Disaster recovery | The restic repository in the synced or external folder the operator names | The provider sees restic ciphertext only; the operator, with the restic password, as the local copies | 14 daily and 8 weekly snapshots, about 8 weeks, then about 30 days in a synced folder's recycle bin | `restic forget --prune` in the backup run, then the provider's recycle bin; on a machine that stops being production, by hand ([steps](../how-to/retire-a-production-machine.md)) | `scripts/backup-postgres.ps1` |
| Unencrypted `daybook-*.dump` files that `scripts/backup-postgres.ps1` made until December 2026 | Recovery | `data/backups/` on the PC, and the synced or external folder | The operator; the provider of the synced folder | Until the operator deletes them | By hand ([steps](../how-to/back-up-the-local-database.md#remove-the-older-unencrypted-copies)) | None |
| On a Windows PC moved from the `daybook` names: the whole database as it stood at the data move, every table above, writing as ciphertext, apart from writing saved before encryption (see [Terms](#terms)) | Going back to v1.0.3 if the moved stack fails | The old `daybook-self_daybook-postgres` volume on the PC | The operator; other administrators of the PC | From the data move until the operator deletes it, at most 8 days; an account deleted after the move stays in it until then | By hand ([steps](../how-to/move-the-pc-to-the-nowment-names.md#delete-the-old-volumes-and-the-saved-settings)) | `scripts/move-to-nowment.ps1` |
| On the same PC: every encrypted photo and recording at the data move, in folders named by user ID | Going back to v1.0.3 | The old `daybook-self_daybook-media` volume on the PC | The operator and other administrators of the PC see ciphertext only | From the data move until the operator deletes it, at most 8 days | By hand ([steps](../how-to/move-the-pc-to-the-nowment-names.md#delete-the-old-volumes-and-the-saved-settings)) | `scripts/move-to-nowment.ps1` |
| On the same PC: the messages Mailpit had captured, with recipient addresses and sign-in and verification links; the move does not copy them | None after the move | The old `daybook-self_daybook-mail` volume on the PC | The operator; other administrators of the PC | From the data move until the operator deletes it, at most 8 days | By hand ([steps](../how-to/move-the-pc-to-the-nowment-names.md#delete-the-old-volumes-and-the-saved-settings)) | `deploy/compose.yaml` |
| On the same PC: the settings file as it was before the data move, with the invite list, the contact address and the server's passwords | Going back to v1.0.3 | `data/daybook-self.env` on the PC, ignored by Git | The operator; other administrators of the PC | From the data move until the operator deletes it, at most 8 days | By hand ([steps](../how-to/move-the-pc-to-the-nowment-names.md#delete-the-old-volumes-and-the-saved-settings)) | `scripts/move-to-nowment.ps1` |
| Operator logs: `backup.log` (dump names and hashes) and `usage.log` (daily counts) in `data/backups/`, and the backup cron log | Run the service | The server's disk | The operator | Not rotated | By hand | `scripts/backup-postgres.sh`, `scripts/usage-counts.sql` |
| Invite list of email addresses, and the contact address | Invite-only sign-up; the contact on `/privacy`, `/help`, `/delete-account` and `security.txt` | `deploy/.env` on the server, and the operator's copy in a password manager | The operator; the password manager provider | Until the operator edits it | By hand | `apps/api/internal/config/config.go` |
| Requests people send to the contact address: help, access, deletion | Answer requests and rights | The operator's mailbox for `NOWMENT_CONTACT_EMAIL` | The operator; the mailbox provider | Not set | By hand | `apps/web/features/help/delete-account-text.tsx` |

## In the browser

| Data | Purpose | Where it is stored | Who can read it | How long | How it is deleted | Code |
| --- | --- | --- | --- | --- | --- | --- |
| Journal key, as a non-extractable `CryptoKey` | Open the journal without the password | IndexedDB `daybook-keys` | Page scripts can use it but not read it out | Until sign-out, account deletion in that browser, or the next 401 on a signed-in page there; if the session cookie has expired first, until the site's data is cleared | Sign-out; account deletion; a 401 | `apps/web/lib/device-key.ts`, `apps/web/components/app-shell.tsx` |
| Journal copy for search, print and export: writing sealed; dates, times, word counts, goal dates and progress, and settings with the birth date in plain form | Search and offline reading | IndexedDB `daybook-keys`, key `snapshot:<user id>` | Anyone with the browser profile | As the journal key | As the journal key | `apps/web/lib/snapshot.ts`, `apps/web/lib/device-key.ts` |
| Unsent drafts of journal and thought text, in plain text | Write without a connection | `localStorage` keys `daybook:<user id>:journal:*` and `:thought:*` | Anyone with the browser profile | Until saved, discarded, sign-out, or account deletion in that browser | Saving; discarding; sign-out; account deletion | `apps/web/lib/autosave.ts`, `apps/web/lib/drafts.ts` |
| The account's user ID, for offline use and beside a theme choice while it saves; theme, text size, sidebar and prompt preferences; the onboarding flag | Offline page; appearance | `localStorage`, `sessionStorage` | Anyone with the browser profile | The user ID until sign-out; preferences until the site's data is cleared | Sign-out; clearing site data | `apps/web/lib/drafts.ts`, `apps/web/lib/theme.ts` |
| Fetched photos and audio, end-to-end encrypted | Load them again quickly | The browser's HTTP cache (`private, max-age=31536000, immutable`) | Anyone with the browser profile sees ciphertext only | Up to a year; sign-out does not clear it | Clearing the browser cache | `apps/api/internal/httpapi/media_routes.go`, `apps/web/lib/media.ts` |
| Push subscription | Deliver reminders | The browser's push manager | The browser and its push service | Until reminders are turned off or the person signs out | Turning reminders off; sign-out | `apps/web/lib/push.ts` |
| Exports: JSON backup, Markdown, media zip, print or PDF, in plain text | Portability | Wherever the person saves them | The person | The person decides | The person | `apps/web/lib/snapshot.ts`, `apps/web/lib/media.ts`, `apps/web/features/print/print-page.tsx` |

The service worker caches only static files, no personal data (`apps/web/public/sw.js`).

## Outside parties

| Party | What it receives | When | Code |
| --- | --- | --- | --- |
| Hosting provider (`NOWMENT_LEGAL_HOST`) | Everything on the server's disk and in its memory | Always | `deploy/compose.prod.yaml` |
| Email provider (`NOWMENT_LEGAL_EMAIL_PROVIDER`), over SMTP with STARTTLS | The recipient address, subject and a body with a one-time link; the verification link also carries the address in its fragment | Verification, reset and email-change mail | `apps/api/internal/auth/mail.go`, `apps/api/internal/auth/routes.go` |
| Cloudflare Turnstile | The IP address and browser signals, from its script and frame; from the server only the site secret and the token, never an IP address or email | Sign-up, resend and reset forms, and the sign-in form after many failed attempts for one email | `apps/web/features/account/bot-check.tsx`, `apps/api/internal/auth/turnstile.go` |
| Backup store (`NOWMENT_LEGAL_BACKUP_PROVIDER`) | restic ciphertext of the dump and the photo and audio files | Each night | `scripts/backup-postgres.sh`, `scripts/backup-postgres.ps1` |
| Browser push services (Apple, Google, Mozilla, Microsoft) | An empty push to the endpoint they issued, from the server's IP address, with a VAPID token that names the operator's `VAPID_SUBJECT` | When a reminder is due | `apps/api/internal/push/push.go` |
| OpenStreetMap | The position and the person's IP address, with no referrer | Only when the person opens the place link | `apps/web/lib/place.ts`, `apps/web/components/place-control.tsx` |
| Places lookup (ADR 0078) | Nothing: there is no geocoder; the position comes from the browser's own location service, which is outside the app | Never | `apps/web/lib/place.ts` |
| Healthchecks.io | A ping or a failure ping with no body and no personal data | Each backup, on a Windows PC only when the operator sets a ping URL, and every 10 minutes from the alert script | `scripts/ops-alert.sh`, `scripts/backup-postgres.sh`, `scripts/backup-postgres.ps1` |
| UptimeRobot | Polls `/api/health` and `/`, which answer with no personal data | Every 5 minutes | `apps/api/internal/httpapi/handler.go` |
| Password manager | The operator's copy of `deploy/.env`, with the invite list, and the restic password | When the operator saves it | None |
| The operator's mailbox provider | Requests people send to the contact address | When someone writes | `apps/web/features/help/delete-account-text.tsx` |
| Let's Encrypt and GitHub Container Registry | The server's domain and image pulls; no user data | Certificates and deploys | `deploy/Caddyfile`, `deploy/compose.prod.yaml` |

Mailpit, which keeps every message it receives on the `nowment-mail` volume, runs only in development and self-hosted stacks; production starts it only with the `dev-mail` profile.

## Known differences

Each item is a place where a public text says something other than the code.
Until its issue is fixed, this page follows the code.

### Confirmed

- [#164](https://github.com/bryznb7/Journal/issues/164): `/privacy` and `/delete-account` give backups a time limit; on a stack on a Windows PC that was backed up before the encrypted copies of December 2026, unencrypted dumps stay in two folders until the operator deletes them.

### Unconfirmed

These cannot be settled from the repository, so they have no issue yet.

- U1: the 14-day log retention that `/privacy`, `/delete-account` and [Operate the server](../how-to/operate-the-server.md#logs) state rests on a journald file on the server that the repository does not hold, and journald removes whole files, so entries can outlive 14 days.
- U2: the "about 8 weeks" of off-server backups, and the "about 30 days more" that `/privacy` gives the provider, hold only if the bucket expires the object versions that restic prunes; [launch step O6](../how-to/launch-the-production-server.md#launch-in-order) asks for versioning and object lock and names no lifecycle rule.
- U3: writing saved by an account that never turned on encryption stays in plain text until that person signs in and encrypts, after which older copies can stay as [Terms](#terms) describes; whether such accounts remain was not checked.
- U4: whether the Play Data safety form must declare photos, audio and location, which are end-to-end encrypted, is a Play policy question.
- U5: no access log is configured in Caddy, but whether any other Caddy logger writes client IP addresses was not verified.
