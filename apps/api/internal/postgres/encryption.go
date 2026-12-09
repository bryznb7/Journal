package postgres

import (
	"context"
	"strconv"
	"time"

	"daybook/api/internal/encryption"
	"daybook/api/internal/postgres/gen"
	"github.com/jackc/pgx/v5/pgtype"
)

func (s *Store) inTransaction(ctx context.Context, run func(*gen.Queries) error) error {
	starter, ok := s.db.(transactionStarter)
	if !ok {
		return errTransactionsUnavailable
	}
	tx, err := starter.Begin(ctx)
	if err != nil {
		return busy(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err = tx.Exec(ctx, "SET LOCAL lock_timeout = '3s'"); err != nil {
		return busy(err)
	}
	if err = run(gen.New(tx)); err != nil {
		return busy(err)
	}
	return busy(tx.Commit(ctx))
}

func lockedState(ctx context.Context, queries *gen.Queries, userID int64, want string) error {
	state, err := queries.LockEncryptionState(ctx, userID)
	if err != nil {
		return err
	}
	if state != want {
		return encryption.ErrWrongState
	}
	return nil
}

func (s *Store) EncryptionKeys(ctx context.Context, userID int64) (encryption.Keys, bool, error) {
	row, err := gen.New(s.db).GetEncryptionKeys(ctx, userID)
	if err != nil || !row.KeyPassword.Valid || !row.KeyRecovery.Valid {
		return encryption.Keys{}, false, err
	}
	return encryption.Keys{Version: int(row.KeyVersion.Int16), Password: row.KeyPassword.String, Recovery: row.KeyRecovery.String}, true, nil
}

func (s *Store) SetupEncryption(ctx context.Context, userID int64, setup encryption.Setup) error {
	return s.inTransaction(ctx, func(queries *gen.Queries) error {
		if err := lockedState(ctx, queries, userID, "none"); err != nil {
			return err
		}
		empty, err := queries.JournalIsEmpty(ctx, userID)
		if err != nil {
			return err
		}
		if !empty.Bool {
			return encryption.ErrNotEmpty
		}
		if err = queries.DeleteThoughtTypes(ctx, userID); err != nil {
			return err
		}
		if len(setup.Types) > 0 {
			if err = queries.InsertThoughtTypes(ctx, gen.InsertThoughtTypesParams{UserID: userID, Names: setup.Types}); err != nil {
				return err
			}
		}
		return setKeys(ctx, queries, userID, "on", setup)
	})
}

func (s *Store) BeginEncryption(ctx context.Context, userID int64, setup encryption.Setup) error {
	return s.inTransaction(ctx, func(queries *gen.Queries) error {
		if err := lockedState(ctx, queries, userID, "none"); err != nil {
			return err
		}
		return setKeys(ctx, queries, userID, "migrating", setup)
	})
}

func setKeys(ctx context.Context, queries *gen.Queries, userID int64, state string, setup encryption.Setup) error {
	changed, err := queries.SetEncryptionKeys(ctx, gen.SetEncryptionKeysParams{
		ID: userID, State: state,
		KeyPassword: pgtype.Text{String: setup.Password, Valid: true}, KeyRecovery: pgtype.Text{String: setup.Recovery, Valid: true},
	})
	if err == nil && changed != 1 {
		err = encryption.ErrWrongState
	}
	return err
}

func cursorID(after string) (int64, error) {
	if after == "" {
		return 0, nil
	}
	return strconv.ParseInt(after, 10, 64)
}

func (s *Store) PlainPage(ctx context.Context, userID int64, kind, after string) (encryption.Page, error) {
	page := encryption.Page{Kind: kind}
	queries := gen.New(s.db)
	state, err := queries.GetEncryptionKeys(ctx, userID)
	if err != nil {
		return page, err
	}
	if state.EncryptionState != "migrating" {
		return page, encryption.ErrWrongState
	}
	var last string
	switch kind {
	case encryption.Entries:
		from := time.Date(1, 1, 1, 0, 0, 0, 0, time.UTC)
		if after != "" {
			if from, err = time.Parse(time.DateOnly, after); err != nil {
				return page, encryption.ErrInvalid
			}
		}
		rows, err := queries.ListPlainEntries(ctx, gen.ListPlainEntriesParams{UserID: userID, After: pgtype.Date{Time: from, Valid: true}, Budget: encryption.PageBudget})
		if err != nil {
			return page, err
		}
		values := make([]encryption.Entry, 0, len(rows))
		for _, row := range rows {
			last = row.Date.Time.Format(time.DateOnly)
			values = append(values, encryption.Entry{Date: last, Content: row.Content, UpdatedAt: row.UpdatedAt.Time})
		}
		page.Rows = values
	default:
		id, err := cursorID(after)
		if err != nil || id < 0 {
			return page, encryption.ErrInvalid
		}
		switch kind {
		case encryption.Versions:
			rows, err := queries.ListPlainVersions(ctx, gen.ListPlainVersionsParams{UserID: userID, After: id, Budget: encryption.PageBudget})
			if err != nil {
				return page, err
			}
			values := make([]encryption.Version, 0, len(rows))
			for _, row := range rows {
				last = strconv.FormatInt(row.ID, 10)
				values = append(values, encryption.Version{ID: row.ID, Date: row.Date.Time.Format(time.DateOnly), Content: row.Content})
			}
			page.Rows = values
		case encryption.Thoughts:
			rows, err := queries.ListPlainThoughts(ctx, gen.ListPlainThoughtsParams{UserID: userID, After: id, Budget: encryption.PageBudget})
			if err != nil {
				return page, err
			}
			values := make([]encryption.Thought, 0, len(rows))
			for _, row := range rows {
				last = strconv.FormatInt(row.ID, 10)
				values = append(values, encryption.Thought{ID: row.ID, Title: textPointer(row.Title), Content: row.Content, UpdatedAt: row.UpdatedAt.Time})
			}
			page.Rows = values
		case encryption.Types:
			rows, err := queries.ListPlainTypes(ctx, gen.ListPlainTypesParams{UserID: userID, After: id})
			if err != nil {
				return page, err
			}
			values := make([]encryption.Type, 0, len(rows))
			for _, row := range rows {
				last = strconv.FormatInt(row.ID, 10)
				values = append(values, encryption.Type{ID: row.ID, Name: row.Name})
			}
			page.Rows = values
		case encryption.Wishlist:
			rows, err := queries.ListPlainWishlist(ctx, gen.ListPlainWishlistParams{UserID: userID, After: id})
			if err != nil {
				return page, err
			}
			values := make([]encryption.Wish, 0, len(rows))
			for _, row := range rows {
				last = strconv.FormatInt(row.ID, 10)
				values = append(values, encryption.Wish{ID: row.ID, Title: row.Title, Notes: row.Notes, Category: row.Category, UpdatedAt: row.UpdatedAt.Time})
			}
			page.Rows = values
		default:
			return page, encryption.ErrInvalid
		}
	}
	if last != "" {
		page.After = &last
	}
	if page.Left, err = queries.CountPlainRows(ctx, userID); err != nil {
		return page, err
	}
	page.Total, err = queries.CountAllRows(ctx, userID)
	return page, err
}

func stamp(value time.Time) pgtype.Timestamptz {
	return pgtype.Timestamptz{Time: value, Valid: true}
}

func (s *Store) SealRows(ctx context.Context, userID int64, sealed encryption.Sealed) (int, error) {
	count := 0
	err := s.inTransaction(ctx, func(queries *gen.Queries) error {
		count = 0
		if err := lockedState(ctx, queries, userID, "migrating"); err != nil {
			return err
		}
		add := func(changed int64, err error) error {
			count += int(changed)
			return err
		}
		for _, row := range sealed.Entries {
			date, _ := time.Parse(time.DateOnly, row.Date)
			if err := add(queries.SealEntry(ctx, gen.SealEntryParams{UserID: userID, Date: pgtype.Date{Time: date, Valid: true}, UpdatedAt: stamp(row.UpdatedAt), Content: row.Content, Excerpt: row.Excerpt, Words: int32(row.Words)})); err != nil {
				return err
			}
		}
		for _, row := range sealed.Versions {
			if err := add(queries.SealVersion(ctx, gen.SealVersionParams{UserID: userID, ID: row.ID, Content: row.Content, Excerpt: row.Excerpt, Words: int32(row.Words)})); err != nil {
				return err
			}
		}
		for _, row := range sealed.Thoughts {
			title := pgtype.Text{}
			if row.Title != nil {
				title = pgtype.Text{String: *row.Title, Valid: true}
			}
			if err := add(queries.SealThought(ctx, gen.SealThoughtParams{UserID: userID, ID: row.ID, UpdatedAt: stamp(row.UpdatedAt), Title: title, Content: row.Content, Excerpt: row.Excerpt, Words: int32(row.Words)})); err != nil {
				return err
			}
		}
		for _, row := range sealed.Types {
			if err := add(queries.SealType(ctx, gen.SealTypeParams{UserID: userID, ID: row.ID, Name: row.Name})); err != nil {
				return err
			}
		}
		for _, row := range sealed.Wishlist {
			if err := add(queries.SealWish(ctx, gen.SealWishParams{UserID: userID, ID: row.ID, UpdatedAt: stamp(row.UpdatedAt), Title: row.Title, Notes: row.Notes, Category: row.Category})); err != nil {
				return err
			}
		}
		return nil
	})
	return count, err
}

func (s *Store) FinishEncryption(ctx context.Context, userID int64) error {
	return s.inTransaction(ctx, func(queries *gen.Queries) error {
		if err := lockedState(ctx, queries, userID, "migrating"); err != nil {
			return err
		}
		left, err := queries.CountPlainRows(ctx, userID)
		if err != nil {
			return err
		}
		if left > 0 {
			return encryption.ErrPlainRowsLeft
		}
		changed, err := queries.FinishEncryption(ctx, userID)
		if err == nil && changed != 1 {
			err = encryption.ErrWrongState
		}
		return err
	})
}

func (s *Store) ContentRev(ctx context.Context, userID int64) (int64, error) {
	return gen.New(s.db).ContentRev(ctx, userID)
}
