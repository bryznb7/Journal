package postgres

import (
	"errors"
	"testing"
	"time"

	"daybook/api/internal/thoughts"
)

func TestDayPlaceIsStoredCountedAndScoped(t *testing.T) {
	ctx, tx, store := journalTx(t)
	alice, bob := newTestUser(t, tx), newTestUser(t, tx)
	home, cafe := seal(`{"label":"Home"}`), seal(`{"label":"Cafe"}`)
	stamp := time.Date(2026, 9, 2, 9, 0, 0, 0, time.UTC)
	check := func(step string) {
		t.Helper()
		for _, user := range []int64{alice, bob} {
			if counter, sum := storageCounter(t, tx, user); counter != sum {
				t.Fatalf("after %s: storage_bytes = %d, UserStorageBytes = %d", step, counter, sum)
			}
		}
	}

	if err := store.SetDayPlace(ctx, alice, "2026-09-01", &home, stamp); err != nil {
		t.Fatal(err)
	}
	check("a place on an empty day")
	entry, err := store.GetDailyEntry(ctx, alice, "2026-09-01")
	if err != nil || entry.Place == nil || *entry.Place != home || entry.Content != "" {
		t.Fatalf("empty day with a place = %+v, %v", entry, err)
	}
	if written, err := store.HasJournalEntries(ctx, alice); err != nil || written {
		t.Fatalf("a place alone is not writing: %v, %v", written, err)
	}
	saved, err := store.SaveDailyEntry(ctx, alice, "2026-09-01", sealed("Rain all day"), nil, false, stamp.Add(time.Hour))
	if err != nil || saved.Place == nil || *saved.Place != home {
		t.Fatalf("saving text keeps the place: %+v, %v", saved, err)
	}
	check("text after the place")
	if err := store.SetDayPlace(ctx, alice, "2026-09-01", &cafe, stamp.Add(2*time.Hour)); err != nil {
		t.Fatal(err)
	}
	entry, _ = store.GetDailyEntry(ctx, alice, "2026-09-01")
	if *entry.Place != cafe || entry.Content != seal("Rain all day") || entry.UpdatedAt == nil || *entry.UpdatedAt != *saved.UpdatedAt {
		t.Fatalf("changing the place keeps the text and its time: %+v", entry)
	}
	check("a changed place")
	if other, _ := store.GetDailyEntry(ctx, bob, "2026-09-01"); other.Place != nil {
		t.Fatalf("another account's day has a place: %+v", other)
	}
	if err := store.SetDayPlace(ctx, bob, "2026-09-01", nil, stamp); err != nil {
		t.Fatal(err)
	}
	if entry, _ = store.GetDailyEntry(ctx, alice, "2026-09-01"); entry.Place == nil {
		t.Fatal("clearing another account's place cleared this one")
	}
	if err := store.SetDayPlace(ctx, alice, "2026-09-01", nil, stamp); err != nil {
		t.Fatal(err)
	}
	if entry, _ = store.GetDailyEntry(ctx, alice, "2026-09-01"); entry.Place != nil || entry.Content != seal("Rain all day") {
		t.Fatalf("cleared = %+v", entry)
	}
	check("a cleared place")
	if err := store.SetDayPlace(ctx, alice, "2026-02-30", nil, stamp); err == nil {
		t.Fatal("an invalid date was accepted")
	}
}

func TestThoughtPlaceIsStoredAndScoped(t *testing.T) {
	ctx, tx, store := journalTx(t)
	alice, bob := newTestUser(t, tx), newTestUser(t, tx)
	stamp := time.Date(2026, 9, 2, 9, 0, 0, 0, time.UTC)
	created, err := store.CreateThought(ctx, alice, thoughtInput(nil, "Idea"), stamp)
	if err != nil || created.Place != nil {
		t.Fatalf("created = %+v, %v", created, err)
	}
	library := seal(`{"label":"Library"}`)
	if err := store.SetThoughtPlace(ctx, bob, created.ID, &library); !errors.Is(err, thoughts.ErrThoughtMissing) {
		t.Fatalf("another account's thought: %v", err)
	}
	if err := store.SetThoughtPlace(ctx, alice, created.ID, &library); err != nil {
		t.Fatal(err)
	}
	read, err := store.GetThought(ctx, alice, created.ID)
	if err != nil || read.Place == nil || *read.Place != library || read.UpdatedAt != created.UpdatedAt {
		t.Fatalf("read = %+v, %v", read, err)
	}
	if counter, sum := storageCounter(t, tx, alice); counter != sum {
		t.Fatalf("storage_bytes = %d, UserStorageBytes = %d", counter, sum)
	}
	updated, err := store.UpdateThought(ctx, alice, created.ID, thoughtInput(nil, "Idea, revised"), stamp.Add(time.Hour))
	if err != nil || updated.Place == nil || *updated.Place != library {
		t.Fatalf("an edit keeps the place: %+v, %v", updated, err)
	}
	if err := store.SetThoughtPlace(ctx, alice, created.ID+1000, nil); !errors.Is(err, thoughts.ErrThoughtMissing) {
		t.Fatalf("missing thought: %v", err)
	}
	if err := store.SetThoughtPlace(ctx, alice, created.ID, nil); err != nil {
		t.Fatal(err)
	}
	if read, _ = store.GetThought(ctx, alice, created.ID); read.Place != nil {
		t.Fatalf("cleared = %+v", read)
	}
}
