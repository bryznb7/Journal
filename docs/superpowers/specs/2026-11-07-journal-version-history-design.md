# Journal Version History Design

This spec keeps the last 20 earlier versions of each daily journal entry. A user can view, copy and restore them, erase one day's history, and two devices that edit the same day no longer lose text silently. It partly reverses open question (d) of `specs/2026-11-05-offline-shell-design.md:238`: the server now learns which version the client started from, but it still never rejects a save. The task plan comes next, in `docs/superpowers/plans/2026-11-07-journal-version-history.md`.

## Goal and boundary

**Problem:** `PUT /api/journal/{date}` is a blind upsert (`apps/api/db/queries/journal.sql:6-12`). When two open devices edit the same day, the later save replaces the earlier text and nothing keeps it (`docs/CODEBASE.md:11`, "last-write-wins"). There is also no way back from an accidental wipe, a select-all-and-type, a paste over the text, or a bad rewrite.

**For:** a signed-in user who writes on more than one device or tab, or who wants an earlier draft of a day back.

**In scope:**
- **Table.** Migration `000009_create_journal_versions` adds per-day copies of replaced text. They are tenant-scoped and removed by cascade with their day, which covers backup restore and account deletion.
- **Save rule.** `SaveDailyEntry` copies the text it replaces when another writer saved since this client last looked, when the user restores, loads the other device's text or chooses "Use this device's text", when the day is cleared, when the text shrinks to under half its length, or at most once every 10 minutes. It keeps 20 copies per day.
- **API.** `PUT /api/journal/{date}` takes two optional keys, `base` and `snapshot`, and returns `otherDevice: true` when it replaced another writer's text. A new `GET /api/journal/versions/{date}` lists the copies, and `DELETE /api/journal/versions/{date}` erases them.
- **Web.** A "Version history" dialog on the journal page with Copy, Restore and "Delete history for this day". Restore goes through the normal autosave path. The page shows a note with a one-click "Load the other text" when this device replaced another device's text, and the conflict notice keeps the server text.
- **Also covered:** Settings restore copy, the privacy page and `LEGAL_COPY`, `scripts/db-counts.sql`, `scripts/test-api.sh`, `README.md`, `docs/CODEBASE.md` and tests.

**Non-goals:**
- Rejecting stale saves (a 409 or conditional PUT), merging two texts, or live sync between devices.
- A diff view, version labels or reasons, and deleting single versions.
- Keeping a device draft the user discards with "Keep saved version" in the conflict notice. The notice shows that draft in full and the user chose to drop it; the server never saw it, so it cannot be a version.
- History for thoughts or wishlist items.
- Exporting versions. The backup schema stays v4, restore clears history, and the privacy page and Settings say exports leave it out.
- Search, memories, streak, dashboard, year review or reminders reading versions.
- A user-configurable N or interval, and a separate restore route.

## Current evidence

