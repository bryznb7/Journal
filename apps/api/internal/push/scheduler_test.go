package push

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type deletion struct {
	userID   int64
	endpoint string
}

type fakeStore struct {
	claimErr  error
	claims    atomic.Int32
	ids       []int64
	endpoints []string
	listErr   error
	deleted   []deletion
	released  []int64

	releaseCtxErr error
}

func (f *fakeStore) ClaimDueReminders(context.Context, time.Time) ([]int64, error) {
	f.claims.Add(1)
	return f.ids, f.claimErr
}

func (f *fakeStore) ListPushEndpoints(context.Context, int64) ([]string, error) {
	return f.endpoints, f.listErr
}

// ReleaseReminderClaim hands a claim back so a later tick in the window can retry that user.
func (f *fakeStore) ReleaseReminderClaim(ctx context.Context, userID int64, _ time.Time) error {
	f.releaseCtxErr = ctx.Err()
	f.released = append(f.released, userID)
	return nil
}

func (f *fakeStore) DeletePushSubscription(_ context.Context, userID int64, endpoint string) error {
	f.deleted = append(f.deleted, deletion{userID, endpoint})
	return nil
}

func TestRunOnceDeletesOnlyGoneEndpoints(t *testing.T) {
	var endpoints []string
	for _, n := range []string{"1", "2", "3", "4", "5", "6"} {
		endpoints = append(endpoints, "https://fcm.googleapis.com/fcm/send/e"+n)
	}
	store := &fakeStore{ids: []int64{7}, endpoints: endpoints}
	answers := map[string]func() (int, error){
		endpoints[0]: func() (int, error) { return 201, nil },
		endpoints[1]: func() (int, error) { return 404, nil },
		endpoints[2]: func() (int, error) { return 410, nil },
		endpoints[3]: func() (int, error) { return 429, nil },
		endpoints[4]: func() (int, error) { return 500, nil },
		endpoints[5]: func() (int, error) { return 0, context.DeadlineExceeded },
	}
	var sent []string
	var logs bytes.Buffer
	scheduler := Scheduler{
		Store: store,
		Send: func(_ context.Context, endpoint string) (int, error) {
			sent = append(sent, endpoint)
			return answers[endpoint]()
		},
		Now:    time.Now,
		Logger: slog.New(slog.NewJSONHandler(&logs, nil)),
	}

	scheduler.RunOnce(context.Background())

	wantDeleted := []deletion{{7, endpoints[1]}, {7, endpoints[2]}}
	if len(store.deleted) != 2 || store.deleted[0] != wantDeleted[0] || store.deleted[1] != wantDeleted[1] {
		t.Fatalf("deleted = %v, want %v", store.deleted, wantDeleted)
	}
	if len(sent) != 6 {
		t.Fatalf("sent %d endpoints, want 6", len(sent))
	}
	if strings.Contains(logs.String(), "fcm.googleapis.com") {
		t.Fatalf("log leaks an endpoint: %s", logs.String())
	}
	if !strings.Contains(logs.String(), `"user_id":7`) {
		t.Fatalf("log lacks user_id: %s", logs.String())
	}
	if !strings.Contains(logs.String(), `"timeout":true`) {
		t.Fatalf("log lacks timeout: %s", logs.String())
	}
}

func TestRunOnceReleasesClaimWhenNoDeviceAccepts(t *testing.T) {
	type answer struct {
		status int
		err    error
	}
	cases := []struct {
		name         string
		listErr      error
		answers      []answer
		wantReleased bool
	}{
		{name: "only device answers 503", answers: []answer{{503, nil}}, wantReleased: true},
		{name: "only device answers 429", answers: []answer{{429, nil}}, wantReleased: true},
		{name: "only device times out", answers: []answer{{0, context.DeadlineExceeded}}, wantReleased: true},
		{name: "endpoint list fails", listErr: errors.New("boom"), wantReleased: true},
		{name: "one device accepted", answers: []answer{{201, nil}, {503, nil}}, wantReleased: false},
		{name: "every device gone", answers: []answer{{410, nil}}, wantReleased: false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			byEndpoint := map[string]answer{}
			var endpoints []string
			for i, a := range tc.answers {
				endpoint := "https://push.example/e" + strconv.Itoa(i)
				endpoints = append(endpoints, endpoint)
				byEndpoint[endpoint] = a
			}
			store := &fakeStore{ids: []int64{7}, endpoints: endpoints, listErr: tc.listErr}
			scheduler := Scheduler{
				Store: store,
				Send: func(_ context.Context, endpoint string) (int, error) {
					a := byEndpoint[endpoint]
					return a.status, a.err
				},
				Now:    time.Now,
				Logger: slog.New(slog.NewJSONHandler(&bytes.Buffer{}, nil)),
			}

			scheduler.RunOnce(context.Background())

			released := len(store.released) == 1 && store.released[0] == 7
			if released != tc.wantReleased || len(store.released) > 1 {
				t.Fatalf("released = %v, want user 7 released: %v (a kept claim blocks every retry that local day)", store.released, tc.wantReleased)
			}
		})
	}
}

