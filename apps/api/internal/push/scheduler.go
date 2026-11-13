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
	ReleaseReminderClaim(ctx context.Context, userID int64, now time.Time) error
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
// A user whose sends all failed for a retryable reason is released, so a later tick in the window tries again.
func (s Scheduler) RunOnce(ctx context.Context) {
	now := s.Now()
	ids, err := s.Store.ClaimDueReminders(ctx, now)
	if err != nil {
		s.Logger.ErrorContext(ctx, "claim reminders", "error", err)
		return
	}
	for _, id := range ids {
		if !s.sendTo(ctx, id) {
			// The release must still run when ctx was cancelled mid-send.
			// shortcut: a crash between claim and send still loses that day, add a lease (claimed_at + delivered) if that matters
			releaseCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
			if err := s.Store.ReleaseReminderClaim(releaseCtx, id, now); err != nil {
				s.Logger.ErrorContext(ctx, "release reminder claim", "user_id", id)
			}
			cancel()
		}
	}
}

// sendTo sends to every device of one user. It reports false when the claim should be retried:
// the device list failed, or no device accepted and at least one failed for a retryable reason.
func (s Scheduler) sendTo(ctx context.Context, id int64) bool {
	endpoints, err := s.Store.ListPushEndpoints(ctx, id)
	if err != nil {
		s.Logger.ErrorContext(ctx, "list push endpoints", "user_id", id)
		return false
	}
	accepted, failed := false, false // failed means a retryable failure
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
			// Other 4xx answers are permanent, so retrying them within the window would not help.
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
