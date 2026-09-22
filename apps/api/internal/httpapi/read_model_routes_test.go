package httpapi

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"testing"

	"daybook/api/internal/daily"
	"daybook/api/internal/readmodels"
	"daybook/api/internal/thoughts"
	"daybook/api/internal/wishlist"
)

type fakeReadModelStore struct {
	fakeWishlistStore
	dashboard readmodels.Dashboard
	search    readmodels.SearchResult
	memories  readmodels.MemoryPage
	err       error
	userID    int64
	month     string
	today     string
	query     string
	timeZone  string
	cursor    string
	calls     int
}

func (store *fakeReadModelStore) GetDashboard(_ context.Context, userID int64, month, today string) (readmodels.Dashboard, error) {
	store.userID, store.month, store.today, store.calls = userID, month, today, store.calls+1
	return store.dashboard, store.err
}

func (store *fakeReadModelStore) SearchAll(_ context.Context, userID int64, query, today string) (readmodels.SearchResult, error) {
	store.userID, store.query, store.today, store.calls = userID, query, today, store.calls+1
	return store.search, store.err
}

func (store *fakeReadModelStore) ListMemories(_ context.Context, userID int64, timeZone, cursor string) (readmodels.MemoryPage, error) {
	store.userID, store.timeZone, store.cursor, store.calls = userID, timeZone, cursor, store.calls+1
	return store.memories, store.err
}

func (*fakeSettingsStore) GetDashboard(context.Context, int64, string, string) (readmodels.Dashboard, error) {
	return readmodels.Dashboard{}, nil
}
func (*fakeSettingsStore) SearchAll(context.Context, int64, string, string) (readmodels.SearchResult, error) {
	return readmodels.SearchResult{Journal: []daily.DailyEntry{}, Thoughts: []thoughts.Thought{}, Wishlist: []wishlist.WishlistItem{}}, nil
}
func (*fakeSettingsStore) ListMemories(context.Context, int64, string, string) (readmodels.MemoryPage, error) {
	return readmodels.MemoryPage{Items: []readmodels.MemoryItem{}}, nil
}

func TestReadModelRoutesPreserveTheLegacyContract(t *testing.T) {
	endsOn := "2026-09-02"
	journalDate, words := "2026-09-10", 2
	store := &fakeReadModelStore{
		dashboard: readmodels.Dashboard{
			Month:  readmodels.MonthSummary{DaysWritten: 2, WordsWritten: 3, ElapsedDays: 7, CompletionPercent: 29},
			Streak: daily.Streak{Count: 2, EndsOn: &endsOn}, RecentThoughts: []thoughts.Thought{},
			Wishlist: readmodels.WishlistSummary{Active: 1, Completed: 2, Dropped: 1},
		},
		search:   readmodels.SearchResult{Journal: []daily.DailyEntry{}, Thoughts: []thoughts.Thought{}, Wishlist: []wishlist.WishlistItem{}},
		memories: readmodels.MemoryPage{Items: []readmodels.MemoryItem{{Kind: "journal", Date: &journalDate, OccurredOn: journalDate, Excerpt: "Two words", WordCount: &words}}},
	}
	handler := readModelTestHandler(store)
	dashboard := serve(handler, http.MethodGet, "/api/dashboard?month=2026-09", "", "")
	if dashboard.Code != 200 || !strings.Contains(dashboard.Body.String(), `"completionPercent":29`) || store.userID != 7 || store.month != "2026-09" || store.today != "2026-09-07" {
		t.Fatalf("dashboard = %d %q store=%#v", dashboard.Code, dashboard.Body.String(), store)
	}
	search := serve(handler, http.MethodGet, "/api/search?q=%25_%5C", "", "")
	if search.Code != 200 || store.query != `%_\` || search.Body.String() != `{"journal":[],"thoughts":[],"wishlist":[]}`+"\n" {
		t.Fatalf("search = %d %q query=%q", search.Code, search.Body.String(), store.query)
	}
	memories := serve(handler, http.MethodGet, "/api/memories?timeZone=Asia%2FTaipei&cursor=abc", "", "")
	if memories.Code != 200 || store.timeZone != "Asia/Taipei" || store.cursor != "abc" || !strings.Contains(memories.Body.String(), `"kind":"journal"`) {
		t.Fatalf("memories = %d %q zone=%q cursor=%q", memories.Code, memories.Body.String(), store.timeZone, store.cursor)
	}
}

func TestReadModelRouteErrorsMatchNode(t *testing.T) {
	store := &fakeReadModelStore{}
	handler := readModelTestHandler(store)
	tests := []struct {
		name, path string
		err        error
		message    string
	}{
		{"missing month", "/api/dashboard", readmodels.ErrInvalidMonth, "Invalid month"},
		{"invalid search", "/api/search?q=", readmodels.ErrInvalidSearch, "Invalid search."},
		{"invalid zone", "/api/memories?timeZone=Not%2FAZone", readmodels.ErrInvalidTimeZone, "Invalid time zone."},
		{"invalid cursor", "/api/memories?timeZone=UTC&cursor=%25", readmodels.ErrInvalidCursor, "Invalid memories cursor."},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			store.err = test.err
			response := serve(handler, http.MethodGet, test.path, "", "")
			want := `{"error":{"code":"invalid_input","message":"` + test.message + `"}}` + "\n"
			if response.Code != 400 || response.Body.String() != want {
				t.Fatalf("response = %d %q, want %q", response.Code, response.Body.String(), want)
			}
		})
	}
	store.err = errors.New("database details")
	hidden := serve(handler, http.MethodGet, "/api/dashboard?month=2026-09", "", "")
	if hidden.Code != 500 || strings.Contains(hidden.Body.String(), "database details") {
		t.Fatalf("hidden = %d %q", hidden.Code, hidden.Body.String())
	}
	store.err = nil
	calls := store.calls
	if response := serve(handler, http.MethodHead, "/api/dashboard?month=2026-09", "", ""); response.Code != 404 || store.calls != calls {
		t.Fatalf("HEAD = %d calls=%d", response.Code, store.calls)
	}
}

func readModelTestHandler(store *fakeReadModelStore) http.Handler {
	return New(Options{
		Store: store, Authenticate: testAuth, Today: func() string { return "2026-09-07" },
		Logger: slog.New(slog.NewTextHandler(&strings.Builder{}, nil)),
	})
}
