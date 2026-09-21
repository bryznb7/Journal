package postgres

import (
	"context"
	"errors"
	"time"

	"daybook/api/internal/daily"
	"daybook/api/internal/postgres/gen"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

func (s *Store) GetDailyEntry(ctx context.Context, userID int64, value string) (daily.DailyEntry, error) {
	date, err := daily.Date(value)
	if err != nil {
		return daily.DailyEntry{}, err
	}
	row, err := gen.New(s.db).GetDailyEntry(ctx, gen.GetDailyEntryParams{UserID: userID, Date: pgtype.Date{Time: date, Valid: true}})
	if errors.Is(err, pgx.ErrNoRows) {
		return daily.DailyEntry{Date: value, Content: ""}, nil
	}
	if err != nil {
		return daily.DailyEntry{}, err
	}
	return journalEntry(row.Date, row.Content, row.CreatedAt, row.UpdatedAt), nil
}

func (s *Store) SaveDailyEntry(ctx context.Context, userID int64, value, content string, now time.Time) (daily.DailyEntry, error) {
	date, err := daily.Date(value)
	if err != nil {
		return daily.DailyEntry{}, err
	}
	if now.IsZero() {
		return daily.DailyEntry{}, daily.ErrInvalidEntry
	}
	row, err := gen.New(s.db).SaveDailyEntry(ctx, gen.SaveDailyEntryParams{
		UserID: userID, Date: pgtype.Date{Time: date, Valid: true}, Content: content,
		CreatedAt: pgtype.Timestamptz{Time: now.UTC(), Valid: true},
	})
	if err != nil {
		return daily.DailyEntry{}, err
	}
	return journalEntry(row.Date, row.Content, row.CreatedAt, row.UpdatedAt), nil
}

func (s *Store) HasJournalEntries(ctx context.Context, userID int64) (bool, error) {
	return gen.New(s.db).HasJournalEntries(ctx, userID)
}

func (s *Store) ListJournalMonth(ctx context.Context, userID int64, value string) ([]string, error) {
	start, end, err := daily.Month(value)
	if err != nil {
		return nil, err
	}
	dates, err := gen.New(s.db).ListJournalMonth(ctx, gen.ListJournalMonthParams{
		UserID: userID,
		Date:   pgtype.Date{Time: start, Valid: true},
		Date_2: pgtype.Date{Time: end, Valid: true},
	})
	if err != nil {
		return nil, err
	}
	values := make([]string, len(dates))
	for index, date := range dates {
		values[index] = date.Time.Format(time.DateOnly)
	}
	return values, nil
}

func (s *Store) GetStreak(ctx context.Context, userID int64, today string) (daily.Streak, error) {
	date, err := daily.Date(today)
	if err != nil {
		return daily.Streak{}, err
	}
	dates, err := gen.New(s.db).ListStreakEntries(ctx, gen.ListStreakEntriesParams{
		UserID: userID,
		Date:   pgtype.Date{Time: date, Valid: true},
	})
	if err != nil {
		return daily.Streak{}, err
	}
	values := make([]string, len(dates))
	for index, value := range dates {
		values[index] = value.Time.Format(time.DateOnly)
	}
	return daily.CalculateStreak(values, today), nil
}

func journalEntry(date pgtype.Date, content string, createdAt, updatedAt pgtype.Timestamptz) daily.DailyEntry {
	return daily.DailyEntry{
		Date:      date.Time.Format(time.DateOnly),
		Content:   content,
		CreatedAt: timestampString(createdAt),
		UpdatedAt: timestampString(updatedAt),
	}
}

func timestampString(value pgtype.Timestamptz) *string {
	if !value.Valid {
		return nil
	}
	formatted := value.Time.UTC().Format("2006-01-02T15:04:05.000Z")
	return &formatted
}
