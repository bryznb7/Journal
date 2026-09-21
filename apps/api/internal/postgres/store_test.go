package postgres

import (
	"context"
	"fmt"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

func TestResolveUserIsIdempotentAndCreatesDefaults(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })

	store := NewStore(tx)
	clerkID := testClerkID(t)
	firstID, err := store.ResolveUser(ctx, clerkID, time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	secondID, err := store.ResolveUser(ctx, clerkID, time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	if firstID != secondID {
		t.Fatalf("resolved IDs differ: %d and %d", firstID, secondID)
	}

	settings, err := store.GetSettings(ctx, firstID)
	if err != nil {
		t.Fatal(err)
	}
	if want := (Settings{AppearanceMode: "system", AccentColor: "green"}); settings != want {
		t.Fatalf("settings = %#v, want %#v", settings, want)
	}
}

func TestConcurrentResolveUserCreatesOneAccount(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	clerkID := testClerkID(t)
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM users WHERE clerk_user_id = $1", clerkID)
	})

	const workers = 8
	ids := make(chan int64, workers)
	errs := make(chan error, workers)
	var wg sync.WaitGroup
	for range workers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			id, err := NewStore(pool).ResolveUser(ctx, clerkID, time.Now().UTC())
			if err != nil {
				errs <- err
				return
			}
			ids <- id
		}()
	}
	wg.Wait()
	close(ids)
	close(errs)
	for err := range errs {
		t.Fatal(err)
	}

	var resolvedID int64
	for id := range ids {
		if resolvedID == 0 {
			resolvedID = id
		} else if id != resolvedID {
			t.Fatalf("resolved ID = %d, want %d", id, resolvedID)
		}
	}
	if resolvedID == 0 {
		t.Fatal("no user ID resolved")
	}

	var users, settings int64
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM users WHERE clerk_user_id = $1", clerkID).Scan(&users); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM app_settings WHERE user_id = $1", resolvedID).Scan(&settings); err != nil {
		t.Fatal(err)
	}
	if users != 1 || settings != 1 {
		t.Fatalf("users = %d, settings = %d; want one of each", users, settings)
	}
}

func TestSettingsAreTenantScoped(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })

	store := NewStore(tx)
	aliceID, err := store.ResolveUser(ctx, testClerkID(t), time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	bobID, err := store.ResolveUser(ctx, testClerkID(t), time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	birthDate := "2000-01-02"
	updated, err := store.UpdateSettings(ctx, aliceID, SettingsUpdate{
		AppearanceMode: "dark",
		AccentColor:    "plum",
		BirthDate:      &birthDate,
		SetBirthDate:   true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if updated.BirthDate == nil || *updated.BirthDate != birthDate {
		t.Fatalf("updated birth date = %#v, want %q", updated.BirthDate, birthDate)
	}
	preserved, err := store.UpdateSettings(ctx, aliceID, SettingsUpdate{
		AppearanceMode: "light",
		AccentColor:    "blue",
	})
	if err != nil {
		t.Fatal(err)
	}
	if preserved.BirthDate == nil || *preserved.BirthDate != birthDate {
		t.Fatalf("preserved birth date = %#v, want %q", preserved.BirthDate, birthDate)
	}

	bob, err := store.GetSettings(ctx, bobID)
	if err != nil {
		t.Fatal(err)
	}
	if want := (Settings{AppearanceMode: "system", AccentColor: "green"}); bob != want {
		t.Fatalf("Bob's settings = %#v, want %#v", bob, want)
	}
}

func testPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	url := os.Getenv("DAYBOOK_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("DAYBOOK_TEST_DATABASE_URL is not set")
	}

	pool, err := pgxpool.New(context.Background(), url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	return pool
}

func testClerkID(t *testing.T) string {
	t.Helper()
	return fmt.Sprintf("test-%s-%d", t.Name(), time.Now().UnixNano())
}
