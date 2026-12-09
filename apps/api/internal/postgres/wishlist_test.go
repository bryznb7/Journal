package postgres

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"daybook/api/internal/wishlist"
)

func TestWishlistIsTenantScopedOrderedAndStateful(t *testing.T) {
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
	now := time.Date(2026, 9, 2, 10, 11, 12, 345000000, time.UTC)
	later, err := store.CreateWishlistItem(ctx, alice, wishlist.Input{
		Title: seal("Later"), Notes: "", Category: seal("Uncategorized"), StartsOn: "2026-09-03", EndsOn: "2026-09-05",
	}, now, "2026-09-02")
	if err != nil {
		t.Fatal(err)
	}
	first, err := store.CreateWishlistItem(ctx, alice, wishlist.Input{
		Title: seal("First"), Notes: seal("note"), Category: seal("Work"), Progress: 35, StartsOn: "2026-09-01", EndsOn: "2026-09-30",
	}, now, "2026-09-02")
	if err != nil {
		t.Fatal(err)
	}
	if first.CreatedAt != "2026-09-02T10:11:12.345Z" || first.State != "active" || later.State != "upcoming" || first.Title != seal("First") || first.Notes != seal("note") || first.Category != seal("Work") || later.Notes != "" {
		t.Fatalf("first=%#v later=%#v", first, later)
	}
	items, err := store.ListWishlistItems(ctx, alice, "2026-09-02")
	if err != nil || len(items) != 2 || items[0].ID != first.ID || items[1].ID != later.ID {
		t.Fatalf("items = %#v, %v", items, err)
	}
	if _, err := store.GetWishlistItem(ctx, bob, first.ID, "2026-09-02"); !errors.Is(err, wishlist.ErrMissing) {
		t.Fatalf("foreign get error = %v", err)
	}
	if _, err := store.UpdateWishlistItem(ctx, bob, first.ID, wishlist.Input{
		Title: seal("No"), Category: seal("Uncategorized"), StartsOn: "2026-09-01", EndsOn: "2026-09-01",
	}, now.Add(time.Hour), "2026-09-02"); !errors.Is(err, wishlist.ErrMissing) {
		t.Fatalf("foreign update error = %v", err)
	}
	if err := store.DeleteWishlistItem(ctx, bob, first.ID); !errors.Is(err, wishlist.ErrMissing) {
		t.Fatalf("foreign delete error = %v", err)
	}
}

func TestConcurrentWishlistUpdateDeleteStaysTenantScoped(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	store := NewStore(pool)
	alice := newTestUser(t, pool)
	bob := newTestUser(t, pool)
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM users WHERE id = ANY($1)", []int64{alice, bob})
	})
	input := wishlist.Input{Title: seal("Keep"), Category: seal("Uncategorized"), StartsOn: "2026-09-01", EndsOn: "2026-09-30"}
	item, err := store.CreateWishlistItem(ctx, alice, input, time.Now().UTC(), "2026-09-02")
	if err != nil {
		t.Fatal(err)
	}
	bobItem, err := store.CreateWishlistItem(ctx, bob, input, time.Now().UTC(), "2026-09-02")
	if err != nil {
		t.Fatal(err)
	}

	var wait sync.WaitGroup
	errs := make(chan error, 2)
	wait.Add(2)
	go func() {
		defer wait.Done()
		_, updateErr := store.UpdateWishlistItem(ctx, alice, item.ID, input, time.Now().UTC(), "2026-09-02")
		errs <- updateErr
	}()
	go func() {
		defer wait.Done()
		errs <- store.DeleteWishlistItem(ctx, alice, item.ID)
	}()
	wait.Wait()
	close(errs)
	for err := range errs {
		if err != nil && !errors.Is(err, wishlist.ErrMissing) {
			t.Fatal(err)
		}
	}
	if _, err := store.GetWishlistItem(ctx, alice, item.ID, "2026-09-02"); !errors.Is(err, wishlist.ErrMissing) {
		t.Fatalf("Alice item remains: %v", err)
	}
	if _, err := store.GetWishlistItem(ctx, bob, bobItem.ID, "2026-09-02"); err != nil {
		t.Fatalf("Bob item changed: %v", err)
	}
}

func TestWishlistUpdatesPreserveCreationAndCanonicalizeTerminalTimes(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	userID := newTestUser(t, tx)
	now := time.Date(2026, 9, 2, 10, 0, 0, 0, time.UTC)
	created, err := store.CreateWishlistItem(ctx, userID, wishlist.Input{
		Title: seal("Ship"), Category: seal("Work"), StartsOn: "2026-09-01", EndsOn: "2026-09-30",
	}, now, "2026-09-02")
	if err != nil {
		t.Fatal(err)
	}
	completedAt := "2026-09-03T09:30:00.000Z"
	updated, err := store.UpdateWishlistItem(ctx, userID, created.ID, wishlist.Input{
		Title: seal("Ship"), Category: seal("Work"), Progress: 100, StartsOn: "2026-09-01", EndsOn: "2026-09-30", CompletedAt: &completedAt,
	}, now.Add(24*time.Hour), "2026-09-03")
	if err != nil {
		t.Fatal(err)
	}
	if updated.CreatedAt != created.CreatedAt || updated.UpdatedAt != "2026-09-03T10:00:00.000Z" || updated.CompletedAt == nil || *updated.CompletedAt != completedAt || updated.State != "complete" {
		t.Fatalf("updated = %#v", updated)
	}
}

func TestWishlistCreateAndUpdateStateMatchesListForCompatibilityZoneToday(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	userID := newTestUser(t, tx)
	now := time.Date(2026, 11, 13, 17, 0, 0, 0, time.UTC)
	const today = "2026-11-14"
	created, err := store.CreateWishlistItem(ctx, userID, wishlist.Input{
		Title: seal("x"), Category: seal("Uncategorized"), StartsOn: "2026-11-14", EndsOn: "2026-11-20",
	}, now, today)
	if err != nil {
		t.Fatal(err)
	}
	items, err := store.ListWishlistItems(ctx, userID, today)
	if err != nil || len(items) != 1 {
		t.Fatalf("items = %#v, %v", items, err)
	}
	if created.State != "active" || created.State != items[0].State {
		t.Fatalf("created state = %q, listed state = %q, want both active", created.State, items[0].State)
	}
	updated, err := store.UpdateWishlistItem(ctx, userID, created.ID, wishlist.Input{
		Title: seal("x"), Category: seal("Uncategorized"), StartsOn: "2026-11-10", EndsOn: "2026-11-13",
	}, now, today)
	if err != nil {
		t.Fatal(err)
	}
	items, err = store.ListWishlistItems(ctx, userID, today)
	if err != nil || len(items) != 1 {
		t.Fatalf("items = %#v, %v", items, err)
	}
	if updated.State != "overdue" || updated.State != items[0].State {
		t.Fatalf("updated state = %q, listed state = %q, want both overdue", updated.State, items[0].State)
	}
}
