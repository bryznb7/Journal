package postgres

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"daybook/api/internal/thoughts"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// afterTypeCheck runs a hook right after the store checks that a thought type exists.
type afterTypeCheck struct {
	*pgxpool.Pool
	hook func()
}

func (db *afterTypeCheck) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	row := db.Pool.QueryRow(ctx, sql, args...)
	if db.hook != nil && strings.Contains(sql, "TypeExists") {
		return hookedRow{row: row, hook: db.hook}
	}
	return row
}

type hookedRow struct {
	row  pgx.Row
	hook func()
}

func (r hookedRow) Scan(dest ...any) error {
	err := r.row.Scan(dest...)
	r.hook()
	return err
}

// A type deleted by another device between the check and the write gives the invalid-type error, not a storage error.
func TestThoughtWriteAfterConcurrentTypeDelete(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	userID := newTestUser(t, pool)
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id = $1", userID) })
	plain := NewStore(pool)
	existing, err := plain.CreateThought(ctx, userID, thoughts.Input{Content: "Keep"}, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	for name, write := range map[string]func(*Store, *int64) error{
		"create": func(store *Store, typeID *int64) error {
			_, err := store.CreateThought(ctx, userID, thoughts.Input{TypeID: typeID, Content: "New"}, time.Now())
			return err
		},
		"update": func(store *Store, typeID *int64) error {
			_, err := store.UpdateThought(ctx, userID, existing.ID, thoughts.Input{TypeID: typeID, Content: "Changed"}, time.Now())
			return err
		},
	} {
		typeValue, err := plain.CreateThoughtType(ctx, userID, "Doomed "+name)
		if err != nil {
			t.Fatal(err)
		}
		db := &afterTypeCheck{Pool: pool}
		db.hook = func() {
			db.hook = nil
			if err := plain.DeleteThoughtType(ctx, userID, typeValue.ID); err != nil {
				t.Error(err)
			}
		}
		if err := write(NewStore(db), &typeValue.ID); !errors.Is(err, thoughts.ErrInvalidThoughtType) {
			t.Fatalf("%s: err = %v, want ErrInvalidThoughtType", name, err)
		}
		if db.hook != nil {
			t.Fatalf("%s: the concurrent delete never ran", name)
		}
	}
}
