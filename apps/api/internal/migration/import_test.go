package migration

import (
	"context"
	"fmt"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestImportTwoUsersExactly(t *testing.T) {
	ctx := context.Background()
	pool := migrationPool(t)
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)

	document := validDocument()
	expected, err := BuildReport(document)
	if err != nil {
		t.Fatal(err)
	}
	actual, err := importDocument(ctx, tx, document)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(actual, expected) {
		t.Fatalf("report mismatch\nwant: %#v\n got: %#v", expected, actual)
	}

	var (
		userID                  int64
		title, notes, timeframe string
		category                string
		progress                int32
		startsOn, endsOn        time.Time
		completedAt, droppedAt  *time.Time
		createdAt, updatedAt    time.Time
	)
	err = tx.QueryRow(ctx, `
		SELECT user_id, title, notes, timeframe, category, progress, starts_on, ends_on,
		       completed_at, dropped_at, created_at, updated_at
		FROM wishlist_items WHERE id = 31
	`).Scan(&userID, &title, &notes, &timeframe, &category, &progress, &startsOn, &endsOn, &completedAt, &droppedAt, &createdAt, &updatedAt)
	if err != nil {
		t.Fatal(err)
	}
	if userID != 9 || title != "Trip" || notes != "🏛️" || timeframe != "custom" || category != "Travel" || progress != 100 || startsOn.Format(time.DateOnly) != "2026-02-01" || endsOn.Format(time.DateOnly) != "2026-02-03" || completedAt == nil || completedAt.UTC().Format(timestampLayout) != "2026-02-04T00:00:00.000Z" || droppedAt != nil || createdAt.UTC().Format(timestampLayout) != "2026-01-05T00:00:00.000Z" || updatedAt.UTC().Format(timestampLayout) != "2026-02-04T00:00:00.000Z" {
		t.Fatal("wishlist values were not preserved exactly")
	}
}

func TestImportRejectsCrossTenantIDReads(t *testing.T) {
	ctx := context.Background()
	pool := migrationPool(t)
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)

	if _, err := importDocument(ctx, tx, validDocument()); err != nil {
		t.Fatal(err)
	}
	for _, query := range []string{
		`SELECT id FROM thought_types WHERE user_id = 9 AND id = 4`,
		`SELECT id FROM thoughts WHERE user_id = 9 AND id = 6`,
		`SELECT id FROM wishlist_items WHERE user_id = 2 AND id = 31`,
	} {
		var id int64
		if err := tx.QueryRow(ctx, query).Scan(&id); err != pgx.ErrNoRows {
			t.Fatalf("foreign-user read error = %v, want %v", err, pgx.ErrNoRows)
		}
	}
}

func TestImportResetsIdentitySequences(t *testing.T) {
	ctx := context.Background()
	pool := migrationPool(t)
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)

	if _, err := importDocument(ctx, tx, validDocument()); err != nil {
		t.Fatal(err)
	}
	for _, table := range []string{"users", "thought_types", "thoughts", "wishlist_items"} {
		var maximum, probe int64
		if err := tx.QueryRow(ctx, fmt.Sprintf("SELECT COALESCE(MAX(id), 0) FROM %s", table)).Scan(&maximum); err != nil {
			t.Fatal(err)
		}
		if err := tx.QueryRow(ctx, "SELECT nextval(pg_get_serial_sequence($1, 'id'))", table).Scan(&probe); err != nil {
			t.Fatal(err)
		}
		if probe != maximum+1 {
			t.Fatalf("%s sequence probe = %d, want %d", table, probe, maximum+1)
		}
		if _, err := tx.Exec(ctx, "SELECT setval(pg_get_serial_sequence($1, 'id'), $2, false)", table, probe); err != nil {
			t.Fatal(err)
		}
	}
}

