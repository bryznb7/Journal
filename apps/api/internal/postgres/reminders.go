package postgres

import (
	"context"
	"errors"
	"time"

	"daybook/api/internal/postgres/gen"
	"github.com/jackc/pgx/v5/pgtype"
)

var (
	ErrTooManyDevices  = errors.New("Too many devices. Turn reminders off, then on again on the devices you use.")
	ErrInvalidTimeZone = errors.New("Invalid time zone.")
)

const maxReminderDevices = 5

type Reminder struct {
	Time       *string `json:"time"`
	TimeZone   *string `json:"timeZone"`
	Devices    int     `json:"devices"`
	ThisDevice bool    `json:"thisDevice"`
}

func (s *Store) GetReminder(ctx context.Context, userID int64, endpoint *string) (Reminder, error) {
	return getReminder(ctx, gen.New(s.db), userID, endpoint)
}

func (s *Store) SaveReminder(ctx context.Context, userID int64, input ReminderInput) (Reminder, error) {
	clock, err := time.Parse("15:04", input.Time)
	if err != nil {
		return Reminder{}, err
	}
	starter, ok := s.db.(transactionStarter)
	if !ok {
		return Reminder{}, errTransactionsUnavailable
	}
	tx, err := starter.Begin(ctx)
	if err != nil {
		return Reminder{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	queries := gen.New(tx)
	if _, err := queries.LockBackupUser(ctx, userID); err != nil {
		return Reminder{}, err
	}
	if input.PreviousEndpoint != nil && *input.PreviousEndpoint != input.Endpoint {
		if err := queries.DeletePushSubscription(ctx, gen.DeletePushSubscriptionParams{UserID: userID, Endpoint: *input.PreviousEndpoint}); err != nil {
			return Reminder{}, err
		}
	}
	others, err := queries.CountOtherPushSubscriptions(ctx, gen.CountOtherPushSubscriptionsParams{UserID: userID, Endpoint: input.Endpoint})
	if err != nil {
		return Reminder{}, err
	}
	if others >= maxReminderDevices {
		return Reminder{}, ErrTooManyDevices
	}
	if err := queries.UpsertPushSubscription(ctx, gen.UpsertPushSubscriptionParams{UserID: userID, Endpoint: input.Endpoint}); err != nil {
		return Reminder{}, err
	}
	rows, err := queries.SetReminder(ctx, gen.SetReminderParams{
		UserID:           userID,
		ReminderTime:     pgtype.Time{Microseconds: int64(clock.Hour()*60+clock.Minute()) * 60_000_000, Valid: true},
		ReminderTimeZone: input.TimeZone,
	})
	if err != nil {
		return Reminder{}, err
	}
	if rows == 0 {
		return Reminder{}, ErrInvalidTimeZone
	}
	reminder, err := getReminder(ctx, queries, userID, &input.Endpoint)
	if err != nil {
		return Reminder{}, err
	}
	return reminder, tx.Commit(ctx)
}

func (s *Store) ClearReminder(ctx context.Context, userID int64) error {
	starter, ok := s.db.(transactionStarter)
	if !ok {
		return errTransactionsUnavailable
	}
	tx, err := starter.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	queries := gen.New(tx)
	if _, err := queries.LockBackupUser(ctx, userID); err != nil {
		return err
	}
	if err := queries.DeleteUserPushSubscriptions(ctx, userID); err != nil {
		return err
	}
	if err := queries.ClearReminder(ctx, userID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Store) ClaimDueReminders(ctx context.Context, now time.Time, lease time.Duration) ([]int64, error) {
	return gen.New(s.db).ClaimDueReminders(ctx, gen.ClaimDueRemindersParams{
		Now:         pgtype.Timestamptz{Time: now, Valid: true},
		StaleBefore: pgtype.Timestamptz{Time: now.Add(-lease), Valid: true},
	})
}

func (s *Store) CompleteReminderClaim(ctx context.Context, userID int64, claimedAt time.Time) error {
	return gen.New(s.db).CompleteReminderClaim(ctx, gen.CompleteReminderClaimParams{UserID: userID, ClaimedAt: pgtype.Timestamptz{Time: claimedAt, Valid: true}})
}

func (s *Store) ReleaseReminderClaim(ctx context.Context, userID int64, claimedAt time.Time) error {
	return gen.New(s.db).ReleaseReminderClaim(ctx, gen.ReleaseReminderClaimParams{UserID: userID, ClaimedAt: pgtype.Timestamptz{Time: claimedAt, Valid: true}})
}

func (s *Store) ListPushEndpoints(ctx context.Context, userID int64) ([]string, error) {
	return gen.New(s.db).ListPushEndpoints(ctx, userID)
}

func (s *Store) DeletePushSubscription(ctx context.Context, userID int64, endpoint string) error {
	return gen.New(s.db).DeletePushSubscription(ctx, gen.DeletePushSubscriptionParams{UserID: userID, Endpoint: endpoint})
}

func getReminder(ctx context.Context, queries *gen.Queries, userID int64, endpoint *string) (Reminder, error) {
	row, err := queries.GetReminder(ctx, gen.GetReminderParams{UserID: userID, Endpoint: textFromPointer(endpoint)})
	if err != nil {
		return Reminder{}, err
	}
	reminder := Reminder{TimeZone: textPointer(row.ReminderTimeZone), Devices: int(row.Devices), ThisDevice: row.ThisDevice}
	if row.ReminderTime.Valid {
		clock := time.Time{}.Add(time.Duration(row.ReminderTime.Microseconds) * time.Microsecond).Format("15:04")
		reminder.Time = &clock
	}
	return reminder, nil
}
