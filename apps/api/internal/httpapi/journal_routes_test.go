package httpapi

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"daybook/api/internal/daily"
)

type fakeJournalStore struct {
	fakeSettingsStore
	entry      daily.DailyEntry
	month      []string
	streak     daily.Streak
	hasEntries bool
	err        error
	now        time.Time
	userID     int64
	calls      int
}

func (store *fakeJournalStore) GetDailyEntry(_ context.Context, userID int64, date string) (daily.DailyEntry, error) {
	store.userID, store.calls = userID, store.calls+1
	if store.err != nil {
		return daily.DailyEntry{}, store.err
	}
	if store.entry.Date == date {
		return store.entry, nil
	}
	return daily.DailyEntry{Date: date, Content: ""}, nil
}

func (store *fakeJournalStore) SaveDailyEntry(_ context.Context, userID int64, date, content string, now time.Time) (daily.DailyEntry, error) {
	store.userID, store.calls, store.now = userID, store.calls+1, now
	if store.err != nil {
		return daily.DailyEntry{}, store.err
	}
	stamp := now.UTC().Format("2006-01-02T15:04:05.000Z")
	store.entry = daily.DailyEntry{Date: date, Content: content, CreatedAt: &stamp, UpdatedAt: &stamp}
	store.hasEntries = strings.TrimSpace(content) != ""
	return store.entry, nil
}

func (store *fakeJournalStore) HasJournalEntries(_ context.Context, userID int64) (bool, error) {
	store.userID, store.calls = userID, store.calls+1
	return store.hasEntries, store.err
}

func (store *fakeJournalStore) ListJournalMonth(_ context.Context, userID int64, _ string) ([]string, error) {
	store.userID, store.calls = userID, store.calls+1
	return store.month, store.err
}

func (store *fakeJournalStore) GetStreak(_ context.Context, userID int64, _ string) (daily.Streak, error) {
	store.userID, store.calls = userID, store.calls+1
	return store.streak, store.err
}

func (*fakeSettingsStore) GetDailyEntry(_ context.Context, _ int64, date string) (daily.DailyEntry, error) {
	return daily.DailyEntry{Date: date, Content: ""}, nil
}
func (*fakeSettingsStore) SaveDailyEntry(_ context.Context, _ int64, date, content string, _ time.Time) (daily.DailyEntry, error) {
	return daily.DailyEntry{Date: date, Content: content}, nil
}
func (*fakeSettingsStore) HasJournalEntries(context.Context, int64) (bool, error) { return false, nil }
func (*fakeSettingsStore) ListJournalMonth(context.Context, int64, string) ([]string, error) {
	return []string{}, nil
}
func (*fakeSettingsStore) GetStreak(context.Context, int64, string) (daily.Streak, error) {
	return daily.Streak{}, nil
}

func TestJournalRoutesPreserveTheLegacyContract(t *testing.T) {
	endsOn := "2026-09-02"
	store := &fakeJournalStore{month: []string{"2026-09-01", "2026-09-02"}, streak: daily.Streak{Count: 2, EndsOn: &endsOn}}
	now := time.Date(2026, 9, 2, 10, 11, 12, 345000000, time.UTC)
	handler := journalTestHandler(store, now)

	if response := serve(handler, http.MethodGet, "/api/journal/status", "", ""); response.Code != 200 || response.Body.String() != "{\"hasEntries\":false}\n" {
		t.Fatalf("initial status = %d %q", response.Code, response.Body.String())
	}
	saved := serve(handler, http.MethodPut, "/api/journal/2026-09-02", `{"content":"A local day","extra":true}`, "https://daybook.test")
	if saved.Code != 200 || saved.Body.String() != "{\"date\":\"2026-09-02\",\"content\":\"A local day\",\"createdAt\":\"2026-09-02T10:11:12.345Z\",\"updatedAt\":\"2026-09-02T10:11:12.345Z\"}\n" {
		t.Fatalf("save = %d %q", saved.Code, saved.Body.String())
	}
	if store.userID != 7 || !store.now.Equal(now) {
		t.Fatalf("store received user=%d now=%s", store.userID, store.now)
	}
	if response := serve(handler, http.MethodGet, "/api/journal/2026-09-02", "", ""); response.Code != 200 || !strings.Contains(response.Body.String(), "A local day") {
		t.Fatalf("get = %d %q", response.Code, response.Body.String())
	}
	if response := serve(handler, http.MethodGet, "/api/journal/month/2026-09", "", ""); response.Code != 200 || response.Body.String() != "[\"2026-09-01\",\"2026-09-02\"]\n" {
		t.Fatalf("month = %d %q", response.Code, response.Body.String())
	}
	if response := serve(handler, http.MethodGet, "/api/journal/streak", "", ""); response.Code != 200 || response.Body.String() != "{\"count\":2,\"endsOn\":\"2026-09-02\"}\n" {
		t.Fatalf("streak = %d %q", response.Code, response.Body.String())
	}
}

