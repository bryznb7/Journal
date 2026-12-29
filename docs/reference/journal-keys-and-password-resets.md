# Journal keys and password resets

Use this page to look up how the wrapped journal keys are stored and which routes replace them.
For the reasons, read [Why sign-in works this way](../explanation/sign-in-and-journal-keys.md).
Each route's parameters, body and answers are in the [HTTP API reference](openapi.yaml).

## Stored keys

- The journal key is wrapped twice in the browser, by the wrap key derived from the password and by the recovery key, and migration `000019` stores the two as `users.key_password` and `key_recovery`, with `key_version` 1, set only together with an `encryption_state` other than `none` (ADR 0076; the setup routes are in [Encryption and envelopes](encryption-and-envelopes.md)).

## Password and email changes

- `PUT /api/account/password` takes `{currentPassword, newPassword, keys: {password}}` (`passwordChange` in `apps/web/lib/journal-keys.ts`); an account with keys that sends none gets 400 `keys_required` ("Reload the page and unlock your journal, then try again."), checked in the update after the current password.
- `PUT /api/account/email` takes `{email, currentPassword, newPassword, keys: {password}}` (`emailChange`): `newPassword` is the auth secret for the new address and `keys.password` the journal key wrapped by that address's wrap key, kept on the email token (`account_tokens.pending_password_hash` and `pending_key_password`, migration `000019`) until the confirmation sets the email, the hash and the wrapped key together, so the same password works with the new address.
- An account with keys that sends no `keys` gets 400 `keys_required` before the password check, and a confirmation whose token lacks the hash, or the wrapped key for an account with keys, answers 400 `invalid_token`.

## Recovery key

- `PUT /api/encryption/recovery` (`{currentPassword, recovery}`) replaces `key_recovery` with a new wrapped key and answers 204, 400 `invalid_input` for a malformed key, or 409 `encryption_state` for an account without keys.

## Password resets

- `POST /api/auth/reset-password/key` (`{token}`) answers `{email, recovery}` for a live reset token, the address the browser derives the new auth secret from and the recovery-wrapped key (null for an account without keys), or 400 `invalid_token`.
- `POST /api/auth/reset-password` takes `{token, password, keys?, erase?}`: an account with keys must send `keys.password` (the journal key, unwrapped in the browser with the recovery key and wrapped by the new password) or `erase: true`, an account without keys neither, and otherwise gets 409 `reset_choice` ("Use your recovery key to keep your journal, or confirm that it will be erased.") with the token still usable; both at once is 400 `invalid_input`.
- `erase` deletes the account's journal versions, entries, thoughts, thought types, wishlist items and `media` rows (`eraseJournal` in `internal/auth/keys.go`; the hourly media sweep then removes the files) and clears the keys and sets `encryption_state` back to `none` in the transaction that stores the new hash, so the next sign-in sets up new keys on an empty journal.
- A reset and an email-change confirmation also set `auth_version` 1.
