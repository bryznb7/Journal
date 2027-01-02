# Encryption in the app

Use this page to look up which module seals and opens the journal, where the key is kept, and what the key screens do.
For the reasons, read [Plaintext stays inside the boundary](../explanation/architecture.md#plaintext-stays-inside-the-boundary) and [Why sign-in works this way](../explanation/sign-in-and-journal-keys.md).

## Primitives

- Every journal text is sealed in the browser before it is sent and opened there after it is read (ADR 0076); the API side is in [Encryption and envelopes](encryption-and-envelopes.md).
- `lib/crypto.ts` holds the Web Crypto primitives: `deriveSecrets` (the auth secret and the wrap key, see [Sign-in and sessions](sign-in-and-sessions.md#the-auth-secret)), the 32-byte journal key (`makeJournalKey`), `wrapJournalKey` and `unwrapJournalKey`, and `seal` and `open`, which make and read `e1.` envelopes with AES-256-GCM under the AAD `aad(userId, field, date)`.
- `sealFile` and `openFile` seal and open bytes the same way but return the raw IV, ciphertext and tag with no prefix or base64, for photo and audio files.
- The recovery key is 20 random bytes (`makeRecoveryKey`) shown as 8 groups of 4 Crockford base32 characters (`formatRecoveryKey`), read back by `parseRecoveryKey` with `I` and `L` as `1` and `O` as `0`, and turned into a wrap key by `recoveryWrapKey`.
- `countWords` and `excerptOf` (320 characters, whitespace collapsed) give the `words` and `excerpt` every save sends beside its envelope.

## The device key

- `lib/device-key.ts` keeps the journal key as a non-extractable `CryptoKey` in the IndexedDB database `nowment-keys` (store `keys`) under the account id, and the last sealed backup and its tag under `snapshot:<id>`; `forgetDeviceKey` deletes both.
- Before the first read or write of a page, `moveOldKeys` in `lib/old-names.ts` copies each entry of the old `daybook-keys` database that `nowment-keys` does not hold yet, each in its own transaction, and deletes the old database once every copy is committed; if one fails, the others are kept and the old database stays for the next load.
  `forgetDeviceKey` also deletes the account's entries from an old database that is still there (ADR 0098).
  After a sign-out in a tab that still runs the previous version, the first script of the next page deletes them ([drafts](autosave-and-version-history.md#drafts)).

## Unlocking the journal

- `AppShell` reads the device key after the session check and renders by the account's `encryption` and the key: `none` shows `RecoveryKeySetup`, no key on this device shows `UnlockJournal`, `migrating` shows `EncryptingJournal`, and only `on` with a key renders the page (all three in `features/account/journal-lock.tsx`).
- Until the key loads the server and the browser render the shell skeleton, so a page's own stylesheet may arrive only as a preload that the page applies once it renders; the shell reads `GET /api/settings` through `plainApi`, which does not change when the key loads, so a Home load reads it once.
- `UnlockJournal` (h1 "Unlock your journal") reads `GET /api/encryption/keys` and unwraps the journal key with the password, or with the recovery key after "Use your recovery key", then saves it on the device; every fifth wrong try makes the form wait 30 s, and Sign out stays available.

## The sealed API client

- `NowmentContext` exists only with a key and carries `vault` (`createVault` in `lib/vault.ts`: `seal`, `open`, `sealFile` and `openFile` bound to the key and the account id), `api`, the API client wrapped by `createSealedApi`, and `plainApi`, the bare client that restore, import, the encryption routes and the media routes use.
- `createSealedApi` seals the bodies sent to `/api/journal/{date}`, `/api/journal/{date}/place`, `/api/thoughts[/{id}]`, `/api/thoughts/{id}/place`, `/api/thought-types[/{id}]` and `/api/wishlist[/{id}]`, and opens the answers of those routes, the version previews and texts, the dashboard's `recentThoughts`, the days of `GET /api/backup` and the memories; other routes pass through, `Uncategorized` stays plain, and a text that does not open raises `DecryptError` ("This text could not be unlocked.").
- `openEntry` and `openThought` in `lib/vault.ts` also open the `place` of an answer that has that key (see [Places in the app](places-in-the-app.md)).

## Setting up and renewing the recovery key

- `RecoveryKeySetup` (h1 "Save your recovery key") makes a recovery key, shows it as a list named "Recovery key" with Copy and Download (`nowment-recovery-key.txt`), asks for the password unless it was just typed, and continues with "I saved it, continue" once "Type the last 4 characters of your key" matches.
  Its one box leads with "If you forget your password, this key is the only way back to your journal.", then the key, Download (primary) and Copy, and under them, in smaller text, why nobody can reset the key.
  It then runs `setUpKeys` (`lib/journal-keys.ts`): a new journal key wrapped with the password's wrap key and with the recovery key, sent to `POST /api/encryption/setup` with the three default thought types sealed, or to `POST /api/encryption/begin` after `journal_not_empty`, and saved on the device.

## Sealing an existing journal

- `EncryptingJournal` (h1 "Encrypting your journal") runs `encryptJournal` (`lib/encrypt-journal.ts`), which pages `GET /api/encryption/plain` and sends the sealed rows back with `PUT /api/encryption/rows` for types, wishlist, thoughts, entries and versions in turn, then posts `POST /api/encryption/finish`, for up to three rounds while it answers `plain_rows_left`.
  Its progressbar and "Encrypted N of M items." follow the count, an error offers Try again, and the page reloads when it is done.

## Passwords, resets and key changes

- Sign-in, verification and every form that checks the password send the auth secret (`sendPassword` and `passwordSecret`), and `sendPassword` sends the typed password with the secret once more after `password_upgrade`.
- After a password sign-in or verification, an account at `encryption` `none` shows `RecoveryKeySetup` with the typed password before it leaves, and any other account unwraps the answer's `keys.password` and saves the journal key (`finishSignIn` in `features/account/auth-forms.tsx`); a passkey sign-in has no password, so the shell then shows `UnlockJournal`.
- The verification link carries the email (`#token=…&email=…`), and the form asks for the email when the link has none, because the auth secret is derived from it.
- A password or email change rewraps the journal key with the new password (`passwordChange` and `emailChange`, which read `GET /api/encryption/keys`), and the Security pane's Recovery key block runs `RecoveryKeySetup` in renew mode (h3 "Your new recovery key", `PUT /api/encryption/recovery`) and then says "Your new recovery key is saved. The old one no longer works.".
- The reset form reads `POST /api/auth/reset-password/key`; for a journal with keys it asks "Do you have your recovery key?", and Yes takes the recovery key and sends the journal key wrapped with the new password, while No needs "erase my journal" typed, relabels the button "Erase and update password" and sends `erase`.

## Losing a session

- Sign-out, deleting the account, and a 401 from the session check or the API client (`signedOutElsewhere`, which falls back to the `nowment:offline-user` id) forget the device key and snapshot.
- A 401 from the session check sends the browser to `/sign-in` once: the shell stays unloaded while it leaves, so its signed-out redirect effect does not start a second navigation that would abort the first (ADR 0088).

## Backup and restore

- Settings' "Download a backup" button reads the sealed backup (`fetchSealedBackup` in `lib/snapshot.ts`), opens it (`openBackup`) and saves the plain schema 5 file `nowment-<today>.json` (`downloadJson` in `lib/backup.ts`), reading "Preparing the backup…" meanwhile; its days and thoughts carry their opened `place` or `null`.
- Restore and import recognize a backup by its content, not its file name, so a file saved before the rename (`dearo-<date>.json`) still works, and Help says so.
- `fetchSealedBackup` asks `GET /api/backup/changes` whether the snapshot is still current; if not, it sends the hashes of its rows, and `applyChanges` in `lib/snapshot-changes.ts` builds the new document from the changed rows and compares it with the API's digest (ADR 0111).
  It downloads the whole of `GET /api/backup` when the device has no snapshot, the API has no such route, too much changed, or the digest does not match, and it stores the new document and tag either way.
- A call made while another runs for the same account waits for it and then checks its result, so two searches started together download once and the later one still sees an edit made in between.
- `loadJournal` also keeps the opened journal in memory per vault and document for search and the import, and after an edit it opens only the rows that changed.
  A download that stops partway is never stored: the caller gets "Your journal did not finish downloading. Check your connection and try again.", and the next try downloads again.
  A snapshot without a whole document, such as the one an earlier version saved after such a cut, counts as absent, so that device downloads the journal again.
- Below "Download a backup" in the Backup and restore pane, `MediaDownloadRow` in `features/settings/settings-page.tsx` ("Download photos and audio") shows the account's use of its photo and audio space ("Using … of 1.0 GiB.", from `GET /api/media` through `formatBytes`) and saves `nowment-photos-and-audio-<today>.zip` built by `mediaArchive` (see [Photos and audio in the app](photos-and-audio-in-the-app.md)); its help says the zip cannot be restored and the backup file does not include photos and audio.
- The "Restore backup" confirmation adds "Photos and audio on days stay. Photos and audio on thoughts are deleted.", because a restore replaces every thought.
- A chosen file that is not JSON or not a Nowment backup schema reads "This file isn't a Nowment backup. Choose the file you downloaded from Nowment's Backup and restore." (`backupFileError` in `lib/backup.ts`); a Nowment backup that fails a later check shows that check's reason.
- Restore reads a plain schema 1 to 5 file with `readPlainBackup` (type names of at most 50 characters, unique ignoring ASCII case, texts within `MAX_DAY_BYTES`, and in schema 5 a `place` on every day and thought that `readPlace` accepts, else "Backup contains an invalid place."), seals it as schema 6 (`sealBackup`, each place with `sealPlace`) and posts it through `plainApi`.
