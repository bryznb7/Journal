package postgres

import (
	"context"
	"errors"
	"time"

	"daybook/api/internal/daily"
	"daybook/api/internal/postgres/gen"
	"daybook/api/internal/wishlist"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

func (s *Store) GetWishlistItem(ctx context.Context, userID, id int64, today string) (wishlist.WishlistItem, error) {
	if _, err := daily.Date(today); err != nil {
		return wishlist.WishlistItem{}, wishlist.ErrInvalidDate
	}
	row, err := gen.New(s.db).GetWishlistItem(ctx, gen.GetWishlistItemParams{UserID: userID, ID: id})
	if errors.Is(err, pgx.ErrNoRows) {
		return wishlist.WishlistItem{}, wishlist.ErrMissing
	}
	if err != nil {
		return wishlist.WishlistItem{}, err
	}
	return wishlistFromRow(row.ID, row.Title, row.Notes, row.Category, row.Progress, row.StartsOn, row.EndsOn, row.CompletedAt, row.DroppedAt, row.CreatedAt, row.UpdatedAt, today), nil
}

func (s *Store) CreateWishlistItem(ctx context.Context, userID int64, input wishlist.Input, now time.Time, today string) (wishlist.WishlistItem, error) {
	if now.IsZero() {
		return wishlist.WishlistItem{}, wishlist.ErrInvalidItem
	}
	if _, err := daily.Date(today); err != nil {
		return wishlist.WishlistItem{}, wishlist.ErrInvalidDate
	}
	params, err := wishlistCreateParams(userID, input, now)
	if err != nil {
		return wishlist.WishlistItem{}, err
	}
	var id int64
	err = s.withCap(ctx, userID, func(queries *gen.Queries) (err error) {
		id, err = queries.CreateWishlistItem(ctx, params)
		return err
	})
	if err != nil {
		return wishlist.WishlistItem{}, err
	}
	return s.GetWishlistItem(ctx, userID, id, today)
}

func (s *Store) UpdateWishlistItem(ctx context.Context, userID, id int64, input wishlist.Input, now time.Time, today string) (wishlist.WishlistItem, error) {
	if now.IsZero() {
		return wishlist.WishlistItem{}, wishlist.ErrInvalidItem
	}
	if _, err := daily.Date(today); err != nil {
		return wishlist.WishlistItem{}, wishlist.ErrInvalidDate
	}
	startsOn, err := dateValue(input.StartsOn)
	if err != nil {
		return wishlist.WishlistItem{}, err
	}
	endsOn, err := dateValue(input.EndsOn)
	if err != nil {
		return wishlist.WishlistItem{}, err
	}
	completedAt, err := timestampValue(input.CompletedAt)
	if err != nil {
		return wishlist.WishlistItem{}, err
	}
	droppedAt, err := timestampValue(input.DroppedAt)
	if err != nil {
		return wishlist.WishlistItem{}, err
	}
	err = s.withCap(ctx, userID, func(queries *gen.Queries) error {
		_, err := queries.UpdateWishlistItem(ctx, gen.UpdateWishlistItemParams{
			UserID: userID, ID: id, Title: input.Title, Notes: input.Notes, Category: input.Category, Progress: input.Progress,
			StartsOn: startsOn, EndsOn: endsOn, CompletedAt: completedAt, DroppedAt: droppedAt,
			UpdatedAt: pgtype.Timestamptz{Time: now.UTC(), Valid: true},
		})
		return err
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return wishlist.WishlistItem{}, wishlist.ErrMissing
	}
	if err != nil {
		return wishlist.WishlistItem{}, err
	}
	return s.GetWishlistItem(ctx, userID, id, today)
}

func (s *Store) DeleteWishlistItem(ctx context.Context, userID, id int64) error {
	count, err := gen.New(s.db).DeleteWishlistItem(ctx, gen.DeleteWishlistItemParams{UserID: userID, ID: id})
	if err == nil && count == 0 {
		return wishlist.ErrMissing
	}
	return err
}

func (s *Store) ListWishlistItems(ctx context.Context, userID int64, today string) ([]wishlist.WishlistItem, error) {
	if _, err := daily.Date(today); err != nil {
		return nil, wishlist.ErrInvalidDate
	}
	rows, err := gen.New(s.db).ListWishlistItems(ctx, userID)
	if err != nil {
		return nil, err
	}
	values := make([]wishlist.WishlistItem, len(rows))
	for index, row := range rows {
		values[index] = wishlistFromRow(row.ID, row.Title, row.Notes, row.Category, row.Progress, row.StartsOn, row.EndsOn, row.CompletedAt, row.DroppedAt, row.CreatedAt, row.UpdatedAt, today)
	}
	return values, nil
}

func wishlistCreateParams(userID int64, input wishlist.Input, now time.Time) (gen.CreateWishlistItemParams, error) {
	startsOn, err := dateValue(input.StartsOn)
	if err != nil {
		return gen.CreateWishlistItemParams{}, err
	}
	endsOn, err := dateValue(input.EndsOn)
	if err != nil {
		return gen.CreateWishlistItemParams{}, err
	}
	completedAt, err := timestampValue(input.CompletedAt)
	if err != nil {
		return gen.CreateWishlistItemParams{}, err
	}
	droppedAt, err := timestampValue(input.DroppedAt)
	if err != nil {
		return gen.CreateWishlistItemParams{}, err
	}
	return gen.CreateWishlistItemParams{
		UserID: userID, Title: input.Title, Notes: input.Notes, Category: input.Category, Progress: input.Progress,
		StartsOn: startsOn, EndsOn: endsOn, CompletedAt: completedAt, DroppedAt: droppedAt,
		CreatedAt: pgtype.Timestamptz{Time: now.UTC(), Valid: true},
	}, nil
}

func wishlistFromRow(id int64, title, notes, category string, progress int32, startsOn, endsOn pgtype.Date, completedAt, droppedAt, createdAt, updatedAt pgtype.Timestamptz, today string) wishlist.WishlistItem {
	input := wishlist.Input{
		StartsOn: startsOn.Time.Format(time.DateOnly), EndsOn: endsOn.Time.Format(time.DateOnly),
		CompletedAt: timestampString(completedAt), DroppedAt: timestampString(droppedAt),
	}
	return wishlist.WishlistItem{
		ID: id, Title: title, Notes: notes, Category: category, Progress: progress,
		StartsOn: input.StartsOn, EndsOn: input.EndsOn, CompletedAt: input.CompletedAt, DroppedAt: input.DroppedAt,
		CreatedAt: *timestampString(createdAt), UpdatedAt: *timestampString(updatedAt), State: wishlist.State(input, today),
	}
}

func dateValue(value string) (pgtype.Date, error) {
	parsed, err := daily.Date(value)
	if err != nil {
		return pgtype.Date{}, wishlist.ErrInvalidDate
	}
	return pgtype.Date{Time: parsed, Valid: true}, nil
}

func timestampValue(value *string) (pgtype.Timestamptz, error) {
	if value == nil {
		return pgtype.Timestamptz{}, nil
	}
	parsed, err := time.Parse("2006-01-02T15:04:05.000Z", *value)
	if err != nil || parsed.UTC().Format("2006-01-02T15:04:05.000Z") != *value {
		return pgtype.Timestamptz{}, wishlist.ErrInvalidItem
	}
	return pgtype.Timestamptz{Time: parsed, Valid: true}, nil
}
