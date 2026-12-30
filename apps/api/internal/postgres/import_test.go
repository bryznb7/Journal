package postgres

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"

	"nowment/api/internal/journalimport"
	"nowment/api/internal/postgres/gen"
)

func dayRow(t *testing.T, db gen.DBTX, user int64, date string) (string, time.Time, time.Time) {
	t.Helper()
	var content string
	var created, updated time.Time
	if err := db.QueryRow(context.Background(), "SELECT content, created_at, updated_at FROM daily_entries WHERE user_id = $1 AND date = $2", user, date).Scan(&content, &created, &updated); err != nil {
		t.Fatalf("%s: %v", date, err)
	}
	return opened(content), created.UTC(), updated.UTC()
}

func dayPreview(t *testing.T, db gen.DBTX, user int64, date string) (int, string) {
	t.Helper()
	var words int
	var excerpt string
	if err := db.QueryRow(context.Background(), "SELECT words, excerpt FROM daily_entries WHERE user_id = $1 AND date = $2", user, date).Scan(&words, &excerpt); err != nil {
		t.Fatalf("%s: %v", date, err)
	}
	return words, opened(excerpt)
}

func accountState(t *testing.T, db gen.DBTX, user int64) string {
	t.Helper()
	ctx := context.Background()
	var state strings.Builder
	for _, query := range []string{
		"SELECT date::text || '|' || content || '|' || words::text || '|' || excerpt || '|' || created_at::text || '|' || updated_at::text FROM daily_entries WHERE user_id = $1 ORDER BY date",
		"SELECT id::text || '|' || date::text || '|' || content || '|' || words::text || '|' || excerpt || '|' || saved_at::text || '|' || created_at::text FROM journal_versions WHERE user_id = $1 ORDER BY id",
		"SELECT storage_bytes::text FROM users WHERE id = $1",
	} {
		rows, err := db.Query(ctx, query, user)
		if err != nil {
			t.Fatal(err)
		}
		for rows.Next() {
			var line string
			if err := rows.Scan(&line); err != nil {
				t.Fatal(err)
			}
			state.WriteString(line + "\n")
		}
		if err := rows.Err(); err != nil {
			t.Fatal(err)
		}
	}
	return state.String()
}

func importInto(t *testing.T, store *Store, user int64, now time.Time, entries ...journalimport.Entry) journalimport.Result {
	t.Helper()
	result, err := store.ImportDailyEntries(context.Background(), user, entries, now)
	if err != nil {
		t.Fatal(err)
	}
	return result
}

func entry(date string, action journalimport.Action, text string) journalimport.Entry {
	return journalimport.Entry{Date: date, Action: action, Sealed: sealed(text)}
}

func importBytes(entries ...journalimport.Entry) int64 {
	var size int64
	for _, item := range entries {
		size += int64(len(item.Sealed.Content) + len(item.Sealed.Excerpt))
	}
	return size
}

var (
	importWritten = time.Date(2026, 9, 1, 9, 0, 0, 0, time.UTC)
	importNow     = time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC)
)

func TestImportCreatesNewDaysAndLeavesTheOthers(t *testing.T) {
	ctx, tx, store := journalTx(t)
	user := newTestUser(t, tx)
	if _, err := store.SaveDailyEntry(ctx, user, "2026-09-01", sealed("Mine"), nil, false, importWritten); err != nil {
		t.Fatal(err)
	}
	result := importInto(t, store, user, importNow, entry("2026-09-02", journalimport.Create, " New day \n"))
	if !reflect.DeepEqual(result, journalimport.Result{Created: 1}) {
		t.Fatalf("result = %#v", result)
	}
	if content, _, updated := dayRow(t, tx, user, "2026-09-01"); content != "Mine" || !updated.Equal(importWritten) {
		t.Fatalf("untouched day = %q updated %v", content, updated)
	}
	if content, created, updated := dayRow(t, tx, user, "2026-09-02"); content != " New day \n" || !created.Equal(importNow) || !updated.Equal(importNow) {
		t.Fatalf("new day = %q created %v updated %v", content, created, updated)
	}
	if words, excerpt := dayPreview(t, tx, user, "2026-09-02"); words != 2 || excerpt != "New day" {
		t.Fatalf("new day words = %d, excerpt = %q", words, excerpt)
	}
	for _, date := range []string{"2026-09-01", "2026-09-02"} {
		if got := versions(t, tx, user, date); len(got) != 0 {
			t.Fatalf("%s versions = %q", date, got)
		}
	}
}

