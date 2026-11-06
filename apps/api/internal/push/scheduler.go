package push

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"time"
)

// Store is the slice of the database the scheduler needs.
type Store interface {
	ClaimDueReminders(ctx context.Context, now time.Time) ([]int64, error)
	ListPushEndpoints(ctx context.Context, userID int64) ([]string, error)
	DeletePushSubscription(ctx context.Context, userID int64, endpoint string) error
}

// Scheduler sends one reminder per claimed user. It never logs endpoints or send errors, which can contain them.
type Scheduler struct {
	Store  Store
	Send   func(ctx context.Context, endpoint string) (int, error)
	Now    func() time.Time
	Logger *slog.Logger
}

// RunOnce claims the users who are due and sends to each of their devices.
func (s Scheduler) RunOnce(ctx context.Context) {
	ids, err := s.Store.ClaimDueReminders(ctx, s.Now())
	if err != nil {
		s.Logger.ErrorContext(ctx, "claim reminders", "error", err)
		return
	}
	for _, id := range ids {
		endpoints, err := s.Store.ListPushEndpoints(ctx, id)
		if err != nil {
			s.Logger.ErrorContext(ctx, "list push endpoints", "user_id", id)
			continue
		}
		// shortcut: sequential sends, switch to a bounded worker pool when a tick overruns a minute
		for _, endpoint := range endpoints {
			status, err := s.Send(ctx, endpoint)
			if err == nil && (status == http.StatusNotFound || status == http.StatusGone) {
				if err := s.Store.DeletePushSubscription(ctx, id, endpoint); err != nil {
					s.Logger.ErrorContext(ctx, "delete push subscription", "user_id", id)
				}
				continue
			}
			if err != nil || status < 200 || status > 299 {
				attrs := []any{"user_id", id, "status", status}
				if errors.Is(err, context.DeadlineExceeded) {
					attrs = append(attrs, "timeout", true)
				}
				s.Logger.WarnContext(ctx, "push send", attrs...)
			}
		}
	}
}

// Run calls RunOnce on every tick until ctx is done. It does not run at start.
func (s Scheduler) Run(ctx context.Context, ticks <-chan time.Time) {
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticks:
			s.RunOnce(ctx)
		}
	}
}
