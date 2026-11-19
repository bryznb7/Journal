package postgres

import (
	"context"
	"errors"
	"strings"
	"time"
	"unicode"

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
	return journalEntry(row.Date, row.Content, row.CreatedAt, row.UpdatedAt), nil
}

// SaveDailyEntry saves the day and, under the version rules, copies the text it replaces.
// base is the updatedAt the client last saw; snapshot forces a copy.
func (s *Store) SaveDailyEntry(ctx context.Context, userID int64, value, content string, base *string, snapshot bool, now time.Time) (daily.DailyEntry, error) {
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
		now = old.UpdatedAt.Time // never move updated_at backwards
	}
	copied, other := false, false
	var exempt int64
	if exists && trimEntry(old.Content) != "" && old.Content != content {
		other = base != nil && *base != *timestampString(old.UpdatedAt)
		kept := trimEntry(content)
		undo := kept == "" || len(kept) < len(trimEntry(old.Content))/2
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
		// With the copy, after = before + len(content) + 256, so this skips only copies that would
		// refuse a save that fits without them: history pauses near the cap, the day's writing does not.
		if intervalOnly && before+int64(len(content))+256 > MaxUserStorageBytes {
			due = false
		}
		// The copy only moves bytes the account already held, so an accidental clear stays undoable and
		// a resumed draft (always a snapshot) can shrink the day over the cap; pruning to 20 per day bounds the overshoot.
		if due && !other && (undo || snapshot && len(content) <= len(old.Content)) {
			exempt = int64(len(old.Content)) + 256
		}
		if due {
			if err := queries.InsertJournalVersion(ctx, gen.InsertJournalVersionParams{
				UserID: userID, Date: day, Content: old.Content, SavedAt: old.UpdatedAt,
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
		UserID: userID, Date: day, Content: content,
		CreatedAt: pgtype.Timestamptz{Time: now, Valid: true},
	})
	if err != nil {
		return daily.DailyEntry{}, busy(err)
	}
	if err := checkCap(ctx, queries, userID, before, exempt); err != nil {
		return daily.DailyEntry{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return daily.DailyEntry{}, busy(err)
	}
	entry := journalEntry(row.Date, row.Content, row.CreatedAt, row.UpdatedAt)
	entry.OtherDevice = copied && other
	return entry, nil
}

// ListJournalVersions returns the day's earlier versions, newest first; never nil, so it encodes as [].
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

// DeleteJournalVersions erases one day's history under the user lock, so it cannot interleave with a save or restore.
func (s *Store) DeleteJournalVersions(ctx context.Context, userID int64, value string) error {
	date, err := daily.Date(value)
	if err != nil {
		return err
	}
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
	if err := queries.DeleteJournalVersions(ctx, gen.DeleteJournalVersionsParams{UserID: userID, Date: pgtype.Date{Time: date, Valid: true}}); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// trimEntry matches the SQL btrim set: Unicode spaces plus the byte order mark, which unicode.IsSpace omits.
func trimEntry(content string) string {
	return strings.TrimFunc(content, func(r rune) bool { return unicode.IsSpace(r) || r == 0xFEFF })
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
