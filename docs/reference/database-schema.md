# Database schema

Use this page to look up the tables, columns, constraints, indexes, triggers and functions the migrations leave behind.
`scripts/schema-doc.sh` writes it from a throwaway database, so change the migrations and not this page: run `bash scripts/schema-doc.sh write` after adding one.
What each migration added is in [Migrations](migrations.md), and which columns hold personal data is in the [personal data register](personal-data.md).

## Tables

### `account_tokens`

| Column | Type | Null | Default |
| --- | --- | --- | --- |
| `token_hash` | `bytea` | no | none |
| `user_id` | `bigint` | no | none |
| `purpose` | `text` | no | none |
| `pending_email` | `text` | yes | none |
| `expires_at` | `timestamp with time zone` | no | none |
| `pending_password_hash` | `text` | yes | none |
| `pending_key_password` | `text` | yes | none |

Constraints:

- `account_tokens_pkey`: `PRIMARY KEY (token_hash)`
- `account_tokens_user_id_fkey`: `FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`
- `account_tokens_pending_key_password_check`: `CHECK (((octet_length(pending_key_password) >= 60) AND (octet_length(pending_key_password) <= 200)))`
- `account_tokens_pending_keys`: `CHECK (((pending_key_password IS NULL) OR (pending_password_hash IS NOT NULL)))`
- `account_tokens_purpose_check`: `CHECK ((purpose = ANY (ARRAY['verify'::text, 'reset'::text, 'email'::text])))`
- `account_tokens_token_hash_check`: `CHECK ((length(token_hash) = 32))`

Indexes beyond those the constraints make:

- `account_tokens_user_purpose`: `account_tokens USING btree (user_id, purpose)`

### `app_settings`

| Column | Type | Null | Default |
| --- | --- | --- | --- |
| `user_id` | `bigint` | no | none |
| `appearance_mode` | `text` | no | `'system'::text` |
| `accent_color` | `text` | no | `'green'::text` |
| `birth_date` | `date` | yes | none |
| `reminder_time` | `time without time zone` | yes | none |
| `reminder_time_zone` | `text` | yes | none |
| `reminder_sent_on` | `date` | yes | none |
| `reminder_sent_time` | `time without time zone` | yes | none |

Constraints:

- `app_settings_pkey`: `PRIMARY KEY (user_id)`
- `app_settings_user_id_fkey`: `FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`
- `app_settings_accent_color_check`: `CHECK ((accent_color = ANY (ARRAY['green'::text, 'blue'::text, 'plum'::text, 'terracotta'::text, 'gold'::text])))`
- `app_settings_appearance_mode_check`: `CHECK ((appearance_mode = ANY (ARRAY['light'::text, 'dark'::text, 'system'::text])))`
- `app_settings_reminder_pair`: `CHECK (((reminder_time IS NULL) = (reminder_time_zone IS NULL)))`

Triggers:

- `app_settings_content_rev_update`: `AFTER UPDATE OF appearance_mode, accent_color, birth_date FOR EACH ROW WHEN ((((old.appearance_mode IS DISTINCT FROM new.appearance_mode) OR (old.accent_color IS DISTINCT FROM new.accent_color)) OR (old.birth_date IS DISTINCT FROM new.birth_date))) EXECUTE FUNCTION move_content_rev_on_settings()`

### `daily_entries`

| Column | Type | Null | Default |
| --- | --- | --- | --- |
| `user_id` | `bigint` | no | none |
| `date` | `date` | no | none |
| `content` | `text` | no | `''::text` |
| `created_at` | `timestamp with time zone` | no | none |
| `updated_at` | `timestamp with time zone` | no | none |
| `words` | `integer` | no | `0` |
| `excerpt` | `text` | no | `''::text` |
| `place` | `text` | yes | none |

Constraints:

- `daily_entries_pkey`: `PRIMARY KEY (user_id, date)`
- `daily_entries_user_id_fkey`: `FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`
- `daily_entries_place_check`: `CHECK (((place IS NULL) OR (is_envelope(place) AND (octet_length(place) <= 1500))))`
- `daily_entries_words_check`: `CHECK ((words >= 0))`

Indexes beyond those the constraints make:

- `daily_entries_user_date_words`: `daily_entries USING btree (user_id, date) INCLUDE (words)`