- **Storage.** `daily_entries` has `PRIMARY KEY (user_id, date)`, a `user_id` FK with `ON DELETE CASCADE`, and `created_at`/`updated_at timestamptz NOT NULL` (`apps/api/db/migrations/000003_create_daily_entries.up.sql`). The only writers are `Store.SaveDailyEntry` (`apps/api/internal/postgres/journal.go:29-45`, one statement with no transaction) and `RestoreDailyEntry` (`backup.sql:44-46`). Timestamps are formatted to `2006-01-02T15:04:05.000Z` by `timestampString` (`journal.go:99-105`). The handler takes `now` from `options.Now()` before calling the store (`journal_routes.go:118`).
- **Blank text.** The codebase treats text as blank when it is empty after `strings.TrimFunc(s, func(r rune) bool { return unicode.IsSpace(r) || r == '﻿' })` (`backup/backup.go:400`, `wishlist/wishlist.go:181`, `thoughts/thoughts.go:54`, the SQL `btrim` lists with `chr(65279)`). Go's `strings.TrimSpace` does not strip U+FEFF.
- **Transaction pattern.** `transactionStarter` (`postgres/backup.go:69-71`) is used with `LockBackupUser` (`backup.sql:26-30`, `SELECT id FROM users WHERE id = $1 FOR UPDATE`) in `SaveReminder` (`postgres/reminders.go:36-48`) and `RestoreBackup` (`backup.go:130-140`). Store tests pass a `pgx.Tx`, whose `Begin` opens a savepoint.
- **Routes.** `journalStore` (`apps/api/internal/httpapi/journal_routes.go:13-19`); the PUT handler (`:98-124`) reads only `content` through `daily.Content` (`apps/api/internal/daily/daily.go:43-53`). `GET /api/journal/month/{month}` is registered at `:64`. Other DELETE routes answer 204 (`thought_routes.go:131`, `wishlist_routes.go:137`). `daily.DailyEntry` (`daily.go:15-20`) is also the search row type (`readmodels/readmodels.go:73`). The fakes `fakeJournalStore` and `fakeSettingsStore` live in `httpapi/journal_routes_test.go:16-70`. `writeJSON` (`response.go:33-38`) encodes the whole body in memory with HTML escaping on.
- **Deletion and restore.** Account deletion is `DELETE FROM users WHERE id = $1` (`apps/api/internal/auth/account.go:156`). Backup restore deletes the user's `daily_entries` with `ClearBackupDailyEntries` (`backup.sql:41-42`) inside its locked transaction.
- **Web save path.** `useAutosave` and the save callback PUT `{content}` and set `base.current` from the response (`apps/web/features/journal/journal-page.tsx:81-98`). The GET sets `base.current = entry.updatedAt ?? ""` and resumes a draft whose `:base` matches (`:107-116`). `JournalPage` is not remounted per date (`journalContentAfterGet`, `loadedDate`). `ready` gates the editor (`:197`). The footer word count is `content.trim().split(/\s+/).length` (`:201`). `flush()` returns at once while a save is in flight and sets `needsSave` (`apps/web/lib/autosave.ts:50-53`); the follow-up attempt runs in `finally` (`:104`).
- **Conflict notice.** `DraftConflict` (`apps/web/components/draft-conflict.tsx:5-14`). Its "Use this device's text" path keeps `base.current`, which equals the server `updatedAt`, then flushes (`journal-page.tsx:254-259`). A base check alone therefore cannot see that server text is being replaced. "Keep saved version" calls `removeDraft` (`:253`).
- **Reused UI.** `ConfirmDialog` (`components/confirm-dialog.tsx:6-11`, which restores focus to its invoker at `:26-29`). The portal `<dialog className="types-dialog">` pattern, with a nested `ConfirmDialog` (`features/thoughts/thought-types-dialog.tsx:103-129`, CSS `apps/web/app/globals.css:338-342`). The `.thought-draft-error pre` style (`globals.css:490`). The `api` client with its account-change check (`apps/web/lib/api.ts:25-47`).
- **Docs and ops.** Settings restore copy (`features/settings/settings-page.tsx:150`). Privacy page (`apps/web/app/privacy/page.tsx:17,28,41`). `LEGAL_UPDATED = "Last updated 6 November 2026"` (`features/legal/legal-page.tsx:5`), shared by both legal pages. `apps/web/test/landing.test.ts:123-179` requires every legal-page text piece to be in `LEGAL_COPY`. `scripts/db-counts.sql` prints 5 per-user counts. `backup-postgres.sh --check` runs the checkout's current `db-counts.sql` with `ON_ERROR_STOP=1` on the restored dump (`:86`). `README.md:194` expects `migration|8|f`. README "Restore production" runs `--check` (step 3) before checking out the dump's sha (step 4). README "Rollback" marks any down with `DROP TABLE` as unsafe. `scripts/test-api.sh:35-36` runs only `migrate up`. The e2e conflict test parses PUT bodies (`apps/web/e2e/daybook.spec.ts:170-201`).

## Behavior

**Save rule.** `SaveDailyEntry(ctx, userID, date, content, base *string, snapshot bool, now)` runs in one transaction:
1. `LockBackupUser(userID)`. This serialises every save of one user with each other, with `RestoreBackup` and with the history delete. It also closes the gap where two concurrent first saves of a day both find no row.
2. `GetDailyEntry` reads the old row. When it exists, `now = max(now, old.updated_at)`. The handler takes `now` before the lock, so a save that waited behind another save or a restore would otherwise write an older `updated_at`. The clamp keeps `updated_at` and version `created_at` monotonic per day, so the elapsed time in rule (d) is never negative.
3. `blank(s)` is `trimEntry(s) == ""`, where `trimEntry` is the codebase's predicate (`strings.TrimFunc` with `unicode.IsSpace(r) || r == '﻿'`), copied into `postgres/journal.go` as the other packages do. The old text is copied only when the old row exists, `!blank(old.content)`, `old.content != content`, and at least one of these holds:
   - **(a) other writer:** `base != nil && *base != timestampString(old.updated_at)`. `""` means the client saw no row.
   - **(b) forced:** `snapshot` is true.
   - **(c) clearing:** `blank(content)`.
   - **(d) interval:** `now` minus the reference time is at least 10 minutes. The reference is the day's newest version `created_at`, or `old.created_at` when the day has no version.
   - **(e) large shrink:** `len(trimEntry(content)) < len(trimEntry(old.content))/2` (bytes). This catches select-all-and-type and paste-over inside one interval.
