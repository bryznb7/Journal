package postgres

import (
	"context"
	"errors"
	"time"

	"daybook/api/internal/media"
	"daybook/api/internal/postgres/gen"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

type NewMedia struct {
	ID         string
	Kind       string
	Date       *string
	ThoughtID  *int64
	Bytes      int64
	ThumbBytes int64
	Meta       string
	CreatedAt  time.Time
}

func (s *Store) mediaCap() int64 {
	if s.mediaCapBytes > 0 {
		return s.mediaCapBytes
	}
	return media.MaxAccountBytes
}

func (s *Store) AddMedia(ctx context.Context, userID int64, item NewMedia) (media.Item, error) {
	date, err := dateFromString(item.Date)
	if err != nil {
		return media.Item{}, media.ErrInvalid
	}
	thought := pgtype.Int8{}
	if item.ThoughtID != nil {
		thought = pgtype.Int8{Int64: *item.ThoughtID, Valid: true}
	}
	err = s.inTransaction(ctx, func(queries *gen.Queries) error {
		used, err := queries.LockMediaBytes(ctx, userID)
		if err != nil {
			return err
		}
		if used+item.Bytes+item.ThumbBytes > s.mediaCap() {
			return media.ErrFull
		}
		if thought.Valid {
			owned, err := queries.ThoughtBelongsTo(ctx, gen.ThoughtBelongsToParams{UserID: userID, ID: thought.Int64})
			if err != nil {
				return err
			}
			if !owned {
				return media.ErrNoOwner
			}
		}
		_, err = queries.InsertMedia(ctx, gen.InsertMediaParams{
			UserID: userID, ID: item.ID, Kind: item.Kind, EntryDate: date, ThoughtID: thought,
			Bytes: item.Bytes, ThumbBytes: item.ThumbBytes, Meta: item.Meta, CreatedAt: stamp(item.CreatedAt),
		})
		if errors.Is(err, pgx.ErrNoRows) {
			return media.ErrExists
		}
		return err
	})
	if err != nil {
		return media.Item{}, err
	}
	return mediaItem(item.ID, item.Kind, date, thought, item.Bytes, item.ThumbBytes, item.Meta, stamp(item.CreatedAt)), nil
}

func (s *Store) ListMedia(ctx context.Context, userID int64, filter media.Filter) ([]media.Item, error) {
	queries := gen.New(s.db)
	items := []media.Item{}
	switch {
	case filter.Date != nil:
		date, err := dateFromString(filter.Date)
		if err != nil {
			return nil, media.ErrInvalid
		}
		rows, err := queries.ListMediaForDate(ctx, gen.ListMediaForDateParams{UserID: userID, EntryDate: date})
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			items = append(items, mediaItem(row.ID, row.Kind, row.EntryDate, row.ThoughtID, row.Bytes, row.ThumbBytes, row.Meta, row.CreatedAt))
		}
	case filter.ThoughtID != nil:
		rows, err := queries.ListMediaForThought(ctx, gen.ListMediaForThoughtParams{UserID: userID, ThoughtID: pgtype.Int8{Int64: *filter.ThoughtID, Valid: true}})
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			items = append(items, mediaItem(row.ID, row.Kind, row.EntryDate, row.ThoughtID, row.Bytes, row.ThumbBytes, row.Meta, row.CreatedAt))
		}
	case filter.From != nil && filter.To != nil:
		from, err := dateFromString(filter.From)
		if err != nil {
			return nil, media.ErrInvalid
		}
		to, err := dateFromString(filter.To)
		if err != nil {
			return nil, media.ErrInvalid
		}
		rows, err := queries.ListMediaForRange(ctx, gen.ListMediaForRangeParams{UserID: userID, FromDate: from, ToDate: to})
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			items = append(items, mediaItem(row.ID, row.Kind, row.EntryDate, row.ThoughtID, row.Bytes, row.ThumbBytes, row.Meta, row.CreatedAt))
		}
	default:
		rows, err := queries.ListAllMedia(ctx, userID)
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			items = append(items, mediaItem(row.ID, row.Kind, row.EntryDate, row.ThoughtID, row.Bytes, row.ThumbBytes, row.Meta, row.CreatedAt))
		}
	}
	return items, nil
}

func (s *Store) GetMedia(ctx context.Context, userID int64, id string) (media.Item, error) {
	row, err := gen.New(s.db).GetMedia(ctx, gen.GetMediaParams{UserID: userID, ID: id})
	if errors.Is(err, pgx.ErrNoRows) {
		return media.Item{}, media.ErrNotFound
	}
	if err != nil {
		return media.Item{}, err
	}
	return mediaItem(row.ID, row.Kind, row.EntryDate, row.ThoughtID, row.Bytes, row.ThumbBytes, row.Meta, row.CreatedAt), nil
}

func (s *Store) DeleteMedia(ctx context.Context, userID int64, id string) error {
	count, err := gen.New(s.db).DeleteMedia(ctx, gen.DeleteMediaParams{UserID: userID, ID: id})
	if err != nil {
		return err
	}
	if count == 0 {
		return media.ErrNotFound
	}
	return nil
}

func (s *Store) MediaUsage(ctx context.Context, userID int64) (media.Usage, error) {
	used, err := gen.New(s.db).MediaUsage(ctx, userID)
	if err != nil {
		return media.Usage{}, err
	}
	return media.Usage{Used: used, Cap: s.mediaCap()}, nil
}

func (s *Store) KnownMediaIDs(ctx context.Context, userID int64) (map[string]bool, bool, error) {
	queries := gen.New(s.db)
	exists, err := queries.UserExists(ctx, userID)
	if err != nil || !exists {
		return nil, false, err
	}
	ids, err := queries.MediaIDs(ctx, userID)
	if err != nil {
		return nil, true, err
	}
	known := make(map[string]bool, len(ids))
	for _, id := range ids {
		known[id] = true
	}
	return known, true, nil
}

func mediaItem(id, kind string, date pgtype.Date, thought pgtype.Int8, bytes, thumbBytes int64, meta string, createdAt pgtype.Timestamptz) media.Item {
	item := media.Item{ID: id, Kind: kind, Date: stringFromDate(date), Bytes: bytes, ThumbBytes: thumbBytes, Meta: meta}
	if thought.Valid {
		value := thought.Int64
		item.ThoughtID = &value
	}
	if created := timestampString(createdAt); created != nil {
		item.CreatedAt = *created
	}
	return item
}
