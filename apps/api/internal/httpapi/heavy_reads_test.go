package httpapi

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	"daybook/api/internal/auth"
	"daybook/api/internal/daily"
	"daybook/api/internal/postgres"
)

// blockingStore holds user 1's heavy reads until release is closed; other users answer at once.
type blockingStore struct {
	*fakeBackupStore
	started chan struct{}
	release chan struct{}
	calls   atomic.Int32
	failure error
}

func (store *blockingStore) wait(userID int64) error {
	store.calls.Add(1)
	if userID == 1 {
		store.started <- struct{}{}
		<-store.release
	}
	return store.failure
}

func (store *blockingStore) ExportBackup(_ context.Context, userID int64, _ time.Time) (postgres.BackupDocument, error) {
	return postgres.BackupDocument{}, store.wait(userID)
}

func (store *blockingStore) ExportJournal(_ context.Context, userID int64) (postgres.JournalExport, error) {
	return postgres.JournalExport{}, store.wait(userID)
}

func (store *blockingStore) ListJournalVersions(_ context.Context, userID int64, _ string) ([]daily.JournalVersion, error) {
	return []daily.JournalVersion{}, store.wait(userID)
}

func TestHeavyReadsOnePerAccount(t *testing.T) {
	store := &blockingStore{fakeBackupStore: &fakeBackupStore{}, started: make(chan struct{}, 8), release: make(chan struct{})}
	handler := New(Options{
		Store: store, Now: time.Now, Today: func() string { return "2026-11-18" }, Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		Authenticate: func(next http.Handler) http.Handler {
			return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				id, _ := strconv.ParseInt(r.Header.Get("X-Test-User"), 10, 64)
				next.ServeHTTP(w, r.WithContext(auth.WithUserID(r.Context(), id)))
			})
		},
	})
	get := func(user, path string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(http.MethodGet, path, nil)
		request.Header.Set("X-Test-User", user)
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, request)
		return recorder
	}
	const refused = `{"error":{"code":"rate_limited","message":"Another export or version history request is still running. Try again in a moment."}}` + "\n"

	defer func(old time.Duration) { heavyReadWait = old }(heavyReadWait)
	heavyReadWait = 20 * time.Millisecond
	first := make(chan *httptest.ResponseRecorder, 1)
	go func() { first <- get("1", "/api/backup") }()
	<-store.started
	for _, path := range []string{"/api/backup", "/api/backup?markdown=1", "/api/journal/versions/2026-11-18"} {
		if response := get("1", path); response.Code != http.StatusTooManyRequests || response.Body.String() != refused {
			t.Fatalf("GET %s while busy = %d %q", path, response.Code, response.Body.String())
		}
	}
	if got := store.calls.Load(); got != 1 {
		t.Fatalf("store calls = %d, want 1", got)
	}
	if response := get("2", "/api/backup"); response.Code != http.StatusOK {
		t.Fatalf("other user = %d %q", response.Code, response.Body.String())
	}
	close(store.release)
	if response := <-first; response.Code != http.StatusOK {
		t.Fatalf("first = %d %q", response.Code, response.Body.String())
	}
	if response := get("1", "/api/journal/versions/2026-11-18"); response.Code != http.StatusOK {
		t.Fatalf("after release = %d %q", response.Code, response.Body.String())
	}

	// A failed read frees the slot too.
	store.failure = errors.New("boom")
	if response := get("1", "/api/backup"); response.Code != http.StatusInternalServerError {
		t.Fatalf("failing read = %d %q", response.Code, response.Body.String())
	}
	store.failure = nil
	if response := get("1", "/api/backup?markdown=1"); response.Code != http.StatusOK {
		t.Fatalf("after failure = %d %q", response.Code, response.Body.String())
	}

	// A second read queues for the slot and succeeds once the first finishes.
	store.release = make(chan struct{})
	heavyReadWait = 5 * time.Second
	queuedFirst := make(chan *httptest.ResponseRecorder, 1)
	go func() { queuedFirst <- get("1", "/api/backup") }()
	<-store.started
	queuedSecond := make(chan *httptest.ResponseRecorder, 1)
	go func() { queuedSecond <- get("1", "/api/backup?markdown=1") }()
	time.Sleep(50 * time.Millisecond)
	close(store.release)
	for _, c := range []chan *httptest.ResponseRecorder{queuedFirst, queuedSecond} {
		if response := <-c; response.Code != http.StatusOK {
			t.Fatalf("queued read = %d %q", response.Code, response.Body.String())
		}
	}
}
