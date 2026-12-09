package postgres

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"daybook/api/internal/daily"
	"daybook/api/internal/envelope"
	"daybook/api/internal/postgres/gen"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
)

const blankText = "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"

func strp(value string) *string { return &value }

func versions(t *testing.T, db gen.DBTX, userID int64, date string) []string {
	t.Helper()
	rows, err := db.Query(context.Background(), "SELECT content FROM journal_versions WHERE user_id = $1 AND date = $2 ORDER BY id DESC", userID, date)
	if err != nil {
		t.Fatal(err)
	}
	contents, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		t.Fatal(err)
	}
	for index, content := range contents {
		contents[index] = opened(content)
	}
	return contents
}

func TestJournalEntriesAreTenantScopedAndDerived(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	alice := newTestUser(t, tx)
	bob := newTestUser(t, tx)

	created := time.Date(2026, 9, 1, 10, 0, 0, 0, time.UTC)
	first, err := store.SaveDailyEntry(ctx, alice, "2026-09-01", sealed("Alice first"), nil, false, created)
	if err != nil {
		t.Fatal(err)
	}
	updated, err := store.SaveDailyEntry(ctx, alice, "2026-09-01", sealed("Alice edited"), nil, false, created.Add(time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if first.CreatedAt == nil || updated.CreatedAt == nil || *first.CreatedAt != *updated.CreatedAt || updated.UpdatedAt == nil || *updated.UpdatedAt != "2026-09-01T11:00:00.000Z" {
		t.Fatalf("timestamps first=%#v updated=%#v", first, updated)
	}
	if got, err := store.GetDailyEntry(ctx, bob, "2026-09-01"); err != nil || got.Content != "" || got.CreatedAt != nil {
		t.Fatalf("Bob entry = %#v, %v", got, err)
	}
	if got, err := store.GetDailyEntry(ctx, alice, "2026-09-01"); err != nil || got.Content != seal("Alice edited") {
		t.Fatalf("Alice entry = %#v, %v", got, err)
	}
	var words int
	var excerpt string
	if err := tx.QueryRow(ctx, "SELECT words, excerpt FROM daily_entries WHERE user_id = $1 AND date = '2026-09-01'", alice).Scan(&words, &excerpt); err != nil || words != 2 || excerpt != sealExcerpt("Alice edited") {
		t.Fatalf("stored words = %d, excerpt = %q, %v", words, opened(excerpt), err)
	}

	for day, content := range map[int]string{
		2: "Second", 3: blankText,
		10: "Future",
	} {
		date := fmt.Sprintf("2026-09-%02d", day)
		if _, err := store.SaveDailyEntry(ctx, alice, date, sealed(content), nil, false, created.AddDate(0, 0, day)); err != nil {
			t.Fatal(err)
		}
	}
	month, err := store.ListJournalMonth(ctx, alice, "2026-09")
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"2026-09-01", "2026-09-02", "2026-09-10"}; fmt.Sprint(month) != fmt.Sprint(want) {
		t.Fatalf("month = %v, want %v", month, want)
	}
	hasEntries, err := store.HasJournalEntries(ctx, alice)
	if err != nil || !hasEntries {
		t.Fatalf("hasEntries = %v, %v", hasEntries, err)
	}
	streak, err := store.GetStreak(ctx, alice, "2026-09-02")
	if err != nil || streak.Count != 2 || streak.EndsOn == nil || *streak.EndsOn != "2026-09-02" {
		t.Fatalf("streak = %#v, %v", streak, err)
	}
}

func TestConcurrentDailySavesCreateOneRow(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	userID := newTestUser(t, pool)
	t.Cleanup(func() { _, _ = pool.Exec(ctx, "DELETE FROM users WHERE id = $1", userID) })

	const workers = 8
	var wait sync.WaitGroup
	errors := make(chan error, workers)
	for worker := range workers {
		wait.Add(1)
		go func() {
			defer wait.Done()
			_, saveErr := NewStore(pool).SaveDailyEntry(ctx, userID, "2026-09-01", sealed(fmt.Sprintf("worker %d", worker)), strp(""), false, time.Now().UTC())
			errors <- saveErr
		}()
	}
	wait.Wait()
	close(errors)
	for err := range errors {
		if err != nil {
			t.Fatal(err)
		}
	}
	var count int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM daily_entries WHERE user_id = $1 AND date = DATE '2026-09-01'", userID).Scan(&count); err != nil || count != 1 {
		t.Fatalf("count = %d, %v", count, err)
	}
	if got := versions(t, pool, userID, "2026-09-01"); len(got) != workers-1 {
		t.Fatalf("versions = %v, want %d", got, workers-1)
	}
	if _, err := pool.Exec(ctx, "DELETE FROM users WHERE id = $1", userID); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM journal_versions WHERE user_id = $1", userID).Scan(&count); err != nil || count != 0 {
		t.Fatalf("versions after deleting the user = %d, %v", count, err)
	}
}