Triggers:

- `daily_entries_storage_delete`: `AFTER DELETE REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes()`
- `daily_entries_storage_insert`: `AFTER INSERT REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes()`
- `daily_entries_storage_update`: `AFTER UPDATE REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes()`

### `journal_versions`

| Column | Type | Null | Default |
| --- | --- | --- | --- |
| `id` | `bigint` | no | identity |
| `user_id` | `bigint` | no | none |
| `date` | `date` | no | none |
| `content` | `text` | no | none |
| `saved_at` | `timestamp with time zone` | no | none |
| `created_at` | `timestamp with time zone` | no | none |
| `words` | `integer` | no | `0` |
| `excerpt` | `text` | no | `''::text` |

Constraints:

- `journal_versions_pkey`: `PRIMARY KEY (id)`
- `journal_versions_user_id_date_fkey`: `FOREIGN KEY (user_id, date) REFERENCES daily_entries(user_id, date) ON DELETE CASCADE`
- `journal_versions_words_check`: `CHECK ((words >= 0))`

Indexes beyond those the constraints make:

- `journal_versions_user_date_id`: `journal_versions USING btree (user_id, date, id DESC)`

Triggers:

- `journal_versions_storage_delete`: `AFTER DELETE REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes()`
- `journal_versions_storage_insert`: `AFTER INSERT REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes()`
- `journal_versions_storage_update`: `AFTER UPDATE REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes()`

### `mail_daily_counts`

| Column | Type | Null | Default |
| --- | --- | --- | --- |
| `day` | `date` | no | none |
| `sent` | `integer` | no | none |

Constraints:

- `mail_daily_counts_pkey`: `PRIMARY KEY (day)`
- `mail_daily_counts_sent_check`: `CHECK ((sent > 0))`

### `media`

| Column | Type | Null | Default |
| --- | --- | --- | --- |
| `user_id` | `bigint` | no | none |
| `id` | `text` | no | none |
| `kind` | `text` | no | none |
| `entry_date` | `date` | yes | none |
| `thought_id` | `bigint` | yes | none |
| `bytes` | `bigint` | no | none |
| `thumb_bytes` | `bigint` | no | none |
| `meta` | `text` | no | none |
| `created_at` | `timestamp with time zone` | no | none |

Constraints:

- `media_pkey`: `PRIMARY KEY (user_id, id)`
- `media_user_id_fkey`: `FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`
- `media_user_id_thought_id_fkey`: `FOREIGN KEY (user_id, thought_id) REFERENCES thoughts(user_id, id) ON DELETE CASCADE`
- `media_bytes_check`: `CHECK ((bytes > 0))`
- `media_check`: `CHECK (((entry_date IS NULL) <> (thought_id IS NULL)))`
- `media_check1`: `CHECK (((kind = 'photo'::text) OR (thumb_bytes = 0)))`
- `media_id_check`: `CHECK ((id ~ '^[0-9a-f]{32}$'::text))`
- `media_kind_check`: `CHECK ((kind = ANY (ARRAY['photo'::text, 'audio'::text])))`
- `media_meta_check`: `CHECK (((meta ~ '^e1\.[A-Za-z0-9_-]{38,}$'::text) AND (octet_length(meta) <= 4096)))`
- `media_thumb_bytes_check`: `CHECK ((thumb_bytes >= 0))`

Indexes beyond those the constraints make:

- `media_user_date`: `media USING btree (user_id, entry_date, created_at) WHERE (entry_date IS NOT NULL)`
- `media_user_thought`: `media USING btree (user_id, thought_id, created_at) WHERE (thought_id IS NOT NULL)`

Triggers:

- `media_bytes_delete`: `AFTER DELETE REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION count_media_bytes()`
- `media_bytes_insert`: `AFTER INSERT REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION count_media_bytes()`

### `passkey_ceremonies`

| Column | Type | Null | Default |
| --- | --- | --- | --- |
| `token_hash` | `bytea` | no | none |
| `user_id` | `bigint` | yes | none |
| `purpose` | `text` | no | none |
| `session` | `jsonb` | no | none |
| `expires_at` | `timestamp with time zone` | no | none |

Constraints:

- `passkey_ceremonies_pkey`: `PRIMARY KEY (token_hash)`
- `passkey_ceremonies_user_id_fkey`: `FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`
- `passkey_ceremonies_check`: `CHECK (((purpose = 'register'::text) = (user_id IS NOT NULL)))`
- `passkey_ceremonies_purpose_check`: `CHECK ((purpose = ANY (ARRAY['register'::text, 'sign-in'::text])))`
- `passkey_ceremonies_token_hash_check`: `CHECK ((length(token_hash) = 32))`

Indexes beyond those the constraints make:

- `passkey_ceremonies_user_id`: `passkey_ceremonies USING btree (user_id) WHERE (user_id IS NOT NULL)`

### `passkeys`

| Column | Type | Null | Default |
| --- | --- | --- | --- |
| `id` | `bigint` | no | identity |
| `user_id` | `bigint` | no | none |
| `credential_id` | `bytea` | no | none |
| `public_key` | `bytea` | no | none |
| `sign_count` | `bigint` | no | `0` |
| `aaguid` | `bytea` | no | none |
| `transports` | `text[]` | no | `'{}'::text[]` |
| `backup_eligible` | `boolean` | no | none |
| `backed_up` | `boolean` | no | none |
| `name` | `text` | no | none |
| `created_at` | `timestamp with time zone` | no | none |
| `last_used_at` | `timestamp with time zone` | yes | none |

Constraints:

- `passkeys_pkey`: `PRIMARY KEY (id)`
- `passkeys_credential_id_key`: `UNIQUE (credential_id)`
- `passkeys_user_id_fkey`: `FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`
- `passkeys_aaguid_check`: `CHECK ((length(aaguid) = 16))`
- `passkeys_check`: `CHECK ((backup_eligible OR (NOT backed_up)))`
- `passkeys_credential_id_check`: `CHECK (((length(credential_id) >= 1) AND (length(credential_id) <= 1023)))`
- `passkeys_name_check`: `CHECK (((char_length(name) >= 1) AND (char_length(name) <= 64)))`
- `passkeys_public_key_check`: `CHECK (((length(public_key) >= 1) AND (length(public_key) <= 2048)))`
- `passkeys_sign_count_check`: `CHECK (((sign_count >= 0) AND (sign_count <= '4294967295'::bigint)))`
- `passkeys_transports_check`: `CHECK ((cardinality(transports) <= 8))`

Indexes beyond those the constraints make:

- `passkeys_user_id`: `passkeys USING btree (user_id)`

### `push_subscriptions`

| Column | Type | Null | Default |
| --- | --- | --- | --- |
| `endpoint` | `text` | no | none |
| `user_id` | `bigint` | no | none |
| `created_at` | `timestamp with time zone` | no | `now()` |

Constraints:

- `push_subscriptions_pkey`: `PRIMARY KEY (endpoint)`
- `push_subscriptions_user_id_fkey`: `FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`
- `push_subscriptions_endpoint_check`: `CHECK ((length(endpoint) <= 1024))`

Indexes beyond those the constraints make:

- `push_subscriptions_user_id_idx`: `push_subscriptions USING btree (user_id)`

### `recovery_codes`

| Column | Type | Null | Default |
| --- | --- | --- | --- |
| `user_id` | `bigint` | no | none |
| `code_hash` | `bytea` | no | none |
| `used_at` | `timestamp with time zone` | yes | none |

Constraints:

- `recovery_codes_pkey`: `PRIMARY KEY (user_id, code_hash)`
- `recovery_codes_user_id_fkey`: `FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`
- `recovery_codes_code_hash_check`: `CHECK ((length(code_hash) = 32))`

### `reminder_claims`

| Column | Type | Null | Default |
| --- | --- | --- | --- |
| `user_id` | `bigint` | no | none |
| `day` | `date` | no | none |
| `reminder_time` | `time without time zone` | no | none |
| `claimed_at` | `timestamp with time zone` | no | none |
| `done` | `boolean` | no | `false` |

Constraints:

- `reminder_claims_pkey`: `PRIMARY KEY (user_id, day, reminder_time)`
- `reminder_claims_user_id_fkey`: `FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`

### `sessions`