4. A copy runs `InsertJournalVersion` (`saved_at = old.updated_at`, `created_at = now`), then `PruneJournalVersions`, which keeps the newest 20.
5. The existing upsert runs with the clamped `now`, then the transaction commits.
6. The response is the saved `DailyEntry` with `OtherDevice = copied && (a)`.

The constants `maxJournalVersions = 20` and `journalVersionInterval = 10 * time.Minute` live in `postgres/journal.go`. A missing `base` (tabs loaded before deploy, scripts) skips rule (a).

**Flow 1: two devices.**
1. Device A and device B have day D open.
2. B saves "B text".
3. A's next autosave sends `base` = A's last `updatedAt`, which is now stale.
4. The server copies "B text" as a version, saves A's text and returns `otherDevice: true`.
5. A fetches the version list once and keeps item 0, which is the copy just made, as `otherText`. A shows: "This day was also edited on another device or tab. The text it replaced is in Version history." with **Load the other text** (primary), **View** and **Dismiss** buttons. "Load the other text" is disabled until `otherText` arrives and is hidden if that fetch fails.
6. **Load the other text** runs the restore path of Flow 2 step 3 with `otherText`, without a confirm, because this device's text is kept as a version by `snapshot: true`. It shares Restore's gating: it is disabled while this device has an unsaved edit. The note then closes and focus moves to the textarea.
7. Later A saves carry the fresh base, so nothing more is copied by rule (a). If B types again before reloading, B gets the same note. Each device's text is always one click away in history, and the per-version Copy button makes a manual merge practical.

**Flow 2: view and restore.**
1. "Version history" opens the dialog, which runs `GET /api/journal/versions/{date}` and lists copies newest first.
2. **Restore** opens `ConfirmDialog`: "Replace this day's text with this version? The current text is kept in version history."
3. On confirm the page sets `forceSnapshot.current = true`, calls `setContent(text)` and `saver.input(text)`, then awaits `saver.flush()`.
4. The PUT carries `snapshot: true`, so the replaced text becomes a version. The history dialog closes and focus moves to the textarea.
5. Drafts, `:base`, offline retry, "Saved" and the calendar marker (`markerRevision`) all follow the normal save path.
6. **Copy** writes that version's text to `navigator.clipboard` and announces "Copied." in the dialog's status line, or "Copy failed." when the clipboard rejects.

**Flow 3: conflict notice.** "Use this device's text" also sets `forceSnapshot.current = true` before `flush()`, so the server text it replaces is kept. The notice adds the line "The saved version will stay in Version history."

**Flow 4: erase a day's history.** **Delete history for this day** in the dialog opens `ConfirmDialog`: "Delete all earlier versions of this day? This cannot be undone. The current text stays." On confirm the page sends `DELETE /api/journal/versions/{date}`, then shows "No earlier versions yet." The current entry and other days are untouched. Single-version delete stays a non-goal.

**Flow 5: backup restore and deletion.** Backup restore deletes the user's `daily_entries`, and the FK cascade deletes their versions in the same transaction. The restored days start with empty history. Account deletion cascades from `users` through `daily_entries` to `journal_versions`. `backup.go` and `account.go` do not change.

**`forceSnapshot` lifetime.** The flag lives in a page ref. It is reset to false at the start of the GET effect whenever `date` changes, so a failed restore on one day never forces a copy on another. When the GET resumes a draft (`restoredDraftState` is `"resume"`), the page sets it to true before that flush. A restore or "Use this device's text" whose save failed and whose tab was then closed comes back as a resumed draft, so its replaced text is still kept. The cost is one extra copy when an ordinary killed-tab draft resumes, which is accepted.

