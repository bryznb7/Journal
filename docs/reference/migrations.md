# Migrations

Use this page to look up what each migration adds, what its down file does, and whether it is additive.
To write one, follow [Add a migration](../how-to/add-a-migration.md).
What they add up to is in [Database schema](database-schema.md).

## How they run

- Migrations in `apps/api/db/migrations/` are applied in order by Compose before the API starts.

## Migrations by number

- Migration `000008` adds the reminder columns (`reminder_time`, `reminder_time_zone`, `reminder_sent_on`) on `app_settings` and the `push_subscriptions` table (endpoint, owner, `created_at`).
- Migration `000009` adds `journal_versions` with a composite FK to `daily_entries` and `ON DELETE CASCADE`; its down (`DROP TABLE`) is a safe rollback because the table holds only derived data.
- Migration `000010` truncates `thoughts.created_at` to milliseconds, and `CreateThought` stores it truncated, so the memories cursor (millisecond `createdAt` plus id) matches stored values exactly; its down is a no-op.
- Migration `000011` adds `reminder_sent_time`, the reminder time the day's claim was for, backfilled from `reminder_time` where `reminder_sent_on` is set.
- Migration `000012` adds `id`, `created_at`, `last_seen_at` and `device_label` to `sessions` (existing rows get `expires_at` minus 30 days and an empty label) and an index on `sessions.user_id`; its down drops them.
- Migration `000013` adds the two-factor columns on `users` and the `recovery_codes` table (see [Two-factor sign-in](two-factor-sign-in.md)); its down drops them.
- Migration `000014` creates the `pg_trgm` extension, adds the stored generated `search_vector` columns on `daily_entries` and `thoughts`, and indexes them and the lowercased text for search (ADR 0063), all of which `000019` drops again; its down drops the indexes, the columns and the extension.
  It rewrites both tables under their locks, about half a second per MB of entry and thought text, so the release that carries it is deployed with the api and web stopped ([Deploy step 5](../how-to/deploy-a-release.md#steps)) once the database holds more than a few MB of text.
- Migration `000015` creates `reminder_claims` (cascading from `users`) and backfills a done claim from each `reminder_sent_on` and `reminder_sent_time` pair; the API no longer reads those two columns, the hourly purge empties them, and a later contract release drops them.
  Its down copies each user's latest claim back into the two columns before dropping the table, so a rollback by `down` keeps today's reminders sent and forgets only the earlier times of a day.
- An API from before `000015` running against the new schema (the seconds of an additive deploy, or an additive rollback) does not see `reminder_claims`, so a user inside their window then can get a second reminder.
- Migration `000016` adds `mail_daily_counts` (`day` date primary key, `sent` above 0), the daily mail count (see [Settings](settings.md#email)); its down drops it, losing only the current day's count.
- Migration `000017` adds `users.storage_bytes`, the `count_storage_bytes` function and its insert, update and delete triggers on the five counted tables, and backfills every account (see [Storage cap](storage-cap.md)); its down drops them, a safe rollback because the column holds only derived data.
- Migration `000018` adds `users.passkey_handle` and the `passkeys` and `passkey_ceremonies` tables (see [Passkeys](passkeys.md)); its down drops them, losing every passkey, so a rollback means everyone adds their passkeys again.
- Migration `000019` is end-to-end encryption (ADR 0076): `auth_version`, `encryption_state`, `key_version`, `key_password`, `key_recovery` and `content_rev` on `users`, `pending_password_hash` and `pending_key_password` on `account_tokens`, and `words` and `excerpt` on `daily_entries`, `journal_versions` and `thoughts`, which it fills from each row's plain text (`plain_word_count` and `plain_excerpt`) and the browser replaces when it seals the row.
  It also adds `is_envelope`, drops the search columns, their indexes and `pg_trgm` and the unique index on thought type names, widens the text checks of type names, thought and wishlist titles and categories to envelope lengths, and makes `count_storage_bytes` count excerpts and move `content_rev`.
- Existing accounts start with `auth_version` 0, new ones with 1, and both with `encryption_state` `none`.
  It drops columns the previous api reads, so it is not additive, and its down drops the wrapped keys, so once any account has keys a rollback by `down` leaves that journal unreadable for good.
- Migration `000020` is photos and audio (ADR 0077): `users.media_bytes`, the unique constraint `thoughts_user_id_id_key` on `thoughts (user_id, id)`, the `media` table with its checks (the id's form, the kind, exactly one owner, a thumbnail on photos only, and `meta` an envelope of at most 4096 bytes), the partial indexes `media_user_date` and `media_user_thought`, and `count_media_bytes` with its insert and delete triggers.
  It is additive, and its down drops all of them, which loses every item's row; an api with media then sweeps the files away an hour after it next runs, so a rollback by `down` loses every photo and recording.
- Migration `000021` is places (ADR 0078): a nullable `place` column on `daily_entries` and on `thoughts`, each with a check (`daily_entries_place_check`, `thoughts_place_check`) that it is `NULL` or an envelope (`is_envelope`) of at most 1500 bytes, and `count_storage_bytes` counting both columns.
  It is additive; its down subtracts every place's bytes from `users.storage_bytes`, restores the function of `000019` and drops both columns, so a rollback by `down` loses every place.
- Migration `000022` adds `move_content_rev_on_settings` and its trigger `app_settings_content_rev_update`, which moves `users.content_rev` when an update changes `appearance_mode`, `accent_color` or `birth_date`, so a backup downloaded after a settings-only change holds the new settings.
  It is additive, and its down drops both and loses nothing; after a rollback by `down`, a settings-only change again leaves a browser's cached backup in use until the next content write.
- Migration `000023` makes `count_storage_bytes` pause for `nowment.recount_storage` as well as `daybook.recount_storage`, because the previous API can run on this schema and sets the old name during a restore (ADR 0098).
  It is additive, and its down restores the function of `000021` and loses nothing; after a rollback by `down`, only an API that sets the old name may restore a backup, because any other counts the restored rows twice.
- Migration `000024` adds the indexes `thoughts_user_updated` on `thoughts (user_id, updated_at DESC, id DESC)` and `daily_entries_user_date_words` on `daily_entries (user_id, date)` with `words` included, which Home reads ([ADR 0110](../adr/0110-home-reads-from-indexes-and-a-save-pays-for-one.md)).
  It blocks writes to both tables while it builds, about one second for 527,000 days and 15 ms for 3,650, and reads go on.
  It is additive, and its down drops both and loses nothing.
  Both files can run again: when a run was cut, the next `up` says `Dirty database version 24`, so run `migrate` with `force 23` and then `up`.

## Old data

- Old data is kept as read-only archives under ignored `data/` (and in the separate `daybook-local` volume where one still exists); the app does not use them.
