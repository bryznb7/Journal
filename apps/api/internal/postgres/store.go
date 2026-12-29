package postgres

import (
	"context"
	"time"

	"daybook/api/internal/postgres/gen"
	"github.com/jackc/pgx/v5/pgtype"
)

type Settings struct {
	AppearanceMode string  `json:"appearanceMode"`
	AccentColor    string  `json:"accentColor"`
	BirthDate      *string `json:"birthDate"`
}

type SettingsUpdate struct {
	AppearanceMode string
	AccentColor    string
	BirthDate      *string
	SetBirthDate   bool
}

type ReminderInput struct {
	Time, TimeZone, Endpoint string
	PreviousEndpoint         *string
}

type Store struct {
	db            gen.DBTX
	storageCap    int64
	mediaCapBytes int64
}

func NewStore(db gen.DBTX) *Store {
	return &Store{db: db, storageCap: maxUserStorageBytes}
}

func (s *Store) GetSettings(ctx context.Context, userID int64) (Settings, error) {
	settings, err := gen.New(s.db).GetSettings(ctx, userID)
	if err != nil {
		return Settings{}, err
	}
	return Settings{
		AppearanceMode: settings.AppearanceMode,
		AccentColor:    settings.AccentColor,
		BirthDate:      stringFromDate(settings.BirthDate),
	}, nil
}

func (s *Store) UpdateSettings(ctx context.Context, userID int64, update SettingsUpdate) (Settings, error) {
	birthDate, err := dateFromString(update.BirthDate)
	if err != nil {
		return Settings{}, err
	}
	var settings gen.UpdateSettingsRow
	err = s.withUserLock(ctx, userID, func(queries *gen.Queries) error {
		settings, err = queries.UpdateSettings(ctx, gen.UpdateSettingsParams{
			UserID:         userID,
			AppearanceMode: update.AppearanceMode,
			AccentColor:    update.AccentColor,
			BirthDate:      birthDate,
			SetBirthDate:   update.SetBirthDate,
		})
		return err
	})
	if err != nil {
		return Settings{}, err
	}
	return Settings{
		AppearanceMode: settings.AppearanceMode,
		AccentColor:    settings.AccentColor,
		BirthDate:      stringFromDate(settings.BirthDate),
	}, nil
}

func dateFromString(value *string) (pgtype.Date, error) {
	if value == nil {
		return pgtype.Date{}, nil
	}
	date, err := time.Parse(time.DateOnly, *value)
	if err != nil {
		return pgtype.Date{}, err
	}
	return pgtype.Date{Time: date, Valid: true}, nil
}

func stringFromDate(date pgtype.Date) *string {
	if !date.Valid {
		return nil
	}
	value := date.Time.Format(time.DateOnly)
	return &value
}