func TestOtherWriterBaseCopiesAndFlags(t *testing.T) {
	ctx, tx, store := journalTx(t)
	alice := newTestUser(t, tx)
	t0 := time.Date(2026, 9, 1, 10, 0, 0, 0, time.UTC)

	first, err := store.SaveDailyEntry(ctx, alice, "2026-09-01", sealed("A"), nil, false, t0)
	if err != nil {
		t.Fatal(err)
	}
	second, err := store.SaveDailyEntry(ctx, alice, "2026-09-01", sealed("B"), strp("2000-01-01T00:00:00.000Z"), false, t0.Add(time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	if !second.OtherDevice {
		t.Fatalf("second = %#v, want OtherDevice", second)
	}
	if got := versions(t, tx, alice, "2026-09-01"); fmt.Sprint(got) != "[A]" {
		t.Fatalf("versions = %q, want [A]", got)
	}
	var savedAt pgtype.Timestamptz
	if err := tx.QueryRow(ctx, "SELECT saved_at FROM journal_versions WHERE user_id = $1", alice).Scan(&savedAt); err != nil {
		t.Fatal(err)
	}
	if *timestampString(savedAt) != *first.UpdatedAt {
		t.Fatalf("saved_at = %s, want %s", *timestampString(savedAt), *first.UpdatedAt)
	}
}

func TestIntervalRuleAndClamp(t *testing.T) {
	ctx, tx, store := journalTx(t)
	alice := newTestUser(t, tx)
	t0 := time.Date(2026, 9, 1, 10, 0, 0, 0, time.UTC)

	var previous daily.DailyEntry
	save := func(content string, at time.Time, wantVersions int) {
		t.Helper()
		entry, err := store.SaveDailyEntry(ctx, alice, "2026-09-01", sealed(content), previous.UpdatedAt, false, at)
		if err != nil {
			t.Fatal(err)
		}
		if entry.OtherDevice {
			t.Fatalf("%q: OtherDevice with a matching base", content)
		}
		if got := versions(t, tx, alice, "2026-09-01"); len(got) != wantVersions {
			t.Fatalf("%q: versions = %q, want %d", content, got, wantVersions)
		}
		previous = entry
	}
	save("one", t0, 0)
	save("one two", t0.Add(9*time.Minute+59*time.Second), 0)
	save("one two three", t0.Add(10*time.Minute), 1)
	if got := versions(t, tx, alice, "2026-09-01"); got[0] != "one two" {
		t.Fatalf("versions = %q, want [one two]", got)
	}
	save("one two three four", t0.Add(15*time.Minute), 1)
	save("one two three four five", t0.Add(20*time.Minute), 2)
	save("one two three four five six", t0, 2)
	if want := "2026-09-01T10:20:00.000Z"; *previous.UpdatedAt < want {
		t.Fatalf("clamped UpdatedAt = %s, want not before %s", *previous.UpdatedAt, want)
	}
}

func TestForcedClearingAndShrinkCopies(t *testing.T) {
	ctx, tx, store := journalTx(t)
	alice := newTestUser(t, tx)
	t0 := time.Date(2026, 9, 1, 10, 0, 0, 0, time.UTC)

	for index, test := range []struct {
		name, old, content string
		snapshot           bool
		want               int
	}{
		{"snapshot", "text", "text more", true, 1},
		{"clearing", "text", blankText, false, 1},
		{"shrink below half the words", "a b c d e f g h", "a b c", false, 1},
		{"shrink to exactly half the words", "a b c d e f g h", "a b c d", false, 0},
		{"fewer bytes but as many words", "abcdefgh ijklmnop", "a b", false, 0},
		{"blank old text", blankText, "text", true, 0},
		{"identical envelope", "same", "same", true, 0},
		{"byte order mark clears", "x", "\ufeff ", false, 1},
	} {
		date := fmt.Sprintf("2026-09-%02d", index+1)
		first, err := store.SaveDailyEntry(ctx, alice, date, sealed(test.old), nil, false, t0)
		if err != nil {
			t.Fatal(err)
		}
		entry, err := store.SaveDailyEntry(ctx, alice, date, sealed(test.content), first.UpdatedAt, test.snapshot, t0.Add(time.Minute))
		if err != nil {
			t.Fatal(err)
		}
		got := versions(t, tx, alice, date)
		if len(got) != test.want || entry.OtherDevice {
			t.Fatalf("%s: versions = %q, OtherDevice = %v, want %d copies and no flag", test.name, got, entry.OtherDevice, test.want)
		}
		if test.want == 1 && got[0] != test.old {
			t.Fatalf("%s: copied %q, want %q", test.name, got[0], test.old)
		}
	}
}

func TestPruneKeepsNewestTwenty(t *testing.T) {
	ctx, tx, store := journalTx(t)
	alice := newTestUser(t, tx)
	t0 := time.Date(2026, 9, 1, 10, 0, 0, 0, time.UTC)

	for i := range 2 {
		if _, err := store.SaveDailyEntry(ctx, alice, "2026-09-02", sealed(fmt.Sprintf("other %d", i)), nil, true, t0.Add(time.Duration(i-5)*time.Minute)); err != nil {
			t.Fatal(err)
		}
	}

	for i := range 25 {
		if _, err := store.SaveDailyEntry(ctx, alice, "2026-09-01", sealed(fmt.Sprintf("text %d", i)), nil, true, t0.Add(time.Duration(i)*time.Second)); err != nil {
			t.Fatal(err)
		}
	}
	var want []string
	for i := 23; i >= 4; i-- {
		want = append(want, fmt.Sprintf("text %d", i))
	}
	if got := versions(t, tx, alice, "2026-09-01"); fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("versions = %q, want %q", got, want)
	}
	if entry, err := store.GetDailyEntry(ctx, alice, "2026-09-01"); err != nil || opened(entry.Content) != "text 24" {
		t.Fatalf("entry = %#v, %v", entry, err)
	}
	if got := versions(t, tx, alice, "2026-09-02"); fmt.Sprint(got) != fmt.Sprint([]string{"other 0"}) {
		t.Fatalf("other day versions = %q, want [other 0]", got)
	}
}

func TestJournalVersionsAreTenantScoped(t *testing.T) {
	ctx, tx, store := journalTx(t)
	alice := newTestUser(t, tx)
	bob := newTestUser(t, tx)
	t0 := time.Date(2026, 9, 1, 10, 0, 0, 0, time.UTC)
	for _, user := range []struct {
		id   int64
		name string
	}{{alice, "Alice"}, {bob, "Bob"}} {
		for i := range 2 {
			if _, err := store.SaveDailyEntry(ctx, user.id, "2026-09-01", sealed(fmt.Sprintf("%s %d", user.name, i)), nil, true, t0.Add(time.Duration(i)*time.Minute)); err != nil {
				t.Fatal(err)
			}
		}
	}
	got, err := store.ListJournalVersions(ctx, bob, "2026-09-01")
	if err != nil || len(got) != 1 || opened(got[0].Content) != "Bob 0" || got[0].SavedAt != "2026-09-01T10:00:00.000Z" {
		t.Fatalf("Bob versions = %#v, %v", got, err)
	}
	if empty, err := store.ListJournalVersions(ctx, bob, "2026-09-05"); err != nil || empty == nil || len(empty) != 0 {
		t.Fatalf("empty day = %#v, %v, want a non-nil empty slice", empty, err)
	}
	if _, err := store.ListJournalVersions(ctx, bob, "2026-02-30"); !errors.Is(err, daily.ErrInvalidDate) {
		t.Fatalf("invalid date error = %v", err)
	}
}

func TestJournalVersionPreviewsAndTextsAreTenantScoped(t *testing.T) {
	ctx, tx, store := journalTx(t)
	alice := newTestUser(t, tx)
	bob := newTestUser(t, tx)
	t0 := time.Date(2026, 9, 1, 10, 0, 0, 0, time.UTC)
	for _, save := range []struct {
		user          int64
		date, content string
	}{{alice, "2026-09-01", "Alice first"}, {alice, "2026-09-01", "Alice second"}, {bob, "2026-09-01", "  Bob\n\nfirst draft  "}, {bob, "2026-09-01", "Bob second"}, {bob, "2026-09-01", "Bob third"}, {bob, "2026-09-02", "Bob other day"}, {bob, "2026-09-02", "Bob other day again"}} {
		t0 = t0.Add(time.Minute)
		if _, err := store.SaveDailyEntry(ctx, save.user, save.date, sealed(save.content), nil, true, t0); err != nil {
			t.Fatal(err)
		}
	}
	idOf := func(userID int64, date string) []int64 {
		t.Helper()
		rows, err := tx.Query(ctx, "SELECT id FROM journal_versions WHERE user_id = $1 AND date = $2 ORDER BY id DESC", userID, date)
		if err != nil {
			t.Fatal(err)
		}
		ids, err := pgx.CollectRows(rows, pgx.RowTo[int64])
		if err != nil {
			t.Fatal(err)
		}
		return ids
	}
	bobIDs, aliceIDs, otherDayIDs := idOf(bob, "2026-09-01"), idOf(alice, "2026-09-01"), idOf(bob, "2026-09-02")

	got, err := store.ListJournalVersionPreviews(ctx, bob, "2026-09-01")
	want := []daily.JournalVersionPreview{
		{ID: bobIDs[0], SavedAt: "2026-09-01T10:04:00.000Z", Words: 2, Excerpt: sealExcerpt("Bob second")},
		{ID: bobIDs[1], SavedAt: "2026-09-01T10:03:00.000Z", Words: 3, Excerpt: sealExcerpt("Bob first draft")},
	}
	if err != nil || fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("Bob previews = %#v, %v; want %#v", got, err, want)
	}
	if empty, err := store.ListJournalVersionPreviews(ctx, bob, "2026-09-05"); err != nil || empty == nil || len(empty) != 0 {
		t.Fatalf("empty day = %#v, %v, want a non-nil empty slice", empty, err)
	}
	if _, err := store.ListJournalVersionPreviews(ctx, bob, "2026-02-30"); !errors.Is(err, daily.ErrInvalidDate) {
		t.Fatalf("invalid date error = %v", err)
	}

	text, err := store.GetJournalVersion(ctx, bob, "2026-09-01", bobIDs[1])
	if err != nil || text != (daily.JournalVersionText{ID: bobIDs[1], SavedAt: "2026-09-01T10:03:00.000Z", Content: seal("  Bob\n\nfirst draft  ")}) {
		t.Fatalf("Bob version = %#v, %v", text, err)
	}
	for _, missing := range []struct {
		name string
		date string
		id   int64
	}{{"another account's version", "2026-09-01", aliceIDs[0]}, {"another day's version", "2026-09-01", otherDayIDs[0]}, {"this version under another day", "2026-09-02", bobIDs[0]}, {"no such version", "2026-09-01", bobIDs[0] + 1000}} {
		if got, err := store.GetJournalVersion(ctx, bob, missing.date, missing.id); !errors.Is(err, daily.ErrVersionMissing) || got != (daily.JournalVersionText{}) {
			t.Fatalf("%s = %#v, %v; want ErrVersionMissing", missing.name, got, err)
		}
	}
	if _, err := store.GetJournalVersion(ctx, bob, "2026-02-30", bobIDs[0]); !errors.Is(err, daily.ErrInvalidDate) {
		t.Fatalf("invalid date error = %v", err)
	}
	if got, err := store.GetJournalVersion(ctx, alice, "2026-09-01", aliceIDs[0]); err != nil || opened(got.Content) != "Alice first" {
		t.Fatalf("Alice version = %#v, %v", got, err)
	}
}

