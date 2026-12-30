package postgres

import (
	"bytes"
	"context"
	"encoding/base64"
	"os"
	"testing"
	"time"

	"daybook/api/internal/daily"
	"daybook/api/internal/envelope"
	"daybook/api/internal/postgres/gen"
	"daybook/api/internal/thoughts"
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
	url := os.Getenv("NOWMENT_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("NOWMENT_TEST_DATABASE_URL is not set")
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

const envelopeHeader = 28

func sealWith(mark byte, text string) string {
	return envelope.Prefix + base64.RawURLEncoding.EncodeToString(append(bytes.Repeat([]byte{mark}, envelopeHeader), text...))
}

func seal(text string) string { return sealWith('c', text) }

func sealExcerpt(text string) string { return sealWith('x', text) }

func opened(value string) string {
	if len(value) < len(envelope.Prefix) || value[:len(envelope.Prefix)] != envelope.Prefix {
		return "plain:" + value
	}
	raw, err := base64.RawURLEncoding.DecodeString(value[len(envelope.Prefix):])
	if err != nil || len(raw) < envelopeHeader {
		return "broken:" + value
	}
	return string(raw[envelopeHeader:])
}

func wordCount(text string) int {
	words, _ := daily.Preview(text)
	return words
}

func sealed(text string) daily.Sealed {
	words, excerpt := daily.Preview(text)
	return daily.Sealed{Content: seal(text), Excerpt: sealExcerpt(excerpt), Words: words}
}

func thoughtInput(title *string, text string) thoughts.Input {
	_, excerpt := daily.Preview(text)
	input := thoughts.Input{Content: seal(text), Excerpt: sealExcerpt(excerpt), Words: wordCount(text)}
	if title != nil {
		sealedTitle := seal(*title)
		input.Title = &sealedTitle
		input.Words = wordCount(*title + " " + text)
	}
	return input
}

func withType(input thoughts.Input, typeID *int64) thoughts.Input {
	input.TypeID = typeID
	return input
}

func withTitle(input thoughts.Input, title *string) thoughts.Input {
	input.Title = title
	return input
}
