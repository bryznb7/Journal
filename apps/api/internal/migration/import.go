package migration

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const lockTablesSQL = `LOCK TABLE users, app_settings, daily_entries, thought_types, thoughts, wishlist_items IN ACCESS EXCLUSIVE MODE;`

func Import(ctx context.Context, pool *pgxpool.Pool, document Document) (report Report, err error) {
	defer func() {
		if err != nil {
			err = &operatorError{message: err.Error()}
		}
	}()
	if err := Validate(document); err != nil {
		return Report{}, err
	}
	expected, err := BuildReport(document)
	if err != nil {
		return Report{}, err
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		return Report{}, errors.New("begin import transaction")
	}
	defer tx.Rollback(ctx)

	actual, err := importDocument(ctx, tx, document)
	if err != nil {
		return Report{}, err
	}
	if !reflect.DeepEqual(actual, expected) {
		return Report{}, reportMismatch(expected, actual)
	}
	if err := tx.Commit(ctx); err != nil {
		return Report{}, errors.New("commit import transaction (sequence changes are nontransactional; retry resets them from imported maxima)")
	}
	return actual, nil
}

func importDocument(ctx context.Context, tx pgx.Tx, document Document) (Report, error) {
	if _, err := tx.Exec(ctx, lockTablesSQL); err != nil {
		return Report{}, errors.New("lock destination tables")
	}
	var version int
	var dirty bool
	if err := tx.QueryRow(ctx, `SELECT version, dirty FROM schema_migrations LIMIT 1`).Scan(&version, &dirty); err != nil || version != 5 || dirty {
		return Report{}, errors.New("destination schema must be version 5 and clean")
	}
	for _, table := range reportTableNames {
		var count int64
		if err := tx.QueryRow(ctx, fmt.Sprintf("SELECT COUNT(*) FROM %s", table)).Scan(&count); err != nil {
			return Report{}, fmt.Errorf("inspect destination table %s", table)
		}
		if count != 0 {
			return Report{}, errors.New("destination is not empty")
		}
	}

	expected, err := BuildReport(document)
	if err != nil {
		return Report{}, err
	}
	if err := insertDocument(ctx, tx, document); err != nil {
		return Report{}, err
	}
	readback, err := readDocument(ctx, tx, document)
	if err != nil {
		return Report{}, err
	}
	actual, err := BuildReport(readback)
	if err != nil {
		return Report{}, errors.New("validate imported readback")
	}
	if !reflect.DeepEqual(actual, expected) {
		return Report{}, reportMismatch(expected, actual)
	}
	if err := checkTenancy(ctx, tx, readback); err != nil {
		return Report{}, err
	}
	if err := resetSequences(ctx, tx); err != nil {
		return Report{}, err
	}
	return actual, nil
}

