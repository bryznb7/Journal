package push

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"time"
)

type Store interface {
	ClaimDueReminders(ctx context.Context, now time.Time) ([]int64, error)
	ReleaseReminderClaim(ctx context.Context, userID int64, now time.Time) error
	ListPushEndpoints(ctx context.Context, userID int64) ([]string, error)
	DeletePushSubscription(ctx context.Context, userID int64, endpoint string) error
}

type Scheduler struct {
	Store  Store
	Send   func(ctx context.Context, endpoint string) (int, error)
	Now    func() time.Time
	Logger *slog.Logger
}

func (s Scheduler) RunOnce(ctx context.Context) {
	now := s.Now()
	ids, err := s.Store.ClaimDueReminders(ctx, now)
	if err != nil {
		s.Logger.ErrorContext(ctx, "claim reminders", "error", err)
		return
	}
	for _, id := range ids {
		if !s.sendTo(ctx, id) {
			releaseCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
			if err := s.Store.ReleaseReminderClaim(releaseCtx, id, now); err != nil {
				s.Logger.ErrorContext(ctx, "release reminder claim", "user_id", id)
			}
			cancel()
		}
	}
}

func (s Scheduler) sendTo(ctx context.Context, id int64) bool {
	endpoints, err := s.Store.ListPushEndpoints(ctx, id)
	if err != nil {
		s.Logger.ErrorContext(ctx, "list push endpoints", "user_id", id)
		return false
	}
	accepted, failed := false, false
	for _, endpoint := range endpoints {
		status, err := s.Send(ctx, endpoint)
		if err == nil && (status == http.StatusNotFound || status == http.StatusGone) {
			if err := s.Store.DeletePushSubscription(ctx, id, endpoint); err != nil {
				s.Logger.ErrorContext(ctx, "delete push subscription", "user_id", id)
			}
			continue
		}
		if err != nil || status < 200 || status > 299 {
			failed = failed || err != nil || status == http.StatusTooManyRequests || status >= 500
			attrs := []any{"user_id", id, "status", status}
			if errors.Is(err, context.DeadlineExceeded) {
				attrs = append(attrs, "timeout", true)
			}
			s.Logger.WarnContext(ctx, "push send", attrs...)
			continue
		}
		accepted = true
	}
	return accepted || !failed
}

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