func TestRunOnceStopsWhenClaimFails(t *testing.T) {
	store := &fakeStore{claimErr: errors.New("boom"), ids: []int64{7}, endpoints: []string{"https://x"}}
	var logs bytes.Buffer
	scheduler := Scheduler{
		Store: store,
		Send: func(context.Context, string) (int, error) {
			t.Fatal("Send must not be called")
			return 0, nil
		},
		Now:    time.Now,
		Logger: slog.New(slog.NewJSONHandler(&logs, nil)),
	}

	scheduler.RunOnce(context.Background())

	if lines := strings.Count(strings.TrimSpace(logs.String()), "\n") + 1; lines != 1 || logs.Len() == 0 {
		t.Fatalf("want exactly one log line, got %q", logs.String())
	}
}

func TestRunCallsOncePerTick(t *testing.T) {
	store := &fakeStore{}
	scheduler := Scheduler{
		Store:  store,
		Send:   func(context.Context, string) (int, error) { return 201, nil },
		Now:    time.Now,
		Logger: slog.New(slog.NewJSONHandler(&bytes.Buffer{}, nil)),
	}
	ticks := make(chan time.Time)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan struct{})
	go func() { scheduler.Run(ctx, ticks); close(done) }()

	time.Sleep(20 * time.Millisecond)
	if got := store.claims.Load(); got != 0 {
		t.Fatalf("claims before first tick = %d, want 0", got)
	}
	ticks <- time.Now()
	ticks <- time.Now()
	// The second send is received only after the first RunOnce returned, so wait for the second one to finish.
	deadline := time.Now().Add(time.Second)
	for store.claims.Load() < 2 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	if got := store.claims.Load(); got != 2 {
		t.Fatalf("claims after two ticks = %d, want 2", got)
	}

	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("Run did not return after cancel")
	}
}

func TestRunOnceStatusHandling(t *testing.T) {
	cases := []struct {
		status       int
		wantDeleted  bool
		wantReleased bool
	}{
		{404, true, false},
		{410, true, false},
		{400, false, false},
		{429, false, true},
		{503, false, true},
	}
	for _, tc := range cases {
		t.Run(strconv.Itoa(tc.status), func(t *testing.T) {
			endpoint := "https://push.example/e"
			store := &fakeStore{ids: []int64{7}, endpoints: []string{endpoint}}
			sends := 0
			scheduler := Scheduler{
				Store: store,
				Send: func(context.Context, string) (int, error) {
					sends++
					return tc.status, nil
				},
				Now:    time.Now,
				Logger: slog.New(slog.NewJSONHandler(&bytes.Buffer{}, nil)),
			}

			scheduler.RunOnce(context.Background())

			if sends != 1 {
				t.Fatalf("Send called %d times, want 1", sends)
			}
			wantDeleted := []deletion(nil)
			if tc.wantDeleted {
				wantDeleted = []deletion{{7, endpoint}}
			}
			if len(store.deleted) != len(wantDeleted) || (tc.wantDeleted && store.deleted[0] != wantDeleted[0]) {
				t.Fatalf("deleted = %v, want %v", store.deleted, wantDeleted)
			}
			wantReleased := []int64(nil)
			if tc.wantReleased {
				wantReleased = []int64{7}
			}
			if len(store.released) != len(wantReleased) || (tc.wantReleased && store.released[0] != 7) {
				t.Fatalf("released = %v, want %v", store.released, wantReleased)
			}
		})
	}
}

func TestReleaseSurvivesCancelledContext(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	store := &fakeStore{ids: []int64{7}, endpoints: []string{"https://push.example/e"}}
	scheduler := Scheduler{
		Store: store,
		Send: func(context.Context, string) (int, error) {
			cancel()
			return 0, context.Canceled
		},
		Now:    time.Now,
		Logger: slog.New(slog.NewJSONHandler(&bytes.Buffer{}, nil)),
	}

	scheduler.RunOnce(ctx)

	if len(store.released) != 1 || store.released[0] != 7 {
		t.Fatalf("released = %v, want [7]", store.released)
	}
	if store.releaseCtxErr != nil {
		t.Fatalf("release ran with a cancelled context: %v", store.releaseCtxErr)
	}
}