func TestImportReplaceKeepsTheOldTextInVersionHistory(t *testing.T) {
	ctx, tx, store := journalTx(t)
	user := newTestUser(t, tx)
	if _, err := store.SaveDailyEntry(ctx, user, "2026-09-01", sealed("Mine"), nil, false, importWritten); err != nil {
		t.Fatal(err)
	}
	result := importInto(t, store, user, importNow, entry("2026-09-01", journalimport.Replace, "Theirs now"))
	if !reflect.DeepEqual(result, journalimport.Result{Replaced: 1}) {
		t.Fatalf("result = %#v", result)
	}
	content, created, updated := dayRow(t, tx, user, "2026-09-01")
	if content != "Theirs now" || !created.Equal(importWritten) || !updated.Equal(importNow) {
		t.Fatalf("replaced day = %q created %v updated %v", content, created, updated)
	}
	if words, excerpt := dayPreview(t, tx, user, "2026-09-01"); words != 2 || excerpt != "Theirs now" {
		t.Fatalf("replaced day words = %d, excerpt = %q", words, excerpt)
	}
	previews, err := store.ListJournalVersionPreviews(ctx, user, "2026-09-01")
	if err != nil || len(previews) != 1 || previews[0].Excerpt != sealExcerpt("Mine") || previews[0].Words != 1 || previews[0].SavedAt != "2026-09-01T09:00:00.000Z" {
		t.Fatalf("previews = %#v, %v", previews, err)
	}
	text, err := store.GetJournalVersion(ctx, user, "2026-09-01", previews[0].ID)
	if err != nil || text.Content != seal("Mine") {
		t.Fatalf("version = %#v, %v", text, err)
	}
}

func TestImportMergeWritesTheMergedDayAndKeepsTheStoredOne(t *testing.T) {
	ctx, tx, store := journalTx(t)
	user := newTestUser(t, tx)
	for date, content := range map[string]string{"2026-09-01": "A\n", "2026-09-02": "A"} {
		if _, err := store.SaveDailyEntry(ctx, user, date, sealed(content), nil, false, importWritten); err != nil {
			t.Fatal(err)
		}
	}
	result := importInto(t, store, user, importNow, entry("2026-09-01", journalimport.Merge, "A\n\nB"), entry("2026-09-02", journalimport.Merge, "A\n\nB C"))
	if !reflect.DeepEqual(result, journalimport.Result{Merged: 2}) {
		t.Fatalf("result = %#v", result)
	}
	for date, want := range map[string]string{"2026-09-01": "A\n\nB", "2026-09-02": "A\n\nB C"} {
		if content, _, _ := dayRow(t, tx, user, date); content != want {
			t.Fatalf("%s = %q, want %q", date, content, want)
		}
	}
	if got := versions(t, tx, user, "2026-09-01"); !reflect.DeepEqual(got, []string{"A\n"}) {
		t.Fatalf("2026-09-01 versions = %q", got)
	}
	if got := versions(t, tx, user, "2026-09-02"); !reflect.DeepEqual(got, []string{"A"}) {
		t.Fatalf("2026-09-02 versions = %q", got)
	}
}

