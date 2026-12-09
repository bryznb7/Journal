package postgres

import (
	"context"
	"slices"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

func dueReminderUser(t *testing.T, ctx context.Context, pool *pgxpool.Pool, label string) int64 {
	t.Helper()
	user := newTestUser(t, pool)
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id = $1", user) })
	if _, err := pool.Exec(ctx, "UPDATE app_settings SET reminder_time = '08:00', reminder_time_zone = 'UTC' WHERE user_id = $1", user); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, "INSERT INTO push_subscriptions (endpoint, user_id) VALUES ('https://push.example.test/' || $2::text || '-' || $1::bigint::text, $1::bigint)", user, label); err != nil {
		t.Fatal(err)
	}
	return user
}

func claimWithin(ctx context.Context, store *Store, now time.Time) ([]int64, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	return store.ClaimDueReminders(ctx, now, 5*time.Minute)
}

func TestClaimSkipsAnAccountBeingDeleted(t *testing.T) {
	ctx := context.Background()
	pool := testPool(t)
	store := NewStore(pool)
	now := time.Date(2026, 12, 8, 8, 1, 2, 0, time.UTC)
	leaving := dueReminderUser(t, ctx, pool, "claim-delete")
	staying := dueReminderUser(t, ctx, pool, "claim-delete")
	deletion, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = deletion.Rollback(context.Background()) }()
	if _, err := deletion.Exec(ctx, "DELETE FROM users WHERE id = $1", leaving); err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	ids, err := claimWithin(ctx, store, now)
	if err != nil {
		t.Fatalf("an account deletion in progress failed the tick's claim: %v", err)
	}
	if waited := time.Since(start); waited > time.Second {
		t.Errorf("claim waited %s for an account deletion", waited)
	}
	if !slices.Contains(ids, staying) || slices.Contains(ids, leaving) {
		t.Errorf("claimed %v, want %d and not %d", ids, staying, leaving)
	}
	if err := deletion.Commit(ctx); err != nil {
		t.Fatal(err)
	}
}

func TestClaimSkipsAnAccountInTheMiddleOfAWrite(t *testing.T) {
	ctx := context.Background()
	pool := testPool(t)
	store := NewStore(pool)
	now := time.Date(2026, 12, 8, 8, 1, 2, 0, time.UTC)
	busy := dueReminderUser(t, ctx, pool, "claim-busy")
	idle := dueReminderUser(t, ctx, pool, "claim-busy")
	writer, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = writer.Rollback(context.Background()) }()
	if _, err := writer.Exec(ctx, "SELECT 1 FROM users WHERE id = $1 FOR UPDATE", busy); err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	ids, err := claimWithin(ctx, store, now)
	if err != nil {
		t.Fatal(err)
	}
	if waited := time.Since(start); waited > time.Second {
		t.Errorf("claim waited %s for another account's write", waited)
	}
	if !slices.Contains(ids, idle) || slices.Contains(ids, busy) {
		t.Errorf("claimed %v, want %d and not %d", ids, idle, busy)
	}
	if err := writer.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	ids, err = claimWithin(ctx, store, now.Add(time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(ids, busy) {
		t.Errorf("the next tick claimed %v, want the account skipped before (%d)", ids, busy)
	}
}

func TestAnotherAccountsLongWriteNeverMakesThisAccountBusy(t *testing.T) {
	ctx := context.Background()
	pool := testPool(t)
	store := NewStore(pool)
	now := time.Date(2026, 12, 9, 8, 1, 2, 0, time.UTC)
	bystander := dueReminderUser(t, ctx, pool, "claim-bystander")
	long := dueReminderUser(t, ctx, pool, "claim-bystander")
	writer, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = writer.Rollback(context.Background()) }()
	if _, err := writer.Exec(ctx, "SELECT 1 FROM users WHERE id = $1 FOR UPDATE", long); err != nil {
		t.Fatal(err)
	}
	claimed := make(chan error, 1)
	go func() {
		_, err := claimWithin(ctx, store, now)
		claimed <- err
	}()
	time.Sleep(300 * time.Millisecond)
	if _, err := store.SaveDailyEntry(ctx, bystander, "2026-12-09", sealed("typing"), nil, false, now); err != nil {
		t.Errorf("another account's long write made this account's save fail: %v", err)
	}
	if err := <-claimed; err != nil {
		t.Fatal(err)
	}
}
