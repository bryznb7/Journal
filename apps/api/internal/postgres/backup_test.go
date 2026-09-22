package postgres

import (
	"context"
	"reflect"
	"sync"
	"testing"
	"time"

	"daybook/api/internal/thoughts"
	"daybook/api/internal/wishlist"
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
	source, err := store.ResolveUser(ctx, testClerkID(t), time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	target, err := store.ResolveUser(ctx, testClerkID(t), time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	other, err := store.ResolveUser(ctx, testClerkID(t), time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	stamp := time.Date(2026, 9, 2, 9, 0, 0, 0, time.UTC)
	if _, err := store.SaveDailyEntry(ctx, source, "2026-09-03", "Later", stamp.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveDailyEntry(ctx, source, "2026-09-02", "Earlier", stamp); err != nil {
		t.Fatal(err)
	}
	typeValue, err := store.CreateThoughtType(ctx, source, "Work")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.CreateThought(ctx, source, thoughts.Input{TypeID: &typeValue.ID, Title: stringPointerPG("Plan"), Content: "Write"}, stamp); err != nil {
		t.Fatal(err)
	}
	if _, err := store.CreateWishlistItem(ctx, source, wishlist.Input{Title: "Ship", Notes: "Safely", Category: "Work", Progress: 10, StartsOn: "2026-09-02", EndsOn: "2026-09-03"}, stamp); err != nil {
		t.Fatal(err)
	}
	birthDate := "2000-01-02"
	if _, err := store.UpdateSettings(ctx, source, SettingsUpdate{AppearanceMode: "dark", AccentColor: "blue", BirthDate: &birthDate, SetBirthDate: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveDailyEntry(ctx, other, "2026-09-04", "Keep", stamp); err != nil {
		t.Fatal(err)
	}
	document, err := store.ExportBackup(ctx, source, time.Date(2026, 9, 2, 12, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	if document.SchemaVersion != 4 || document.ExportedAt != "2026-09-02T12:00:00.000Z" || len(document.DailyEntries) != 2 || document.DailyEntries[0].Date != "2026-09-02" {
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
	if len(restored.WishlistItems) != 1 || restored.WishlistItems[0].Title != "Ship" || restored.Settings.BirthDate == nil || *restored.Settings.BirthDate != birthDate {
		t.Fatalf("restored data = %#v %#v", restored.WishlistItems, restored.Settings)
	}
	kept, err := store.GetDailyEntry(ctx, other, "2026-09-04")
	if err != nil || kept.Content != "Keep" {
		t.Fatalf("other tenant = %#v, %v", kept, err)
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
	userID, err := store.ResolveUser(ctx, testClerkID(t), time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	stamp := time.Date(2026, 9, 2, 9, 0, 0, 0, time.UTC)
	if _, err := store.SaveDailyEntry(ctx, userID, "2026-09-01", "Keep", stamp); err != nil {
		t.Fatal(err)
	}
	document := backupDocument("Replacement")
	document.DailyEntries = append(document.DailyEntries, document.DailyEntries[0])
	if _, err := store.RestoreBackup(ctx, userID, document); err == nil {
		t.Fatal("restore succeeded")
	}
	entry, err := store.GetDailyEntry(ctx, userID, "2026-09-01")
	if err != nil || entry.Content != "Keep" {
		t.Fatalf("entry = %#v, %v", entry, err)
	}
}

func TestConcurrentRestoresCommitOneWholeDocument(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	store := NewStore(pool)
	userID, err := store.ResolveUser(ctx, testClerkID(t), time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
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
	state := []string{got.DailyEntries[0].Date, got.DailyEntries[0].Content}
	if !reflect.DeepEqual(state, []string{"2026-09-02", "Alpha"}) && !reflect.DeepEqual(state, []string{"2026-09-03", "Beta"}) {
		t.Fatalf("mixed state = %#v", got.DailyEntries)
	}
}

func backupDocument(content string) BackupDocument {
	stamp := "2026-09-02T09:00:00.000Z"
	return BackupDocument{
		SchemaVersion: 4, ExportedAt: stamp, Settings: Settings{AppearanceMode: "system", AccentColor: "green"},
		DailyEntries: []BackupDailyEntry{{Date: "2026-09-02", Content: content, CreatedAt: stamp, UpdatedAt: stamp}},
		ThoughtTypes: []BackupThoughtType{}, Thoughts: []BackupThought{}, WishlistItems: []BackupWishlistItem{},
	}
}