| Column | Type | Null | Default |
| --- | --- | --- | --- |
| `token_hash` | `bytea` | no | none |
| `user_id` | `bigint` | no | none |
| `expires_at` | `timestamp with time zone` | no | none |
| `id` | `bigint` | no | identity |
| `created_at` | `timestamp with time zone` | no | `now()` |
| `last_seen_at` | `timestamp with time zone` | no | `now()` |
| `device_label` | `text` | no | `''::text` |

Constraints:

- `sessions_pkey`: `PRIMARY KEY (token_hash)`
- `sessions_id_unique`: `UNIQUE (id)`
- `sessions_user_id_fkey`: `FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`
- `sessions_device_label_check`: `CHECK ((length(device_label) <= 64))`
- `sessions_token_hash_check`: `CHECK ((length(token_hash) = 32))`

Indexes beyond those the constraints make:

- `sessions_expires_at`: `sessions USING btree (expires_at)`
- `sessions_user_id`: `sessions USING btree (user_id)`

### `thought_types`

| Column | Type | Null | Default |
| --- | --- | --- | --- |
| `id` | `bigint` | no | identity |
| `user_id` | `bigint` | no | none |
| `name` | `text` | no | none |

Constraints:

- `thought_types_pkey`: `PRIMARY KEY (id)`
- `thought_types_user_id_id_key`: `UNIQUE (user_id, id)`
- `thought_types_user_id_fkey`: `FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`
- `thought_types_name_check`: `CHECK (((octet_length(name) >= 1) AND (octet_length(name) <= 400)))`

Triggers:

- `thought_types_storage_delete`: `AFTER DELETE REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes()`
- `thought_types_storage_insert`: `AFTER INSERT REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes()`
- `thought_types_storage_update`: `AFTER UPDATE REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes()`

### `thoughts`

| Column | Type | Null | Default |
| --- | --- | --- | --- |
| `id` | `bigint` | no | identity |
| `user_id` | `bigint` | no | none |
| `type_id` | `bigint` | yes | none |
| `title` | `text` | yes | none |
| `content` | `text` | no | none |
| `created_at` | `timestamp with time zone` | no | none |
| `updated_at` | `timestamp with time zone` | no | none |
| `words` | `integer` | no | `0` |
| `excerpt` | `text` | no | `''::text` |
| `place` | `text` | yes | none |

Constraints:

- `thoughts_pkey`: `PRIMARY KEY (id)`
- `thoughts_user_id_id_key`: `UNIQUE (user_id, id)`
- `thoughts_user_id_fkey`: `FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`
- `thoughts_user_id_type_id_fkey`: `FOREIGN KEY (user_id, type_id) REFERENCES thought_types(user_id, id) ON DELETE SET NULL (type_id)`
- `thoughts_place_check`: `CHECK (((place IS NULL) OR (is_envelope(place) AND (octet_length(place) <= 1500))))`
- `thoughts_title_check`: `CHECK (((title IS NULL) OR ((octet_length(title) >= 1) AND (octet_length(title) <= 1200))))`
- `thoughts_words_check`: `CHECK ((words >= 0))`

Indexes beyond those the constraints make:

- `thoughts_user_created`: `thoughts USING btree (user_id, created_at DESC, id DESC)`
- `thoughts_user_type_updated`: `thoughts USING btree (user_id, type_id, updated_at DESC, id DESC)`
- `thoughts_user_updated`: `thoughts USING btree (user_id, updated_at DESC, id DESC)`

Triggers:

- `thoughts_storage_delete`: `AFTER DELETE REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes()`
- `thoughts_storage_insert`: `AFTER INSERT REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes()`
- `thoughts_storage_update`: `AFTER UPDATE REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes()`

### `users`

| Column | Type | Null | Default |
| --- | --- | --- | --- |
| `id` | `bigint` | no | identity |
| `created_at` | `timestamp with time zone` | no | none |
| `email` | `text` | yes | none |
| `display_name` | `text` | yes | none |
| `password_hash` | `text` | yes | none |
| `email_verified_at` | `timestamp with time zone` | yes | none |
| `totp_secret` | `bytea` | yes | none |
| `totp_pending_secret` | `bytea` | yes | none |
| `totp_enabled_at` | `timestamp with time zone` | yes | none |
| `totp_last_step` | `bigint` | yes | none |
| `storage_bytes` | `bigint` | no | `0` |
| `passkey_handle` | `bytea` | yes | none |
| `auth_version` | `smallint` | no | `1` |
| `encryption_state` | `text` | no | `'none'::text` |
| `key_version` | `smallint` | yes | none |
| `key_password` | `text` | yes | none |
| `key_recovery` | `text` | yes | none |
| `content_rev` | `bigint` | no | `0` |
| `media_bytes` | `bigint` | no | `0` |

