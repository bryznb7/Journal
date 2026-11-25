package postgres

import (
	"context"
	"errors"
	"time"

	"daybook/api/internal/postgres/gen"
	"daybook/api/internal/thoughts"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
)

func (s *Store) ListThoughtTypes(ctx context.Context, userID int64) ([]thoughts.ThoughtType, error) {
	rows, err := gen.New(s.db).ListThoughtTypes(ctx, userID)
	if err != nil {
		return nil, err
	}
	values := make([]thoughts.ThoughtType, len(rows))
	for index, row := range rows {
		values[index] = thoughts.ThoughtType{ID: row.ID, Name: row.Name}
	}
	return values, nil
}

func (s *Store) CreateThoughtType(ctx context.Context, userID int64, name string) (thoughts.ThoughtType, error) {
	var row gen.CreateThoughtTypeRow
	err := s.withCap(ctx, userID, func(queries *gen.Queries) (err error) {
		row, err = queries.CreateThoughtType(ctx, gen.CreateThoughtTypeParams{UserID: userID, Name: name})
		return err
	})
	// ON CONFLICT DO NOTHING RETURNING yields no rows on a name conflict.
	if errors.Is(err, pgx.ErrNoRows) || isDuplicateThoughtType(err) {
		return thoughts.ThoughtType{}, thoughts.ErrDuplicateType
	}
	if err != nil {
		return thoughts.ThoughtType{}, err
	}
	return thoughts.ThoughtType{ID: row.ID, Name: row.Name}, nil
}

func (s *Store) RenameThoughtType(ctx context.Context, userID, id int64, name string) (thoughts.ThoughtType, error) {
	var row gen.RenameThoughtTypeRow
	err := s.withCap(ctx, userID, func(queries *gen.Queries) (err error) {
		row, err = queries.RenameThoughtType(ctx, gen.RenameThoughtTypeParams{UserID: userID, ID: id, Name: name})
		return err
	})
	if isDuplicateThoughtType(err) {
		return thoughts.ThoughtType{}, thoughts.ErrDuplicateType
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return thoughts.ThoughtType{}, thoughts.ErrThoughtTypeMissing
	}
	if err != nil {
		return thoughts.ThoughtType{}, err
	}
	return thoughts.ThoughtType{ID: row.ID, Name: row.Name}, nil
}

func (s *Store) DeleteThoughtType(ctx context.Context, userID, id int64) error {
	count, err := gen.New(s.db).DeleteThoughtType(ctx, gen.DeleteThoughtTypeParams{UserID: userID, ID: id})
	if err == nil && count == 0 {
		return thoughts.ErrThoughtTypeMissing
	}
	return err
}

func (s *Store) GetThought(ctx context.Context, userID, id int64) (thoughts.Thought, error) {
	row, err := gen.New(s.db).GetThought(ctx, gen.GetThoughtParams{UserID: userID, ID: id})
	if errors.Is(err, pgx.ErrNoRows) {
		return thoughts.Thought{}, thoughts.ErrThoughtMissing
	}
	if err != nil {
		return thoughts.Thought{}, err
	}
	return thoughtFromRow(row.ID, row.TypeID, row.TypeName, row.Title, row.Content, row.CreatedAt, row.UpdatedAt), nil
}

func (s *Store) CreateThought(ctx context.Context, userID int64, input thoughts.Input, now time.Time) (thoughts.Thought, error) {
	if now.IsZero() {
		return thoughts.Thought{}, thoughts.ErrInvalidThought
	}
	if err := s.validateThoughtType(ctx, userID, input.TypeID); err != nil {
		return thoughts.Thought{}, err
	}
	var id int64
	err := s.withCap(ctx, userID, func(queries *gen.Queries) (err error) {
		id, err = queries.CreateThought(ctx, gen.CreateThoughtParams{
			UserID: userID, TypeID: int8FromPointer(input.TypeID), Title: textFromPointer(input.Title), Content: input.Content,
			CreatedAt: pgtype.Timestamptz{Time: now.UTC().Truncate(time.Millisecond), Valid: true}, // API timestamps and memory cursors are millisecond precision
		})
		return missingThoughtType(err)
	})
	if err != nil {
		return thoughts.Thought{}, err
	}
	return s.GetThought(ctx, userID, id)
}

