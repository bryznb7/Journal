package postgres

import (
	"context"
	"errors"
	"strconv"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"nowment/api/internal/postgres/gen"
)

const maxUserStorageMiB = 56

const maxUserStorageBytes int64 = maxUserStorageMiB << 20

var ErrStorageFull = errors.New("Your Nowment storage is full (" + strconv.Itoa(maxUserStorageMiB) + " MiB). Delete or shorten something, or delete a day's version history, to keep saving.")

var ErrBusy = errors.New("Nowment is busy. Try again in a moment.")

func busy(err error) error {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "55P03" {
		return ErrBusy
	}
	return err
}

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
	var before int64
	if _, err = tx.Exec(ctx, "SET LOCAL lock_timeout = '3s'"); err == nil {
		before, err = queries.LockStorageBytes(ctx, userID)
	}
	if err != nil {
		_ = tx.Rollback(ctx)
		return nil, nil, 0, busy(err)
	}
	return tx, queries, before, nil
}

func (s *Store) checkCap(ctx context.Context, queries *gen.Queries, userID, before, exempt int64) error {
	total, err := queries.StorageBytes(ctx, userID)
	if err != nil {
		return busy(err)
	}
	if exempt > 0 && total > 2*s.storageCap {
		exempt = 0
	}
	after := total - exempt
	if after > s.storageCap && after > before {
		return ErrStorageFull
	}
	return nil
}

func (s *Store) withCap(ctx context.Context, userID int64, write func(*gen.Queries) error) error {
	tx, queries, before, err := s.beginCapped(ctx, userID)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := write(queries); err != nil {
		return busy(err)
	}
	if err := s.checkCap(ctx, queries, userID, before, 0); err != nil {
		return err
	}
	return busy(tx.Commit(ctx))
}

func (s *Store) withUserLock(ctx context.Context, userID int64, write func(*gen.Queries) error) error {
	starter, ok := s.db.(transactionStarter)
	if !ok {
		return errTransactionsUnavailable
	}
	tx, err := starter.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	queries := gen.New(tx)
	if _, err := queries.LockBackupUser(ctx, userID); err != nil {
		return err
	}
	if err := write(queries); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