func TestJournalRouteErrorsMatchNode(t *testing.T) {
	store := &fakeJournalStore{}
	handler := journalTestHandler(store, time.Date(2026, 9, 2, 10, 0, 0, 0, time.UTC))
	tests := []struct {
		name, method, path, body, origin string
		status                           int
		code, message                    string
	}{
		{"date", http.MethodGet, "/api/journal/2026-02-30", "", "", 400, "invalid_date", "Date must be a real YYYY-MM-DD value."},
		{"month", http.MethodGet, "/api/journal/month/2026-13", "", "", 400, "invalid_date", "Date must be a real YYYY-MM-DD value."},
		{"content", http.MethodPut, "/api/journal/2026-09-02", `{"content":null}`, "https://daybook.test", 400, "invalid_entry", "Content must be text."},
		{"content type", http.MethodPut, "/api/journal/2026-09-02", `{}`, "https://daybook.test", 400, "invalid_content_type", "Requests must use application/json."},
		{"invalid json", http.MethodPut, "/api/journal/2026-09-02", `{`, "https://daybook.test", 400, "invalid_json", "Request body must be valid JSON object."},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			response := serve(handler, test.method, test.path, test.body, test.origin)
			want := `{"error":{"code":"` + test.code + `","message":"` + test.message + `"}}` + "\n"
			if response.Code != test.status || response.Body.String() != want {
				t.Fatalf("response = %d %q, want %d %q", response.Code, response.Body.String(), test.status, want)
			}
		})
	}

	request := httptest.NewRequest(http.MethodPut, "/api/journal/2026-09-02", strings.NewReader(strings.Repeat(" ", maxBodyBytes+1)))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Origin", "https://daybook.test")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversize status = %d", response.Code)
	}
}

func TestJournalHeadDoesNotInvokeGet(t *testing.T) {
	store := &fakeJournalStore{}
	response := serve(journalTestHandler(store, time.Now()), http.MethodHead, "/api/journal/2026-09-02", "", "")
	if response.Code != http.StatusNotFound || store.calls != 0 {
		t.Fatalf("HEAD = %d, store calls = %d", response.Code, store.calls)
	}
}

func TestJournalStorageErrorsAreHidden(t *testing.T) {
	store := &fakeJournalStore{err: errors.New("database details")}
	response := serve(journalTestHandler(store, time.Now()), http.MethodGet, "/api/journal/status", "", "")
	if response.Code != 500 || response.Body.String() != `{"error":{"code":"storage_error","message":"Unable to access local journal storage."}}`+"\n" {
		t.Fatalf("response = %d %q", response.Code, response.Body.String())
	}
}

func journalTestHandler(store *fakeJournalStore, now time.Time) http.Handler {
	return New(Options{
		Store: store, Authenticate: testAuth, Today: func() string { return "2026-09-02" }, Now: func() time.Time { return now },
		Logger: slog.New(slog.NewTextHandler(&strings.Builder{}, nil)),
	})
}
