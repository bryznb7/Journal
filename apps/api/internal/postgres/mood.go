package postgres

import (
	"context"
	"time"

	"daybook/api/internal/daily"
	"daybook/api/internal/postgres/gen"
	"github.com/jackc/pgx/v5/pgtype"
)

// SetMood upserts one day's mood under the user lock, so it cannot interleave with a backup restore.
func (s *Store) SetMood(ctx context.Context, userID int64, value string, mood int) (daily.Mood, error) {
	date, err := daily.Date(value)
	if err != nil {
		return daily.Mood{}, err
	}
	if mood < 1 || mood > 5 {
		return daily.Mood{}, daily.ErrInvalidMood
	}
	var row gen.UpsertMoodRow
	err = s.underUserLock(ctx, userID, func(queries *gen.Queries) (err error) {
		row, err = queries.UpsertMood(ctx, gen.UpsertMoodParams{UserID: userID, Date: pgtype.Date{Time: date, Valid: true}, Mood: int16(mood)})
		return err
	})
	if err != nil {
		return daily.Mood{}, err
	}
	return daily.Mood{Date: row.Date.Time.Format(time.DateOnly), Mood: int(row.Mood)}, nil
}

// DeleteMood clears one day's mood under the user lock; a missing row is not an error.
func (s *Store) DeleteMood(ctx context.Context, userID int64, value string) error {
	date, err := daily.Date(value)
	if err != nil {
		return err
	}
	return s.underUserLock(ctx, userID, func(queries *gen.Queries) error {
		return queries.DeleteMood(ctx, gen.DeleteMoodParams{UserID: userID, Date: pgtype.Date{Time: date, Valid: true}})
	})
}

// ListMoods returns the inclusive from..to moods in date order, never nil; callers check the span.
func (s *Store) ListMoods(ctx context.Context, userID int64, from, to string) ([]daily.Mood, error) {
	fromDate, err := daily.Date(from)
	if err != nil {
		return nil, err
	}
	toDate, err := daily.Date(to)
	if err != nil {
		return nil, err
	}
	rows, err := gen.New(s.db).ListMoods(ctx, gen.ListMoodsParams{UserID: userID, FromDate: pgtype.Date{Time: fromDate, Valid: true}, ToDate: pgtype.Date{Time: toDate, Valid: true}})
	if err != nil {
		return nil, err
	}
	moods := make([]daily.Mood, len(rows))
	for index, row := range rows {
		moods[index] = daily.Mood{Date: row.Date.Time.Format(time.DateOnly), Mood: int(row.Mood)}
	}
	return moods, nil
}

// underUserLock runs write in one transaction holding the LockBackupUser row lock, like DeleteJournalVersions.
func (s *Store) underUserLock(ctx context.Context, userID int64, write func(*gen.Queries) error) error {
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