**Edge cases:**
- **Empty.** A day with no row, or no copies, returns `[]` and shows "No earlier versions yet." Blank old text is never copied.
- **Duplicates.** A replayed or retried PUT carries the same content, so `old.content == content` and nothing is copied. Restoring a version equal to the current text saves without a copy. Restore and "Load the other text" are disabled until the day's text is saved, so a pending save cannot be overwritten silently.
- **Lost response.** A save commits but its response is lost, then the next save sends the old base. Rule (a) copies the device's own text and shows the note once. This is accepted.
- **Long text.** Each copy can be up to 2 MiB, the PUT body cap, so the list can reach 20 × 2 MiB of rows and, with `writeJSON`'s HTML escaping (`<` becomes 6 bytes), about 240 MiB of encoded JSON per GET. The handler carries `// shortcut: inlines up to 20 full texts; HTML escaping can grow one response to ~240 MiB and parallel GETs multiply it; return previews plus per-version GETs before opening sign-up beyond the invite list`. Each `<pre>` scrolls inside a fixed max height.
- **Dates and time zones.** Versions belong to the URL date. `savedAt` is a UTC instant shown with `toLocaleString`, so an edit made after midnight shows the next calendar day. That is correct.
- **Granularity.** With the 10-minute interval, a deletion of under half the text inside one interval is not kept. Clearing the day, and shrinking it below half, are always kept.
- **Concurrent tabs.** Two tabs count as two devices (Flow 1). Same-tab saves stay ordered by `activeWrites`. A restore inside `flush()` while a save is in flight lands as the follow-up save. `snap` is read when that save builds its body, and the flag is cleared only after a successful save that carried it.

## Data model

`apps/api/db/migrations/000009_create_journal_versions.up.sql`:
```sql
CREATE TABLE journal_versions (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id bigint NOT NULL,
    date date NOT NULL,
    content text NOT NULL,
    saved_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL,
    FOREIGN KEY (user_id, date) REFERENCES daily_entries(user_id, date) ON DELETE CASCADE
);
CREATE INDEX journal_versions_user_date_id ON journal_versions (user_id, date, id DESC);
```
`.down.sql`: `DROP TABLE journal_versions;`.
- **Columns.** `saved_at` is the replaced row's `updated_at`, which is what the UI shows. `created_at` is when the copy was taken and is used only by rule (d).
- **Cascade.** The composite FK makes every delete of a day, or of a user, remove its history with no application code. The index serves the list, the prune, the history delete and the FK cascade.
- **Rollback.** `down 1` for 000009 is safe. It loses only version history, which the pre-000009 api never reads, and changes no other table.

New queries in `apps/api/db/queries/journal.sql`, each starting with `user_id = $1 AND date = $2`:
- `InsertJournalVersion :exec`.
- `LatestJournalVersionCreatedAt :one`: `SELECT created_at ... ORDER BY id DESC LIMIT 1`. `pgx.ErrNoRows` means there is no version.
- `PruneJournalVersions :exec`: `DELETE ... AND id NOT IN (SELECT id ... ORDER BY id DESC LIMIT $3)`.
- `ListJournalVersions :many`: `SELECT content, saved_at ... ORDER BY id DESC LIMIT $3`.
- `DeleteJournalVersions :exec`: `DELETE FROM journal_versions WHERE user_id = $1 AND date = $2`.

The save transaction reuses `LockBackupUser` and `GetDailyEntry`. `Store.DeleteJournalVersions` runs its query in a transaction after `LockBackupUser`, so it cannot interleave with a save's copy. Regenerate `apps/api/internal/postgres/gen`.

**Tenant scoping.** Every query filters by the session `user_id` and the date. Ids are never exposed. **Backup format.** No change: export omits versions, the schema stays v4, and `backup.Parse` and the web backup code are untouched.

**Ops.** `scripts/db-counts.sql` gains a sixth per-user count, `(SELECT count(*) FROM journal_versions x WHERE x.user_id = u.id)`, and its header comment changes to `<6 table counts>`. Full `pg_dump` backups include the table automatically. A pre-000009 dump cannot be checked with the new `db-counts.sql`: the table is missing, and its `.counts` has 5 per-user values. Old dumps stay checkable by checking them with the `db-counts.sql` of a sha whose migrations match the dump (see README changes below), not by re-dumping, because a rollback needs the old dump itself.

## API contract

**`PUT /api/journal/{date}`** (origin-checked, authenticated)
- **Request:** `{"content": "text", "base": "2026-11-07T09:15:02.123Z", "snapshot": false}`. `base` and `snapshot` are optional, and `null` counts as absent. The web always sends both, with `base: ""` when it saw no row.
- **200:** `{"date":"2026-11-07","content":"text","createdAt":"…Z","updatedAt":"…Z","otherDevice":true}`. `otherDevice` is omitted unless true (`json:"otherDevice,omitempty"`), so GET and search rows are unchanged.
- **400** `{"error":{"code":"invalid_entry","message":"Content must be text."}}` when `content` is not a string, `base` is not a string, or `snapshot` is not a boolean. The helper `daily.SaveOptions(object) (*string, bool, error)` sits next to `daily.Content` and returns `ErrInvalidEntry`.
- **Unchanged:** 400 `invalid_date`, 400 `invalid_json`/`invalid_content_type`, 413, 401 `UNAUTHENTICATED`, 403 `FORBIDDEN_ORIGIN`, 500 `storage_error`. There is no 409.

