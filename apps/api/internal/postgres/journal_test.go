package postgres

import (
	"context"
	"fmt"
	"sync"
	"testing"
	"time"
)

func TestJournalEntriesAreTenantScopedAndDerived(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	alice, err := store.ResolveUser(ctx, testClerkID(t), time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	bob, err := store.ResolveUser(ctx, testClerkID(t), time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}

	created := time.Date(2026, 9, 1, 10, 0, 0, 0, time.UTC)
	first, err := store.SaveDailyEntry(ctx, alice, "2026-09-01", "Alice first", created)
	if err != nil {
		t.Fatal(err)
	}
	updated, err := store.SaveDailyEntry(ctx, alice, "2026-09-01", "Alice edited", created.Add(time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if first.CreatedAt == nil || updated.CreatedAt == nil || *first.CreatedAt != *updated.CreatedAt || updated.UpdatedAt == nil || *updated.UpdatedAt != "2026-09-01T11:00:00.000Z" {
		t.Fatalf("timestamps first=%#v updated=%#v", first, updated)
	}
	if got, err := store.GetDailyEntry(ctx, bob, "2026-09-01"); err != nil || got.Content != "" || got.CreatedAt != nil {
		t.Fatalf("Bob entry = %#v, %v", got, err)
	}

	for day, content := range map[int]string{
		2: "Second", 3: "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff",
		10: "Future",
	} {
		date := fmt.Sprintf("2026-09-%02d", day)
		if _, err := store.SaveDailyEntry(ctx, alice, date, content, created.AddDate(0, 0, day)); err != nil {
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
	clerkID := testClerkID(t)
	userID, err := NewStore(pool).ResolveUser(ctx, clerkID, time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(ctx, "DELETE FROM users WHERE id = $1", userID) })

	const workers = 8
	var wait sync.WaitGroup
	errors := make(chan error, workers)
	for worker := range workers {
		wait.Add(1)
		go func() {
			defer wait.Done()
			_, saveErr := NewStore(pool).SaveDailyEntry(ctx, userID, "2026-09-01", fmt.Sprintf("worker %d", worker), time.Now().UTC())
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
}