func insertDocument(ctx context.Context, tx pgx.Tx, document Document) error {
	// ponytail: row inserts keep the one-use importer auditable; use pgx.CopyFrom only if rehearsals show this is the bottleneck.
	for _, row := range document.Tables.Users {
		createdAt, _ := time.Parse(timestampLayout, row.CreatedAt)
		if _, err := tx.Exec(ctx, `INSERT INTO users (id, clerk_user_id, created_at) OVERRIDING SYSTEM VALUE VALUES ($1, $2, $3)`, row.ID, row.ClerkUserID, createdAt); err != nil {
			return errors.New("import users: insert row")
		}
	}
	for _, row := range document.Tables.AppSettings {
		var birthDate *time.Time
		if row.BirthDate != nil {
			parsed, _ := time.Parse(time.DateOnly, *row.BirthDate)
			birthDate = &parsed
		}
		if _, err := tx.Exec(ctx, `INSERT INTO app_settings (user_id, appearance_mode, accent_color, birth_date) VALUES ($1, $2, $3, $4)`, row.UserID, row.AppearanceMode, row.AccentColor, birthDate); err != nil {
			return errors.New("import app_settings: insert row")
		}
	}
	for _, row := range document.Tables.DailyEntries {
		date, _ := time.Parse(time.DateOnly, row.Date)
		createdAt, _ := time.Parse(timestampLayout, row.CreatedAt)
		updatedAt, _ := time.Parse(timestampLayout, row.UpdatedAt)
		if _, err := tx.Exec(ctx, `INSERT INTO daily_entries (user_id, date, content, created_at, updated_at) VALUES ($1, $2, $3, $4, $5)`, row.UserID, date, row.Content, createdAt, updatedAt); err != nil {
			return errors.New("import daily_entries: insert row")
		}
	}
	for _, row := range document.Tables.ThoughtTypes {
		if _, err := tx.Exec(ctx, `INSERT INTO thought_types (id, user_id, name) OVERRIDING SYSTEM VALUE VALUES ($1, $2, $3)`, row.ID, row.UserID, row.Name); err != nil {
			return errors.New("import thought_types: insert row")
		}
	}
	for _, row := range document.Tables.Thoughts {
		createdAt, _ := time.Parse(timestampLayout, row.CreatedAt)
		updatedAt, _ := time.Parse(timestampLayout, row.UpdatedAt)
		if _, err := tx.Exec(ctx, `INSERT INTO thoughts (id, user_id, type_id, title, content, created_at, updated_at) OVERRIDING SYSTEM VALUE VALUES ($1, $2, $3, $4, $5, $6, $7)`, row.ID, row.UserID, row.TypeID, row.Title, row.Content, createdAt, updatedAt); err != nil {
			return errors.New("import thoughts: insert row")
		}
	}
	for _, row := range document.Tables.WishlistItems {
		startsOn, _ := time.Parse(time.DateOnly, row.StartsOn)
		endsOn, _ := time.Parse(time.DateOnly, row.EndsOn)
		completedAt := parseOptionalTimestamp(row.CompletedAt)
		droppedAt := parseOptionalTimestamp(row.DroppedAt)
		createdAt, _ := time.Parse(timestampLayout, row.CreatedAt)
		updatedAt, _ := time.Parse(timestampLayout, row.UpdatedAt)
		if _, err := tx.Exec(ctx, `INSERT INTO wishlist_items (id, user_id, title, notes, timeframe, category, progress, starts_on, ends_on, completed_at, dropped_at, created_at, updated_at) OVERRIDING SYSTEM VALUE VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`, row.ID, row.UserID, row.Title, row.Notes, row.Timeframe, row.Category, row.Progress, startsOn, endsOn, completedAt, droppedAt, createdAt, updatedAt); err != nil {
			return errors.New("import wishlist_items: insert row")
		}
	}
	return nil
}