**`GET /api/journal/versions/{date}`** (authenticated; GET is exempt from the origin check, as with every read)
- **200:** a bare array, newest first, at most 20 items: `[{"content":"earlier text","savedAt":"2026-11-07T08:01:44.512Z"}]`. A day with no versions returns `[]`.
- **Errors:** 400 `{"error":{"code":"invalid_date","message":"Date must be a real YYYY-MM-DD value."}}`, 401 `UNAUTHENTICATED`, 500 `storage_error`.
- **Why this path:** `/api/journal/{date}/versions` would overlap `GET /api/journal/month/{month}` on `/api/journal/month/versions`. Neither pattern is more specific, so Go's `ServeMux` panics when the second one is registered. `/versions/{date}` mirrors `/month/{month}`.

**`DELETE /api/journal/versions/{date}`** (origin-checked by `auth.validOrigin`, authenticated)
- **204** with no body, also when the day has no versions or no row.
- **Errors:** 400 `invalid_date`, 401 `UNAUTHENTICATED`, 403 `FORBIDDEN_ORIGIN`, 500 `storage_error`.

**Go and TypeScript shapes.**
- `journalStore` gains `ListJournalVersions(context.Context, int64, string) ([]daily.JournalVersion, error)` and `DeleteJournalVersions(context.Context, int64, string) error`, and `SaveDailyEntry` gains `base *string, snapshot bool`. Both fakes are updated.
- Go: `daily.JournalVersion{Content string `json:"content"`; SavedAt string `json:"savedAt"`}` and `DailyEntry.OtherDevice bool`.
- TypeScript, in `apps/web/lib/types.ts`: `JournalVersion = { content: string; savedAt: string }` and `JournalEntry.otherDevice?: boolean`.

## UI

**Journal page** (`features/journal/journal-page.tsx`):
- **Trigger.** `.page-actions` gains `<button type="button" className="ghost" aria-haspopup="dialog" disabled={!ready}>Version history</button>`. It is text only, because `components/icons.tsx` has no history icon.
- **Save body.** The save callback calls an exported helper, `putJournalEntry(put, value, base, forceSnapshot)`. It reads `snap = forceSnapshot.current`, sends `{content, base: base.current, snapshot: snap}`, sets `base.current` from the response, clears the flag only `if (snap)`, and returns the entry. When `saved.otherDevice` is true, the page sets `otherDevice` state and fetches `otherText` (Flow 1 step 5).
- **Other-device note.** It renders under the paper footer as `<div role="status" className="note">`, with the sentence from Flow 1 and three buttons: **Load the other text** (`className="primary"`), **View** (opens the dialog) and **Dismiss**. The state and `otherText` reset when the date changes. A restore helper shared with the dialog runs Flow 2 step 3.
- **Word count.** `wordCount` moves into a small exported helper, `countWords(text)`, used by the footer and the dialog.

**`VersionHistoryDialog`** (`features/journal/version-history-dialog.tsx`):
- **Structure.** A portal `<dialog className="types-dialog" aria-labelledby="version-history-title">` opened with `showModal`. Its head holds `<h2 id="version-history-title">Version history</h2>` and a **Done** ghost button. Escape and Done close it and return focus to the trigger.
- **Fetching.** It fetches each time it opens, through `api`, with an `AbortController`.
- **Loading:** `<p role="status" className="note">Loading versions…</p>`.
- **Empty:** `<p className="note">No earlier versions yet.</p>`.
- **Error:** `<div role="alert" className="journal-load-error"><p>Unable to load versions.</p><button type="button">Retry</button></div>`.
- **List:** `<ul className="list version-list">`. Item `i` of `n` holds a `<time dateTime={savedAt}>` shown with `new Date(savedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })`, then `· {countWords(content)} words`, a `<pre>` of the full text, a **Copy** button with `aria-label={`Copy version ${i + 1} of ${n}, saved ${label}`}`, and a **Restore** button with `aria-label={`Restore version ${i + 1} of ${n}, saved ${label}`}`. The position makes names unique when two versions share a minute. One CSS rule, `.version-list pre`, copies the `.thought-draft-error pre` box.
- **Restore gating.** Restore is disabled unless `saveStatus` is `""` or `"Saved securely"`. In that case a note reads "Restore is available once this day's text is saved."
- **Confirm.** `ConfirmDialog` uses title "Please confirm", the description from Flow 2 and `confirmLabel="Restore"`. Its `onConfirm` runs Flow 2, then closes the history dialog and focuses the textarea in `requestAnimationFrame`.
- **Delete history.** Below the list, when it is not empty, a `<button type="button" className="danger">Delete history for this day</button>` opens `ConfirmDialog` with the Flow 4 text and `confirmLabel="Delete history"`. A failed delete shows `<p role="alert">Unable to delete history.</p>` and keeps the list.