Constraints:

- `users_pkey`: `PRIMARY KEY (id)`
- `users_passkey_handle_key`: `UNIQUE (passkey_handle)`
- `users_auth_version_check`: `CHECK ((auth_version = ANY (ARRAY[0, 1])))`
- `users_encryption_state_check`: `CHECK ((encryption_state = ANY (ARRAY['none'::text, 'migrating'::text, 'on'::text])))`
- `users_key_password_check`: `CHECK (((octet_length(key_password) >= 60) AND (octet_length(key_password) <= 200)))`
- `users_key_recovery_check`: `CHECK (((octet_length(key_recovery) >= 60) AND (octet_length(key_recovery) <= 200)))`
- `users_key_version_check`: `CHECK ((key_version = 1))`
- `users_keys_with_state`: `CHECK ((((encryption_state = 'none'::text) = (key_password IS NULL)) AND ((key_password IS NULL) = (key_recovery IS NULL)) AND ((key_password IS NULL) = (key_version IS NULL))))`
- `users_media_bytes_check`: `CHECK ((media_bytes >= 0))`
- `users_passkey_handle_check`: `CHECK ((length(passkey_handle) = 32))`
- `users_totp_enabled_has_secret`: `CHECK (((totp_enabled_at IS NULL) = (totp_secret IS NULL)))`
- `users_totp_pending_secret_check`: `CHECK ((length(totp_pending_secret) = 20))`
- `users_totp_secret_check`: `CHECK ((length(totp_secret) = 20))`

Indexes beyond those the constraints make:

- `users_local_email`: `UNIQUE users USING btree (lower(email)) WHERE (email IS NOT NULL)`

### `wishlist_items`

| Column | Type | Null | Default |
| --- | --- | --- | --- |
| `id` | `bigint` | no | identity |
| `user_id` | `bigint` | no | none |
| `title` | `text` | no | none |
| `notes` | `text` | no | `''::text` |
| `timeframe` | `text` | no | `'custom'::text` |
| `category` | `text` | no | `'Uncategorized'::text` |
| `progress` | `integer` | no | `0` |
| `starts_on` | `date` | no | none |
| `ends_on` | `date` | no | none |
| `completed_at` | `timestamp with time zone` | yes | none |
| `dropped_at` | `timestamp with time zone` | yes | none |
| `created_at` | `timestamp with time zone` | no | none |
| `updated_at` | `timestamp with time zone` | no | none |

Constraints:

- `wishlist_items_pkey`: `PRIMARY KEY (id)`
- `wishlist_items_user_id_fkey`: `FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`
- `wishlist_items_category_check`: `CHECK (((octet_length(category) >= 1) AND (octet_length(category) <= 400)))`
- `wishlist_items_check`: `CHECK ((ends_on >= starts_on))`
- `wishlist_items_check1`: `CHECK (((completed_at IS NULL) OR (dropped_at IS NULL)))`
- `wishlist_items_progress_check`: `CHECK (((progress >= 0) AND (progress <= 100)))`
- `wishlist_items_timeframe_check`: `CHECK ((timeframe = 'custom'::text))`
- `wishlist_items_title_check`: `CHECK (((octet_length(title) >= 1) AND (octet_length(title) <= 1200)))`

Indexes beyond those the constraints make:

- `wishlist_user_dates`: `wishlist_items USING btree (user_id, starts_on, ends_on, id)`

Triggers:

- `wishlist_items_storage_delete`: `AFTER DELETE REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes()`
- `wishlist_items_storage_insert`: `AFTER INSERT REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes()`
- `wishlist_items_storage_update`: `AFTER UPDATE REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes()`

## Functions

- `count_media_bytes()` returns `trigger`
- `count_storage_bytes()` returns `trigger`
- `is_envelope(body text)` returns `boolean`
- `move_content_rev_on_settings()` returns `trigger`
- `plain_excerpt(body text)` returns `text`
- `plain_word_count(body text)` returns `integer`
