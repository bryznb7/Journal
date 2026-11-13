package postgres

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"

	"daybook/api/internal/thoughts"
)

func TestThoughtsAreTenantScopedOrderedAndLiteral(t *testing.T) {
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

	work, err := store.CreateThoughtType(ctx, alice, "Work")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.CreateThoughtType(ctx, alice, "work"); !errors.Is(err, thoughts.ErrDuplicateType) {
		t.Fatalf("duplicate error = %v", err)
	}
	upper, err := store.CreateThoughtType(ctx, alice, "É")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.CreateThoughtType(ctx, alice, "é"); err != nil {
		t.Fatal(err)
	}
	types, err := store.ListThoughtTypes(ctx, alice)
	if err != nil || len(types) != 3 || types[0].ID != work.ID || types[1].ID != upper.ID {
		t.Fatalf("types = %#v, %v", types, err)
	}

	createdAt := time.Date(2026, 9, 2, 12, 0, 0, 0, time.UTC)
	created, err := store.CreateThought(ctx, alice, thoughts.Input{TypeID: &work.ID, Content: `Literal %_\ search.`}, createdAt)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.CreateThought(ctx, bob, thoughts.Input{TypeID: &work.ID, Content: "foreign"}, createdAt); !errors.Is(err, thoughts.ErrInvalidThoughtType) {
		t.Fatalf("foreign type error = %v", err)
	}
	if got, err := store.GetThought(ctx, bob, created.ID); !errors.Is(err, thoughts.ErrThoughtMissing) || got.ID != 0 {
		t.Fatalf("Bob thought = %#v, %v", got, err)
	}
	results, err := store.SearchThoughts(ctx, alice, `%_\`, &work.ID)
	if err != nil || len(results) != 1 || results[0].ID != created.ID {
		t.Fatalf("literal results = %#v, %v", results, err)
	}
	updated, err := store.UpdateThought(ctx, alice, created.ID, thoughts.Input{Content: "newer"}, createdAt.Add(time.Hour))
	if err != nil || updated.CreatedAt != "2026-09-02T12:00:00.000Z" || updated.UpdatedAt != "2026-09-02T13:00:00.000Z" {
		t.Fatalf("updated = %#v, %v", updated, err)
	}
	if err := store.DeleteThoughtType(ctx, alice, work.ID); err != nil {
		t.Fatal(err)
	}
	uncategorized, err := store.GetThought(ctx, alice, created.ID)
	if err != nil || uncategorized.TypeID != nil || uncategorized.TypeName != "Uncategorized" {
		t.Fatalf("uncategorized = %#v, %v", uncategorized, err)
	}
	if err := store.DeleteThought(ctx, bob, created.ID); !errors.Is(err, thoughts.ErrThoughtMissing) {
		t.Fatalf("foreign delete error = %v", err)
	}
}

func TestConcurrentThoughtTypeCreationKeepsOneASCIIKey(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	userID := newTestUser(t, pool)
	t.Cleanup(func() { _, _ = pool.Exec(ctx, "DELETE FROM users WHERE id = $1", userID) })

	names := []string{"Work", "work"}
	var wait sync.WaitGroup
	errs := make(chan error, len(names))
	for _, name := range names {
		wait.Add(1)
		go func() {
			defer wait.Done()
			_, createErr := NewStore(pool).CreateThoughtType(ctx, userID, name)
			errs <- createErr
		}()
	}
	wait.Wait()
	close(errs)
	var succeeded, duplicated int
	for err := range errs {
		switch {
		case err == nil:
			succeeded++
		case errors.Is(err, thoughts.ErrDuplicateType):
			duplicated++
		default:
			t.Fatal(err)
		}
	}
	if succeeded != 1 || duplicated != 1 {
		t.Fatalf("succeeded=%d duplicated=%d", succeeded, duplicated)
	}
	var count int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM thought_types WHERE user_id = $1", userID).Scan(&count); err != nil || count != 1 {
		t.Fatalf("count = %d, %v", count, err)
	}
}

func TestThoughtSearchUsesStableUpdatedOrder(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	userID := newTestUser(t, tx)
	stamp := time.Date(2026, 9, 2, 12, 0, 0, 0, time.UTC)
	for index := range 2 {
		if _, err := store.CreateThought(ctx, userID, thoughts.Input{Content: fmt.Sprintf("match %d", index)}, stamp); err != nil {
			t.Fatal(err)
		}
	}
	results, err := store.SearchThoughts(ctx, userID, "MATCH", nil)
	if err != nil || len(results) != 2 || results[0].ID < results[1].ID {
		t.Fatalf("results = %#v, %v", results, err)
	}
}

func TestThoughtsCreatedBetweenAreHalfOpenOrderedAndTenantScoped(t *testing.T) {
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

	from := time.Date(2026, 9, 2, 0, 0, 0, 0, time.UTC)
	to := from.Add(24 * time.Hour)
	create := func(user int64, content string, at time.Time) thoughts.Thought {
		t.Helper()
		value, err := store.CreateThought(ctx, user, thoughts.Input{Content: content}, at)
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
	if empty, err := store.ListThoughtsCreatedBetween(ctx, alice, from, to); err != nil || empty == nil || len(empty) != 0 {
		t.Fatalf("empty = %#v, %v", empty, err)
	}
	create(alice, "before", from.Add(-time.Millisecond))
	atFrom := create(alice, "at from", from)
	hourB := create(alice, "hour b", from.Add(time.Hour))
	hourA := create(alice, "hour a", from.Add(time.Hour))
	create(alice, "at to", to)
	create(bob, "bob", from.Add(time.Hour))

	got, err := store.ListThoughtsCreatedBetween(ctx, alice, from, to)
	if err != nil || len(got) != 3 || got[0].ID != atFrom.ID || got[1].ID != hourB.ID || got[2].ID != hourA.ID {
		t.Fatalf("thoughts = %#v, %v", got, err)
	}
	if got[0].TypeName != "Uncategorized" {
		t.Fatalf("type name = %q", got[0].TypeName)
	}
}

func TestRenameThoughtTypeMissingOrForeignIsNotDuplicate(t *testing.T) {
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

	work, err := store.CreateThoughtType(ctx, alice, "Work")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.CreateThoughtType(ctx, alice, "Home"); err != nil {
		t.Fatal(err)
	}
	if _, err := store.RenameThoughtType(ctx, alice, 999999, "x"); !errors.Is(err, thoughts.ErrThoughtTypeMissing) {
		t.Fatalf("missing rename error = %v", err)
	}
	if _, err := store.RenameThoughtType(ctx, bob, work.ID, "x"); !errors.Is(err, thoughts.ErrThoughtTypeMissing) {
		t.Fatalf("foreign rename error = %v", err)
	}
	if _, err := store.RenameThoughtType(ctx, alice, work.ID, "home"); !errors.Is(err, thoughts.ErrDuplicateType) {
		t.Fatalf("duplicate rename error = %v", err)
	}
}
