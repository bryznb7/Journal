package postgres

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

func exportBackup(ctx context.Context, store *Store, userID int64, now time.Time) (BackupDocument, error) {
	var document BackupDocument
	var body bytes.Buffer
	if _, err := store.WriteBackup(ctx, userID, now, &body); err != nil {
		return document, err
	}
	return document, json.Unmarshal(body.Bytes(), &document)
}

func exportJournal(ctx context.Context, store *Store, userID int64) (JournalExport, error) {
	var journal JournalExport
	var body bytes.Buffer
	if err := store.WriteJournal(ctx, userID, &body); err != nil {
		return journal, err
	}
	return journal, json.Unmarshal(body.Bytes(), &journal)
}

func testTransaction(t *testing.T) (pgx.Tx, context.Context) {
	t.Helper()
	ctx := context.Background()
	tx, err := testPool(t).Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	return tx, ctx
}

func TestBackupIsWrittenAsOneEncodedDocument(t *testing.T) {
	tx, ctx := testTransaction(t)
	store := NewStore(tx)
	stamp := time.Date(2026, 9, 2, 12, 0, 0, 0, time.UTC)
	insertRows := func(userID int64, rows int) {
		t.Helper()
		for _, sql := range []string{
			`INSERT INTO daily_entries (user_id, date, content, words, excerpt, place, created_at, updated_at)
			 SELECT $1, date '2020-01-01' + n, '<&>' || n, n, 'day ' || n, CASE WHEN n % 2 = 0 THEN '` + seal("cafe") + `' END, now(), now() FROM generate_series(1, $2::int) n`,
			`INSERT INTO thought_types (user_id, name) SELECT $1, 'type ' || n FROM generate_series(1, $2::int) n`,
			`INSERT INTO thoughts (user_id, type_id, title, content, words, excerpt, created_at, updated_at)
			 SELECT $1, CASE WHEN n % 3 > 0 THEN (SELECT min(id) FROM thought_types WHERE user_id = $1) END, CASE WHEN n % 2 = 0 THEN 'title' END, 'thought' || n, n, 'x', now(), now() FROM generate_series(1, $2::int) n`,
			`INSERT INTO wishlist_items (user_id, title, notes, timeframe, category, progress, starts_on, ends_on, completed_at, created_at, updated_at)
			 SELECT $1, 'goal ' || n, '', 'custom', 'c', 100, date '2026-01-01', date '2026-02-01', now(), now(), now() FROM generate_series(1, $2::int) n`,
		} {
			if _, err := tx.Exec(ctx, sql, userID, rows); err != nil {
				t.Fatal(err)
			}
		}
	}
	other := newTestUser(t, tx)
	insertRows(other, 3)
	for _, rows := range []int{0, 1, backupBatchRows - 1, backupBatchRows, backupBatchRows + 1, 2*backupBatchRows + 7} {
		userID := newTestUser(t, tx)
		insertRows(userID, rows)
		var body bytes.Buffer
		rev, err := store.WriteBackup(ctx, userID, stamp, &body)
		if err != nil {
			t.Fatal(err)
		}
		if want := contentRev(t, store, userID); rev != want {
			t.Fatalf("%d rows: rev = %d, want %d", rows, rev, want)
		}
		var document BackupDocument
		if err := json.Unmarshal(body.Bytes(), &document); err != nil {
			t.Fatal(err)
		}
		want, err := json.MarshalIndent(document, "", "  ")
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(body.Bytes(), append(want, '\n')) {
			t.Fatalf("%d rows: the backup is not the indented encoding of its document:\n%.600s", rows, body.String())
		}
		if document.ExportedAt != "2026-09-02T12:00:00.000Z" || len(document.DailyEntries) != rows || len(document.ThoughtTypes) != rows || len(document.Thoughts) != rows || len(document.WishlistItems) != rows {
			t.Fatalf("%d rows: exported %d days, %d types, %d thoughts, %d goals", rows, len(document.DailyEntries), len(document.ThoughtTypes), len(document.Thoughts), len(document.WishlistItems))
		}
		for index, day := range document.DailyEntries {
			if day.Words != index+1 || document.Thoughts[index].Words != index+1 {
				t.Fatalf("%d rows: row %d is out of order: day %d, thought %d", rows, index, day.Words, document.Thoughts[index].Words)
			}
		}
		body.Reset()
		if err := store.WriteJournal(ctx, userID, &body); err != nil {
			t.Fatal(err)
		}
		var compact bytes.Buffer
		encoder := json.NewEncoder(&compact)
		encoder.SetEscapeHTML(false)
		if err := encoder.Encode(JournalExport{SchemaVersion: BackupSchemaVersion, DailyEntries: document.DailyEntries}); err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(body.Bytes(), compact.Bytes()) {
			t.Fatalf("%d rows: the journal export differs from its compact encoding:\n%.600s", rows, body.String())
		}
	}
}

func TestBackupRevisionBelongsToItsRows(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	userID := newTestUser(t, pool)
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id = $1", userID) })
	other := NewStore(pool)
	before := contentRev(t, other, userID)
	db := &afterTypesRead{Pool: pool, hook: func() {
		if _, err := other.CreateThought(ctx, userID, thoughtInput(nil, "Late thought"), time.Now()); err != nil {
			t.Error(err)
		}
	}}
	var body bytes.Buffer
	rev, err := NewStore(db).WriteBackup(ctx, userID, time.Now(), &body)
	if err != nil {
		t.Fatal(err)
	}
	if rev != before || contentRev(t, other, userID) == before || strings.Contains(body.String(), seal("Late thought")) {
		t.Fatalf("backup rev = %d, want %d without the late thought", rev, before)
	}
}

func TestBackupStopsAtTheFirstFailedWrite(t *testing.T) {
	tx, ctx := testTransaction(t)
	store := NewStore(tx)
	userID := newTestUser(t, tx)
	if _, err := store.SaveDailyEntry(ctx, userID, "2026-09-02", sealed(strings.Repeat("a", 200*1024)), nil, false, time.Now()); err != nil {
		t.Fatal(err)
	}
	full := errors.New("full")
	if _, err := store.WriteBackup(ctx, userID, time.Now(), failingWriter{full}); !errors.Is(err, full) {
		t.Fatalf("backup error = %v", err)
	}
	if err := store.WriteJournal(ctx, userID, failingWriter{full}); !errors.Is(err, full) {
		t.Fatalf("journal error = %v", err)
	}
	if _, err := store.WriteBackup(ctx, 1<<50, time.Now(), &bytes.Buffer{}); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatalf("missing account error = %v", err)
	}
}

type failingWriter struct{ err error }

func (writer failingWriter) Write([]byte) (int, error) { return 0, writer.err }
