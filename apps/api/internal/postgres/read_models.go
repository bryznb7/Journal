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

func (s *Store) SearchAll(ctx context.Context, userID int64, params readmodels.SearchParams) (readmodels.SearchResult, error) {
	queries := gen.New(s.db)
	result := readmodels.SearchResult{Journal: []daily.DailyEntry{}, Thoughts: []thoughts.Thought{}, Wishlist: []wishlist.WishlistItem{}}
	keep := int(params.RowLimit) - 1
	wants := func(section string) bool { return params.Section == "" || params.Section == section }
	if wants("journal") {
		rows, err := queries.SearchJournal(ctx, gen.SearchJournalParams{
			UserID: userID, Pattern: textFromPointer(params.Pattern), Tsq: textFromPointer(params.TSQuery),
			FromDate: dateFromTime(params.FromDate), ToDate: dateFromTime(params.ToDate), TagPattern: textFromPointer(params.TagPattern), RowLimit: params.RowLimit,
		})
		if err != nil {
			return readmodels.SearchResult{}, err
		}
		result.More.Journal = len(rows) > keep
		for _, row := range rows[:min(len(rows), keep)] {
			result.Journal = append(result.Journal, journalEntry(row.Date, row.Content, row.CreatedAt, row.UpdatedAt))
		}
	}
	if wants("thoughts") {
		rows, err := queries.SearchAllThoughts(ctx, gen.SearchAllThoughtsParams{
			UserID: userID, Pattern: textFromPointer(params.Pattern), Tsq: textFromPointer(params.TSQuery),
			CreatedFrom: timestamptzFromTime(params.CreatedFrom), CreatedTo: timestamptzFromTime(params.CreatedTo), TagPattern: textFromPointer(params.TagPattern), RowLimit: params.RowLimit,
		})
		if err != nil {
			return readmodels.SearchResult{}, err
		}
		result.More.Thoughts = len(rows) > keep
		for _, row := range rows[:min(len(rows), keep)] {
			result.Thoughts = append(result.Thoughts, thoughtFromRow(row.ID, row.TypeID, row.TypeName, row.Title, row.Content, row.CreatedAt, row.UpdatedAt))
		}
	}
	if wants("wishlist") && params.FromDate == nil && params.ToDate == nil && params.TagPattern == nil {
		rows, err := queries.SearchWishlist(ctx, gen.SearchWishlistParams{UserID: userID, Pattern: *params.Pattern, RowLimit: params.RowLimit})
		if err != nil {
			return readmodels.SearchResult{}, err
		}
		result.More.Wishlist = len(rows) > keep
		for _, row := range rows[:min(len(rows), keep)] {
			result.Wishlist = append(result.Wishlist, wishlistFromRow(row.ID, row.Title, row.Notes, row.Category, row.Progress, row.StartsOn, row.EndsOn, row.CompletedAt, row.DroppedAt, row.CreatedAt, row.UpdatedAt, params.Today))
		}
	}
	return result, nil
}

func dateFromTime(value *time.Time) pgtype.Date {
	if value == nil {
		return pgtype.Date{}
	}
	return pgtype.Date{Time: *value, Valid: true}
}

func timestamptzFromTime(value *time.Time) pgtype.Timestamptz {
	if value == nil {
		return pgtype.Timestamptz{}
	}
	return pgtype.Timestamptz{Time: *value, Valid: true}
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

func (s *Store) ListOnThisDay(ctx context.Context, userID int64, params readmodels.OnThisDayParams) (readmodels.OnThisDay, error) {
	queries := gen.New(s.db)
	bounds, err := queries.GetOnThisDayBounds(ctx, userID)
	if err != nil {
		return readmodels.OnThisDay{}, err
	}
	entries := []readmodels.JournalRow{}
	if bounds.FirstDate.Valid && bounds.LastDate.Valid {
		dates := []pgtype.Date{}
		for _, date := range params.EntryDates(bounds.FirstDate.Time, bounds.LastDate.Time) {
			dates = append(dates, pgtype.Date{Time: date, Valid: true})
		}
		if len(dates) > 0 {
			entryRows, err := queries.ListOnThisDayEntries(ctx, gen.ListOnThisDayEntriesParams{UserID: userID, Dates: dates})
			if err != nil {
				return readmodels.OnThisDay{}, err
			}
			for _, row := range entryRows {
				entries = append(entries, readmodels.JournalRow{Date: row.Date.Time.Format(time.DateOnly), Content: row.Content})
			}
		}
	}
	memoryThoughts := []readmodels.ThoughtRow{}
	if bounds.FirstCreatedAt.Valid && bounds.LastCreatedAt.Valid {
		spans := []pgtype.Range[pgtype.Timestamptz]{}
		for _, span := range params.ThoughtSpans(bounds.FirstCreatedAt.Time, bounds.LastCreatedAt.Time) {
			spans = append(spans, pgtype.Range[pgtype.Timestamptz]{
				Lower: pgtype.Timestamptz{Time: span.Start, Valid: true}, Upper: pgtype.Timestamptz{Time: span.End, Valid: true},
				LowerType: pgtype.Inclusive, UpperType: pgtype.Exclusive, Valid: true,
			})
		}
		if len(spans) > 0 {
			thoughtRows, err := queries.ListOnThisDayThoughts(ctx, gen.ListOnThisDayThoughtsParams{
				Spans: spans, UserID: userID, Before: pgtype.Timestamptz{Time: params.Before, Valid: true}, TimeZone: params.TimeZone, Days: params.Days,
			})
			if err != nil {
				return readmodels.OnThisDay{}, err
			}
			for _, row := range thoughtRows {
				memoryThoughts = append(memoryThoughts, readmodels.ThoughtRow{ID: row.ID, Title: textPointer(row.Title), Content: row.Content, CreatedAt: *timestampString(row.CreatedAt), TypeName: row.TypeName})
			}
		}
	}
	page, err := readmodels.MergeMemories(entries, memoryThoughts, params.TimeZone, readmodels.Cursor{})
	if err != nil {
		return readmodels.OnThisDay{}, err
	}
	return readmodels.OnThisDay{Items: page.Items}, nil
}

func (s *Store) ListWrittenDays(ctx context.Context, userID int64) (readmodels.WrittenDays, error) {
	rows, err := gen.New(s.db).ListWrittenDates(ctx, userID)
	if err != nil {
		return readmodels.WrittenDays{}, err
	}
	dates := make([]string, len(rows))
	for index, row := range rows {
		dates[index] = row.Time.Format(time.DateOnly)
	}
	return readmodels.WrittenDays{Dates: dates}, nil
}

func (s *Store) GetYearReview(ctx context.Context, userID int64, year int) (readmodels.YearReview, error) {
	rows, err := gen.New(s.db).ListDashboardEntries(ctx, gen.ListDashboardEntriesParams{
		UserID: userID, Date: pgtype.Date{Time: time.Date(year, 1, 1, 0, 0, 0, 0, time.UTC), Valid: true}, Date_2: pgtype.Date{Time: time.Date(year+1, 1, 1, 0, 0, 0, 0, time.UTC), Valid: true},
	})
	if err != nil {
		return readmodels.YearReview{}, err
	}
	entries := make([]readmodels.JournalRow, len(rows))
	for index, row := range rows {
		entries[index] = readmodels.JournalRow{Date: row.Date.Time.Format(time.DateOnly), Content: row.Content}
	}
	return readmodels.SummarizeYear(year, entries), nil
}