func readDocument(ctx context.Context, tx pgx.Tx, source Document) (Document, error) {
	document := Document{FormatVersion: source.FormatVersion, SQLiteSchemaVersion: source.SQLiteSchemaVersion, ExportedAt: source.ExportedAt}

	rows, err := tx.Query(ctx, `SELECT id, clerk_user_id, created_at FROM users ORDER BY id`)
	if err != nil {
		return Document{}, errors.New("read back users")
	}
	for rows.Next() {
		var row User
		var createdAt time.Time
		if err := rows.Scan(&row.ID, &row.ClerkUserID, &createdAt); err != nil {
			rows.Close()
			return Document{}, errors.New("read back users")
		}
		row.CreatedAt, err = formatReadbackTimestamp(createdAt)
		if err != nil {
			rows.Close()
			return Document{}, errors.New("read back users: timestamp precision")
		}
		document.Tables.Users = append(document.Tables.Users, row)
	}
	if err := closeRows(rows); err != nil {
		return Document{}, errors.New("read back users")
	}

	rows, err = tx.Query(ctx, `SELECT user_id, appearance_mode, accent_color, birth_date FROM app_settings ORDER BY user_id`)
	if err != nil {
		return Document{}, errors.New("read back app_settings")
	}
	for rows.Next() {
		var row AppSettings
		var birthDate *time.Time
		if err := rows.Scan(&row.UserID, &row.AppearanceMode, &row.AccentColor, &birthDate); err != nil {
			rows.Close()
			return Document{}, errors.New("read back app_settings")
		}
		if birthDate != nil {
			value := birthDate.Format(time.DateOnly)
			row.BirthDate = &value
		}
		document.Tables.AppSettings = append(document.Tables.AppSettings, row)
	}
	if err := closeRows(rows); err != nil {
		return Document{}, errors.New("read back app_settings")
	}

	rows, err = tx.Query(ctx, `SELECT user_id, date, content, created_at, updated_at FROM daily_entries ORDER BY user_id, date`)
	if err != nil {
		return Document{}, errors.New("read back daily_entries")
	}
	for rows.Next() {
		var row DailyEntry
		var date, createdAt, updatedAt time.Time
		if err := rows.Scan(&row.UserID, &date, &row.Content, &createdAt, &updatedAt); err != nil {
			rows.Close()
			return Document{}, errors.New("read back daily_entries")
		}
		row.Date = date.Format(time.DateOnly)
		row.CreatedAt, err = formatReadbackTimestamp(createdAt)
		if err == nil {
			row.UpdatedAt, err = formatReadbackTimestamp(updatedAt)
		}
		if err != nil {
			rows.Close()
			return Document{}, errors.New("read back daily_entries: timestamp precision")
		}
		document.Tables.DailyEntries = append(document.Tables.DailyEntries, row)
	}
	if err := closeRows(rows); err != nil {
		return Document{}, errors.New("read back daily_entries")
	}

	rows, err = tx.Query(ctx, `SELECT id, user_id, name FROM thought_types ORDER BY user_id, id`)
	if err != nil {
		return Document{}, errors.New("read back thought_types")
	}
	for rows.Next() {
		var row ThoughtType
		if err := rows.Scan(&row.ID, &row.UserID, &row.Name); err != nil {
			rows.Close()
			return Document{}, errors.New("read back thought_types")
		}
		document.Tables.ThoughtTypes = append(document.Tables.ThoughtTypes, row)
	}
	if err := closeRows(rows); err != nil {
		return Document{}, errors.New("read back thought_types")
	}

	rows, err = tx.Query(ctx, `SELECT id, user_id, type_id, title, content, created_at, updated_at FROM thoughts ORDER BY user_id, id`)
	if err != nil {
		return Document{}, errors.New("read back thoughts")
	}
	for rows.Next() {
		var row Thought
		var createdAt, updatedAt time.Time
		if err := rows.Scan(&row.ID, &row.UserID, &row.TypeID, &row.Title, &row.Content, &createdAt, &updatedAt); err != nil {
			rows.Close()
			return Document{}, errors.New("read back thoughts")
		}
		row.CreatedAt, err = formatReadbackTimestamp(createdAt)
		if err == nil {
			row.UpdatedAt, err = formatReadbackTimestamp(updatedAt)
		}
		if err != nil {
			rows.Close()
			return Document{}, errors.New("read back thoughts: timestamp precision")
		}
		document.Tables.Thoughts = append(document.Tables.Thoughts, row)
	}
	if err := closeRows(rows); err != nil {
		return Document{}, errors.New("read back thoughts")
	}

	rows, err = tx.Query(ctx, `SELECT id, user_id, title, notes, timeframe, category, progress, starts_on, ends_on, completed_at, dropped_at, created_at, updated_at FROM wishlist_items ORDER BY user_id, id`)
	if err != nil {
		return Document{}, errors.New("read back wishlist_items")
	}
	for rows.Next() {
		var row WishlistItem
		var startsOn, endsOn, createdAt, updatedAt time.Time
		var completedAt, droppedAt *time.Time
		if err := rows.Scan(&row.ID, &row.UserID, &row.Title, &row.Notes, &row.Timeframe, &row.Category, &row.Progress, &startsOn, &endsOn, &completedAt, &droppedAt, &createdAt, &updatedAt); err != nil {
			rows.Close()
			return Document{}, errors.New("read back wishlist_items")
		}
		row.StartsOn = startsOn.Format(time.DateOnly)
		row.EndsOn = endsOn.Format(time.DateOnly)
		row.CompletedAt, err = formatOptionalReadbackTimestamp(completedAt)
		if err == nil {
			row.DroppedAt, err = formatOptionalReadbackTimestamp(droppedAt)
		}
		if err == nil {
			row.CreatedAt, err = formatReadbackTimestamp(createdAt)
		}
		if err == nil {
			row.UpdatedAt, err = formatReadbackTimestamp(updatedAt)
		}
		if err != nil {
			rows.Close()
			return Document{}, errors.New("read back wishlist_items: timestamp precision")
		}
		document.Tables.WishlistItems = append(document.Tables.WishlistItems, row)
	}
	if err := closeRows(rows); err != nil {
		return Document{}, errors.New("read back wishlist_items")
	}
	return document, nil
}

