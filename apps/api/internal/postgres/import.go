package postgres

import (
	"context"
	"errors"
	"time"

	"daybook/api/internal/journalimport"
	"daybook/api/internal/postgres/gen"
	"github.com/jackc/pgx/v5/pgtype"
)

func (s *Store) PreviewImport(ctx context.Context, userID int64, entries []journalimport.Entry) (journalimport.Room, error) {
	dates, err := importDates(entries)
	if err != nil {
		return journalimport.Room{}, err
	}
	queries := gen.New(s.db)
	used, err := queries.StorageBytes(ctx, userID)
	if err != nil {
		return journalimport.Room{}, err
	}
	stored, err := storedDays(ctx, queries, userID, dates)
	if err != nil {
		return journalimport.Room{}, err
	}
	return journalimport.Room{Bytes: journalimport.Plan(stored, entries).Bytes, Used: used, Cap: s.storageCap}, nil
}

const (
	importChunkBytes = 256 << 10
	importChunkDays  = 250
)

func (s *Store) ImportDailyEntries(ctx context.Context, userID int64, entries []journalimport.Entry, now time.Time) (journalimport.Result, error) {
	if now.IsZero() {
		return journalimport.Result{}, errors.New("invalid import time")
	}
	if _, err := journalimport.Dates(entries); err != nil {
		return journalimport.Result{}, err
	}
	total := journalimport.Result{}
	for _, chunk := range journalimport.Chunks(entries, importChunkBytes, importChunkDays) {
		result, err := s.importChunk(ctx, userID, chunk, now)
		if err != nil {
			return journalimport.Result{}, err
		}
		total = total.Add(result)
	}
	return total, nil
}

func (s *Store) importChunk(ctx context.Context, userID int64, entries []journalimport.Entry, now time.Time) (journalimport.Result, error) {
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
	outcome := journalimport.Plan(stored, entries)
	days := make(map[string]pgtype.Date, len(entries))
	for index, entry := range entries {
		days[entry.Date] = dates[index]
	}
	written := make([]pgtype.Date, 0, len(outcome.Writes))
	contents := make([]string, 0, len(outcome.Writes))
	excerpts := make([]string, 0, len(outcome.Writes))
	words := make([]int32, 0, len(outcome.Writes))
	copies := make([]pgtype.Date, 0, len(outcome.Writes))
	for _, write := range outcome.Writes {
		day := days[write.Date]
		written = append(written, day)
		contents = append(contents, write.Entry.Content)
		excerpts = append(excerpts, write.Entry.Excerpt)
		words = append(words, int32(write.Entry.Words))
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
	if err := queries.ImportDailyEntries(ctx, gen.ImportDailyEntriesParams{UserID: userID, Dates: written, Contents: contents, Words: words, Excerpts: excerpts, Now: stamp}); err != nil {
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

func storedDays(ctx context.Context, queries *gen.Queries, userID int64, dates []pgtype.Date) (map[string]journalimport.Stored, error) {
	rows, err := queries.ListDailyEntriesByDates(ctx, gen.ListDailyEntriesByDatesParams{UserID: userID, Dates: dates})
	if err != nil {
		return nil, err
	}
	stored := make(map[string]journalimport.Stored, len(rows))
	for _, row := range rows {
		stored[row.Date.Time.Format(time.DateOnly)] = journalimport.Stored{Bytes: row.ContentBytes + row.ExcerptBytes, Words: int(row.Words)}
	}
	return stored, nil
}
