package httpapi

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"reflect"
	"strings"
	"testing"

	"daybook/api/internal/daily"
	"daybook/api/internal/readmodels"
	"daybook/api/internal/thoughts"
	"daybook/api/internal/wishlist"
)

type fakeReadModelStore struct {
	fakeWishlistStore
	dashboard  readmodels.Dashboard
	search     readmodels.SearchResult
	memories   readmodels.MemoryPage
	onThisDay  readmodels.OnThisDay
	yearReview readmodels.YearReview
	written    readmodels.WrittenDays
	err        error
	userID     int64
	month      string
	today      string
	timeZone   string
	cursor     string
	calls      int

	onThisDayParams readmodels.OnThisDayParams
	searchParams    readmodels.SearchParams
	year            int
}

func (store *fakeReadModelStore) GetDashboard(_ context.Context, userID int64, month, today string) (readmodels.Dashboard, error) {
	store.userID, store.month, store.today, store.calls = userID, month, today, store.calls+1
	return store.dashboard, store.err
}

func (store *fakeReadModelStore) SearchAll(_ context.Context, userID int64, params readmodels.SearchParams) (readmodels.SearchResult, error) {
	store.userID, store.searchParams, store.calls = userID, params, store.calls+1
	return store.search, store.err
}

func (store *fakeReadModelStore) ListMemories(_ context.Context, userID int64, timeZone, cursor string) (readmodels.MemoryPage, error) {
	store.userID, store.timeZone, store.cursor, store.calls = userID, timeZone, cursor, store.calls+1
	return store.memories, store.err
}

func (store *fakeReadModelStore) ListOnThisDay(_ context.Context, userID int64, params readmodels.OnThisDayParams) (readmodels.OnThisDay, error) {
	store.userID, store.onThisDayParams, store.calls = userID, params, store.calls+1
	return store.onThisDay, store.err
}

func (store *fakeReadModelStore) GetYearReview(_ context.Context, userID int64, year int) (readmodels.YearReview, error) {
	store.userID, store.year, store.calls = userID, year, store.calls+1
	return store.yearReview, store.err
}

func (store *fakeReadModelStore) ListWrittenDays(_ context.Context, userID int64) (readmodels.WrittenDays, error) {
	store.userID, store.calls = userID, store.calls+1
	return store.written, store.err
}

func (*fakeSettingsStore) ListWrittenDays(context.Context, int64) (readmodels.WrittenDays, error) {
	return readmodels.WrittenDays{Dates: []string{}}, nil
}

