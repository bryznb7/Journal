package push

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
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
	byUser    map[int64][]string
	listErr   error

	mu            sync.Mutex
	lease         time.Duration
	listed        []int64
	deleted       []deletion
	released      []int64
	completed     []int64
	releaseCtxErr error
}

func (f *fakeStore) ClaimDueReminders(_ context.Context, _ time.Time, lease time.Duration) ([]int64, error) {
	f.claims.Add(1)
	f.mu.Lock()
	f.lease = lease
	f.mu.Unlock()
	return f.ids, f.claimErr
}

func (f *fakeStore) ListPushEndpoints(_ context.Context, userID int64) ([]string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.listed = append(f.listed, userID)
	if f.byUser != nil {
		return f.byUser[userID], f.listErr
	}
	return f.endpoints, f.listErr
}

func (f *fakeStore) CompleteReminderClaim(_ context.Context, userID int64, _ time.Time) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.completed = append(f.completed, userID)
	return nil
}

func (f *fakeStore) ReleaseReminderClaim(ctx context.Context, userID int64, _ time.Time) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.releaseCtxErr = ctx.Err()
	f.released = append(f.released, userID)
	return nil
}

func (f *fakeStore) DeletePushSubscription(_ context.Context, userID int64, endpoint string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.deleted = append(f.deleted, deletion{userID, endpoint})
	return nil
}

func quiet() *slog.Logger {
	return slog.New(slog.NewJSONHandler(&bytes.Buffer{}, nil))
}

