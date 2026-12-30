package postgres

import (
	"bytes"
	"context"
	"log/slog"
	"testing"
	"time"

	"nowment/api/internal/push"
)

type oneUserStore struct {
	*Store
	user int64
}

func (s oneUserStore) ClaimDueReminders(ctx context.Context, now time.Time, lease time.Duration) ([]int64, error) {
	ids, err := s.Store.ClaimDueReminders(ctx, now, lease)
	return claimedAmong(ids, s.user), err
}

type tick struct {
	local string
	sends int
}

func runTicks(t *testing.T, store *Store, user int64, zone string, answer func(endpoint string) int, ticks []tick) {
	t.Helper()
	var clock time.Time
	sends := 0
	scheduler := push.Scheduler{
		Store: oneUserStore{store, user},
		Send: func(_ context.Context, endpoint string) (int, error) {
			sends++
			return answer(endpoint), nil
		},
		Now:    func() time.Time { return clock },
		Logger: slog.New(slog.NewJSONHandler(&bytes.Buffer{}, nil)),
	}
	for _, step := range ticks {
		clock = at(zone, step.local)
		before := sends
		scheduler.RunOnce(context.Background())
		if got := sends - before; got != step.sends {
			t.Fatalf("tick at %s sent %d pushes, want %d", step.local, got, step.sends)
		}
	}
}

func TestSchedulerRetakesAClaimLostToACrash(t *testing.T) {
	const zone = "Asia/Taipei"
	_, tx, store := reminderTx(t)
	alice := newTestUser(t, tx)
	save(t, store, alice, "20:00", zone, endpoint(t, 1), nil)
	if !claimed(claim(t, store, at(zone, "2026-11-05 20:05:00")), alice) {
		t.Fatal("alice not claimed at 20:05 by the process that then crashed")
	}

	runTicks(t, store, alice, zone, func(string) int { return 201 }, []tick{
		{"2026-11-05 20:06:00", 0},
		{"2026-11-05 20:09:00", 0},
		{"2026-11-05 20:10:00", 1},
		{"2026-11-05 20:16:00", 0},
		{"2026-11-05 20:59:00", 0},
	})
}

func TestSchedulerNeverResendsAfterADeviceAccepted(t *testing.T) {
	const zone = "Asia/Taipei"
	_, tx, store := reminderTx(t)
	alice := newTestUser(t, tx)
	failing, accepting := endpoint(t, 1), endpoint(t, 2)
	save(t, store, alice, "20:00", zone, failing, nil)
	save(t, store, alice, "20:00", zone, accepting, nil)

	runTicks(t, store, alice, zone, func(endpoint string) int {
		if endpoint == failing {
			return 503
		}
		return 201
	}, []tick{
		{"2026-11-05 20:05:00", 2},
		{"2026-11-05 20:06:00", 0},
		{"2026-11-05 20:11:00", 0},
		{"2026-11-05 20:40:00", 0},
	})
}

func TestSchedulerRetriesARetryableFailureThenStops(t *testing.T) {
	const zone = "Asia/Taipei"
	_, tx, store := reminderTx(t)
	alice := newTestUser(t, tx)
	save(t, store, alice, "20:00", zone, endpoint(t, 1), nil)
	answers := []int{503, 201}

	runTicks(t, store, alice, zone, func(string) int {
		answer := answers[0]
		answers = answers[1:]
		return answer
	}, []tick{
		{"2026-11-05 20:05:00", 1},
		{"2026-11-05 20:06:00", 1},
		{"2026-11-05 20:07:00", 0},
		{"2026-11-05 20:12:00", 0},
	})
}

func TestSchedulerSettlesAClaimWithNothingToSend(t *testing.T) {
	const zone = "Asia/Taipei"
	_, tx, store := reminderTx(t)
	alice := newTestUser(t, tx)
	save(t, store, alice, "20:00", zone, endpoint(t, 1), nil)

	runTicks(t, store, alice, zone, func(string) int { return 400 }, []tick{
		{"2026-11-05 20:05:00", 1},
		{"2026-11-05 20:11:00", 0},
		{"2026-11-05 20:30:00", 0},
	})
}
