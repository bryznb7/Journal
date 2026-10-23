package postgres

import (
	"context"
	"os"
	"testing"
	"time"

	"daybook/api/internal/postgres/gen"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestSettingsAreTenantScoped(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })

	store := NewStore(tx)
	aliceID := newTestUser(t, tx)
	bobID := newTestUser(t, tx)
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

func newTestUser(t *testing.T, db gen.DBTX) int64 {
	t.Helper()
	ctx := context.Background()
	var id int64
	if err := db.QueryRow(ctx, "INSERT INTO users (created_at) VALUES ($1) RETURNING id", time.Now().UTC()).Scan(&id); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, "INSERT INTO app_settings (user_id) VALUES ($1)", id); err != nil {
		t.Fatal(err)
	}
	return id
}
