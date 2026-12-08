package postgres

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"

	"daybook/api/internal/daily"
	"daybook/api/internal/journalimport"
	"daybook/api/internal/postgres/gen"
)

func dayRow(t *testing.T, db gen.DBTX, user int64, date string) (string, time.Time, time.Time) {
	t.Helper()
	var content string
	var created, updated time.Time
	if err := db.QueryRow(context.Background(), "SELECT content, created_at, updated_at FROM daily_entries WHERE user_id = $1 AND date = $2", user, date).Scan(&content, &created, &updated); err != nil {
		t.Fatalf("%s: %v", date, err)
	}
	return content, created.UTC(), updated.UTC()
}

func accountState(t *testing.T, db gen.DBTX, user int64) string {
	t.Helper()
	ctx := context.Background()
	var state strings.Builder
	for _, query := range []string{
		"SELECT date::text || '|' || content || '|' || created_at::text || '|' || updated_at::text FROM daily_entries WHERE user_id = $1 ORDER BY date",
		"SELECT id::text || '|' || date::text || '|' || content || '|' || saved_at::text || '|' || created_at::text FROM journal_versions WHERE user_id = $1 ORDER BY id",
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

func importInto(t *testing.T, store *Store, user int64, policy journalimport.Policy, now time.Time, entries ...journalimport.Entry) journalimport.Result {
	t.Helper()
	result, err := store.ImportDailyEntries(context.Background(), user, entries, policy, now)
	if err != nil {
		t.Fatal(err)
	}
	return result
}

func entry(date, content string) journalimport.Entry {
	return journalimport.Entry{Date: date, Content: content}
}

var (
	importWritten = time.Date(2026, 9, 1, 9, 0, 0, 0, time.UTC)
	importNow     = time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC)
)

func TestImportSkipCreatesNewDaysAndLeavesWrittenOnes(t *testing.T) {
	ctx, tx, store := journalTx(t)
	user := newTestUser(t, tx)
	if _, err := store.SaveDailyEntry(ctx, user, "2026-09-01", "Mine", nil, false, importWritten); err != nil {
		t.Fatal(err)
	}
	result := importInto(t, store, user, journalimport.Skip, importNow, entry("2026-09-01", "Theirs"), entry("2026-09-02", " New day \n"))
	if !reflect.DeepEqual(result, journalimport.Result{Created: 1, Skipped: 1, TooLong: []string{}}) {
		t.Fatalf("result = %#v", result)
	}
	if content, _, updated := dayRow(t, tx, user, "2026-09-01"); content != "Mine" || !updated.Equal(importWritten) {
		t.Fatalf("skipped day = %q updated %v", content, updated)
	}
	if content, created, updated := dayRow(t, tx, user, "2026-09-02"); content != " New day \n" || !created.Equal(importNow) || !updated.Equal(importNow) {
		t.Fatalf("new day = %q created %v updated %v", content, created, updated)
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
	if _, err := store.SaveDailyEntry(ctx, user, "2026-09-01", "Mine", nil, false, importWritten); err != nil {
		t.Fatal(err)
	}
	result := importInto(t, store, user, journalimport.Replace, importNow, entry("2026-09-01", "Theirs"))
	if !reflect.DeepEqual(result, journalimport.Result{Replaced: 1, TooLong: []string{}}) {
		t.Fatalf("result = %#v", result)
	}
	content, created, updated := dayRow(t, tx, user, "2026-09-01")
	if content != "Theirs" || !created.Equal(importWritten) || !updated.Equal(importNow) {
		t.Fatalf("replaced day = %q created %v updated %v", content, created, updated)
	}
	previews, err := store.ListJournalVersionPreviews(ctx, user, "2026-09-01")
	if err != nil || len(previews) != 1 || previews[0].Excerpt != "Mine" || previews[0].SavedAt != "2026-09-01T09:00:00.000Z" {
		t.Fatalf("previews = %#v, %v", previews, err)
	}
	text, err := store.GetJournalVersion(ctx, user, "2026-09-01", previews[0].ID)
	if err != nil || text.Content != "Mine" {
		t.Fatalf("version = %#v, %v", text, err)
	}
}

func TestImportMergeAddsBelowOnceAndNeverRepeatsText(t *testing.T) {
	ctx, tx, store := journalTx(t)
	user := newTestUser(t, tx)
	half := strings.Repeat("日", daily.MaxDayBytes/6)
	for date, content := range map[string]string{"2026-09-01": "A\n", "2026-09-02": "A", "2026-09-03": "Long stored text", "2026-09-04": half} {
		if _, err := store.SaveDailyEntry(ctx, user, date, content, nil, false, importWritten); err != nil {
			t.Fatal(err)
		}
	}
	entries := []journalimport.Entry{
		entry("2026-09-01", "B"), entry("2026-09-02", "A\n\nB"), entry("2026-09-03", "stored"), entry("2026-09-04", strings.Repeat("語", daily.MaxDayBytes/6)),
	}
	result := importInto(t, store, user, journalimport.Merge, importNow, entries...)
	if !reflect.DeepEqual(result, journalimport.Result{Merged: 2, Identical: 1, TooLong: []string{"2026-09-04"}}) {
		t.Fatalf("result = %#v", result)
	}
	for date, want := range map[string]string{"2026-09-01": "A\n\nB", "2026-09-02": "A\n\nB", "2026-09-03": "Long stored text", "2026-09-04": half} {
		if content, _, _ := dayRow(t, tx, user, date); content != want {
			t.Fatalf("%s = %.40q, want %.40q", date, content, want)
		}
	}
	if got := versions(t, tx, user, "2026-09-01"); !reflect.DeepEqual(got, []string{"A\n"}) {
		t.Fatalf("2026-09-01 versions = %q", got)
	}
	if got := versions(t, tx, user, "2026-09-04"); len(got) != 0 {
		t.Fatalf("a day too long to add to gained %d versions", len(got))
	}
	before := accountState(t, tx, user)
	again := importInto(t, store, user, journalimport.Merge, importNow.Add(time.Hour), entries...)
	if !reflect.DeepEqual(again, journalimport.Result{Identical: 3, TooLong: []string{"2026-09-04"}}) || accountState(t, tx, user) != before {
		t.Fatalf("second merge = %#v, account changed: %v", again, accountState(t, tx, user) != before)
	}
}

func TestImportingTheSameDaysAgainChangesNothing(t *testing.T) {
	for _, policy := range []journalimport.Policy{journalimport.Skip, journalimport.Merge, journalimport.Replace} {
		t.Run(string(policy), func(t *testing.T) {
			ctx, tx, store := journalTx(t)
			user := newTestUser(t, tx)
			if _, err := store.SaveDailyEntry(ctx, user, "2026-09-01", "Mine", nil, false, importWritten); err != nil {
				t.Fatal(err)
			}
			entries := []journalimport.Entry{entry("2026-09-01", "Theirs"), entry("2026-09-02", "New")}
			importInto(t, store, user, policy, importNow, entries...)
			before := accountState(t, tx, user)
			again := importInto(t, store, user, policy, importNow.Add(time.Hour), entries...)
			want := journalimport.Result{Identical: 2, TooLong: []string{}}
			if policy == journalimport.Skip {
				want = journalimport.Result{Identical: 1, Skipped: 1, TooLong: []string{}}
			}
			if !reflect.DeepEqual(again, want) {
				t.Fatalf("second import = %#v, want %#v", again, want)
			}
			if after := accountState(t, tx, user); after != before {
				t.Fatalf("a second import changed the account:\n%s\n%s", before, after)
			}
		})
	}
}

func TestImportOverABlankDayAndUpdatedAtNeverMovesBack(t *testing.T) {
	ctx, tx, store := journalTx(t)
	user := newTestUser(t, tx)
	later := importNow.Add(48 * time.Hour)
	if _, err := store.SaveDailyEntry(ctx, user, "2026-09-01", blankText, nil, false, importWritten); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveDailyEntry(ctx, user, "2026-09-02", "Written on a fast clock", nil, false, later); err != nil {
		t.Fatal(err)
	}
	result := importInto(t, store, user, journalimport.Replace, importNow, entry("2026-09-01", "Imported"), entry("2026-09-02", "Imported too"))
	if !reflect.DeepEqual(result, journalimport.Result{Created: 1, Replaced: 1, TooLong: []string{}}) {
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
}

func TestImportAndPreviewAreTenantScoped(t *testing.T) {
	for _, policy := range []journalimport.Policy{journalimport.Skip, journalimport.Merge, journalimport.Replace} {
		t.Run(string(policy), func(t *testing.T) {
			ctx, tx, store := journalTx(t)
			alice, bob := newTestUser(t, tx), newTestUser(t, tx)
			if _, err := store.SaveDailyEntry(ctx, alice, "2026-09-01", "Alice one two", nil, false, importWritten); err != nil {
				t.Fatal(err)
			}
			for date, content := range map[string]string{"2026-09-01": "Bob wrote this", "2026-09-02": "Bob only"} {
				if _, err := store.SaveDailyEntry(ctx, bob, date, content, nil, true, importWritten); err != nil {
					t.Fatal(err)
				}
			}
			if _, err := store.SaveDailyEntry(ctx, bob, "2026-09-01", "Bob wrote this again", nil, true, importWritten.Add(time.Minute)); err != nil {
				t.Fatal(err)
			}
			bobBefore := accountState(t, tx, bob)
			entries := []journalimport.Entry{entry("2026-09-01", "Imported"), entry("2026-09-02", "Imported")}
			preview, err := store.PreviewImport(ctx, alice, entries)
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(preview.Conflicts, []journalimport.Conflict{{Date: "2026-09-01", ExistingWords: 3, ImportedWords: 1}}) || preview.Skip.Created != 1 {
				t.Fatalf("Alice's preview = %#v", preview)
			}
			importInto(t, store, alice, policy, importNow, entries...)
			if after := accountState(t, tx, bob); after != bobBefore {
				t.Fatalf("Alice's import changed Bob's account:\n%s\n%s", bobBefore, after)
			}
			if counter, sum := storageCounter(t, tx, alice); counter != sum {
				t.Fatalf("Alice's counter = %d, sum %d", counter, sum)
			}
		})
	}
}

func TestImportRefusesGrowthPastTheCapAndWritesNothing(t *testing.T) {
	ctx, tx, roomy := journalTx(t)
	user := newTestUser(t, tx)
	tight := NewStore(tx)
	tight.storageCap = 8 << 10
	if _, err := roomy.SaveDailyEntry(ctx, user, "2026-09-01", strings.Repeat("m", 4000), nil, false, importWritten); err != nil {
		t.Fatal(err)
	}
	before := accountState(t, tx, user)
	_, err := tight.ImportDailyEntries(ctx, user, []journalimport.Entry{entry("2026-09-02", strings.Repeat("n", 2000)), entry("2026-09-03", strings.Repeat("o", 3000))}, journalimport.Skip, importNow)
	if !errors.Is(err, ErrStorageFull) {
		t.Fatalf("an import past the cap: err = %v", err)
	}
	if after := accountState(t, tx, user); after != before {
		t.Fatalf("a refused import wrote:\n%s\n%s", before, after)
	}
	_, err = tight.ImportDailyEntries(ctx, user, []journalimport.Entry{entry("2026-09-01", strings.Repeat("r", 4000))}, journalimport.Replace, importNow)
	if !errors.Is(err, ErrStorageFull) {
		t.Fatalf("a replace whose version copy passes the cap: err = %v", err)
	}
	if after := accountState(t, tx, user); after != before {
		t.Fatalf("a refused replace wrote:\n%s\n%s", before, after)
	}
	result := importInto(t, tight, user, journalimport.Skip, importNow, entry("2026-09-02", strings.Repeat("n", 2000)))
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
		if _, err := store.SaveDailyEntry(ctx, user, date, content, nil, false, importWritten); err != nil {
			t.Fatal(err)
		}
	}
	entries := []journalimport.Entry{
		entry("2026-09-01", "Theirs \U0001F600"), entry("2026-09-02", "Same"), entry("2026-09-03", "Over blank"), entry("2026-09-04", "New"), entry("2026-09-05", "imported"),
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
	if want := []journalimport.Conflict{{Date: "2026-09-01", ExistingWords: 2, ImportedWords: 2}, {Date: "2026-09-05", ExistingWords: 3, ImportedWords: 1}}; !reflect.DeepEqual(preview.Conflicts, want) {
		t.Fatalf("conflicts = %#v", preview.Conflicts)
	}
	for policy, plan := range map[journalimport.Policy]journalimport.Plan{journalimport.Skip: preview.Skip, journalimport.Merge: preview.Merge, journalimport.Replace: preview.Replace} {
		savepoint, err := tx.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		result, err := NewStore(savepoint).ImportDailyEntries(ctx, user, entries, policy, importNow)
		if err != nil {
			t.Fatal(err)
		}
		grown, _ := storageCounter(t, savepoint, user)
		if !reflect.DeepEqual(result, plan.Result) || grown-counter != plan.Bytes {
			t.Fatalf("%s: committed %#v growing %d, previewed %#v", policy, result, grown-counter, plan)
		}
		if err := savepoint.Rollback(ctx); err != nil {
			t.Fatal(err)
		}
	}
}

func TestImportKeepsTheTwentyNewestVersions(t *testing.T) {
	ctx, tx, store := journalTx(t)
	user := newTestUser(t, tx)
	clock := importWritten
	for index := range maxJournalVersions + 1 {
		clock = clock.Add(time.Minute)
		if _, err := store.SaveDailyEntry(ctx, user, "2026-09-01", fmt.Sprintf("draft %d", index), nil, true, clock); err != nil {
			t.Fatal(err)
		}
	}
	if got := versions(t, tx, user, "2026-09-01"); len(got) != maxJournalVersions {
		t.Fatalf("seeded %d versions", len(got))
	}
	importInto(t, store, user, journalimport.Replace, importNow, entry("2026-09-01", "Imported"))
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
	repeated := []journalimport.Entry{entry("2026-09-01", "a"), entry("2026-09-01", "b")}
	if _, err := store.ImportDailyEntries(ctx, user, repeated, journalimport.Skip, importNow); !errors.Is(err, journalimport.ErrInvalidImport) {
		t.Fatalf("repeated dates: %v", err)
	}
	if _, err := store.PreviewImport(ctx, user, repeated); !errors.Is(err, journalimport.ErrInvalidImport) {
		t.Fatalf("repeated dates in a preview: %v", err)
	}
	if _, err := store.ImportDailyEntries(ctx, user, []journalimport.Entry{entry("2026-09-01", "a")}, journalimport.Skip, time.Time{}); err == nil {
		t.Fatal("an import without a time succeeded")
	}
}

func TestImportCommitsInChunksSoTheAccountIsNotHeldForTheWholeBatch(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	store := NewStore(pool)
	user := newTestUser(t, pool)
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id = $1", user) })
	dates := []string{"2026-09-01", "2026-09-02", "2026-09-03"}
	entries := make([]journalimport.Entry, len(dates))
	for index, date := range dates {
		if _, err := store.SaveDailyEntry(ctx, user, date, "Mine "+date, nil, false, importWritten); err != nil {
			t.Fatal(err)
		}
		entries[index] = entry(date, strings.Repeat(string(rune('a'+index)), 600_000))
	}
	holder, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = holder.Rollback(context.Background()) }()
	if _, err := holder.Exec(ctx, "SELECT 1 FROM daily_entries WHERE user_id = $1 AND date = $2 FOR UPDATE", user, dates[2]); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ImportDailyEntries(ctx, user, entries, journalimport.Replace, importNow); !errors.Is(err, ErrBusy) {
		t.Fatalf("an import blocked on its last day: err = %v, want ErrBusy", err)
	}
	for index, date := range dates[:2] {
		if content, _, _ := dayRow(t, pool, user, date); content != entries[index].Content {
			t.Fatalf("%s = %.20q: the days before the blocked one were not committed on their own", date, content)
		}
	}
	if content, _, _ := dayRow(t, pool, user, dates[2]); content != "Mine "+dates[2] {
		t.Fatalf("the blocked day = %.20q", content)
	}
	if err := holder.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	result := importInto(t, store, user, journalimport.Replace, importNow, entries...)
	if !reflect.DeepEqual(result, journalimport.Result{Replaced: 1, Identical: 2, TooLong: []string{}}) {
		t.Fatalf("continuing the import = %#v", result)
	}
	if counter, sum := storageCounter(t, pool, user); counter != sum {
		t.Fatalf("counter = %d, sum = %d", counter, sum)
	}
}