func checkTenancy(ctx context.Context, tx pgx.Tx, document Document) error {
	checks := []struct{ table, query string }{
		{"app_settings", `SELECT EXISTS (SELECT 1 FROM app_settings r LEFT JOIN users owner ON owner.id = r.user_id WHERE owner.id IS NULL)`},
		{"daily_entries", `SELECT EXISTS (SELECT 1 FROM daily_entries r LEFT JOIN users owner ON owner.id = r.user_id WHERE owner.id IS NULL)`},
		{"thought_types", `SELECT EXISTS (SELECT 1 FROM thought_types r LEFT JOIN users owner ON owner.id = r.user_id WHERE owner.id IS NULL)`},
		{"thoughts", `SELECT EXISTS (SELECT 1 FROM thoughts r LEFT JOIN users owner ON owner.id = r.user_id WHERE owner.id IS NULL)`},
		{"wishlist_items", `SELECT EXISTS (SELECT 1 FROM wishlist_items r LEFT JOIN users owner ON owner.id = r.user_id WHERE owner.id IS NULL)`},
		{"thoughts", `SELECT EXISTS (SELECT 1 FROM thoughts r JOIN thought_types tt ON tt.id = r.type_id WHERE tt.user_id <> r.user_id)`},
	}
	for _, check := range checks {
		var invalid bool
		if err := tx.QueryRow(ctx, check.query).Scan(&invalid); err != nil || invalid {
			return fmt.Errorf("import tenancy check failed: %s", check.table)
		}
	}
	if len(document.Tables.Users) < 2 {
		return nil
	}
	otherUser := func(owner int64) int64 {
		if document.Tables.Users[0].ID != owner {
			return document.Tables.Users[0].ID
		}
		return document.Tables.Users[1].ID
	}
	type tenantProbe struct {
		table string
		owner int64
		id    int64
	}
	probes := make([]tenantProbe, 0, 3)
	if len(document.Tables.ThoughtTypes) != 0 {
		row := document.Tables.ThoughtTypes[0]
		probes = append(probes, tenantProbe{"thought_types", row.UserID, row.ID})
	}
	if len(document.Tables.Thoughts) != 0 {
		row := document.Tables.Thoughts[0]
		probes = append(probes, tenantProbe{"thoughts", row.UserID, row.ID})
	}
	if len(document.Tables.WishlistItems) != 0 {
		row := document.Tables.WishlistItems[0]
		probes = append(probes, tenantProbe{"wishlist_items", row.UserID, row.ID})
	}
	for _, probe := range probes {
		var id int64
		err := tx.QueryRow(ctx, fmt.Sprintf("SELECT id FROM %s WHERE user_id = $1 AND id = $2", probe.table), otherUser(probe.owner), probe.id).Scan(&id)
		if err != pgx.ErrNoRows {
			return fmt.Errorf("import tenant probe failed: %s", probe.table)
		}
	}
	return nil
}

func resetSequences(ctx context.Context, tx pgx.Tx) error {
	for _, table := range []string{"users", "thought_types", "thoughts", "wishlist_items"} {
		var safeNext int64
		query := fmt.Sprintf("SELECT setval(pg_get_serial_sequence('%s', 'id'), COALESCE(MAX(id), 0) + 1, false) FROM %s", table, table)
		if err := tx.QueryRow(ctx, query).Scan(&safeNext); err != nil {
			return sequenceError(table)
		}
		var probe int64
		if err := tx.QueryRow(ctx, "SELECT nextval(pg_get_serial_sequence($1, 'id'))", table).Scan(&probe); err != nil || probe <= safeNext-1 {
			return sequenceError(table)
		}
		if _, err := tx.Exec(ctx, "SELECT setval(pg_get_serial_sequence($1, 'id'), $2, false)", table, probe); err != nil {
			return sequenceError(table)
		}
	}
	return nil
}

func reportMismatch(expected, actual Report) error {
	actualUsers := make(map[int64]UserReport, len(actual.Users))
	for _, user := range actual.Users {
		actualUsers[user.UserID] = user
	}
	for _, user := range expected.Users {
		got, ok := actualUsers[user.UserID]
		if !ok {
			return errors.New("readback mismatch table users")
		}
		for _, table := range reportTableNames {
			if got.Tables[table] != user.Tables[table] {
				return fmt.Errorf("readback mismatch table %s", table)
			}
		}
		delete(actualUsers, user.UserID)
	}
	for range actualUsers {
		return errors.New("readback mismatch table users")
	}
	return errors.New("readback mismatch")
}

func parseOptionalTimestamp(value *string) *time.Time {
	if value == nil {
		return nil
	}
	parsed, _ := time.Parse(timestampLayout, *value)
	return &parsed
}

func formatReadbackTimestamp(value time.Time) (string, error) {
	if value.Nanosecond()%int(time.Millisecond) != 0 {
		return "", errors.New("timestamp has sub-millisecond precision")
	}
	return value.UTC().Format(timestampLayout), nil
}

func formatOptionalReadbackTimestamp(value *time.Time) (*string, error) {
	if value == nil {
		return nil, nil
	}
	formatted, err := formatReadbackTimestamp(*value)
	return &formatted, err
}

type operatorError struct{ message string }

func (err *operatorError) Error() string { return err.message }

func OperatorDiagnostic(err error) string {
	var safe *operatorError
	if errors.As(err, &safe) {
		return "import database: " + safe.message
	}
	return "import database"
}

func closeRows(rows pgx.Rows) error {
	rows.Close()
	return rows.Err()
}

func sequenceError(table string) error {
	return fmt.Errorf("reset %s sequence (sequence changes are nontransactional; retry resets them from imported maxima)", table)
}