**Other copy:**
- `DraftConflict` adds `<p>The saved version will stay in Version history.</p>`.
- The Settings restore confirmation becomes "Restore this backup? Current data will be replaced, version history is cleared and is not in backups, and unsaved writing on this device will be deleted."
- The privacy page "What we collect" adds: "Up to 20 earlier versions of each journal day. They have no expiry: they stay until newer versions replace them, you delete that day's history, the day is restored from a backup, or the account is deleted."
- The privacy page "Your choices" item becomes "Export a JSON backup or Markdown. Exports do not include version history." and gains "Delete the version history of a journal day."
- `LEGAL_UPDATED` becomes "Last updated 7 November 2026", which also changes the Terms page. `LEGAL_COPY` in `apps/web/test/landing.test.ts` gets the new and changed sentences and the new date.

**Accessibility.** Every control is a real button with a unique name and a 44 px target, inherited from `.page-actions` and dialog styles. The dialog is labelled by its heading. The note is a polite status. Errors use `role="alert"`. Focus returns to the trigger, or moves to the textarea after a restore or "Load the other text".

## Security and privacy

- **Tenant isolation.** All three routes take the user id from `auth.UserID(ctx)` only. Every new query filters by `user_id = $1 AND date = $2`. The API exposes no version ids, so there is nothing to guess. The composite FK also stops a version from pointing at another user's day.
- **Origin.** Restore is a PUT and history erase is a DELETE, so both are origin-checked by `auth.validOrigin`. The list route is a GET and changes nothing.
- **Locking.** `LockBackupUser` serialises saves, history deletes and `RestoreBackup`, so a save cannot copy a day mid-restore and a delete cannot race a copy.
- **What could leak.** Text a user deleted or rewrote stays stored, in up to 20 copies, with no expiry until it is pruned by newer copies, the user deletes that day's history, the day is restored over, or the account is deleted. The privacy page says so and names the per-day delete. A stolen session can read that history for 30 days, as it can read current entries; the per-day delete is the user's remedy. Operator `pg_dump`/restic backups hold versions like any other row (`privacy/page.tsx:28` already covers this). Versions never appear in search, memories, review, streak, reminders or exports.
- **Accepted risk: list response size.** One list GET can hold about 40 MiB of rows and 240 MiB of escaped JSON, and product routes have no rate limit, so a signed-in user could exhaust API memory with parallel GETs. This is accepted for the invite-only deployment, recorded in the handler's `shortcut:` comment, and listed in Open questions.

## Acceptance criteria