func TestJournalVersionPreviewsStayBoundedForTheLargestTexts(t *testing.T) {
	ctx, tx, store := journalTx(t)
	user := newTestUser(t, tx)
	if _, err := store.SaveDailyEntry(ctx, user, "2026-09-01", sealed("today"), nil, false, time.Date(2026, 9, 1, 10, 0, 0, 0, time.UTC)); err != nil {
		t.Fatal(err)
	}
	largestContent := envelope.MaxLen(envelope.MaxDayBytes)
	largestExcerpt := sealWith('x', strings.Repeat("\u4e00", envelope.MaxExcerptBytes/3))
	if !envelope.Valid(largestExcerpt, envelope.MaxExcerptBytes) {
		t.Fatalf("excerpt of %d characters is not a valid largest excerpt", len(largestExcerpt))
	}
	const insert = "INSERT INTO journal_versions (user_id, date, content, words, excerpt, saved_at, created_at) SELECT $1, '2026-09-01', 'e1.' || repeat('A', $2::int - 3), 1048576, $3, now(), now() FROM generate_series(1, 21)"
	if _, err := tx.Exec(ctx, insert, user, largestContent, largestExcerpt); err != nil {
		t.Fatal(err)
	}
	previews, err := store.ListJournalVersionPreviews(ctx, user, "2026-09-01")
	if err != nil || len(previews) != maxJournalVersions {
		t.Fatalf("previews = %d, %v; want %d", len(previews), err, maxJournalVersions)
	}
	encoded, err := json.Marshal(previews)
	if err != nil {
		t.Fatal(err)
	}
	if previews[0].Words != 1048576 || previews[0].Excerpt != largestExcerpt || len(encoded) > 48<<10 {
		t.Fatalf("20 previews of 2 MiB envelopes: words = %d, %d bytes of JSON, want at most 48 KiB", previews[0].Words, len(encoded))
	}
}