func (*fakeSettingsStore) GetYearReview(context.Context, int64, int) (readmodels.YearReview, error) {
	return readmodels.YearReview{}, nil
}
func (*fakeSettingsStore) ListOnThisDay(context.Context, int64, readmodels.OnThisDayParams) (readmodels.OnThisDay, error) {
	return readmodels.OnThisDay{Items: []readmodels.MemoryItem{}}, nil
}
func (*fakeSettingsStore) GetDashboard(context.Context, int64, string, string) (readmodels.Dashboard, error) {
	return readmodels.Dashboard{}, nil
}
func (*fakeSettingsStore) SearchAll(context.Context, int64, readmodels.SearchParams) (readmodels.SearchResult, error) {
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
	wantParams, _ := readmodels.ParseSearch(url.Values{"q": {`%_\`}}, "2026-09-07")
	if search.Code != 200 || !reflect.DeepEqual(store.searchParams, wantParams) || search.Body.String() != `{"journal":[],"thoughts":[],"wishlist":[],"more":{"journal":false,"thoughts":false,"wishlist":false}}`+"\n" {
		t.Fatalf("search = %d %q params=%#v", search.Code, search.Body.String(), store.searchParams)
	}
	memories := serve(handler, http.MethodGet, "/api/memories?timeZone=Asia%2FTaipei&cursor=abc", "", "")
	if memories.Code != 200 || store.timeZone != "Asia/Taipei" || store.cursor != "abc" || !strings.Contains(memories.Body.String(), `"kind":"journal"`) {
		t.Fatalf("memories = %d %q zone=%q cursor=%q", memories.Code, memories.Body.String(), store.timeZone, store.cursor)
	}
	before := serve(handler, http.MethodGet, "/api/memories?timeZone=Asia%2FTaipei&before=2026-12-02", "", "")
	start, _ := readmodels.MemoriesCursor("", "2026-12-02", "Asia/Taipei")
	if before.Code != 200 || store.cursor != start || start == "" {
		t.Fatalf("memories before = %d cursor=%q want %q", before.Code, store.cursor, start)
	}
	later := serve(handler, http.MethodGet, "/api/memories?timeZone=UTC&cursor=abc&before=2026-12-02", "", "")
	if later.Code != 200 || store.cursor != "abc" {
		t.Fatalf("memories cursor and before = %d cursor=%q", later.Code, store.cursor)
	}
	calls := store.calls
	invalid := serve(handler, http.MethodGet, "/api/memories?timeZone=UTC&before=2026-02-30", "", "")
	if invalid.Code != 400 || invalid.Body.String() != `{"error":{"code":"invalid_input","message":"Invalid date"}}`+"\n" || store.calls != calls {
		t.Fatalf("memories invalid before = %d %q calls=%d", invalid.Code, invalid.Body.String(), store.calls-calls)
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

func TestOnThisDayRouteValidatesBeforeTheStore(t *testing.T) {
	store := &fakeReadModelStore{onThisDay: readmodels.OnThisDay{Items: []readmodels.MemoryItem{}}}
	handler := readModelTestHandler(store)
	tests := []struct{ name, path, message string }{
		{"bad date", "/api/memories/on-this-day?date=2026-02-30&timeZone=UTC", "Invalid date"},
		{"missing date", "/api/memories/on-this-day?timeZone=UTC", "Invalid date"},
		{"unknown zone", "/api/memories/on-this-day?date=2026-11-04&timeZone=Nowhere%2FZone", "Invalid time zone."},
		{"Local", "/api/memories/on-this-day?date=2026-11-04&timeZone=Local", "Invalid time zone."},
		{"CET", "/api/memories/on-this-day?date=2026-11-04&timeZone=CET", "Invalid time zone."},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			response := serve(handler, http.MethodGet, test.path, "", "")
			want := `{"error":{"code":"invalid_input","message":"` + test.message + `"}}` + "\n"
			if response.Code != 400 || response.Body.String() != want || store.calls != 0 {
				t.Fatalf("response = %d %q calls=%d, want %q", response.Code, response.Body.String(), store.calls, want)
			}
		})
	}
	response := serve(handler, http.MethodGet, "/api/memories/on-this-day?date=2026-11-04&timeZone=Asia%2FTokyo", "", "")
	if response.Code != 200 || response.Body.String() != `{"items":[]}`+"\n" || store.calls != 1 || store.userID != 7 ||
		store.onThisDayParams.TimeZone != "Asia/Tokyo" || len(store.onThisDayParams.Days) != 1 || store.onThisDayParams.Days[0] != "11-04" {
		t.Fatalf("response = %d %q store=%#v", response.Code, response.Body.String(), store)
	}
	store.err = errors.New("database details")
	hidden := serve(handler, http.MethodGet, "/api/memories/on-this-day?date=2026-11-04&timeZone=UTC", "", "")
	if hidden.Code != 500 || strings.Contains(hidden.Body.String(), "database details") {
		t.Fatalf("hidden = %d %q", hidden.Code, hidden.Body.String())
	}
}

func TestYearReviewRouteValidatesYear(t *testing.T) {
	store := &fakeReadModelStore{yearReview: readmodels.YearReview{Year: 2999}}
	handler := readModelTestHandler(store)
	for _, path := range []string{"/api/review/year/25", "/api/review/year/20x5"} {
		response := serve(handler, http.MethodGet, path, "", "")
		want := `{"error":{"code":"invalid_input","message":"Invalid year."}}` + "\n"
		if response.Code != 400 || response.Body.String() != want || store.calls != 0 {
			t.Fatalf("%s = %d %q calls=%d, want %q", path, response.Code, response.Body.String(), store.calls, want)
		}
	}
	response := serve(handler, http.MethodGet, "/api/review/year/2999", "", "")
	if response.Code != 200 || store.calls != 1 || store.year != 2999 || store.userID != 7 || !strings.Contains(response.Body.String(), `"year":2999`) {
		t.Fatalf("response = %d %q store=%#v", response.Code, response.Body.String(), store)
	}
}

func TestWrittenDaysRouteReadsTheSessionUser(t *testing.T) {
	store := &fakeReadModelStore{written: readmodels.WrittenDays{Dates: []string{"2019-03-01", "2026-09-02"}}}
	handler := readModelTestHandler(store)
	response := serve(handler, http.MethodGet, "/api/review/written-days?userId=8", "", "")
	want := `{"dates":["2019-03-01","2026-09-02"]}` + "\n"
	if response.Code != 200 || response.Body.String() != want || store.calls != 1 || store.userID != 7 {
		t.Fatalf("response = %d %q calls=%d user=%d, want %q", response.Code, response.Body.String(), store.calls, store.userID, want)
	}
	store.err = errors.New("database details")
	hidden := serve(handler, http.MethodGet, "/api/review/written-days", "", "")
	if hidden.Code != 500 || strings.Contains(hidden.Body.String(), "database details") {
		t.Fatalf("hidden = %d %q", hidden.Code, hidden.Body.String())
	}
	store.err = nil
	for _, method := range []string{http.MethodPost, http.MethodPut, http.MethodDelete} {
		calls := store.calls
		if response := serve(handler, method, "/api/review/written-days", "", "https://daybook.test"); response.Code < 400 || store.calls != calls {
			t.Fatalf("%s = %d calls=%d", method, response.Code, store.calls)
		}
	}
}

func TestSearchRouteValidatesTag(t *testing.T) {
	store := &fakeReadModelStore{}
	handler := readModelTestHandler(store)
	tooLong := strings.Repeat("a", 51)
	for _, path := range []string{"/api/search", "/api/search?tag=1abc", "/api/search?tag=a%20b", "/api/search?tag=" + tooLong} {
		response := serve(handler, http.MethodGet, path, "", "")
		want := `{"error":{"code":"invalid_input","message":"Invalid search."}}` + "\n"
		if response.Code != 400 || response.Body.String() != want || store.calls != 0 {
			t.Fatalf("%s = %d %q calls=%d, want %q", path, response.Code, response.Body.String(), store.calls, want)
		}
	}
	response := serve(handler, http.MethodGet, "/api/search?q=standup&tag=Work", "", "")
	if response.Code != 200 || store.calls != 1 || store.userID != 7 || store.searchParams.TagPattern == nil || store.searchParams.Pattern == nil {
		t.Fatalf("response = %d %q params=%#v", response.Code, response.Body.String(), store.searchParams)
	}
}

func readModelTestHandler(store *fakeReadModelStore) http.Handler {
	return New(Options{
		Store: store, Authenticate: testAuth, Today: func() string { return "2026-09-07" },
		Logger: slog.New(slog.NewTextHandler(&strings.Builder{}, nil)),
	})
}