func users(n int) []int64 {
	ids := make([]int64, n)
	for i := range ids {
		ids[i] = int64(i + 1)
	}
	return ids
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
		{name: "a later device accepted", answers: []answer{{503, nil}, {201, nil}}, wantReleased: false},
		{name: "every device gone", answers: []answer{{410, nil}}, wantReleased: false},
		{name: "permanent refusal", answers: []answer{{400, nil}}, wantReleased: false},
		{name: "no devices", wantReleased: false},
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
			completed := len(store.completed) == 1 && store.completed[0] == 7
			if completed == tc.wantReleased || len(store.completed) > 1 {
				t.Fatalf("completed = %v, want user 7 completed once: %v (an unsettled claim is sent again after its lease)", store.completed, !tc.wantReleased)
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
			wantReleased, wantCompleted := []int64(nil), []int64{7}
			if tc.wantReleased {
				wantReleased, wantCompleted = []int64{7}, nil
			}
			if !slices.Equal(store.released, wantReleased) || !slices.Equal(store.completed, wantCompleted) {
				t.Fatalf("released = %v, completed = %v, want %v and %v", store.released, store.completed, wantReleased, wantCompleted)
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

func TestRunOnceSendsThroughABoundedPool(t *testing.T) {
	ids := users(3 * poolSize)
	store := &fakeStore{ids: ids, endpoints: []string{"https://push.example/e"}}
	gate := make(chan struct{})
	var inFlight, peak, sends atomic.Int32
	scheduler := Scheduler{
		Store: store,
		Send: func(context.Context, string) (int, error) {
			n := inFlight.Add(1)
			for p := peak.Load(); n > p && !peak.CompareAndSwap(p, n); p = peak.Load() {
			}
			<-gate
			inFlight.Add(-1)
			sends.Add(1)
			return 201, nil
		},
		Now:    time.Now,
		Logger: quiet(),
	}
	done := make(chan struct{})
	go func() { scheduler.RunOnce(context.Background()); close(done) }()

	deadline := time.Now().Add(2 * time.Second)
	for inFlight.Load() < poolSize && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	time.Sleep(20 * time.Millisecond)
	got := peak.Load()
	close(gate)
	<-done

	if got != poolSize {
		t.Fatalf("peak concurrent sends = %d, want %d", got, poolSize)
	}
	if int(sends.Load()) != len(ids) || len(store.completed) != len(ids) || len(store.released) != 0 {
		t.Fatalf("sends = %d, completed = %d, released = %d, want %d, %d, 0", sends.Load(), len(store.completed), len(store.released), len(ids), len(ids))
	}
}

func TestRunOnceSendsEachUsersDevicesInOrderOneAtATime(t *testing.T) {
	ids := users(6)
	byUser := map[int64][]string{}
	for _, id := range ids {
		for n := range 3 {
			byUser[id] = append(byUser[id], fmt.Sprintf("https://push.example/%d/%d", id, n))
		}
	}
	store := &fakeStore{ids: ids, byUser: byUser}
	var mu sync.Mutex
	busy := map[int64]bool{}
	order := map[int64][]string{}
	overlap := false
	scheduler := Scheduler{
		Store: store,
		Send: func(_ context.Context, endpoint string) (int, error) {
			var id int64
			if _, err := fmt.Sscanf(endpoint, "https://push.example/%d/", &id); err != nil {
				return 0, err
			}
			mu.Lock()
			overlap = overlap || busy[id]
			busy[id] = true
			order[id] = append(order[id], endpoint)
			mu.Unlock()
			time.Sleep(2 * time.Millisecond)
			mu.Lock()
			busy[id] = false
			mu.Unlock()
			return 503, nil
		},
		Now:    time.Now,
		Logger: quiet(),
	}

	scheduler.RunOnce(context.Background())

	if overlap {
		t.Fatal("two devices of one user were sent to at the same time")
	}
	for _, id := range ids {
		if !slices.Equal(order[id], byUser[id]) {
			t.Fatalf("user %d send order = %v, want %v", id, order[id], byUser[id])
		}
	}
	slices.Sort(store.released)
	if !slices.Equal(store.released, ids) {
		t.Fatalf("released = %v, want %v", store.released, ids)
	}
}

func TestRunOnceStopsSendingWhenTheBudgetRunsOut(t *testing.T) {
	store := &fakeStore{ids: []int64{1, 2}, byUser: map[int64][]string{
		1: {"https://push.example/1/a", "https://push.example/1/b"},
		2: {"https://push.example/2/a"},
	}}
	var mu sync.Mutex
	var sent []string
	scheduler := Scheduler{
		Store: store,
		Send: func(_ context.Context, endpoint string) (int, error) {
			mu.Lock()
			sent = append(sent, endpoint)
			mu.Unlock()
			time.Sleep(400 * time.Millisecond)
			return 201, nil
		},
		Now:     time.Now,
		Logger:  quiet(),
		workers: 1,
		budget:  200 * time.Millisecond,
	}

	scheduler.RunOnce(context.Background())

	if !slices.Equal(sent, []string{"https://push.example/1/a"}) {
		t.Fatalf("sent = %v, want only the send started inside the budget", sent)
	}
	if !slices.Equal(store.completed, []int64{1}) || !slices.Equal(store.released, []int64{2}) || !slices.Equal(store.listed, []int64{1}) {
		t.Fatalf("completed = %v, released = %v, listed = %v, want [1], [2], [1]", store.completed, store.released, store.listed)
	}
}

func TestSendBudgetEndsBeforeTheClaimLease(t *testing.T) {
	if sendBudget+sendTimeout >= claimLease {
		t.Fatalf("send budget %s plus send timeout %s reaches the claim lease %s, so a retaken claim can be sent twice", sendBudget, sendTimeout, claimLease)
	}
	if client := NewClient(); client.Timeout != sendTimeout {
		t.Fatalf("client timeout = %s, want %s", client.Timeout, sendTimeout)
	}
	store := &fakeStore{}
	Scheduler{Store: store, Now: time.Now, Logger: quiet()}.RunOnce(context.Background())
	if store.lease != claimLease {
		t.Fatalf("claim lease passed to the store = %s, want %s", store.lease, claimLease)
	}
}

func TestRunOnceReleasesQueuedClaimsOnShutdown(t *testing.T) {
	before := runtime.NumGoroutine()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	store := &fakeStore{ids: users(3), endpoints: []string{"https://push.example/e"}}
	var sends atomic.Int32
	scheduler := Scheduler{
		Store: store,
		Send: func(context.Context, string) (int, error) {
			sends.Add(1)
			cancel()
			return 0, context.Canceled
		},
		Now:     time.Now,
		Logger:  quiet(),
		workers: 1,
	}

	scheduler.RunOnce(ctx)

	slices.Sort(store.released)
	if sends.Load() != 1 || !slices.Equal(store.released, users(3)) || len(store.completed) != 0 {
		t.Fatalf("sends = %d, released = %v, completed = %v, want 1, [1 2 3], []", sends.Load(), store.released, store.completed)
	}
	if store.releaseCtxErr != nil {
		t.Fatalf("release ran with a cancelled context: %v", store.releaseCtxErr)
	}
	deadline := time.Now().Add(time.Second)
	for runtime.NumGoroutine() > before && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	if after := runtime.NumGoroutine(); after > before {
		t.Fatalf("goroutines after RunOnce = %d, before = %d", after, before)
	}
}

func TestRunOnceWarnsWhenATickOverruns(t *testing.T) {
	store := &fakeStore{ids: users(2), endpoints: []string{"https://fcm.googleapis.com/fcm/send/e"}}
	start := time.Now()
	calls := 0
	var logs bytes.Buffer
	scheduler := Scheduler{
		Store: store,
		Send:  func(context.Context, string) (int, error) { return 201, nil },
		Now: func() time.Time {
			calls++
			if calls == 1 {
				return start
			}
			return start.Add(TickInterval + time.Second)
		},
		Logger: slog.New(slog.NewJSONHandler(&logs, nil)),
	}

	scheduler.RunOnce(context.Background())

	line := logs.String()
	if !strings.Contains(line, `"msg":"reminder tick overran"`) || !strings.Contains(line, `"users":2`) || !strings.Contains(line, `"seconds":61`) {
		t.Fatalf("want an overrun warning with counts, got %q", line)
	}
	if strings.Contains(line, "fcm.googleapis.com") {
		t.Fatalf("log leaks an endpoint: %s", line)
	}
}
