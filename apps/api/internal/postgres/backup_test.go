package postgres

import (
	"bytes"
	"context"
	"encoding/json"
	"net/url"
	"reflect"
	"sync"
	"testing"
	"time"

	"nowment/api/internal/daily"
	"nowment/api/internal/wishlist"
)

func TestBackupRestoreIsTenantScopedAndRemapsTypeIDs(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	source := newTestUser(t, tx)
	target := newTestUser(t, tx)
	other := newTestUser(t, tx)
	stamp := time.Date(2026, 9, 2, 9, 0, 0, 0, time.UTC)
	if _, err := store.SaveDailyEntry(ctx, source, "2026-09-03", sealed("Later"), nil, false, stamp.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveDailyEntry(ctx, source, "2026-09-02", sealed("Earlier"), nil, false, stamp); err != nil {
		t.Fatal(err)
	}
	typeValue, err := store.CreateThoughtType(ctx, source, seal("Work"))
	if err != nil {
		t.Fatal(err)
	}
	thought, err := store.CreateThought(ctx, source, withType(thoughtInput(stringPointerPG("Plan"), "Write"), &typeValue.ID), stamp)
	if err != nil {
		t.Fatal(err)
	}
	dayPlace, thoughtPlace := seal(`{"label":"Home"}`), seal(`{"label":"Cafe"}`)
	if err := store.SetDayPlace(ctx, source, "2026-09-02", &dayPlace, stamp); err != nil {
		t.Fatal(err)
	}
	if err := store.SetThoughtPlace(ctx, source, thought.ID, &thoughtPlace); err != nil {
		t.Fatal(err)
	}
	if _, err := store.CreateWishlistItem(ctx, source, wishlist.Input{Title: seal("Ship"), Notes: seal("Safely"), Category: seal("Work"), Progress: 10, StartsOn: "2026-09-02", EndsOn: "2026-09-03"}, stamp, stamp.Format(time.DateOnly)); err != nil {
		t.Fatal(err)
	}
	birthDate := "2000-01-02"
	if _, err := store.UpdateSettings(ctx, source, SettingsUpdate{AppearanceMode: "dark", AccentColor: "blue", BirthDate: &birthDate, SetBirthDate: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveDailyEntry(ctx, other, "2026-09-04", sealed("Keep"), nil, false, stamp); err != nil {
		t.Fatal(err)
	}
	document, err := store.ExportBackup(ctx, source, time.Date(2026, 9, 2, 12, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	if document.SchemaVersion != BackupSchemaVersion || document.ExportedAt != "2026-09-02T12:00:00.000Z" || len(document.DailyEntries) != 2 || document.DailyEntries[0].Date != "2026-09-02" {
		t.Fatalf("document = %#v", document)
	}
	originalTypeID := document.ThoughtTypes[0].ID
	counts, err := store.RestoreBackup(ctx, target, document)
	if err != nil || counts != (BackupCounts{DailyEntries: 2, ThoughtTypes: 1, Thoughts: 1, WishlistItems: 1}) {
		t.Fatalf("counts=%#v err=%v", counts, err)
	}
	restored, err := store.ExportBackup(ctx, target, stamp)
	if err != nil {
		t.Fatal(err)
	}
	if len(restored.ThoughtTypes) != 1 || restored.ThoughtTypes[0].ID == originalTypeID || restored.Thoughts[0].TypeID == nil || *restored.Thoughts[0].TypeID != restored.ThoughtTypes[0].ID {
		t.Fatalf("restored IDs = %#v %#v", restored.ThoughtTypes, restored.Thoughts)
	}
	if want := document.DailyEntries; !reflect.DeepEqual(restored.DailyEntries, want) || want[1].Content != seal("Later") || want[1].Words != 1 || want[1].Excerpt != sealExcerpt("Later") || want[0].Place == nil || *want[0].Place != dayPlace || want[1].Place != nil {
		t.Fatalf("restored entries = %#v, want %#v", restored.DailyEntries, want)
	}
	if got := restored.Thoughts[0]; got.Place == nil || *got.Place != thoughtPlace || got.Title == nil || *got.Title != seal("Plan") || got.Content != seal("Write") || got.Words != 2 || got.Excerpt != sealExcerpt("Write") || restored.ThoughtTypes[0].Name != seal("Work") {
		t.Fatalf("restored thought = %#v, types = %#v", got, restored.ThoughtTypes)
	}
	if len(restored.WishlistItems) != 1 || restored.WishlistItems[0].Title != seal("Ship") || restored.WishlistItems[0].Notes != seal("Safely") || restored.WishlistItems[0].Category != seal("Work") || restored.Settings.BirthDate == nil || *restored.Settings.BirthDate != birthDate {
		t.Fatalf("restored data = %#v %#v", restored.WishlistItems, restored.Settings)
	}
	kept, err := store.GetDailyEntry(ctx, other, "2026-09-04")
	if err != nil || kept.Content != seal("Keep") {
		t.Fatalf("other tenant = %#v, %v", kept, err)
	}
}

func TestBackupRestoreClearsOnlyTargetVersions(t *testing.T) {
	ctx, tx, store := journalTx(t)
	source := newTestUser(t, tx)
	target := newTestUser(t, tx)
	other := newTestUser(t, tx)
	stamp := time.Date(2026, 9, 2, 9, 0, 0, 0, time.UTC)
	const insert = "INSERT INTO journal_versions (user_id, date, content, saved_at, created_at) VALUES ($1, '2026-09-02', 'old', now(), now())"
	for _, userID := range []int64{source, target, other} {
		if _, err := store.SaveDailyEntry(ctx, userID, "2026-09-02", sealed("Today"), nil, false, stamp); err != nil {
			t.Fatal(err)
		}
	}
	for _, userID := range []int64{target, target, other} {
		if _, err := tx.Exec(ctx, insert, userID); err != nil {
			t.Fatal(err)
		}
	}
	exported := func() (BackupDocument, []byte) {
		t.Helper()
		document, err := store.ExportBackup(ctx, source, stamp)
		if err != nil {
			t.Fatal(err)
		}
		encoded, err := json.Marshal(document)
		if err != nil {
			t.Fatal(err)
		}
		return document, encoded
	}
	document, before := exported()
	for range 2 {
		if _, err := tx.Exec(ctx, insert, source); err != nil {
			t.Fatal(err)
		}
	}
	if _, after := exported(); !bytes.Equal(before, after) {
		t.Fatalf("export changed with versions:\n%s\n%s", before, after)
	}
	if _, err := store.RestoreBackup(ctx, target, document); err != nil {
		t.Fatal(err)
	}
	if got := versions(t, tx, target, "2026-09-02"); len(got) != 0 {
		t.Fatalf("target versions after restore = %q, want none", got)
	}
	if got := versions(t, tx, other, "2026-09-02"); len(got) != 1 {
		t.Fatalf("other versions after restore = %q, want 1", got)
	}
}

func TestBackupRestoreRollsBackOnSQLFailure(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	userID := newTestUser(t, tx)
	stamp := time.Date(2026, 9, 2, 9, 0, 0, 0, time.UTC)
	if _, err := store.SaveDailyEntry(ctx, userID, "2026-09-01", sealed("Keep"), nil, false, stamp); err != nil {
		t.Fatal(err)
	}
	document := backupDocument("Replacement")
	document.DailyEntries = append(document.DailyEntries, document.DailyEntries[0])
	if _, err := store.RestoreBackup(ctx, userID, document); err == nil {
		t.Fatal("restore succeeded")
	}
	entry, err := store.GetDailyEntry(ctx, userID, "2026-09-01")
	if err != nil || entry.Content != seal("Keep") {
		t.Fatalf("entry = %#v, %v", entry, err)
	}
}

func TestConcurrentRestoresCommitOneWholeDocument(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	store := NewStore(pool)
	userID := newTestUser(t, pool)
	documents := []BackupDocument{backupDocument("Alpha"), backupDocument("Beta")}
	documents[1].DailyEntries[0].Date = "2026-09-03"
	var wait sync.WaitGroup
	errors := make(chan error, len(documents))
	for _, document := range documents {
		wait.Add(1)
		go func() {
			defer wait.Done()
			_, err := store.RestoreBackup(ctx, userID, document)
			errors <- err
		}()
	}
	wait.Wait()
	close(errors)
	for err := range errors {
		if err != nil {
			t.Fatal(err)
		}
	}
	got, err := store.ExportBackup(ctx, userID, time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	state := []string{got.DailyEntries[0].Date, opened(got.DailyEntries[0].Content), opened(got.DailyEntries[0].Excerpt)}
	if !reflect.DeepEqual(state, []string{"2026-09-02", "Alpha", "Alpha"}) && !reflect.DeepEqual(state, []string{"2026-09-03", "Beta", "Beta"}) {
		t.Fatalf("mixed state = %#v", got.DailyEntries)
	}
}

func backupDocument(content string) BackupDocument {
	stamp := "2026-09-02T09:00:00.000Z"
	return BackupDocument{
		SchemaVersion: BackupSchemaVersion, ExportedAt: stamp, Settings: Settings{AppearanceMode: "system", AccentColor: "green"},
		DailyEntries: []BackupDailyEntry{{Date: "2026-09-02", Content: seal(content), Words: wordCount(content), Excerpt: sealExcerpt(content), CreatedAt: stamp, UpdatedAt: stamp}},
		ThoughtTypes: []BackupThoughtType{}, Thoughts: []BackupThought{}, WishlistItems: []BackupWishlistItem{},
	}
}

func TestExportJournalIsJournalOnlyAndTenantScoped(t *testing.T) {
	ctx, tx, store := journalTx(t)
	a, b, empty := newTestUser(t, tx), newTestUser(t, tx), newTestUser(t, tx)
	now := time.Date(2026, 9, 2, 10, 11, 12, 345000000, time.UTC)
	for _, row := range []struct {
		user          int64
		date, content string
	}{{a, "2026-09-02", "Second"}, {a, "2026-09-01", "First"}, {b, "2026-09-01", "Bob"}} {
		if _, err := store.SaveDailyEntry(ctx, row.user, row.date, sealed(row.content), nil, false, now); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := store.CreateThought(ctx, a, thoughtInput(nil, "thought"), now); err != nil {
		t.Fatal(err)
	}
	if _, err := store.CreateWishlistItem(ctx, a, wishlist.Input{Title: seal("Item"), Category: seal("Uncategorized"), StartsOn: "2026-09-01", EndsOn: "2026-09-30"}, now, "2026-09-02"); err != nil {
		t.Fatal(err)
	}
	got, err := store.ExportJournal(ctx, a, nil)
	if err != nil {
		t.Fatal(err)
	}
	full, err := store.ExportBackup(ctx, a, now)
	if err != nil {
		t.Fatal(err)
	}
	if got.SchemaVersion != BackupSchemaVersion || len(got.DailyEntries) != 2 || !reflect.DeepEqual(got.DailyEntries, full.DailyEntries) ||
		got.DailyEntries[0].Date != "2026-09-01" || got.DailyEntries[1].Content != seal("Second") || got.DailyEntries[1].Words != 1 || got.DailyEntries[1].Excerpt != sealExcerpt("Second") {
		t.Fatalf("export = %#v", got)
	}
	none, err := store.ExportJournal(ctx, empty, nil)
	if err != nil || none.DailyEntries == nil || len(none.DailyEntries) != 0 {
		t.Fatalf("empty export = %#v, %v", none, err)
	}
}

func TestExportJournalOfARangeIsTheSameDaysOfTheWholeExport(t *testing.T) {
	ctx, tx, store := journalTx(t)
	a, b := newTestUser(t, tx), newTestUser(t, tx)
	now := time.Date(2026, 9, 2, 10, 11, 12, 345000000, time.UTC)
	dates := []string{"2024-02-29", "2024-12-31", "2025-01-01", "2025-06-15", "2025-12-31", "2026-01-01"}
	for _, date := range dates {
		for user, text := range map[int64]string{a: "Alice ", b: "Bob "} {
			if _, err := store.SaveDailyEntry(ctx, user, date, sealed(text+date), nil, false, now); err != nil {
				t.Fatal(err)
			}
		}
	}
	whole, err := store.ExportJournal(ctx, a, nil)
	if err != nil || len(whole.DailyEntries) != len(dates) {
		t.Fatalf("whole = %#v, %v", whole, err)
	}
	for _, c := range []struct {
		from, to    string
		first, last int
	}{
		{"2025-06-15", "2025-06-15", 3, 4},
		{"2025-01-01", "2025-12-31", 2, 5},
		{"2024-12-31", "2025-01-01", 1, 3},
		{"0000-01-01", "9999-12-31", 0, 6},
		{"2025-06-16", "2025-12-30", 0, 0},
		{"0000-01-01", "0000-12-31", 0, 0},
	} {
		days, err := daily.ParseRange(url.Values{"from": {c.from}, "to": {c.to}})
		if err != nil {
			t.Fatal(err)
		}
		got, err := store.ExportJournal(ctx, a, days)
		want := JournalExport{SchemaVersion: whole.SchemaVersion, DailyEntries: append([]BackupDailyEntry{}, whole.DailyEntries[c.first:c.last]...)}
		if err != nil || !reflect.DeepEqual(got, want) {
			t.Fatalf("%s to %s = %#v, %v", c.from, c.to, got, err)
		}
	}
}
