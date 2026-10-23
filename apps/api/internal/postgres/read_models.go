package postgres

import (
	"context"
	"time"

	"daybook/api/internal/daily"
	"daybook/api/internal/postgres/gen"
	"daybook/api/internal/readmodels"
	"daybook/api/internal/thoughts"
	"daybook/api/internal/wishlist"
	"github.com/jackc/pgx/v5/pgtype"
)

func (s *Store) GetDashboard(ctx context.Context, userID int64, month, today string) (readmodels.Dashboard, error) {
	start, end, err := readmodels.MonthBounds(month)
	if err != nil {
		return readmodels.Dashboard{}, err
	}
	queries := gen.New(s.db)
	entryRows, err := queries.ListDashboardEntries(ctx, gen.ListDashboardEntriesParams{
		UserID: userID, Date: pgtype.Date{Time: start, Valid: true}, Date_2: pgtype.Date{Time: end, Valid: true},
	})
	if err != nil {
		return readmodels.Dashboard{}, err
	}
	entries := make([]readmodels.JournalRow, len(entryRows))
	for index, row := range entryRows {
		entries[index] = readmodels.JournalRow{Date: row.Date.Time.Format(time.DateOnly), Content: row.Content}
	}
	monthSummary, err := readmodels.SummarizeMonth(month, today, entries)
	if err != nil {
		return readmodels.Dashboard{}, err
	}
	todayDate, err := time.Parse(time.DateOnly, today)
	if err != nil {
		return readmodels.Dashboard{}, err
	}
	yearRows, err := queries.ListDashboardEntries(ctx, gen.ListDashboardEntriesParams{
		UserID: userID, Date: pgtype.Date{Time: todayDate.AddDate(0, 0, -370), Valid: true}, Date_2: pgtype.Date{Time: todayDate.AddDate(0, 0, 1), Valid: true},
	})
	if err != nil {
		return readmodels.Dashboard{}, err
	}
	activity := make([]readmodels.JournalRow, len(yearRows))
	for index, row := range yearRows {
		activity[index] = readmodels.JournalRow{Date: row.Date.Time.Format(time.DateOnly), Content: row.Content}
	}
	streak, err := s.GetStreak(ctx, userID, today)
	if err != nil {
		return readmodels.Dashboard{}, err
	}
	recentRows, err := queries.ListRecentThoughts(ctx, userID)
	if err != nil {
		return readmodels.Dashboard{}, err
	}
	recent := make([]thoughts.Thought, len(recentRows))
	for index, row := range recentRows {
		recent[index] = thoughtFromRow(row.ID, row.TypeID, row.TypeName, row.Title, row.Content, row.CreatedAt, row.UpdatedAt)
	}
	wishlistRows, err := queries.ListDashboardWishlist(ctx, userID)
	if err != nil {
		return readmodels.Dashboard{}, err
	}
	summary := readmodels.WishlistSummary{}
	for _, row := range wishlistRows {
		item := wishlistFromRow(row.ID, row.Title, row.Notes, row.Category, row.Progress, row.StartsOn, row.EndsOn, row.CompletedAt, row.DroppedAt, row.CreatedAt, row.UpdatedAt, today)
		switch item.State {
		case "complete":
			summary.Completed++
		case "dropped":
			summary.Dropped++
		default:
			summary.Active++
		}
	}
	settings, err := s.GetSettings(ctx, userID)
	if err != nil {
		return readmodels.Dashboard{}, err
	}
	return readmodels.Dashboard{Month: monthSummary, Streak: streak, RecentThoughts: recent, Wishlist: summary, BirthDate: settings.BirthDate, Activity: readmodels.Activity(activity)}, nil
}

