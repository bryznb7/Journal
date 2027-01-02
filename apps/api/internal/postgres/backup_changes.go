package postgres

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"hash/fnv"
	"reflect"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"nowment/api/internal/envelope"
	"nowment/api/internal/postgres/gen"
)

const (
	markedEnvelopeChars   = len(envelope.Prefix) + 16
	backupRowBytes        = 1024
	maxBackupChangesBytes = 8 * 1024 * 1024
)

var ErrTooManyBackupChanges = errors.New("too much of the journal changed")

type BackupChanges struct {
	BackupDocument
	Removed []int  `json:"removed"`
	Digest  string `json:"digest"`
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

func (s *Store) BackupVersion(ctx context.Context, userID int64) (string, error) {
	return backupVersion(ctx, gen.New(s.db), userID)
}

func backupVersion(ctx context.Context, queries *gen.Queries, userID int64) (string, error) {
	rev, err := queries.ContentRev(ctx, userID)
	if err != nil {
		return "", err
	}
	fingerprint, err := queries.BackupFingerprint(ctx, userID)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%d-%016x", rev, uint64(fingerprint)), nil
}

func backupDailyEntry(row gen.BackupDailyEntriesRow) BackupDailyEntry {
	return BackupDailyEntry{
		Date: row.Date.Time.Format(time.DateOnly), Content: row.Content, Words: int(row.Words), Excerpt: row.Excerpt, Place: textPointer(row.Place),
		CreatedAt: *timestampString(row.CreatedAt), UpdatedAt: *timestampString(row.UpdatedAt),
	}
}

func backupThought(row gen.BackupThoughtsRow) BackupThought {
	return BackupThought{
		ID: row.ID, TypeID: int8Pointer(row.TypeID), Title: textPointer(row.Title), Content: row.Content,
		Words: int(row.Words), Excerpt: row.Excerpt, Place: textPointer(row.Place),
		CreatedAt: *timestampString(row.CreatedAt), UpdatedAt: *timestampString(row.UpdatedAt),
	}
}

func backupWishlistItem(row gen.BackupWishlistItemsRow) BackupWishlistItem {
	return BackupWishlistItem{
		ID: row.ID, Title: row.Title, Notes: row.Notes, Timeframe: row.Timeframe, Category: row.Category, Progress: row.Progress,
		StartsOn: row.StartsOn.Time.Format(time.DateOnly), EndsOn: row.EndsOn.Time.Format(time.DateOnly),
		CompletedAt: timestampString(row.CompletedAt), DroppedAt: timestampString(row.DroppedAt),
		CreatedAt: *timestampString(row.CreatedAt), UpdatedAt: *timestampString(row.UpdatedAt),
	}
}

func backupRowMark(list string, row any) []byte {
	mark := append([]byte(list), 0)
	fields := reflect.ValueOf(row)
	for index := range fields.NumField() {
		field := fields.Field(index)
		if field.Kind() == reflect.Pointer {
			field = field.Elem()
		}
		if field.IsValid() {
			text := fmt.Sprint(field.Interface())
			if strings.HasPrefix(text, envelope.Prefix) {
				text = text[:min(len(text), markedEnvelopeChars)]
			}
			mark = append(append(mark, '+'), text...)
		}
		mark = append(mark, 0)
	}
	return append(mark, '\n')
}

func backupRowHash(mark []byte) uint32 {
	hash := fnv.New32a()
	_, _ = hash.Write(mark)
	return hash.Sum32()
}

func (s *Store) BackupChanges(ctx context.Context, userID int64, known []uint32, now time.Time) (BackupChanges, string, error) {
	tx, err := s.beginSnapshot(ctx)
	if err != nil {
		return BackupChanges{}, "", err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	queries := gen.New(tx)
	version, err := backupVersion(ctx, queries, userID)
	if err != nil {
		return BackupChanges{}, "", err
	}
	settings, err := (&Store{db: tx}).GetSettings(ctx, userID)
	if err != nil {
		return BackupChanges{}, "", err
	}
	changes := BackupChanges{
		BackupDocument: BackupDocument{
			SchemaVersion: BackupSchemaVersion, ExportedAt: now.UTC().Format("2006-01-02T15:04:05.000Z"), Settings: settings,
			DailyEntries: []BackupDailyEntry{}, ThoughtTypes: []BackupThoughtType{}, Thoughts: []BackupThought{}, WishlistItems: []BackupWishlistItem{},
		},
		Removed: []int{},
	}
	kept := make(map[uint32]bool, len(known))
	for _, hash := range known {
		kept[hash] = false
	}
	digest := sha256.New()
	bytes := 0
	changed := func(list string, row any, contentBytes int32) bool {
		mark := backupRowMark(list, row)
		_, _ = digest.Write(mark)
		hash := backupRowHash(mark)
		if _, ok := kept[hash]; ok {
			kept[hash] = true
			return false
		}
		bytes += backupRowBytes + int(contentBytes)
		return true
	}

	dayMarks, err := queries.BackupDailyEntryMarks(ctx, userID)
	if err != nil {
		return BackupChanges{}, "", err
	}
	dates := []pgtype.Date{}
	for _, row := range dayMarks {
		if changed("dailyEntries", backupDailyEntry(gen.BackupDailyEntriesRow{
			Date: row.Date, Content: row.Content, Words: row.Words, Excerpt: row.Excerpt, Place: row.Place, CreatedAt: row.CreatedAt, UpdatedAt: row.UpdatedAt,
		}), row.ContentBytes) {
			dates = append(dates, row.Date)
		}
	}
	typeRows, err := queries.BackupThoughtTypes(ctx, userID)
	if err != nil {
		return BackupChanges{}, "", err
	}
	for _, row := range typeRows {
		if item := BackupThoughtType(row); changed("thoughtTypes", item, 0) {
			changes.ThoughtTypes = append(changes.ThoughtTypes, item)
		}
	}
	thoughtMarks, err := queries.BackupThoughtMarks(ctx, userID)
	if err != nil {
		return BackupChanges{}, "", err
	}
	ids := []int64{}
	for _, row := range thoughtMarks {
		if changed("thoughts", backupThought(gen.BackupThoughtsRow{
			ID: row.ID, TypeID: row.TypeID, Title: row.Title, Content: row.Content, Words: row.Words, Excerpt: row.Excerpt, Place: row.Place, CreatedAt: row.CreatedAt, UpdatedAt: row.UpdatedAt,
		}), row.ContentBytes) {
			ids = append(ids, row.ID)
		}
	}
	wishlistRows, err := queries.BackupWishlistItems(ctx, userID)
	if err != nil {
		return BackupChanges{}, "", err
	}
	for _, row := range wishlistRows {
		if item := backupWishlistItem(row); changed("wishlistItems", item, int32(len(row.Notes))) {
			changes.WishlistItems = append(changes.WishlistItems, item)
		}
	}
	if bytes > maxBackupChangesBytes {
		return BackupChanges{}, "", ErrTooManyBackupChanges
	}

	if len(dates) > 0 {
		rows, err := queries.BackupChangedDailyEntries(ctx, gen.BackupChangedDailyEntriesParams{UserID: userID, Dates: dates})
		if err != nil {
			return BackupChanges{}, "", err
		}
		for _, row := range rows {
			changes.DailyEntries = append(changes.DailyEntries, backupDailyEntry(gen.BackupDailyEntriesRow(row)))
		}
	}
	if len(ids) > 0 {
		rows, err := queries.BackupChangedThoughts(ctx, gen.BackupChangedThoughtsParams{UserID: userID, Ids: ids})
		if err != nil {
			return BackupChanges{}, "", err
		}
		for _, row := range rows {
			changes.Thoughts = append(changes.Thoughts, backupThought(gen.BackupThoughtsRow(row)))
		}
	}
	for index, hash := range known {
		if !kept[hash] {
			changes.Removed = append(changes.Removed, index)
		}
	}
	changes.Digest = base64.RawURLEncoding.EncodeToString(digest.Sum(nil))
	return changes, version, nil
}