- **AC-1 (go):** Alice and Bob both write 2026-09-01 with copies. `ListJournalVersions` for Bob returns only Bob's copies, and for a date he never wrote it returns `[]`.
- **AC-2 (go):** A save whose `base` differs from the stored `updatedAt` copies the old text with `savedAt` equal to the old `updatedAt`, and returns `OtherDevice == true`.
- **AC-3 (go):** A save whose `base` matches, made under 10 minutes after the entry was created, copies nothing and returns `OtherDevice == false`. A matching-base save made 10 minutes or more after the day's newest copy (or after creation when there is none) copies exactly once. A save passed a `now` older than the stored `updated_at` stores an `updated_at` no earlier than the old one and copies nothing by rule (d).
- **AC-4 (go):** `snapshot == true` copies with `OtherDevice == false`. Clearing the text to blank copies. A save whose trimmed text is under half the old trimmed length copies, and one at exactly half does not. Blank old text, and text equal to the new content, are never copied. "Blank" includes text made only of the whitespace set at `journal_test.go:40`, which ends in U+FEFF, for both old and new text.
- **AC-5 (go):** After 25 forced saves of different text, the day has exactly 20 versions, which are the newest by id, and the current row holds the last text.
- **AC-6 (go):** `TestConcurrentDailySavesCreateOneRow`, with 8 parallel saves each sending `base` `""`, leaves exactly 1 `daily_entries` row and 7 `journal_versions` rows. After `DELETE FROM users`, 0 versions remain for that user.
- **AC-7 (go):** `RestoreBackup` for the target user deletes all of that user's versions and leaves another user's versions intact. The export output for a user is byte-identical with and without versions present.
- **AC-8 (go):** `GET /api/journal/versions/2026-02-30` returns 400 `invalid_date`. Without a session it returns 401. With a session it returns the fake store's list as a JSON array and passes the session user id.
- **AC-9 (go):** A PUT with `"base": 5` or `"snapshot": "yes"` returns 400 `invalid_entry`. A PUT with `base` and `snapshot` passes both to the store, a PUT with `"base": null, "snapshot": null` passes `nil` and `false`, and `otherDevice` appears in the JSON only when true.
- **AC-10 (web-unit):** `putJournalEntry` sends `{content, base, snapshot}`, updates `base.current` from the response, and clears the flag only after a successful save that carried `snapshot: true`. A failed save leaves the flag set, and a flag set during an in-flight save survives that save.
- **AC-11 (web-unit):** `test/docs.test.ts` requires `journal_versions` and `/api/journal/versions/` in `docs/CODEBASE.md`, and asserts that it no longer contains `last-write-wins`. `test/landing.test.ts` `LEGAL_COPY` holds the new privacy sentences and "Last updated 7 November 2026".
- **AC-12 (e2e):** On `/journal/2026-09-05`, the page saves "Synthetic first version". A `page.request.put` with the page's `origin` header then saves "Synthetic other device" with `base: ""`. Typing again shows the other-device note. The version list is then exactly ["Synthetic other device", "Synthetic first version"], because the injected PUT itself copies by rule (a).
- **AC-13 (e2e):** Continuing AC-12, **View** lists both. The Restore button inside the `li` filtered on "Synthetic other device", then confirm, puts that text in the editor and shows "Saved". The history dialog is closed and the textarea is focused. Reopening the dialog lists the replaced text first. On a second run of the AC-12 setup, **Load the other text** puts "Synthetic other device" in the editor with no confirm and the note closes; **Dismiss** hides the note.
- **AC-14 (e2e):** In the stale-draft conflict test (`daybook.spec.ts:197-199`), the "Use this device's text" PUT body has `snapshot: true`, and the notice shows "The saved version will stay in Version history."
- **AC-15 (e2e, mobile):** The open version dialog and the other-device note pass `fits(page, …)` at 390 px.
- **AC-16 (e2e):** With a pending unsaved edit, which the page routes to a 500, Restore buttons are disabled and the "Restore is available once…" note shows. With the versions GET routed to a 500, the dialog shows the "Unable to load versions." alert with Retry.
- **AC-17 (go):** `DELETE /api/journal/versions/{date}` without an allowed origin returns 403, with a bad date 400, and otherwise 204 with the session user id passed to the store. In the store test, deleting Bob's history for a day leaves Bob's entry, Bob's other days and all of Alice's versions intact.
- **AC-18 (web-unit):** After a failed restore save, a fresh saver that resumes the draft sends `snapshot: true`. A date change clears a set flag, so the next save on the new date sends `snapshot: false`.
- **AC-19 (e2e):** **Delete history for this day**, then confirm, shows "No earlier versions yet." and reopening the dialog still shows it. **Copy** on a version puts its text on the clipboard (granted `clipboard-read` permission).
- **AC-20 (ops):** `scripts/test-api.sh` runs `migrate up`, then `down 1`, then `up` against the test database, and fails if any step fails.

## Alternatives considered

