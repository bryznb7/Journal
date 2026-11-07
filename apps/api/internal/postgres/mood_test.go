package postgres

import (
	"encoding/json"
	"errors"
	"reflect"
	"testing"
	"time"

	"daybook/api/internal/daily"
	"github.com/jackc/pgx/v5/pgconn"
)

func TestMoodCheckinsCheckAndCascade(t *testing.T) {
	ctx, tx, _ := journalTx(t)
	alice := newTestUser(t, tx)
	bob := newTestUser(t, tx)
	const insert = "INSERT INTO mood_checkins (user_id, date, mood) VALUES ($1, '2026-11-08', $2)"

	for _, mood := range []int{0, 6} {
		savepoint, err := tx.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		_, err = savepoint.Exec(ctx, insert, alice, mood)
		var pgErr *pgconn.PgError
		if !errors.As(err, &pgErr) || pgErr.Code != "23514" {
			t.Fatalf("mood %d: want check violation 23514, got %v", mood, err)
		}
		if err := savepoint.Rollback(ctx); err != nil {
			t.Fatal(err)
		}
	}

	for _, userID := range []int64{alice, bob} {
		if _, err := tx.Exec(ctx, insert, userID, 3); err != nil {
			t.Fatalf("user %d: %v", userID, err)
		}
	}

	if _, err := tx.Exec(ctx, "DELETE FROM users WHERE id = $1", alice); err != nil {
		t.Fatal(err)
	}
	for userID, want := range map[int64]int{alice: 0, bob: 1} {
		var got int
		if err := tx.QueryRow(ctx, "SELECT count(*) FROM mood_checkins WHERE user_id = $1", userID).Scan(&got); err != nil {
			t.Fatal(err)
		}
		if got != want {
			t.Fatalf("user %d: mood_checkins = %d, want %d", userID, got, want)
		}
	}
}

func TestMoodsAreTenantScoped(t *testing.T) {
	ctx, tx, store := journalTx(t)
	alice := newTestUser(t, tx)
	bob := newTestUser(t, tx)
	set := func(userID int64, date string, mood int) {
		t.Helper()
		if _, err := store.SetMood(ctx, userID, date, mood); err != nil {
			t.Fatal(err)
		}
	}
	list := func(userID int64, from, to string) []daily.Mood {
		t.Helper()
		moods, err := store.ListMoods(ctx, userID, from, to)
		if err != nil {
			t.Fatal(err)
		}
		return moods
	}
	set(alice, "2026-11-08", 2)
	set(bob, "2026-11-08", 4)
	set(bob, "2026-11-01", 3)
	set(bob, "2026-12-01", 5)

	if got, want := list(bob, "2026-11-01", "2026-11-30"), []daily.Mood{{Date: "2026-11-01", Mood: 3}, {Date: "2026-11-08", Mood: 4}}; !reflect.DeepEqual(got, want) {
		t.Fatalf("bob november = %v, want %v", got, want)
	}
	empty := list(bob, "2026-10-01", "2026-10-31")
	if body, err := json.Marshal(empty); empty == nil || len(empty) != 0 || err != nil || string(body) != "[]" {
		t.Fatalf("bob october = %#v marshals to %s (%v), want []", empty, body, err)
	}

	if err := store.DeleteMood(ctx, bob, "2026-11-08"); err != nil {
		t.Fatal(err)
	}
	if got, want := list(alice, "2026-11-01", "2026-11-30"), []daily.Mood{{Date: "2026-11-08", Mood: 2}}; !reflect.DeepEqual(got, want) {
		t.Fatalf("alice november = %v, want %v", got, want)
	}
	if err := store.DeleteMood(ctx, bob, "2026-11-08"); err != nil {
		t.Fatalf("deleting a missing mood: %v", err)
	}

	if _, err := store.SetMood(ctx, bob, "2026-11-08", 0); !errors.Is(err, daily.ErrInvalidMood) {
		t.Fatalf("mood 0: got %v, want ErrInvalidMood", err)
	}
	if _, err := store.SetMood(ctx, bob, "2026-02-30", 3); !errors.Is(err, daily.ErrInvalidDate) {
		t.Fatalf("date 2026-02-30: got %v, want ErrInvalidDate", err)
	}
}

func TestMoodIsIndependentOfEntries(t *testing.T) {
	ctx, tx, store := journalTx(t)
	alice := newTestUser(t, tx)

	if _, err := store.SetMood(ctx, alice, "2026-11-08", 2); err != nil {
		t.Fatal(err)
	}
	mood, err := store.SetMood(ctx, alice, "2026-11-08", 5)
	if err != nil || mood != (daily.Mood{Date: "2026-11-08", Mood: 5}) {
		t.Fatalf("second set = %v, %v", mood, err)
	}
	var rows, stored int
	if err := tx.QueryRow(ctx, "SELECT count(*), max(mood) FROM mood_checkins WHERE user_id = $1", alice).Scan(&rows, &stored); err != nil || rows != 1 || stored != 5 {
		t.Fatalf("raw rows = %d holding %d (%v), want 1 holding 5", rows, stored, err)
	}

	var entries int
	if err := tx.QueryRow(ctx, "SELECT count(*) FROM daily_entries WHERE user_id = $1", alice).Scan(&entries); err != nil || entries != 0 {
		t.Fatalf("daily_entries = %d (%v), want 0", entries, err)
	}
	if has, err := store.HasJournalEntries(ctx, alice); err != nil || has {
		t.Fatalf("HasJournalEntries = %v (%v), want false", has, err)
	}
	if streak, err := store.GetStreak(ctx, alice, "2026-11-08"); err != nil || streak.Count != 0 {
		t.Fatalf("streak = %+v (%v), want count 0", streak, err)
	}

	t0 := time.Date(2026, 11, 8, 9, 0, 0, 0, time.UTC)
	if _, err := store.SaveDailyEntry(ctx, alice, "2026-11-08", "text", nil, false, t0); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveDailyEntry(ctx, alice, "2026-11-08", "", nil, false, t0.Add(time.Minute)); err != nil {
		t.Fatal(err)
	}
	moods, err := store.ListMoods(ctx, alice, "2026-11-08", "2026-11-08")
	if err != nil || !reflect.DeepEqual(moods, []daily.Mood{{Date: "2026-11-08", Mood: 5}}) {
		t.Fatalf("moods after entry save and clear = %v (%v)", moods, err)
	}
}
