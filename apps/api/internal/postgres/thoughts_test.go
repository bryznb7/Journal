package postgres

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"nowment/api/internal/thoughts"
)

func TestThoughtsAreTenantScopedAndOrdered(t *testing.T) {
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

	work, err := store.CreateThoughtType(ctx, alice, seal("Work"))
	if err != nil || work.Name != seal("Work") {
		t.Fatalf("work = %#v, %v", work, err)
	}
	again, err := store.CreateThoughtType(ctx, alice, seal("Work"))
	if err != nil || again.ID == work.ID {
		t.Fatalf("a second type of the same name = %#v, %v", again, err)
	}
	first, err := store.CreateThoughtType(ctx, alice, seal("A first by name"))
	if err != nil {
		t.Fatal(err)
	}
	types, err := store.ListThoughtTypes(ctx, alice)
	if err != nil || len(types) != 3 || types[0] != work || types[1] != again || types[2] != first {
		t.Fatalf("types = %#v, %v", types, err)
	}
	if foreign, err := store.ListThoughtTypes(ctx, bob); err != nil || len(foreign) != 0 {
		t.Fatalf("Bob's types = %#v, %v", foreign, err)
	}

	createdAt := time.Date(2026, 9, 2, 12, 0, 0, 0, time.UTC)
	created, err := store.CreateThought(ctx, alice, withType(thoughtInput(stringPointerPG("Plan"), "Write  the\nplan"), &work.ID), createdAt)
	if err != nil || created.Content != seal("Write  the\nplan") || created.Title == nil || *created.Title != seal("Plan") || created.TypeName != seal("Work") {
		t.Fatalf("created = %#v, %v", created, err)
	}
	var words int
	var excerpt string
	if err := tx.QueryRow(ctx, "SELECT words, excerpt FROM thoughts WHERE id = $1", created.ID).Scan(&words, &excerpt); err != nil || words != 4 || excerpt != sealExcerpt("Write the plan") {
		t.Fatalf("stored words = %d, excerpt = %q, %v", words, opened(excerpt), err)
	}
	if _, err := store.CreateThought(ctx, bob, withType(thoughtInput(nil, "foreign"), &work.ID), createdAt); !errors.Is(err, thoughts.ErrInvalidThoughtType) {
		t.Fatalf("foreign type error = %v", err)
	}
	if got, err := store.GetThought(ctx, bob, created.ID); !errors.Is(err, thoughts.ErrThoughtMissing) || got.ID != 0 {
		t.Fatalf("Bob thought = %#v, %v", got, err)
	}
	if _, err := store.CreateThought(ctx, alice, withType(thoughtInput(nil, "other type"), &again.ID), createdAt); err != nil {
		t.Fatal(err)
	}
	results, err := store.ListThoughts(ctx, alice, &work.ID)
	if err != nil || len(results) != 1 || results[0].ID != created.ID {
		t.Fatalf("thoughts of one type = %#v, %v", results, err)
	}
	if _, err := store.ListThoughts(ctx, bob, &work.ID); !errors.Is(err, thoughts.ErrInvalidThoughtType) {
		t.Fatalf("Bob listing Alice's type: %v", err)
	}
	if all, err := store.ListThoughts(ctx, bob, nil); err != nil || len(all) != 0 {
		t.Fatalf("Bob's thoughts = %#v, %v", all, err)
	}
	updated, err := store.UpdateThought(ctx, alice, created.ID, thoughtInput(nil, "newer"), createdAt.Add(time.Hour))
	if err != nil || updated.CreatedAt != "2026-09-02T12:00:00.000Z" || updated.UpdatedAt != "2026-09-02T13:00:00.000Z" || updated.Title != nil || updated.Content != seal("newer") {
		t.Fatalf("updated = %#v, %v", updated, err)
	}
	if err := tx.QueryRow(ctx, "SELECT words, excerpt FROM thoughts WHERE id = $1", created.ID).Scan(&words, &excerpt); err != nil || words != 1 || excerpt != sealExcerpt("newer") {
		t.Fatalf("updated words = %d, excerpt = %q, %v", words, opened(excerpt), err)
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

func TestThoughtListUsesStableUpdatedOrder(t *testing.T) {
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
		if _, err := store.CreateThought(ctx, userID, thoughtInput(nil, fmt.Sprintf("match %d", index)), stamp); err != nil {
			t.Fatal(err)
		}
	}
	older, err := store.CreateThought(ctx, userID, thoughtInput(nil, "older"), stamp.Add(-time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	results, err := store.ListThoughts(ctx, userID, nil)
	if err != nil || len(results) != 3 || results[0].ID < results[1].ID || results[2].ID != older.ID {
		t.Fatalf("results = %#v, %v", results, err)
	}
}

func TestThoughtStampsFollowEveryChangeOfTheirOwnThought(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	alice, bob := newTestUser(t, tx), newTestUser(t, tx)
	at := time.Date(2026, 9, 2, 12, 0, 0, 0, time.UTC)
	if stamps, err := store.ThoughtStamps(ctx, alice); err != nil || stamps == nil || len(stamps) != 0 {
		t.Fatalf("no thoughts = %#v, %v", stamps, err)
	}
	var ids []int64
	for _, text := range []string{"kept", "changed"} {
		thought, err := store.CreateThought(ctx, alice, thoughtInput(nil, text), at)
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, thought.ID)
	}
	if _, err := store.CreateThought(ctx, bob, thoughtInput(nil, "bob"), at); err != nil {
		t.Fatal(err)
	}
	read := func(step string) map[int64]string {
		t.Helper()
		stamps, err := store.ThoughtStamps(ctx, alice)
		listed, listError := store.ListThoughts(ctx, alice, nil)
		if err != nil || listError != nil || len(stamps) != len(listed) {
			t.Fatalf("%s: stamps = %#v, %v, %v", step, stamps, err, listError)
		}
		for _, thought := range listed {
			if thought.Stamp == "" || stamps[thought.ID] != thought.Stamp {
				t.Fatalf("%s: thought %d has stamp %q, listed as %q", step, thought.ID, thought.Stamp, stamps[thought.ID])
			}
		}
		return stamps
	}
	before := read("created")
	updated, err := store.UpdateThought(ctx, alice, ids[1], thoughtInput(nil, "changed again"), at.Add(time.Millisecond))
	if err != nil {
		t.Fatal(err)
	}
	edited := read("edited")
	if edited[ids[1]] == before[ids[1]] || edited[ids[1]] != updated.Stamp || edited[ids[0]] != before[ids[0]] {
		t.Fatalf("edit moved stamps from %#v to %#v, answer %q", before, edited, updated.Stamp)
	}
	place := seal("place")
	if err := store.SetThoughtPlace(ctx, alice, ids[1], &place); err != nil {
		t.Fatal(err)
	}
	placed := read("placed")
	if placed[ids[1]] == edited[ids[1]] || placed[ids[0]] != before[ids[0]] {
		t.Fatalf("place moved stamps from %#v to %#v", edited, placed)
	}
	if err := store.DeleteThought(ctx, alice, ids[1]); err != nil {
		t.Fatal(err)
	}
	if left := read("deleted"); len(left) != 1 || left[ids[0]] != before[ids[0]] {
		t.Fatalf("after the delete = %#v", left)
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
		value, err := store.CreateThought(ctx, user, thoughtInput(nil, content), at)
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

func TestRenameThoughtTypeMissingOrForeign(t *testing.T) {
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

	work, err := store.CreateThoughtType(ctx, alice, seal("Work"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.CreateThoughtType(ctx, alice, seal("Home")); err != nil {
		t.Fatal(err)
	}
	if _, err := store.RenameThoughtType(ctx, alice, 999999, seal("x")); !errors.Is(err, thoughts.ErrThoughtTypeMissing) {
		t.Fatalf("missing rename error = %v", err)
	}
	if _, err := store.RenameThoughtType(ctx, bob, work.ID, seal("x")); !errors.Is(err, thoughts.ErrThoughtTypeMissing) {
		t.Fatalf("foreign rename error = %v", err)
	}
	renamed, err := store.RenameThoughtType(ctx, alice, work.ID, seal("Home"))
	if err != nil || renamed != (thoughts.ThoughtType{ID: work.ID, Name: seal("Home")}) {
		t.Fatalf("rename to another type's name = %#v, %v", renamed, err)
	}
}