func TestImportOverABlankDayAndUpdatedAtNeverMovesBack(t *testing.T) {
	ctx, tx, store := journalTx(t)
	user := newTestUser(t, tx)
	later := importNow.Add(48 * time.Hour)
	if _, err := store.SaveDailyEntry(ctx, user, "2026-09-01", sealed(blankText), nil, false, importWritten); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveDailyEntry(ctx, user, "2026-09-02", sealed("Written on a fast clock"), nil, false, later); err != nil {
		t.Fatal(err)
	}
	result := importInto(t, store, user, importNow, entry("2026-09-01", journalimport.Create, "Imported"), entry("2026-09-02", journalimport.Replace, "Imported too"))
	if !reflect.DeepEqual(result, journalimport.Result{Created: 1, Replaced: 1}) {
		t.Fatalf("result = %#v", result)
	}
	if content, created, updated := dayRow(t, tx, user, "2026-09-01"); content != "Imported" || !created.Equal(importWritten) || !updated.Equal(importNow) {
		t.Fatalf("blank day = %q created %v updated %v", content, created, updated)
	}
	if got := versions(t, tx, user, "2026-09-01"); len(got) != 0 {
		t.Fatalf("a blank day's text was kept as a version: %q", got)
	}
	if content, _, updated := dayRow(t, tx, user, "2026-09-02"); content != "Imported too" || !updated.Equal(later) {
		t.Fatalf("clamped day = %q updated %v, want %v", content, updated, later)
	}
	if got := versions(t, tx, user, "2026-09-02"); !reflect.DeepEqual(got, []string{"Written on a fast clock"}) {
		t.Fatalf("replaced day versions = %q", got)
	}
}