func TestImportRejectsNonemptyDestinationBeforeWriting(t *testing.T) {
	ctx := context.Background()
	pool := migrationPool(t)
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)

	if _, err := tx.Exec(ctx, `INSERT INTO users (id, clerk_user_id, created_at) OVERRIDING SYSTEM VALUE VALUES (1, 'existing', '2026-01-01T00:00:00Z')`); err != nil {
		t.Fatal(err)
	}
	_, err = importDocument(ctx, tx, validDocument())
	if err == nil || err.Error() != "destination is not empty" {
		t.Fatalf("error = %v, want destination is not empty", err)
	}
	var count int
	if err := tx.QueryRow(ctx, `SELECT COUNT(*) FROM users`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatalf("user count = %d, want 1", count)
	}
}

func TestImportFailureRollsBackAndRetrySucceeds(t *testing.T) {
	ctx := context.Background()
	pool := migrationPool(t)
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `
		CREATE FUNCTION migration_reject_thought() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN RAISE EXCEPTION 'private-trigger-value'; END
		$$;
		CREATE TRIGGER migration_reject_thought BEFORE INSERT ON thoughts
		FOR EACH ROW EXECUTE FUNCTION migration_reject_thought()
	`); err != nil {
		t.Fatal(err)
	}
	if _, err := importDocument(ctx, tx, validDocument()); err == nil {
		t.Fatal("expected trigger-induced import error")
	} else if strings.Contains(err.Error(), "private-trigger-value") {
		t.Fatalf("error leaks database detail: %v", err)
	}
	if err := tx.Rollback(ctx); err != nil {
		t.Fatal(err)
	}

	for _, table := range reportTableNames {
		var count int
		if err := pool.QueryRow(ctx, fmt.Sprintf("SELECT COUNT(*) FROM %s", table)).Scan(&count); err != nil {
			t.Fatal(err)
		}
		if count != 0 {
			t.Fatalf("%s count after rollback = %d", table, count)
		}
	}

	retry, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer retry.Rollback(ctx)
	if _, err := importDocument(ctx, retry, validDocument()); err != nil {
		t.Fatalf("retry import: %v", err)
	}
}

func TestImportRejectsReadbackMismatch(t *testing.T) {
	ctx := context.Background()
	pool := migrationPool(t)
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)

	if _, err := tx.Exec(ctx, `
		CREATE FUNCTION migration_change_entry() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN NEW.updated_at := NEW.updated_at + interval '1 microsecond'; RETURN NEW; END
		$$;
		CREATE TRIGGER migration_change_entry BEFORE INSERT ON daily_entries
		FOR EACH ROW EXECUTE FUNCTION migration_change_entry()
	`); err != nil {
		t.Fatal(err)
	}
	if _, err := importDocument(ctx, tx, validDocument()); err == nil || !strings.Contains(err.Error(), "timestamp precision") {
		t.Fatalf("error = %v, want timestamp precision rejection", err)
	}
}

func TestFormatReadbackTimestampRejectsSubMillisecondPrecision(t *testing.T) {
	base := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	if got, err := formatReadbackTimestamp(base.Add(123 * time.Millisecond)); err != nil || got != "2026-01-01T00:00:00.123Z" {
		t.Fatalf("format millisecond timestamp = %q, %v", got, err)
	}
	if _, err := formatReadbackTimestamp(base.Add(time.Microsecond)); err == nil {
		t.Fatal("expected sub-millisecond precision rejection")
	}
}

func TestOperatorDiagnosticRedactsUnknownErrors(t *testing.T) {
	secret := "postgres://private-user:private-password@private-host/daybook"
	if got := OperatorDiagnostic(fmt.Errorf("dial %s", secret)); got != "import database" {
		t.Fatalf("unknown diagnostic = %q", got)
	}

	document := validDocument()
	document.FormatVersion = 2
	_, err := Import(context.Background(), nil, document)
	if err == nil {
		t.Fatal("expected validation failure")
	}
	got := OperatorDiagnostic(err)
	if got != "import database: validate migration document: invalid header" {
		t.Fatalf("controlled diagnostic = %q", got)
	}
}

func migrationPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	url := os.Getenv("DAYBOOK_MIGRATION_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("DAYBOOK_MIGRATION_TEST_DATABASE_URL is not set")
	}
	pool, err := pgxpool.New(context.Background(), url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	return pool
}

var _ = Import
