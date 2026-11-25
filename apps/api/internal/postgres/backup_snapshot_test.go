package postgres

import (
	"context"
	"strings"
	"testing"
	"time"

	"daybook/api/internal/thoughts"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// afterTypesRead runs a hook right after the export reads the thought types, on the pool or inside its transaction.
type afterTypesRead struct {
	*pgxpool.Pool
	hook func()
}

func (db *afterTypesRead) fire(sql string) {
	if db.hook != nil && strings.Contains(sql, "FROM thought_types") {
		hook := db.hook
		db.hook = nil
		hook()
	}
}

func (db *afterTypesRead) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	rows, err := db.Pool.Query(ctx, sql, args...)
	db.fire(sql)
	return rows, err
}

func (db *afterTypesRead) BeginTx(ctx context.Context, options pgx.TxOptions) (pgx.Tx, error) {
	tx, err := db.Pool.BeginTx(ctx, options)
	if err != nil {
		return nil, err
	}
	return &afterTypesReadTx{Tx: tx, db: db}, nil
}

type afterTypesReadTx struct {
	pgx.Tx
	db *afterTypesRead
}

func (tx *afterTypesReadTx) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	rows, err := tx.Tx.Query(ctx, sql, args...)
	tx.db.fire(sql)
	return rows, err
}

// Another device creating a type and a thought in it while the export runs must not produce a file restore rejects.
func TestExportBackupReadsOneSnapshot(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	userID := newTestUser(t, pool)
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id = $1", userID) })
	other := NewStore(pool)
	db := &afterTypesRead{Pool: pool, hook: func() {
		typeValue, err := other.CreateThoughtType(ctx, userID, "Late type")
		if err != nil {
			t.Error(err)
			return
		}
		if _, err := other.CreateThought(ctx, userID, thoughts.Input{TypeID: &typeValue.ID, Content: "Late thought"}, time.Now()); err != nil {
			t.Error(err)
		}
	}}
	document, err := NewStore(db).ExportBackup(ctx, userID, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if db.hook != nil {
		t.Fatal("the concurrent write never ran")
	}
	types := map[int64]bool{}
	for _, item := range document.ThoughtTypes {
		types[item.ID] = true
	}
	for _, item := range document.Thoughts {
		if item.TypeID != nil && !types[*item.TypeID] {
			t.Fatalf("thought %d references type %d missing from the export", item.ID, *item.TypeID)
		}
	}
}