func TestDeleteJournalVersionsKeepsEverythingElse(t *testing.T) {
	ctx, tx, store := journalTx(t)
	alice := newTestUser(t, tx)
	bob := newTestUser(t, tx)
	t0 := time.Date(2026, 9, 1, 10, 0, 0, 0, time.UTC)
	for _, day := range []struct {
		user int64
		date string
	}{{bob, "2026-09-01"}, {bob, "2026-09-02"}, {alice, "2026-09-01"}} {
		for i := range 2 {
			if _, err := store.SaveDailyEntry(ctx, day.user, day.date, sealed(fmt.Sprintf("text %d", i)), nil, true, t0.Add(time.Duration(i)*time.Minute)); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := store.DeleteJournalVersions(ctx, bob, "2026-09-01"); err != nil {
		t.Fatal(err)
	}
	if got := versions(t, tx, bob, "2026-09-01"); len(got) != 0 {
		t.Fatalf("Bob 09-01 versions = %q, want none", got)
	}
	if entry, err := store.GetDailyEntry(ctx, bob, "2026-09-01"); err != nil || opened(entry.Content) != "text 1" {
		t.Fatalf("Bob 09-01 entry = %#v, %v", entry, err)
	}
	if b, a := versions(t, tx, bob, "2026-09-02"), versions(t, tx, alice, "2026-09-01"); len(b) != 1 || len(a) != 1 {
		t.Fatalf("other versions bob 09-02=%q alice 09-01=%q, want 1 each", b, a)
	}
	if err := store.DeleteJournalVersions(ctx, bob, "2026-09-09"); err != nil {
		t.Fatalf("delete on a day with no row = %v", err)
	}
	if err := store.DeleteJournalVersions(ctx, bob, "2026-02-30"); !errors.Is(err, daily.ErrInvalidDate) {
		t.Fatalf("invalid date error = %v", err)
	}
}

func journalTx(t *testing.T) (context.Context, pgx.Tx, *Store) {
	t.Helper()
	ctx := context.Background()
	tx, err := testPool(t).Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	return ctx, tx, NewStore(tx)
}

func TestJournalVersionsFollowTheirDay(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	alice := newTestUser(t, tx)
	bob := newTestUser(t, tx)

	const insert = "INSERT INTO journal_versions (user_id, date, content, saved_at, created_at) VALUES ($1, $2, 'v', now(), now())"
	for _, userID := range []int64{alice, bob} {
		if _, err := store.SaveDailyEntry(ctx, userID, "2026-09-01", sealed("today"), nil, false, time.Now().UTC()); err != nil {
			t.Fatal(err)
		}
	}
	for _, userID := range []int64{alice, alice, bob} {
		if _, err := tx.Exec(ctx, insert, userID, "2026-09-01"); err != nil {
			t.Fatal(err)
		}
	}
	count := func(userID int64) int {
		t.Helper()
		var n int
		if err := tx.QueryRow(ctx, "SELECT count(*) FROM journal_versions WHERE user_id = $1", userID).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}

	savepoint, err := tx.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	_, err = savepoint.Exec(ctx, insert, bob, "2026-09-02")
	_ = savepoint.Rollback(ctx)
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != "23503" {
		t.Fatalf("version without a day error = %v, want foreign key violation", err)
	}

	if _, err := tx.Exec(ctx, "DELETE FROM daily_entries WHERE user_id = $1 AND date = '2026-09-01'", alice); err != nil {
		t.Fatal(err)
	}
	if a, b := count(alice), count(bob); a != 0 || b != 1 {
		t.Fatalf("after deleting Alice's day: alice=%d bob=%d, want 0 and 1", a, b)
	}
	if _, err := tx.Exec(ctx, "DELETE FROM users WHERE id = $1", bob); err != nil {
		t.Fatal(err)
	}
	if b := count(bob); b != 0 {
		t.Fatalf("after deleting Bob: %d versions, want 0", b)
	}
}

func TestEntryOfLetterVIsWritten(t *testing.T) {
	ctx, tx, store := journalTx(t)
	user := newTestUser(t, tx)
	day := time.Date(2026, 9, 1, 10, 0, 0, 0, time.UTC)
	if _, err := store.SaveDailyEntry(ctx, user, "2026-09-01", sealed("v"), nil, false, day); err != nil {
		t.Fatal(err)
	}
	if has, err := store.HasJournalEntries(ctx, user); err != nil || !has {
		t.Errorf("HasJournalEntries = %v, %v, want true", has, err)
	}
	if month, err := store.ListJournalMonth(ctx, user, "2026-09"); err != nil || len(month) != 1 {
		t.Errorf("ListJournalMonth = %v, %v, want 2026-09-01", month, err)
	}
	if streak, err := store.GetStreak(ctx, user, "2026-09-01"); err != nil || streak.Count != 1 {
		t.Errorf("GetStreak = %#v, %v, want count 1", streak, err)
	}
	if written, err := store.ListWrittenDays(ctx, user); err != nil || len(written.Dates) != 1 || written.Dates[0] != "2026-09-01" {
		t.Errorf("ListWrittenDays = %v, %v, want 2026-09-01", written, err)
	}
}

func TestZeroWordRowsAreUnwrittenInEveryQuery(t *testing.T) {
	ctx, tx, store := journalTx(t)
	user := newTestUser(t, tx)
	const nel = "\u0085"
	created := time.Date(2025, 11, 18, 9, 0, 0, 0, time.UTC)
	if _, err := tx.Exec(ctx, "INSERT INTO daily_entries (user_id, date, content, words, excerpt, created_at, updated_at) VALUES ($1, '2025-11-18', $2, 0, $3, $4, $4)", user, seal(nel), sealExcerpt(""), created); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, "INSERT INTO thoughts (user_id, title, content, words, excerpt, created_at, updated_at) VALUES ($1, $2, $2, 0, $3, $4, $4)", user, seal(nel), sealExcerpt(""), created); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, "INSERT INTO push_subscriptions (endpoint, user_id) VALUES ($1, $2)", endpoint(t, 1), user); err != nil {
		t.Fatal(err)
	}
	save(t, store, user, "20:00", "Asia/Taipei", endpoint(t, 1), nil)
	q := gen.New(tx)
	date := func(v string) pgtype.Date {
		d, err := daily.Date(v)
		if err != nil {
			t.Fatal(err)
		}
		return pgtype.Date{Time: d, Valid: true}
	}
	later := pgtype.Timestamptz{Time: created.AddDate(1, 0, 0), Valid: true}
	check := func(name string, n int, err error) {
		t.Helper()
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if n != 0 {
			t.Errorf("%s returned %d rows for a row of zero words", name, n)
		}
	}
	has, err := store.HasJournalEntries(ctx, user)
	if err != nil || has {
		t.Errorf("HasJournalEntries = %v, %v", has, err)
	}
	month, err := store.ListJournalMonth(ctx, user, "2025-11")
	check("ListJournalMonth", len(month), err)
	streak, err := q.ListStreakEntries(ctx, gen.ListStreakEntriesParams{UserID: user, Date: date("2025-12-01")})
	check("ListStreakEntries", len(streak), err)
	dash, err := q.ListDashboardEntries(ctx, gen.ListDashboardEntriesParams{UserID: user, Date: date("2025-01-01"), Date_2: date("2026-01-01")})
	check("ListDashboardEntries", len(dash), err)
	written, err := q.ListWrittenDates(ctx, user)
	check("ListWrittenDates", len(written), err)
	firstE, err := q.ListFirstMemoryEntries(ctx, gen.ListFirstMemoryEntriesParams{UserID: user, RowLimit: 10})
	check("ListFirstMemoryEntries", len(firstE), err)
	nextE, err := q.ListNextMemoryEntries(ctx, gen.ListNextMemoryEntriesParams{UserID: user, BeforeDate: date("2026-01-01"), RowLimit: 10})
	check("ListNextMemoryEntries", len(nextE), err)
	firstT, err := q.ListFirstMemoryThoughts(ctx, gen.ListFirstMemoryThoughtsParams{UserID: user, RowLimit: 10})
	check("ListFirstMemoryThoughts", len(firstT), err)
	nextT, err := q.ListNextMemoryThoughts(ctx, gen.ListNextMemoryThoughtsParams{UserID: user, BeforeCreatedAt: later, BeforeID: 1 << 40, RowLimit: 10})
	check("ListNextMemoryThoughts", len(nextT), err)
	otdE, err := q.ListOnThisDayEntries(ctx, gen.ListOnThisDayEntriesParams{UserID: user, Dates: []pgtype.Date{date("2025-11-18")}})
	check("ListOnThisDayEntries", len(otdE), err)
	span := pgtype.Range[pgtype.Timestamptz]{
		Lower: pgtype.Timestamptz{Time: time.Date(2025, 11, 17, 0, 0, 0, 0, time.UTC), Valid: true}, Upper: pgtype.Timestamptz{Time: time.Date(2025, 11, 20, 0, 0, 0, 0, time.UTC), Valid: true},
		LowerType: pgtype.Inclusive, UpperType: pgtype.Exclusive, Valid: true,
	}
	otdT, err := q.ListOnThisDayThoughts(ctx, gen.ListOnThisDayThoughtsParams{
		Spans: []pgtype.Range[pgtype.Timestamptz]{span}, UserID: user, Before: pgtype.Timestamptz{Time: time.Date(2026, 11, 18, 0, 0, 0, 0, time.UTC), Valid: true}, TimeZone: "UTC", Days: []string{"11-18"},
	})
	check("ListOnThisDayThoughts", len(otdT), err)
	if ids := claim(t, store, time.Date(2025, 11, 18, 12, 5, 0, 0, time.UTC)); !claimed(ids, user) {
		t.Error("ClaimDueReminders skipped a user whose only entry has zero words")
	}
	if _, err := tx.Exec(ctx, "UPDATE daily_entries SET words = 1 WHERE user_id = $1", user); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, "UPDATE thoughts SET words = 1 WHERE user_id = $1", user); err != nil {
		t.Fatal(err)
	}
	if has, err := store.HasJournalEntries(ctx, user); err != nil || !has {
		t.Errorf("HasJournalEntries after one word = %v, %v", has, err)
	}
	if written, err := q.ListWrittenDates(ctx, user); err != nil || len(written) != 1 {
		t.Errorf("ListWrittenDates after one word = %v, %v", written, err)
	}
	if rows, err := q.ListFirstMemoryThoughts(ctx, gen.ListFirstMemoryThoughtsParams{UserID: user, RowLimit: 10}); err != nil || len(rows) != 1 || rows[0].Excerpt != sealExcerpt("") {
		t.Errorf("ListFirstMemoryThoughts after one word = %v, %v", rows, err)
	}
}
