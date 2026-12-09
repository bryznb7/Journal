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

const (
	maxJournalVersions     = 20
	journalVersionInterval = 10 * time.Minute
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
	return journalEntry(row.Date, row.Content, row.Place, row.CreatedAt, row.UpdatedAt), nil
}

func (s *Store) SaveDailyEntry(ctx context.Context, userID int64, value string, entry daily.Sealed, base *string, snapshot bool, now time.Time) (daily.DailyEntry, error) {
	content := entry.Content
	date, err := daily.Date(value)
	if err != nil {
		return daily.DailyEntry{}, err
	}
	if now.IsZero() {
		return daily.DailyEntry{}, daily.ErrInvalidEntry
	}
	tx, queries, before, err := s.beginCapped(ctx, userID)
	if err != nil {
		return daily.DailyEntry{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	day := pgtype.Date{Time: date, Valid: true}
	old, err := queries.GetDailyEntry(ctx, gen.GetDailyEntryParams{UserID: userID, Date: day})
	exists := err == nil
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return daily.DailyEntry{}, busy(err)
	}
	now = now.UTC()
	if exists && old.UpdatedAt.Time.After(now) {
		now = old.UpdatedAt.Time
	}
	copied, other := false, false
	var exempt int64
	if exists && old.Words > 0 && old.Content != content {
		other = base != nil && *base != *timestampString(old.UpdatedAt)
		undo := entry.Words == 0 || entry.Words < int(old.Words)/2
		due := other || snapshot || undo
		intervalOnly := false
		if !due {
			ref, err := queries.LatestJournalVersionCreatedAt(ctx, gen.LatestJournalVersionCreatedAtParams{UserID: userID, Date: day})
			if errors.Is(err, pgx.ErrNoRows) {
				ref, err = old.CreatedAt, nil
			}
			if err != nil {
				return daily.DailyEntry{}, busy(err)
			}
			due = now.Sub(ref.Time) >= journalVersionInterval
			intervalOnly = due
		}
		if intervalOnly && before+int64(len(content)+len(entry.Excerpt))+256 > s.storageCap {
			due = false
		}
		if due && !other && (undo || snapshot && len(content) <= len(old.Content)) {
			exempt = int64(len(old.Content)+len(old.Excerpt)) + 256
		}
		if due {
			if err := queries.InsertJournalVersion(ctx, gen.InsertJournalVersionParams{
				UserID: userID, Date: day, Content: old.Content, Words: old.Words, Excerpt: old.Excerpt, SavedAt: old.UpdatedAt,
				CreatedAt: pgtype.Timestamptz{Time: now, Valid: true},
			}); err != nil {
				return daily.DailyEntry{}, busy(err)
			}
			if err := queries.PruneJournalVersions(ctx, gen.PruneJournalVersionsParams{UserID: userID, Date: day, Limit: maxJournalVersions}); err != nil {
				return daily.DailyEntry{}, busy(err)
			}
			copied = true
		}
	}
	row, err := queries.SaveDailyEntry(ctx, gen.SaveDailyEntryParams{
		UserID: userID, Date: day, Content: content, Words: int32(entry.Words), Excerpt: entry.Excerpt,
		CreatedAt: pgtype.Timestamptz{Time: now, Valid: true},
	})
	if err != nil {
		return daily.DailyEntry{}, busy(err)
	}
	if err := s.checkCap(ctx, queries, userID, before, exempt); err != nil {
		return daily.DailyEntry{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return daily.DailyEntry{}, busy(err)
	}
	saved := journalEntry(row.Date, row.Content, row.Place, row.CreatedAt, row.UpdatedAt)
	saved.OtherDevice = copied && other
	return saved, nil
}

func (s *Store) SetDayPlace(ctx context.Context, userID int64, value string, place *string, now time.Time) error {
	date, err := daily.Date(value)
	if err != nil {
		return err
	}
	if now.IsZero() {
		return daily.ErrInvalidEntry
	}
	day := pgtype.Date{Time: date, Valid: true}
	return s.withCap(ctx, userID, func(queries *gen.Queries) error {
		if place == nil {
			return queries.ClearDayPlace(ctx, gen.ClearDayPlaceParams{UserID: userID, Date: day})
		}
		return queries.SetDayPlace(ctx, gen.SetDayPlaceParams{
			UserID: userID, Date: day, Place: textFromPointer(place),
			CreatedAt: pgtype.Timestamptz{Time: now.UTC(), Valid: true},
		})
	})
}

func (s *Store) ListJournalVersions(ctx context.Context, userID int64, value string) ([]daily.JournalVersion, error) {
	date, err := daily.Date(value)
	if err != nil {
		return nil, err
	}
	rows, err := gen.New(s.db).ListJournalVersions(ctx, gen.ListJournalVersionsParams{UserID: userID, Date: pgtype.Date{Time: date, Valid: true}, Limit: maxJournalVersions})
	if err != nil {
		return nil, err
	}
	values := make([]daily.JournalVersion, len(rows))
	for index, row := range rows {
		values[index] = daily.JournalVersion{Content: row.Content, SavedAt: *timestampString(row.SavedAt)}
	}
	return values, nil
}

func (s *Store) ListJournalVersionPreviews(ctx context.Context, userID int64, value string) ([]daily.JournalVersionPreview, error) {
	date, err := daily.Date(value)
	if err != nil {
		return nil, err
	}
	rows, err := gen.New(s.db).ListJournalVersionPreviews(ctx, gen.ListJournalVersionPreviewsParams{UserID: userID, Date: pgtype.Date{Time: date, Valid: true}, Limit: maxJournalVersions})
	if err != nil {
		return nil, err
	}
	values := make([]daily.JournalVersionPreview, len(rows))
	for index, row := range rows {
		values[index] = daily.JournalVersionPreview{ID: row.ID, SavedAt: *timestampString(row.SavedAt), Words: int(row.Words), Excerpt: row.Excerpt}
	}
	return values, nil
}

func (s *Store) GetJournalVersion(ctx context.Context, userID int64, value string, id int64) (daily.JournalVersionText, error) {
	date, err := daily.Date(value)
	if err != nil {
		return daily.JournalVersionText{}, err
	}
	row, err := gen.New(s.db).GetJournalVersion(ctx, gen.GetJournalVersionParams{UserID: userID, Date: pgtype.Date{Time: date, Valid: true}, ID: id})
	if errors.Is(err, pgx.ErrNoRows) {
		return daily.JournalVersionText{}, daily.ErrVersionMissing
	}
	if err != nil {
		return daily.JournalVersionText{}, err
	}
	return daily.JournalVersionText{ID: row.ID, SavedAt: *timestampString(row.SavedAt), Content: row.Content}, nil
}

func (s *Store) DeleteJournalVersions(ctx context.Context, userID int64, value string) error {
	date, err := daily.Date(value)
	if err != nil {
		return err
	}
	return s.withUserLock(ctx, userID, func(queries *gen.Queries) error {
		return queries.DeleteJournalVersions(ctx, gen.DeleteJournalVersionsParams{UserID: userID, Date: pgtype.Date{Time: date, Valid: true}})
	})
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

func journalEntry(date pgtype.Date, content string, place pgtype.Text, createdAt, updatedAt pgtype.Timestamptz) daily.DailyEntry {
	return daily.DailyEntry{
		Date:      date.Time.Format(time.DateOnly),
		Content:   content,
		Place:     textPointer(place),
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
