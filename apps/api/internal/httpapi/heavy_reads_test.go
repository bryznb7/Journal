package httpapi

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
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
	const refused = `{"error":{"code":"rate_limited","message":"Another export, restore or version history request is still running. Try again in a moment."}}` + "\n"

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

// restoreGate holds every restore until open is closed.
type restoreGate struct {
	*blockingStore
	restoring chan int64
	open      chan struct{}
}

func (store *restoreGate) RestoreBackup(_ context.Context, userID int64, _ postgres.BackupDocument) (postgres.BackupCounts, error) {
	store.restoring <- userID
	<-store.open
	return postgres.BackupCounts{}, nil
}

func TestRestoreTakesHeavySlots(t *testing.T) {
	store := &restoreGate{
		blockingStore: &blockingStore{fakeBackupStore: &fakeBackupStore{}, started: make(chan struct{}, 8), release: make(chan struct{})},
		restoring:     make(chan int64, 8),
		open:          make(chan struct{}),
	}
	handler := New(Options{
		Store: store, Now: time.Now, Today: func() string { return "2026-11-25" }, Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		Authenticate: func(next http.Handler) http.Handler {
			return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				id, _ := strconv.ParseInt(r.Header.Get("X-Test-User"), 10, 64)
				next.ServeHTTP(w, r.WithContext(auth.WithUserID(r.Context(), id)))
			})
		},
	})
	send := func(user, method, path, body string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		request.Header.Set("X-Test-User", user)
		if body != "" {
			request.Header.Set("Content-Type", "application/json")
		}
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, request)
		return recorder
	}
	restore := func(user string) *httptest.ResponseRecorder {
		return send(user, http.MethodPost, "/api/restore", minimalBackupJSON)
	}
	// refusedRestore fails fast instead of hanging when a restore that should be refused reaches the store.
	refusedRestore := func(user string) *httptest.ResponseRecorder {
		t.Helper()
		answer := make(chan *httptest.ResponseRecorder, 1)
		go func() { answer <- restore(user) }()
		select {
		case response := <-answer:
			return response
		case <-store.restoring:
			t.Fatalf("user %s's restore reached the store", user)
		case <-time.After(5 * time.Second):
			t.Fatalf("user %s's restore did not answer", user)
		}
		return nil
	}
	const refused = `{"error":{"code":"rate_limited","message":"Another export, restore or version history request is still running. Try again in a moment."}}` + "\n"
	const busy = `{"error":{"code":"busy","message":"Dearo is busy. Try again in a moment."}}` + "\n"
	defer func(old time.Duration) { heavyReadWait = old }(heavyReadWait)
	heavyReadWait = 20 * time.Millisecond

	// An export holds user 1's slot, so user 1's restore is refused without reaching the store.
	exporting := make(chan *httptest.ResponseRecorder, 1)
	go func() { exporting <- send("1", http.MethodGet, "/api/backup", "") }()
	<-store.started
	if response := refusedRestore("1"); response.Code != http.StatusTooManyRequests || response.Body.String() != refused {
		t.Fatalf("restore during export = %d %q", response.Code, response.Body.String())
	}
	close(store.release)
	if response := <-exporting; response.Code != http.StatusOK {
		t.Fatalf("export = %d %q", response.Code, response.Body.String())
	}

	// Two restores fill the server-wide slots, so a third account's restore is busy.
	results := make(chan *httptest.ResponseRecorder, maxConcurrentRestores)
	for user := range maxConcurrentRestores {
		go func() { results <- restore(strconv.Itoa(user + 2)) }()
	}
	for range maxConcurrentRestores {
		<-store.restoring
	}
	if response := refusedRestore("9"); response.Code != http.StatusServiceUnavailable || response.Body.String() != busy {
		t.Fatalf("restore past the server cap = %d %q", response.Code, response.Body.String())
	}
	close(store.open)
	for range maxConcurrentRestores {
		if response := <-results; response.Code != http.StatusOK {
			t.Fatalf("held restore = %d %q", response.Code, response.Body.String())
		}
	}
	if response := restore("9"); response.Code != http.StatusOK {
		t.Fatalf("restore after release = %d %q", response.Code, response.Body.String())
	}
}
