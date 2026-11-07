package postgres

import (
	"bytes"
	"context"
	"encoding/json"
	"reflect"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"daybook/api/internal/daily"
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
	source := newTestUser(t, tx)
	target := newTestUser(t, tx)
	other := newTestUser(t, tx)
	stamp := time.Date(2026, 9, 2, 9, 0, 0, 0, time.UTC)
	if _, err := store.SaveDailyEntry(ctx, source, "2026-09-03", "Later", nil, false, stamp.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveDailyEntry(ctx, source, "2026-09-02", "Earlier", nil, false, stamp); err != nil {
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
	if _, err := store.SaveDailyEntry(ctx, other, "2026-09-04", "Keep", nil, false, stamp); err != nil {
		t.Fatal(err)
	}
	document, err := store.ExportBackup(ctx, source, time.Date(2026, 9, 2, 12, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	if document.SchemaVersion != 5 || document.ExportedAt != "2026-09-02T12:00:00.000Z" || len(document.DailyEntries) != 2 || document.DailyEntries[0].Date != "2026-09-02" {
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

func TestBackupMoodsRoundTripAndStayTenantScoped(t *testing.T) {
	ctx, tx, store := journalTx(t)
	source := newTestUser(t, tx)
	target := newTestUser(t, tx)
	other := newTestUser(t, tx)
	empty := newTestUser(t, tx)
	fixedNow := time.Date(2026, 11, 9, 12, 0, 0, 0, time.UTC)
	for _, set := range []struct {
		userID int64
		date   string
		mood   int
	}{{source, "2026-11-09", 4}, {source, "2026-11-08", 2}, {target, "2026-01-01", 5}, {other, "2026-11-08", 3}} {
		if _, err := store.SetMood(ctx, set.userID, set.date, set.mood); err != nil {
			t.Fatal(err)
		}
	}
	export := func(userID int64) BackupDocument {
		t.Helper()
		document, err := store.ExportBackup(ctx, userID, fixedNow)
		if err != nil {
			t.Fatal(err)
		}
		return document
	}
	list := func(userID int64, from, to string) []daily.Mood {
		t.Helper()
		moods, err := store.ListMoods(ctx, userID, from, to)
		if err != nil {
			t.Fatal(err)
		}
		return moods
	}

	document := export(source)
	stamp := regexp.MustCompile(`^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$`)
	if document.SchemaVersion != 5 || len(document.Moods) != 2 {
		t.Fatalf("source export = %#v", document)
	}
	for index, want := range []BackupMood{{Date: "2026-11-08", Mood: 2}, {Date: "2026-11-09", Mood: 4}} {
		got := document.Moods[index]
		if got.Date != want.Date || got.Mood != want.Mood || !stamp.MatchString(got.UpdatedAt) {
			t.Fatalf("moods[%d] = %#v, want %v with a millisecond UTC stamp", index, got, want)
		}
	}

	none := export(empty)
	if encoded, err := json.Marshal(none); none.Moods == nil || len(none.Moods) != 0 || err != nil || !strings.Contains(string(encoded), `"moods":[]`) {
		t.Fatalf("empty export moods = %#v, %s (%v)", none.Moods, encoded, err)
	}

	counts, err := store.RestoreBackup(ctx, target, document)
	if err != nil || counts.Moods != 2 {
		t.Fatalf("counts = %#v, %v", counts, err)
	}
	if got := export(target).Moods; !reflect.DeepEqual(got, document.Moods) {
		t.Fatalf("re-export moods = %#v, want %#v", got, document.Moods)
	}
	if got := list(target, "2026-01-01", "2026-01-01"); len(got) != 0 {
		t.Fatalf("target 2026-01-01 survived restore: %v", got)
	}

	v4 := document
	v4.SchemaVersion, v4.Moods = 4, []BackupMood{}
	counts, err = store.RestoreBackup(ctx, target, v4)
	if err != nil || counts.Moods != 0 {
		t.Fatalf("v4 counts = %#v, %v", counts, err)
	}
	if got := list(target, "2026-01-01", "2026-12-31"); len(got) != 0 {
		t.Fatalf("target moods after v4 restore = %v, want none", got)
	}

	if got, want := list(other, "2026-11-08", "2026-11-08"), []daily.Mood{{Date: "2026-11-08", Mood: 3}}; !reflect.DeepEqual(got, want) {
		t.Fatalf("other moods = %v, want %v", got, want)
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
		if _, err := store.SaveDailyEntry(ctx, userID, "2026-09-02", "Today", nil, false, stamp); err != nil {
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
	if _, err := store.SaveDailyEntry(ctx, userID, "2026-09-01", "Keep", nil, false, stamp); err != nil {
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
