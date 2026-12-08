package postgres

import (
	"context"
	"errors"
	"slices"
	"time"

	"daybook/api/internal/journalimport"
	"daybook/api/internal/postgres/gen"
	"github.com/jackc/pgx/v5/pgtype"
)

func (s *Store) PreviewImport(ctx context.Context, userID int64, entries []journalimport.Entry) (journalimport.Preview, error) {
	dates, err := importDates(entries)
	if err != nil {
		return journalimport.Preview{}, err
	}
	queries := gen.New(s.db)
	used, err := queries.StorageBytes(ctx, userID)
	if err != nil {
		return journalimport.Preview{}, err
	}
	stored, err := storedDays(ctx, queries, userID, dates)
	if err != nil {
		return journalimport.Preview{}, err
	}
	preview := journalimport.Previews(stored, entries)
	preview.Used, preview.Cap = used, s.storageCap
	return preview, nil
}

const (
	importChunkBytes = 256 << 10
	importChunkDays  = 250
)

func (s *Store) ImportDailyEntries(ctx context.Context, userID int64, entries []journalimport.Entry, policy journalimport.Policy, now time.Time) (journalimport.Result, error) {
	if now.IsZero() {
		return journalimport.Result{}, errors.New("invalid import time")
	}
	if _, err := journalimport.Dates(entries); err != nil {
		return journalimport.Result{}, err
	}
	total := journalimport.Result{TooLong: []string{}}
	for _, chunk := range journalimport.Chunks(entries, importChunkBytes, importChunkDays) {
		result, err := s.importChunk(ctx, userID, chunk, policy, now)
		if err != nil {
			return journalimport.Result{}, err
		}
		total = total.Add(result)
	}
	slices.Sort(total.TooLong)
	return total, nil
}

func (s *Store) importChunk(ctx context.Context, userID int64, entries []journalimport.Entry, policy journalimport.Policy, now time.Time) (journalimport.Result, error) {
	dates, err := importDates(entries)
	if err != nil {
		return journalimport.Result{}, err
	}
	tx, queries, before, err := s.beginCapped(ctx, userID)
	if err != nil {
		return journalimport.Result{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	stored, err := storedDays(ctx, queries, userID, dates)
	if err != nil {
		return journalimport.Result{}, busy(err)
	}
	outcome := journalimport.Classify(stored, entries, policy)
	if len(outcome.Writes) == 0 {
		return outcome.Result, nil
	}
	days := make(map[string]pgtype.Date, len(entries))
	for index, entry := range entries {
		days[entry.Date] = dates[index]
	}
	written := make([]pgtype.Date, 0, len(outcome.Writes))
	contents := make([]string, 0, len(outcome.Writes))
	copies := make([]pgtype.Date, 0, len(outcome.Writes))
	for _, write := range outcome.Writes {
		day := days[write.Date]
		written = append(written, day)
		contents = append(contents, write.Content)
		if write.Copy {
			copies = append(copies, day)
		}
	}
	stamp := pgtype.Timestamptz{Time: now.UTC(), Valid: true}
	if len(copies) > 0 {
		if err := queries.CopyJournalVersionsForDates(ctx, gen.CopyJournalVersionsForDatesParams{UserID: userID, Dates: copies, CreatedAt: stamp}); err != nil {
			return journalimport.Result{}, busy(err)
		}
		if err := queries.PruneJournalVersionsForDates(ctx, gen.PruneJournalVersionsForDatesParams{UserID: userID, Dates: copies, Keep: maxJournalVersions}); err != nil {
			return journalimport.Result{}, busy(err)
		}
	}
	if err := queries.ImportDailyEntries(ctx, gen.ImportDailyEntriesParams{UserID: userID, Dates: written, Contents: contents, Now: stamp}); err != nil {
		return journalimport.Result{}, busy(err)
	}
	if err := s.checkCap(ctx, queries, userID, before, 0); err != nil {
		return journalimport.Result{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return journalimport.Result{}, busy(err)
	}
	return outcome.Result, nil
}

func importDates(entries []journalimport.Entry) ([]pgtype.Date, error) {
	values, err := journalimport.Dates(entries)
	if err != nil {
		return nil, err
	}
	dates := make([]pgtype.Date, len(values))
	for index, value := range values {
		dates[index] = pgtype.Date{Time: value, Valid: true}
	}
	return dates, nil
}

func storedDays(ctx context.Context, queries *gen.Queries, userID int64, dates []pgtype.Date) (map[string]string, error) {
	rows, err := queries.ListDailyEntriesByDates(ctx, gen.ListDailyEntriesByDatesParams{UserID: userID, Dates: dates})
	if err != nil {
		return nil, err
	}
	stored := make(map[string]string, len(rows))
	for _, row := range rows {
		stored[row.Date.Time.Format(time.DateOnly)] = row.Content
	}
	return stored, nil
}