func TestImportAndPreviewAreTenantScoped(t *testing.T) {
	ctx, tx, store := journalTx(t)
	alice, bob := newTestUser(t, tx), newTestUser(t, tx)
	if _, err := store.SaveDailyEntry(ctx, alice, "2026-09-01", sealed("Alice one two"), nil, false, importWritten); err != nil {
		t.Fatal(err)
	}
	for date, content := range map[string]string{"2026-09-01": "Bob wrote this", "2026-09-02": "Bob only"} {
		if _, err := store.SaveDailyEntry(ctx, bob, date, sealed(content), nil, true, importWritten); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := store.SaveDailyEntry(ctx, bob, "2026-09-01", sealed("Bob wrote this again"), nil, true, importWritten.Add(time.Minute)); err != nil {
		t.Fatal(err)
	}
	bobBefore := accountState(t, tx, bob)
	replace, create := entry("2026-09-01", journalimport.Replace, "Imported"), entry("2026-09-02", journalimport.Create, "Imported")
	preview, err := store.PreviewImport(ctx, alice, []journalimport.Entry{replace, create})
	if err != nil {
		t.Fatal(err)
	}
	counter, _ := storageCounter(t, tx, alice)
	if want := importBytes(replace, create) + 2*256; preview.Bytes != want || preview.Used != counter || preview.Cap != store.storageCap {
		t.Fatalf("Alice's preview = %#v, want %d bytes and %d used", preview, want, counter)
	}
	if result := importInto(t, store, alice, importNow, replace, create); !reflect.DeepEqual(result, journalimport.Result{Created: 1, Replaced: 1}) {
		t.Fatalf("result = %#v", result)
	}
	if after := accountState(t, tx, bob); after != bobBefore {
		t.Fatalf("Alice's import changed Bob's account:\n%s\n%s", bobBefore, after)
	}
	if counter, sum := storageCounter(t, tx, alice); counter != sum {
		t.Fatalf("Alice's counter = %d, sum %d", counter, sum)
	}
}

func TestImportRefusesGrowthPastTheCapAndWritesNothing(t *testing.T) {
	ctx, tx, roomy := journalTx(t)
	user := newTestUser(t, tx)
	tight := NewStore(tx)
	tight.storageCap = 8 << 10
	if _, err := roomy.SaveDailyEntry(ctx, user, "2026-09-01", sealed(strings.Repeat("m", 3000)), nil, false, importWritten); err != nil {
		t.Fatal(err)
	}
	before := accountState(t, tx, user)
	_, err := tight.ImportDailyEntries(ctx, user, []journalimport.Entry{entry("2026-09-02", journalimport.Create, strings.Repeat("n", 1500)), entry("2026-09-03", journalimport.Create, strings.Repeat("o", 2000))}, importNow)
	if !errors.Is(err, ErrStorageFull) {
		t.Fatalf("an import past the cap: err = %v", err)
	}
	if after := accountState(t, tx, user); after != before {
		t.Fatalf("a refused import wrote:\n%s\n%s", before, after)
	}
	_, err = tight.ImportDailyEntries(ctx, user, []journalimport.Entry{entry("2026-09-01", journalimport.Replace, strings.Repeat("r", 3000))}, importNow)
	if !errors.Is(err, ErrStorageFull) {
		t.Fatalf("a replace whose version copy passes the cap: err = %v", err)
	}
	if after := accountState(t, tx, user); after != before {
		t.Fatalf("a refused replace wrote:\n%s\n%s", before, after)
	}
	result := importInto(t, tight, user, importNow, entry("2026-09-02", journalimport.Create, strings.Repeat("n", 1500)))
	if result.Created != 1 {
		t.Fatalf("an import that fits = %#v", result)
	}
	if counter, sum := storageCounter(t, tx, user); counter != sum || sum > tight.storageCap {
		t.Fatalf("counter = %d, sum = %d, cap = %d", counter, sum, tight.storageCap)
	}
}

func TestPreviewImportWritesNothingAndMatchesTheCommittedGrowth(t *testing.T) {
	ctx, tx, store := journalTx(t)
	user := newTestUser(t, tx)
	for date, content := range map[string]string{"2026-09-01": "Mine é", "2026-09-02": "Same", "2026-09-03": " \n", "2026-09-05": "Stored and imported"} {
		if _, err := store.SaveDailyEntry(ctx, user, date, sealed(content), nil, false, importWritten); err != nil {
			t.Fatal(err)
		}
	}
	entries := []journalimport.Entry{
		entry("2026-09-01", journalimport.Replace, "Theirs \U0001F600"), entry("2026-09-02", journalimport.Replace, "Same"), entry("2026-09-03", journalimport.Create, "Over blank"),
		entry("2026-09-04", journalimport.Create, "New"), entry("2026-09-05", journalimport.Merge, "Stored and imported\n\nimported"),
	}
	before := accountState(t, tx, user)
	preview, err := store.PreviewImport(ctx, user, entries)
	if err != nil {
		t.Fatal(err)
	}
	if after := accountState(t, tx, user); after != before {
		t.Fatalf("a preview wrote:\n%s\n%s", before, after)
	}
	counter, _ := storageCounter(t, tx, user)
	if preview.Used != counter || preview.Cap != store.storageCap {
		t.Fatalf("used = %d (counter %d), cap = %d", preview.Used, counter, preview.Cap)
	}
	result := importInto(t, store, user, importNow, entries...)
	grown, sum := storageCounter(t, tx, user)
	if !reflect.DeepEqual(result, journalimport.Result{Created: 2, Merged: 1, Replaced: 2}) || grown-counter != preview.Bytes || grown != sum {
		t.Fatalf("committed %#v growing %d (sum %d), previewed %d", result, grown-counter, sum-counter, preview.Bytes)
	}
	for date, want := range map[string]int{"2026-09-01": 1, "2026-09-02": 1, "2026-09-03": 0, "2026-09-04": 0, "2026-09-05": 1} {
		if got := versions(t, tx, user, date); len(got) != want {
			t.Fatalf("%s versions = %q, want %d", date, got, want)
		}
	}
}

func TestImportKeepsTheTwentyNewestVersions(t *testing.T) {
	ctx, tx, store := journalTx(t)
	user := newTestUser(t, tx)
	clock := importWritten
	for index := range maxJournalVersions + 1 {
		clock = clock.Add(time.Minute)
		if _, err := store.SaveDailyEntry(ctx, user, "2026-09-01", sealed(fmt.Sprintf("draft %d", index)), nil, true, clock); err != nil {
			t.Fatal(err)
		}
	}
	if got := versions(t, tx, user, "2026-09-01"); len(got) != maxJournalVersions {
		t.Fatalf("seeded %d versions", len(got))
	}
	importInto(t, store, user, importNow, entry("2026-09-01", journalimport.Replace, "Imported"))
	got := versions(t, tx, user, "2026-09-01")
	if len(got) != maxJournalVersions || got[0] != fmt.Sprintf("draft %d", maxJournalVersions) || got[maxJournalVersions-1] != "draft 1" {
		t.Fatalf("versions after the import = %d, newest %q, oldest %q", len(got), got[0], got[len(got)-1])
	}
	if counter, sum := storageCounter(t, tx, user); counter != sum {
		t.Fatalf("counter = %d, sum = %d", counter, sum)
	}
}

func TestImportRefusesRepeatedDatesBeforeWriting(t *testing.T) {
	ctx, tx, store := journalTx(t)
	user := newTestUser(t, tx)
	repeated := []journalimport.Entry{entry("2026-09-01", journalimport.Create, "a"), entry("2026-09-01", journalimport.Create, "b")}
	if _, err := store.ImportDailyEntries(ctx, user, repeated, importNow); !errors.Is(err, journalimport.ErrInvalidImport) {
		t.Fatalf("repeated dates: %v", err)
	}
	if _, err := store.PreviewImport(ctx, user, repeated); !errors.Is(err, journalimport.ErrInvalidImport) {
		t.Fatalf("repeated dates in a preview: %v", err)
	}
	if _, err := store.ImportDailyEntries(ctx, user, []journalimport.Entry{entry("2026-09-01", journalimport.Create, "a")}, time.Time{}); err == nil {
		t.Fatal("an import without a time succeeded")
	}
	if has, err := store.HasJournalEntries(ctx, user); err != nil || has {
		t.Fatalf("a refused import wrote: %v, %v", has, err)
	}
}

func TestImportCommitsInChunksSoTheAccountIsNotHeldForTheWholeBatch(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	store := NewStore(pool)
	user := newTestUser(t, pool)
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id = $1", user) })
	dates := []string{"2026-09-01", "2026-09-02", "2026-09-03"}
	texts := make([]string, len(dates))
	entries := make([]journalimport.Entry, len(dates))
	for index, date := range dates {
		if _, err := store.SaveDailyEntry(ctx, user, date, sealed("Mine "+date), nil, false, importWritten); err != nil {
			t.Fatal(err)
		}
		texts[index] = strings.Repeat(string(rune('a'+index)), 600_000)
		entries[index] = entry(date, journalimport.Replace, texts[index])
	}
	holder, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = holder.Rollback(context.Background()) }()
	if _, err := holder.Exec(ctx, "SELECT 1 FROM daily_entries WHERE user_id = $1 AND date = $2 FOR UPDATE", user, dates[2]); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ImportDailyEntries(ctx, user, entries, importNow); !errors.Is(err, ErrBusy) {
		t.Fatalf("an import blocked on its last day: err = %v, want ErrBusy", err)
	}
	for index, date := range dates[:2] {
		if content, _, _ := dayRow(t, pool, user, date); content != texts[index] {
			t.Fatalf("%s = %.20q: the days before the blocked one were not committed on their own", date, content)
		}
	}
	if content, _, _ := dayRow(t, pool, user, dates[2]); content != "Mine "+dates[2] {
		t.Fatalf("the blocked day = %.20q", content)
	}
	if err := holder.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	result := importInto(t, store, user, importNow, entries[2:]...)
	if !reflect.DeepEqual(result, journalimport.Result{Replaced: 1}) {
		t.Fatalf("continuing the import = %#v", result)
	}
	if content, _, _ := dayRow(t, pool, user, dates[2]); content != texts[2] {
		t.Fatalf("the last day after continuing = %.20q", content)
	}
	if counter, sum := storageCounter(t, pool, user); counter != sum {
		t.Fatalf("counter = %d, sum = %d", counter, sum)
	}
}