- **Restore route `POST /versions/{id}/restore` with an entry-row `FOR UPDATE` (data-first):** It bypasses the autosaver. `flush()` returns at once while a save is in flight, so an older PUT can land after the restore, and the restore fails offline. The row lock also misses two concurrent first saves.
- **Reason column, restore route, and an FK to `users` with an explicit clear (user-first):** It is the largest diff, and every future delete path must remember to clear versions. It has the same restore race.
- **Copy on every PUT:** Autosave fires about every 700 ms pause, so 20 slots would fill with near-identical fragments in seconds.
- **Conditional PUT with a 409:** It changes the autosave failure buckets and the conflict UI, and it blocks the writer. Offline-shell question (d) deferred it, and recoverability plus a notice solves the loss.
- **Export versions in schema v5:** It touches strict `exactKeys` parsing, the web backup types, the fixture and the 50 MiB restore cap. The push-reminders precedent excludes server-side extras.
- **Nested route `/api/journal/{date}/versions`:** It panics at registration because it conflicts with `/api/journal/month/{month}`.
- **History as its own page `/journal/[date]/history`:** A dialog keeps the saver, `base` and drafts in one component and needs no new route.
- **Persisting `forceSnapshot` in a `${draftKey}:snapshot` key:** Exact, but a second storage key to keep in step with `:base`. Forcing a copy on every resumed draft gives the same guarantee with one line.
- **`\if to_regclass(...)` guard in `db-counts.sql`:** It avoids the missing-table error, but an old `.counts` still has 5 per-user values, so the diff fails anyway.

## Open questions

- **Should a PUT without `base` count as another writer?** The judged plan said yes, but tabs loaded before the deploy would then copy on every autosave and evict real versions. **Default:** no, and rule (a) needs `base`.
- **Are 20 versions, a 10-minute interval and a one-half shrink threshold right?** **Default:** yes, as Go constants. Change them only with evidence.
- **Should backups carry history?** **Default:** no. Restore clears it, and the Settings and privacy copy say exports leave it out.
- **Should the notified device reload the other text into its editor?** **Default:** one click, not automatic: **Load the other text** on the note restores it and keeps this device's text as a version.
- **Should the list return previews plus per-version GETs to bound memory?** **Default:** no while sign-up is invite-only; the inline list is an accepted risk with a `shortcut:` comment. Revisit before opening sign-up.
- **Should "Keep saved version" in the conflict notice keep the discarded draft?** **Default:** no (non-goal); the draft is shown in full and the user chose to drop it.
- **Should "Last updated" change for both legal pages?** **Default:** yes, to 7 November 2026, since the privacy policy text changes and the date is shared.

## Verification and documentation

**Commands:**
- Probe `docker info` first. If Docker is unreachable, report the Go and sqlc checks as blocked, not passed.
- Regenerate with `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 generate`, then check drift with the same command using `diff`.
- `bash scripts/test-api.sh`: migrations up, then `down 1` and `up` again (AC-20), `go vet` and all Go tests, which fail if any database test skips.
- `npm test` from the repository root.
- `npm --prefix apps/web run build`.
- The Playwright e2e against the live stack, using a throwaway account.

**`docs/CODEBASE.md` facts that change.** Grep for every occurrence of each fact before editing, and leave historical specs untouched.
- **Line 11:** "Journal saves from two open devices are last-write-wins." becomes: the later save still wins, the replaced text is kept in Version history (`GET`/`DELETE /api/journal/versions/{date}`, 20 per day, copied on another writer's base, restore, "Load the other text", "Use this device's text", clearing, shrinking below half, or every 10 minutes), and the device that replaced it is told and can load the other text in one click.
- **Line 25:** account deletion cascades to content, including subscriptions and journal versions.
- **Line 31:** the private API includes journal version history list and per-day delete, and the PUT takes optional `base`/`snapshot` and returns `otherDevice`.
- **Line 33:** migration `000009` adds `journal_versions`, with a FK to `daily_entries` and `ON DELETE CASCADE`; its down is a safe rollback, and `test-api.sh` runs `down 1` then `up`.
- **Line 35:** journal versions are excluded from export and cleared by restore. The schema stays v4.

**Other docs.**
- `README.md:194`: replace "the first line must be `migration|8|f`" with "the first line must equal the first line of `local-counts.txt`".
- `README.md` "Restore production": swap steps 3 and 4, so the sha matching the dump's `migration|` line is checked out before `scripts/backup-postgres.sh --check <dump>` runs (`--check` uses the checkout's `db-counts.sql`).
- `README.md` monthly drill: add that a dump older than the current checkout's migrations is checked from a checkout at a sha whose migrations match its `migration|` line (for example `git worktree add`).
- `README.md` "Rollback", "With migrations": a down that only drops a table added in the same release and holding only derived data is safe; `000009` (`journal_versions`) is the example.
- `scripts/db-counts.sql` header.
- `scripts/test-api.sh`: `down 1` then `up` after the first `up`.
- `apps/web/app/privacy/page.tsx`, `features/legal/legal-page.tsx` (`LEGAL_UPDATED`) and `apps/web/test/landing.test.ts` (`LEGAL_COPY`).