func (s *Store) SearchAll(ctx context.Context, userID int64, query, today string) (readmodels.SearchResult, error) {
	pattern, err := readmodels.SearchPattern(query)
	if err != nil {
		return readmodels.SearchResult{}, err
	}
	if _, err := daily.Date(today); err != nil {
		return readmodels.SearchResult{}, err
	}
	queries := gen.New(s.db)
	journalRows, err := queries.SearchJournal(ctx, gen.SearchJournalParams{UserID: userID, Pattern: pattern})
	if err != nil {
		return readmodels.SearchResult{}, err
	}
	result := readmodels.SearchResult{Journal: make([]daily.DailyEntry, len(journalRows))}
	for index, row := range journalRows {
		result.Journal[index] = journalEntry(row.Date, row.Content, row.CreatedAt, row.UpdatedAt)
	}
	thoughtRows, err := queries.SearchAllThoughts(ctx, gen.SearchAllThoughtsParams{UserID: userID, Pattern: pattern})
	if err != nil {
		return readmodels.SearchResult{}, err
	}
	result.Thoughts = make([]thoughts.Thought, len(thoughtRows))
	for index, row := range thoughtRows {
		result.Thoughts[index] = thoughtFromRow(row.ID, row.TypeID, row.TypeName, row.Title, row.Content, row.CreatedAt, row.UpdatedAt)
	}
	wishlistRows, err := queries.SearchWishlist(ctx, gen.SearchWishlistParams{UserID: userID, Pattern: pattern})
	if err != nil {
		return readmodels.SearchResult{}, err
	}
	result.Wishlist = make([]wishlist.WishlistItem, len(wishlistRows))
	for index, row := range wishlistRows {
		result.Wishlist[index] = wishlistFromRow(row.ID, row.Title, row.Notes, row.Category, row.Progress, row.StartsOn, row.EndsOn, row.CompletedAt, row.DroppedAt, row.CreatedAt, row.UpdatedAt, today)
	}
	return result, nil
}

func (s *Store) ListMemories(ctx context.Context, userID int64, timeZone, cursor string) (readmodels.MemoryPage, error) {
	positions, err := readmodels.DecodeCursor(cursor, timeZone)
	if err != nil {
		return readmodels.MemoryPage{}, err
	}
	queries := gen.New(s.db)
	const limit = int32(21)
	entries := []readmodels.JournalRow{}
	if positions.JournalBefore == nil {
		rows, err := queries.ListFirstMemoryEntries(ctx, gen.ListFirstMemoryEntriesParams{UserID: userID, RowLimit: limit})
		if err != nil {
			return readmodels.MemoryPage{}, err
		}
		for _, row := range rows {
			entries = append(entries, readmodels.JournalRow{Date: row.Date.Time.Format(time.DateOnly), Content: row.Content})
		}
	} else {
		date, _ := daily.Date(*positions.JournalBefore)
		rows, err := queries.ListNextMemoryEntries(ctx, gen.ListNextMemoryEntriesParams{
			UserID: userID, BeforeDate: pgtype.Date{Time: date, Valid: true}, RowLimit: limit,
		})
		if err != nil {
			return readmodels.MemoryPage{}, err
		}
		for _, row := range rows {
			entries = append(entries, readmodels.JournalRow{Date: row.Date.Time.Format(time.DateOnly), Content: row.Content})
		}
	}
	thoughtRows := []readmodels.ThoughtRow{}
	if positions.ThoughtBefore == nil {
		rows, err := queries.ListFirstMemoryThoughts(ctx, gen.ListFirstMemoryThoughtsParams{UserID: userID, RowLimit: limit})
		if err != nil {
			return readmodels.MemoryPage{}, err
		}
		for _, row := range rows {
			thoughtRows = append(thoughtRows, readmodels.ThoughtRow{ID: row.ID, Title: textPointer(row.Title), Content: row.Content, CreatedAt: *timestampString(row.CreatedAt), TypeName: row.TypeName})
		}
	} else {
		createdAt, _ := time.Parse("2006-01-02T15:04:05.000Z", positions.ThoughtBefore.CreatedAt)
		rows, err := queries.ListNextMemoryThoughts(ctx, gen.ListNextMemoryThoughtsParams{
			UserID: userID, BeforeCreatedAt: pgtype.Timestamptz{Time: createdAt, Valid: true}, BeforeID: positions.ThoughtBefore.ID, RowLimit: limit,
		})
		if err != nil {
			return readmodels.MemoryPage{}, err
		}
		for _, row := range rows {
			thoughtRows = append(thoughtRows, readmodels.ThoughtRow{ID: row.ID, Title: textPointer(row.Title), Content: row.Content, CreatedAt: *timestampString(row.CreatedAt), TypeName: row.TypeName})
		}
	}
	return readmodels.MergeMemories(entries, thoughtRows, timeZone, positions)
}
