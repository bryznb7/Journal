package postgres

import (
	"context"
	"errors"
	"io"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"nowment/api/internal/daily"
	"nowment/api/internal/postgres/gen"
)

var errTransactionsUnavailable = errors.New("database does not support transactions")

const BackupSchemaVersion = 6

const backupBatchRows = 200

type BackupDocument struct {
	SchemaVersion int                  `json:"schemaVersion"`
	ExportedAt    string               `json:"exportedAt"`
	Settings      Settings             `json:"settings"`
	DailyEntries  []BackupDailyEntry   `json:"dailyEntries"`
	ThoughtTypes  []BackupThoughtType  `json:"thoughtTypes"`
	Thoughts      []BackupThought      `json:"thoughts"`
	WishlistItems []BackupWishlistItem `json:"wishlistItems"`
}

type BackupDailyEntry struct {
	Date      string  `json:"date"`
	Content   string  `json:"content"`
	Words     int     `json:"words"`
	Excerpt   string  `json:"excerpt"`
	Place     *string `json:"place"`
	CreatedAt string  `json:"createdAt"`
	UpdatedAt string  `json:"updatedAt"`
}

type BackupThoughtType struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

type BackupThought struct {
	ID        int64   `json:"id"`
	TypeID    *int64  `json:"typeId"`
	Title     *string `json:"title"`
	Content   string  `json:"content"`
	Words     int     `json:"words"`
	Excerpt   string  `json:"excerpt"`
	Place     *string `json:"place"`
	CreatedAt string  `json:"createdAt"`
	UpdatedAt string  `json:"updatedAt"`
}

type BackupWishlistItem struct {
	ID          int64   `json:"id"`
	Title       string  `json:"title"`
	Notes       string  `json:"notes"`
	Timeframe   string  `json:"timeframe"`
	Category    string  `json:"category"`
	Progress    int32   `json:"progress"`
	StartsOn    string  `json:"startsOn"`
	EndsOn      string  `json:"endsOn"`
	CompletedAt *string `json:"completedAt"`
	DroppedAt   *string `json:"droppedAt"`
	CreatedAt   string  `json:"createdAt"`
	UpdatedAt   string  `json:"updatedAt"`
}

type BackupCounts struct {
	DailyEntries  int `json:"dailyEntries"`
	ThoughtTypes  int `json:"thoughtTypes"`
	Thoughts      int `json:"thoughts"`
	WishlistItems int `json:"wishlistItems"`
}

type transactionStarter interface {
	Begin(context.Context) (pgx.Tx, error)
}

type snapshotStarter interface {
	BeginTx(context.Context, pgx.TxOptions) (pgx.Tx, error)
}

func (s *Store) beginSnapshot(ctx context.Context) (pgx.Tx, error) {
	switch db := s.db.(type) {
	case snapshotStarter:
		return db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	case transactionStarter:
		return db.Begin(ctx)
	}
	return nil, errTransactionsUnavailable
}

func (s *Store) WriteBackup(ctx context.Context, userID int64, now time.Time, out io.Writer) (int64, error) {
	if now.IsZero() {
		return 0, errors.New("invalid export date")
	}
	tx, err := s.beginSnapshot(ctx)
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	queries := gen.New(tx)
	rev, err := queries.ContentRev(ctx, userID)
	if err != nil {
		return 0, err
	}
	settings, err := (&Store{db: tx}).GetSettings(ctx, userID)
	if err != nil {
		return 0, err
	}
	document := newDocumentWriter(out, true)
	for _, field := range []struct {
		name  string
		value any
	}{
		{"schemaVersion", BackupSchemaVersion},
		{"exportedAt", now.UTC().Format("2006-01-02T15:04:05.000Z")},
		{"settings", settings},
	} {
		if err := document.field(field.name, field.value); err != nil {
			return 0, err
		}
	}
	if err := writeDailyEntries(ctx, queries, userID, document); err != nil {
		return 0, err
	}
	document.openList("thoughtTypes")
	typeRows, err := queries.BackupThoughtTypes(ctx, userID)
	if err != nil {
		return 0, err
	}
	for _, row := range typeRows {
		if err := document.item(BackupThoughtType{ID: row.ID, Name: row.Name}); err != nil {
			return 0, err
		}
	}
	document.closeList()
	document.openList("thoughts")
	if err := eachBatch(0, func(after int64) ([]gen.BackupThoughtsRow, error) {
		return queries.BackupThoughts(ctx, gen.BackupThoughtsParams{UserID: userID, After: after, BatchSize: backupBatchRows})
	}, func(row gen.BackupThoughtsRow) (int64, error) {
		return row.ID, document.item(BackupThought{
			ID: row.ID, TypeID: int8Pointer(row.TypeID), Title: textPointer(row.Title), Content: row.Content,
			Words: int(row.Words), Excerpt: row.Excerpt, Place: textPointer(row.Place),
			CreatedAt: *timestampString(row.CreatedAt), UpdatedAt: *timestampString(row.UpdatedAt),
		})
	}); err != nil {
		return 0, err
	}
	document.closeList()
	document.openList("wishlistItems")
	if err := eachBatch(0, func(after int64) ([]gen.BackupWishlistItemsRow, error) {
		return queries.BackupWishlistItems(ctx, gen.BackupWishlistItemsParams{UserID: userID, After: after, BatchSize: backupBatchRows})
	}, func(row gen.BackupWishlistItemsRow) (int64, error) {
		return row.ID, document.item(BackupWishlistItem{
			ID: row.ID, Title: row.Title, Notes: row.Notes, Timeframe: row.Timeframe, Category: row.Category, Progress: row.Progress,
			StartsOn: row.StartsOn.Time.Format(time.DateOnly), EndsOn: row.EndsOn.Time.Format(time.DateOnly),
			CompletedAt: timestampString(row.CompletedAt), DroppedAt: timestampString(row.DroppedAt),
			CreatedAt: *timestampString(row.CreatedAt), UpdatedAt: *timestampString(row.UpdatedAt),
		})
	}); err != nil {
		return 0, err
	}
	document.closeList()
	return rev, document.close()
}