func (s *Store) UpdateThought(ctx context.Context, userID, id int64, input thoughts.Input, now time.Time) (thoughts.Thought, error) {
	if now.IsZero() {
		return thoughts.Thought{}, thoughts.ErrInvalidThought
	}
	if err := s.validateThoughtType(ctx, userID, input.TypeID); err != nil {
		return thoughts.Thought{}, err
	}
	err := s.withCap(ctx, userID, func(queries *gen.Queries) error {
		_, err := queries.UpdateThought(ctx, gen.UpdateThoughtParams{
			UserID: userID, ID: id, TypeID: int8FromPointer(input.TypeID), Title: textFromPointer(input.Title), Content: input.Content,
			UpdatedAt: pgtype.Timestamptz{Time: now.UTC(), Valid: true},
		})
		return missingThoughtType(err)
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return thoughts.Thought{}, thoughts.ErrThoughtMissing
	}
	if err != nil {
		return thoughts.Thought{}, err
	}
	return s.GetThought(ctx, userID, id)
}

func (s *Store) DeleteThought(ctx context.Context, userID, id int64) error {
	count, err := gen.New(s.db).DeleteThought(ctx, gen.DeleteThoughtParams{UserID: userID, ID: id})
	if err == nil && count == 0 {
		return thoughts.ErrThoughtMissing
	}
	return err
}

func (s *Store) SearchThoughts(ctx context.Context, userID int64, query string, typeID *int64) ([]thoughts.Thought, error) {
	if err := s.validateThoughtType(ctx, userID, typeID); err != nil {
		return nil, err
	}
	pattern := thoughts.LikePattern(query)
	queries := gen.New(s.db)
	values := []thoughts.Thought{}
	if typeID == nil {
		rows, err := queries.SearchThoughts(ctx, gen.SearchThoughtsParams{UserID: userID, Pattern: pattern})
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			values = append(values, thoughtFromRow(row.ID, row.TypeID, row.TypeName, row.Title, row.Content, row.CreatedAt, row.UpdatedAt))
		}
		return values, nil
	}
	rows, err := queries.SearchThoughtsByType(ctx, gen.SearchThoughtsByTypeParams{
		UserID: userID, TypeID: int8FromPointer(typeID), Pattern: pattern,
	})
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		values = append(values, thoughtFromRow(row.ID, row.TypeID, row.TypeName, row.Title, row.Content, row.CreatedAt, row.UpdatedAt))
	}
	return values, nil
}

func (s *Store) validateThoughtType(ctx context.Context, userID int64, id *int64) error {
	if id == nil {
		return nil
	}
	exists, err := gen.New(s.db).TypeExists(ctx, gen.TypeExistsParams{UserID: userID, ID: *id})
	if err != nil {
		return err
	}
	if !exists {
		return thoughts.ErrInvalidThoughtType
	}
	return nil
}

func thoughtFromRow(id int64, typeID pgtype.Int8, typeName string, title pgtype.Text, content string, createdAt, updatedAt pgtype.Timestamptz) thoughts.Thought {
	return thoughts.Thought{
		ID: id, TypeID: int8Pointer(typeID), TypeName: typeName, Title: textPointer(title), Content: content,
		CreatedAt: *timestampString(createdAt), UpdatedAt: *timestampString(updatedAt),
	}
}

func int8FromPointer(value *int64) pgtype.Int8 {
	if value == nil {
		return pgtype.Int8{}
	}
	return pgtype.Int8{Int64: *value, Valid: true}
}

func int8Pointer(value pgtype.Int8) *int64 {
	if !value.Valid {
		return nil
	}
	return &value.Int64
}

func textFromPointer(value *string) pgtype.Text {
	if value == nil {
		return pgtype.Text{}
	}
	return pgtype.Text{String: *value, Valid: true}
}

func textPointer(value pgtype.Text) *string {
	if !value.Valid {
		return nil
	}
	return &value.String
}

// missingThoughtType maps a foreign-key failure on the thought's type to ErrInvalidThoughtType:
// the type can be deleted by another device between validateThoughtType and the write.
func missingThoughtType(err error) error {
	var databaseError *pgconn.PgError
	if errors.As(err, &databaseError) && databaseError.Code == "23503" && databaseError.ConstraintName == "thoughts_user_id_type_id_fkey" {
		return thoughts.ErrInvalidThoughtType
	}
	return err
}

func isDuplicateThoughtType(err error) bool {
	var databaseError *pgconn.PgError
	return errors.As(err, &databaseError) && databaseError.Code == "23505" && databaseError.ConstraintName == "thought_types_user_ascii_name_unique"
}

func (s *Store) ListThoughtsCreatedBetween(ctx context.Context, userID int64, from, to time.Time) ([]thoughts.Thought, error) {
	rows, err := gen.New(s.db).ListThoughtsCreatedBetween(ctx, gen.ListThoughtsCreatedBetweenParams{
		UserID:      userID,
		CreatedFrom: pgtype.Timestamptz{Time: from.UTC(), Valid: true},
		CreatedTo:   pgtype.Timestamptz{Time: to.UTC(), Valid: true},
	})
	if err != nil {
		return nil, err
	}
	values := make([]thoughts.Thought, len(rows))
	for index, row := range rows {
		values[index] = thoughtFromRow(row.ID, row.TypeID, row.TypeName, row.Title, row.Content, row.CreatedAt, row.UpdatedAt)
	}
	return values, nil
}
