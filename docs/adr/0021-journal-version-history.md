# 0021. A journal save copies the text it replaces under fixed version rules

Status: Accepted.
Recorded: 2026-12-01, from code comments; amended 2026-12-08 for journal import.
Related: [0064](0064-journal-version-previews.md), [0069](0069-journal-import.md).

## Context

Several devices autosave the same day, so a save can overwrite text written elsewhere, a slip can clear a day, and a resumed draft can replace newer text.
The client sends the `updatedAt` it last saw as `base`, and can ask for a copy with `snapshot`.

## Decision

`Store.SaveDailyEntry` copies the old text into `journal_versions`, in the save's transaction, when the old text is not blank, differs from the new, and one of these holds: another writer replaced the base (`base` differs from the stored `updatedAt`), the client asked for a snapshot, the save clears the day or shrinks it to under half, or 10 minutes have passed since the day's last copy (or its creation).
Concurrent saves queue on the user's row lock, so each one compares its base with the text the save before it stored.
The response sets `otherDevice` only when a copy was made because another writer replaced the base.
`updated_at` never moves backwards: when the stored value is later than the server's `now`, the save keeps it.
Each day keeps its 20 newest copies (`PruneJournalVersions`).
An import that replaces a written day copies its old text whatever the rules above say, and prunes those days to the same 20 (`PruneJournalVersionsForDates`, ADR 0069).
`Store.ListJournalVersionPreviews` and `Store.ListJournalVersions` return the copies newest first and never nil, so the routes encode an empty history as `[]`, which the web types expect; the web reads previews and one full text at a time (ADR 0064).
`Store.DeleteJournalVersions` erases one day's history under the user's row lock, so it cannot interleave with a save or a restore.

## Consequences

Version copies count toward the storage cap, with the exemptions that decision lists.
The backup does not carry versions, and restore clears them by cascade.

## Code

- `apps/api/internal/postgres/journal.go`: `Store.SaveDailyEntry`, `Store.ListJournalVersionPreviews`, `Store.GetJournalVersion`, `Store.ListJournalVersions`, `Store.DeleteJournalVersions`, `maxJournalVersions`, `journalVersionInterval`
- `apps/api/internal/daily/daily.go`: `DailyEntry.OtherDevice`, `SaveOptions`
- `apps/api/internal/httpapi/journal_routes.go`: `registerJournalRoutes`
- `apps/api/internal/postgres/import.go`: `Store.ImportDailyEntries`
