package push

import (
	"cmp"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"sync"
	"time"
)

const (
	TickInterval  = time.Minute
	claimLease    = 5 * time.Minute
	sendBudget    = 3 * time.Minute
	poolSize      = 8
	settleTimeout = 5 * time.Second
)

type Store interface {
	ClaimDueReminders(ctx context.Context, now time.Time, lease time.Duration) ([]int64, error)
	CompleteReminderClaim(ctx context.Context, userID int64, claimedAt time.Time) error
	ReleaseReminderClaim(ctx context.Context, userID int64, claimedAt time.Time) error
	ListPushEndpoints(ctx context.Context, userID int64) ([]string, error)
	DeletePushSubscription(ctx context.Context, userID int64, endpoint string) error
}

type Scheduler struct {
	Store  Store
	Send   func(ctx context.Context, endpoint string) (int, error)
	Now    func() time.Time
	Logger *slog.Logger

	workers int
	budget  time.Duration
}

func (s Scheduler) RunOnce(ctx context.Context) {
	sendCtx, cancel := context.WithTimeout(ctx, cmp.Or(s.budget, sendBudget))
	defer cancel()
	now := s.Now()
	ids, err := s.Store.ClaimDueReminders(ctx, now, claimLease)
	if err != nil {
		s.Logger.ErrorContext(ctx, "claim reminders", "error", err)
		return
	}
	jobs := make(chan int64, len(ids))
	for _, id := range ids {
		jobs <- id
	}
	close(jobs)
	var workers sync.WaitGroup
	for range min(cmp.Or(s.workers, poolSize), len(ids)) {
		workers.Go(func() {
			for id := range jobs {
				s.remind(sendCtx, id, now)
			}
		})
	}
	workers.Wait()
	if took := s.Now().Sub(now); took > TickInterval {
		s.Logger.WarnContext(ctx, "reminder tick overran", "users", len(ids), "seconds", int(took.Seconds()))
	}
}

func (s Scheduler) remind(ctx context.Context, id int64, claimedAt time.Time) {
	if ctx.Err() != nil {
		s.settle(ctx, s.Store.ReleaseReminderClaim, "release reminder claim", id, claimedAt)
		return
	}
	endpoints, err := s.Store.ListPushEndpoints(ctx, id)
	if err != nil {
		s.Logger.ErrorContext(ctx, "list push endpoints", "user_id", id)
		s.settle(ctx, s.Store.ReleaseReminderClaim, "release reminder claim", id, claimedAt)
		return
	}
	accepted, failed := false, false
	for _, endpoint := range endpoints {
		if ctx.Err() != nil {
			failed = true
			break
		}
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
		if !accepted {
			accepted = true
			s.settle(ctx, s.Store.CompleteReminderClaim, "complete reminder claim", id, claimedAt)
		}
	}
	switch {
	case accepted:
	case failed:
		s.settle(ctx, s.Store.ReleaseReminderClaim, "release reminder claim", id, claimedAt)
	default:
		s.settle(ctx, s.Store.CompleteReminderClaim, "complete reminder claim", id, claimedAt)
	}
}

func (s Scheduler) settle(ctx context.Context, apply func(context.Context, int64, time.Time) error, failure string, id int64, claimedAt time.Time) {
	settleCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), settleTimeout)
	defer cancel()
	if err := apply(settleCtx, id, claimedAt); err != nil {
		s.Logger.ErrorContext(ctx, failure, "user_id", id)
	}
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
