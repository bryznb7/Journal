package postgres

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"nowment/api/internal/daily"
	"nowment/api/internal/postgres/gen"
)

var errTransactionsUnavailable = errors.New("database does not support transactions")

const BackupSchemaVersion = 6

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

func (s *Store) ExportBackup(ctx context.Context, userID int64, now time.Time) (BackupDocument, error) {
	if now.IsZero() {
		return BackupDocument{}, errors.New("invalid export date")
	}
	var tx pgx.Tx
	var err error
	switch db := s.db.(type) {
	case snapshotStarter:
		tx, err = db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	case transactionStarter:
		tx, err = db.Begin(ctx)
	default:
		return BackupDocument{}, errTransactionsUnavailable
	}
	if err != nil {
		return BackupDocument{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	queries := gen.New(tx)
	settings, err := (&Store{db: tx}).GetSettings(ctx, userID)
	if err != nil {
		return BackupDocument{}, err
	}
	dailyRows, err := queries.BackupDailyEntries(ctx, userID)
	if err != nil {
		return BackupDocument{}, err
	}
	typeRows, err := queries.BackupThoughtTypes(ctx, userID)
	if err != nil {
		return BackupDocument{}, err
	}
	thoughtRows, err := queries.BackupThoughts(ctx, userID)
	if err != nil {
		return BackupDocument{}, err
	}
	wishlistRows, err := queries.BackupWishlistItems(ctx, userID)
	if err != nil {
		return BackupDocument{}, err
	}
	document := BackupDocument{
		SchemaVersion: BackupSchemaVersion, ExportedAt: now.UTC().Format("2006-01-02T15:04:05.000Z"), Settings: settings,
		DailyEntries: backupDailyEntries(dailyRows), ThoughtTypes: make([]BackupThoughtType, len(typeRows)),
		Thoughts: make([]BackupThought, len(thoughtRows)), WishlistItems: make([]BackupWishlistItem, len(wishlistRows)),
	}
	for index, row := range typeRows {
		document.ThoughtTypes[index] = BackupThoughtType{ID: row.ID, Name: row.Name}
	}
	for index, row := range thoughtRows {
		document.Thoughts[index] = BackupThought{
			ID: row.ID, TypeID: int8Pointer(row.TypeID), Title: textPointer(row.Title), Content: row.Content,
			Words: int(row.Words), Excerpt: row.Excerpt, Place: textPointer(row.Place),
			CreatedAt: *timestampString(row.CreatedAt), UpdatedAt: *timestampString(row.UpdatedAt),
		}
	}
	for index, row := range wishlistRows {
		document.WishlistItems[index] = BackupWishlistItem{
			ID: row.ID, Title: row.Title, Notes: row.Notes, Timeframe: row.Timeframe, Category: row.Category, Progress: row.Progress,
			StartsOn: row.StartsOn.Time.Format(time.DateOnly), EndsOn: row.EndsOn.Time.Format(time.DateOnly),
			CompletedAt: timestampString(row.CompletedAt), DroppedAt: timestampString(row.DroppedAt),
			CreatedAt: *timestampString(row.CreatedAt), UpdatedAt: *timestampString(row.UpdatedAt),
		}
	}
	return document, nil
}

type JournalExport struct {
	SchemaVersion int                `json:"schemaVersion"`
	DailyEntries  []BackupDailyEntry `json:"dailyEntries"`
}

func (s *Store) ExportJournal(ctx context.Context, userID int64, days *daily.Range) (JournalExport, error) {
	rows, err := s.exportedDays(ctx, userID, days)
	if err != nil {
		return JournalExport{}, err
	}
	return JournalExport{SchemaVersion: BackupSchemaVersion, DailyEntries: backupDailyEntries(rows)}, nil
}

func (s *Store) exportedDays(ctx context.Context, userID int64, days *daily.Range) ([]gen.BackupDailyEntriesRow, error) {
	if days == nil {
		return gen.New(s.db).BackupDailyEntries(ctx, userID)
	}
	ranged, err := gen.New(s.db).ExportDaysInRange(ctx, gen.ExportDaysInRangeParams{
		UserID: userID, FromDate: pgtype.Date{Time: days.From, Valid: true}, ToDate: pgtype.Date{Time: days.To, Valid: true},
	})
	rows := make([]gen.BackupDailyEntriesRow, len(ranged))
	for index, row := range ranged {
		rows[index] = gen.BackupDailyEntriesRow(row)
	}
	return rows, err
}

func backupDailyEntries(rows []gen.BackupDailyEntriesRow) []BackupDailyEntry {
	entries := make([]BackupDailyEntry, len(rows))
	for index, row := range rows {
		entries[index] = BackupDailyEntry{
			Date: row.Date.Time.Format(time.DateOnly), Content: row.Content, Words: int(row.Words), Excerpt: row.Excerpt, Place: textPointer(row.Place),
			CreatedAt: *timestampString(row.CreatedAt), UpdatedAt: *timestampString(row.UpdatedAt),
		}
	}
	return entries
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