type JournalExport struct {
	SchemaVersion int                `json:"schemaVersion"`
	DailyEntries  []BackupDailyEntry `json:"dailyEntries"`
}

func (s *Store) WriteJournal(ctx context.Context, userID int64, out io.Writer) error {
	tx, err := s.beginSnapshot(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	document := newDocumentWriter(out, false)
	if err := document.field("schemaVersion", BackupSchemaVersion); err != nil {
		return err
	}
	if err := writeDailyEntries(ctx, gen.New(tx), userID, document); err != nil {
		return err
	}
	return document.close()
}

func writeDailyEntries(ctx context.Context, queries *gen.Queries, userID int64, document *documentWriter) error {
	document.openList("dailyEntries")
	if err := eachBatch(pgtype.Date{InfinityModifier: pgtype.NegativeInfinity, Valid: true}, func(after pgtype.Date) ([]gen.BackupDailyEntriesRow, error) {
		return queries.BackupDailyEntries(ctx, gen.BackupDailyEntriesParams{UserID: userID, After: after, BatchSize: backupBatchRows})
	}, func(row gen.BackupDailyEntriesRow) (pgtype.Date, error) {
		return row.Date, document.item(BackupDailyEntry{
			Date: row.Date.Time.Format(time.DateOnly), Content: row.Content, Words: int(row.Words), Excerpt: row.Excerpt, Place: textPointer(row.Place),
			CreatedAt: *timestampString(row.CreatedAt), UpdatedAt: *timestampString(row.UpdatedAt),
		})
	}); err != nil {
		return err
	}
	document.closeList()
	return nil
}

func eachBatch[Key, Row any](after Key, read func(Key) ([]Row, error), write func(Row) (Key, error)) error {
	for {
		rows, err := read(after)
		if err != nil {
			return err
		}
		for _, row := range rows {
			if after, err = write(row); err != nil {
				return err
			}
		}
		if len(rows) < backupBatchRows {
			return nil
		}
	}
}

func (s *Store) RestoreBackup(ctx context.Context, userID int64, document BackupDocument) (BackupCounts, error) {
	starter, ok := s.db.(transactionStarter)
	if !ok {
		return BackupCounts{}, errTransactionsUnavailable
	}
	tx, err := starter.Begin(ctx)
	if err != nil {
		return BackupCounts{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	queries := gen.New(tx)
	if _, err := queries.LockBackupUser(ctx, userID); err != nil {
		return BackupCounts{}, err
	}
	if _, err := tx.Exec(ctx, "SET LOCAL nowment.recount_storage = on"); err != nil {
		return BackupCounts{}, err
	}
	for _, clear := range []func(context.Context, int64) error{
		queries.ClearBackupThoughts, queries.ClearBackupWishlistItems, queries.ClearBackupThoughtTypes, queries.ClearBackupDailyEntries,
	} {
		if err := clear(ctx, userID); err != nil {
			return BackupCounts{}, err
		}
	}
	for _, item := range document.DailyEntries {
		date, err := daily.Date(item.Date)
		if err != nil {
			return BackupCounts{}, err
		}
		createdAt, err := backupTimestamp(item.CreatedAt)
		if err != nil {
			return BackupCounts{}, err
		}
		updatedAt, err := backupTimestamp(item.UpdatedAt)
		if err != nil {
			return BackupCounts{}, err
		}
		if err := queries.RestoreDailyEntry(ctx, gen.RestoreDailyEntryParams{
			UserID: userID, Date: pgtype.Date{Time: date, Valid: true}, Content: item.Content, Words: int32(item.Words), Excerpt: item.Excerpt,
			Place: textFromPointer(item.Place), CreatedAt: createdAt, UpdatedAt: updatedAt,
		}); err != nil {
			return BackupCounts{}, err
		}
	}
	typeIDs := make(map[int64]int64, len(document.ThoughtTypes))
	for _, item := range document.ThoughtTypes {
		id, err := queries.RestoreThoughtType(ctx, gen.RestoreThoughtTypeParams{UserID: userID, Name: item.Name})
		if err != nil {
			return BackupCounts{}, err
		}
		typeIDs[item.ID] = id
	}
	for _, item := range document.Thoughts {
		createdAt, err := backupTimestamp(item.CreatedAt)
		if err != nil {
			return BackupCounts{}, err
		}
		updatedAt, err := backupTimestamp(item.UpdatedAt)
		if err != nil {
			return BackupCounts{}, err
		}
		var typeID *int64
		if item.TypeID != nil {
			value := typeIDs[*item.TypeID]
			typeID = &value
		}
		if err := queries.RestoreThought(ctx, gen.RestoreThoughtParams{
			UserID: userID, TypeID: int8FromPointer(typeID), Title: textFromPointer(item.Title), Content: item.Content,
			Words: int32(item.Words), Excerpt: item.Excerpt, Place: textFromPointer(item.Place), CreatedAt: createdAt, UpdatedAt: updatedAt,
		}); err != nil {
			return BackupCounts{}, err
		}
	}
	for _, item := range document.WishlistItems {
		startsOn, err := daily.Date(item.StartsOn)
		if err != nil {
			return BackupCounts{}, err
		}
		endsOn, err := daily.Date(item.EndsOn)
		if err != nil {
			return BackupCounts{}, err
		}
		completedAt, err := backupNullableTimestamp(item.CompletedAt)
		if err != nil {
			return BackupCounts{}, err
		}
		droppedAt, err := backupNullableTimestamp(item.DroppedAt)
		if err != nil {
			return BackupCounts{}, err
		}
		createdAt, err := backupTimestamp(item.CreatedAt)
		if err != nil {
			return BackupCounts{}, err
		}
		updatedAt, err := backupTimestamp(item.UpdatedAt)
		if err != nil {
			return BackupCounts{}, err
		}
		if err := queries.RestoreWishlistItem(ctx, gen.RestoreWishlistItemParams{
			UserID: userID, Title: item.Title, Notes: item.Notes, Category: item.Category, Progress: item.Progress,
			StartsOn: pgtype.Date{Time: startsOn, Valid: true}, EndsOn: pgtype.Date{Time: endsOn, Valid: true},
			CompletedAt: completedAt, DroppedAt: droppedAt, CreatedAt: createdAt, UpdatedAt: updatedAt,
		}); err != nil {
			return BackupCounts{}, err
		}
	}
	birthDate, err := dateFromString(document.Settings.BirthDate)
	if err != nil {
		return BackupCounts{}, err
	}
	if err := queries.RestoreSettings(ctx, gen.RestoreSettingsParams{
		UserID: userID, AppearanceMode: document.Settings.AppearanceMode, AccentColor: document.Settings.AccentColor, BirthDate: birthDate,
	}); err != nil {
		return BackupCounts{}, err
	}
	if _, err := tx.Exec(ctx, "SET LOCAL nowment.recount_storage = off"); err != nil {
		return BackupCounts{}, err
	}
	bytes, err := queries.UserStorageBytes(ctx, userID)
	if err != nil {
		return BackupCounts{}, err
	}
	if err := queries.SetStorageBytes(ctx, gen.SetStorageBytesParams{ID: userID, StorageBytes: bytes}); err != nil {
		return BackupCounts{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return BackupCounts{}, err
	}
	return BackupCounts{
		DailyEntries: len(document.DailyEntries), ThoughtTypes: len(document.ThoughtTypes),
		Thoughts: len(document.Thoughts), WishlistItems: len(document.WishlistItems),
	}, nil
}

func backupTimestamp(value string) (pgtype.Timestamptz, error) {
	parsed, ok := daily.Timestamp(value)
	if !ok {
		return pgtype.Timestamptz{}, errors.New("invalid backup timestamp")
	}
	return pgtype.Timestamptz{Time: parsed, Valid: true}, nil
}

func backupNullableTimestamp(value *string) (pgtype.Timestamptz, error) {
	if value == nil {
		return pgtype.Timestamptz{}, nil
	}
	return backupTimestamp(*value)
}
