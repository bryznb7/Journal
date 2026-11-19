package postgres

import (
	"context"
	"errors"
	"strconv"

	"daybook/api/internal/postgres/gen"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

const maxUserStorageMiB = 40 // raise with the Help sentence, AC-7/AC-25/AC-31 texts and CODEBASE:35 in one release

// MaxUserStorageBytes is a var so tests can lower it; such tests must not run in parallel.
var MaxUserStorageBytes int64 = maxUserStorageMiB << 20

var ErrStorageFull = errors.New("Your Dearo storage is full (" + strconv.Itoa(maxUserStorageMiB) + " MiB). Delete or shorten something, or delete a day's version history, to keep saving.")

var ErrBusy = errors.New("Dearo is busy. Try again in a moment.")

// busy maps a lock_timeout (55P03) to ErrBusy.
func busy(err error) error {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "55P03" {
		return ErrBusy
	}
	return err
}

// beginCapped starts a write under the user's row lock and returns the account size before it.
// The caller must roll back the returned transaction.
func (s *Store) beginCapped(ctx context.Context, userID int64) (pgx.Tx, *gen.Queries, int64, error) {
	starter, ok := s.db.(transactionStarter)
	if !ok {
		return nil, nil, 0, errTransactionsUnavailable
	}
	tx, err := starter.Begin(ctx)
	if err != nil {
		return nil, nil, 0, busy(err)
	}
	queries := gen.New(tx)
	if _, err = tx.Exec(ctx, "SET LOCAL lock_timeout = '3s'"); err == nil {
		_, err = queries.LockBackupUser(ctx, userID)
	}
	var before int64
	if err == nil {
		before, err = queries.UserStorageBytes(ctx, userID)
	}
	if err != nil {
		_ = tx.Rollback(ctx)
		return nil, nil, 0, busy(err)
	}
	return tx, queries, before, nil
}

// checkCap refuses a write that leaves the account over the cap and larger than before.
// shortcut: UserStorageBytes scans the user's rows twice per write; switch to a counter column if save latency grows.
func checkCap(ctx context.Context, queries *gen.Queries, userID, before, exempt int64) error {
	total, err := queries.UserStorageBytes(ctx, userID)
	if err != nil {
		return busy(err)
	}
	// The exemption keeps undo for normal accounts; past twice the cap a copy counts,
	// so a client that marks every save as a snapshot cannot grow without limit.
	if exempt > 0 && total > 2*MaxUserStorageBytes {
		exempt = 0
	}
	after := total - exempt
	if after > MaxUserStorageBytes && after > before {
		return ErrStorageFull
	}
	return nil
}

// withCap runs one write in a capped transaction; write's errors come back unchanged.
func (s *Store) withCap(ctx context.Context, userID int64, write func(*gen.Queries) error) error {
	tx, queries, before, err := s.beginCapped(ctx, userID)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := write(queries); err != nil {
		return busy(err)
	}
	if err := checkCap(ctx, queries, userID, before, 0); err != nil {
		return err
	}
	return busy(tx.Commit(ctx))
}
