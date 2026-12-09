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

	"daybook/api/internal/wishlist"
)

type fakeWishlistStore struct {
	fakeThoughtStore
	items  map[int64]wishlist.WishlistItem
	err    error
	userID int64
	now    time.Time
	today  string
	calls  int
}

func (store *fakeWishlistStore) GetWishlistItem(_ context.Context, userID, id int64, today string) (wishlist.WishlistItem, error) {
	store.userID, store.today, store.calls = userID, today, store.calls+1
	if store.err != nil {
		return wishlist.WishlistItem{}, store.err
	}
	value, ok := store.items[id]
	if !ok {
		return wishlist.WishlistItem{}, wishlist.ErrMissing
	}
	return value, nil
}

func (store *fakeWishlistStore) CreateWishlistItem(_ context.Context, userID int64, input wishlist.Input, now time.Time, today string) (wishlist.WishlistItem, error) {
	store.userID, store.now, store.today, store.calls = userID, now, today, store.calls+1
	if store.err != nil {
		return wishlist.WishlistItem{}, store.err
	}
	stamp := now.UTC().Format("2006-01-02T15:04:05.000Z")
	value := wishlist.WishlistItem{
		ID: int64(len(store.items) + 1), Title: input.Title, Notes: input.Notes, Category: input.Category, Progress: input.Progress,
		StartsOn: input.StartsOn, EndsOn: input.EndsOn, CompletedAt: input.CompletedAt, DroppedAt: input.DroppedAt,
		CreatedAt: stamp, UpdatedAt: stamp, State: wishlist.State(input, today),
	}
	store.items[value.ID] = value
	return value, nil
}

func (store *fakeWishlistStore) UpdateWishlistItem(_ context.Context, userID, id int64, input wishlist.Input, now time.Time, today string) (wishlist.WishlistItem, error) {
	store.userID, store.now, store.today, store.calls = userID, now, today, store.calls+1
	if store.err != nil {
		return wishlist.WishlistItem{}, store.err
	}
	value, ok := store.items[id]
	if !ok {
		return wishlist.WishlistItem{}, wishlist.ErrMissing
	}
	value.Title, value.Notes, value.Category, value.Progress = input.Title, input.Notes, input.Category, input.Progress
	value.StartsOn, value.EndsOn, value.CompletedAt, value.DroppedAt = input.StartsOn, input.EndsOn, input.CompletedAt, input.DroppedAt
	value.UpdatedAt, value.State = now.UTC().Format("2006-01-02T15:04:05.000Z"), wishlist.State(input, today)
	store.items[id] = value
	return value, nil
}

func (store *fakeWishlistStore) DeleteWishlistItem(_ context.Context, userID, id int64) error {
	store.userID, store.calls = userID, store.calls+1
	if store.err != nil {
		return store.err
	}
	if _, ok := store.items[id]; !ok {
		return wishlist.ErrMissing
	}
	delete(store.items, id)
	return nil
}

func (store *fakeWishlistStore) ListWishlistItems(_ context.Context, userID int64, today string) ([]wishlist.WishlistItem, error) {
	store.userID, store.today, store.calls = userID, today, store.calls+1
	if store.err != nil {
		return nil, store.err
	}
	values := make([]wishlist.WishlistItem, 0, len(store.items))
	for _, value := range store.items {
		values = append(values, value)
	}
	return values, nil
}

func (*fakeSettingsStore) GetWishlistItem(context.Context, int64, int64, string) (wishlist.WishlistItem, error) {
	return wishlist.WishlistItem{}, wishlist.ErrMissing
}
func (*fakeSettingsStore) CreateWishlistItem(context.Context, int64, wishlist.Input, time.Time, string) (wishlist.WishlistItem, error) {
	return wishlist.WishlistItem{}, nil
}
func (*fakeSettingsStore) UpdateWishlistItem(context.Context, int64, int64, wishlist.Input, time.Time, string) (wishlist.WishlistItem, error) {
	return wishlist.WishlistItem{}, nil
}
func (*fakeSettingsStore) DeleteWishlistItem(context.Context, int64, int64) error { return nil }
func (*fakeSettingsStore) ListWishlistItems(context.Context, int64, string) ([]wishlist.WishlistItem, error) {
	return []wishlist.WishlistItem{}, nil
}

func TestWishlistRoutesPreserveTheLegacyContract(t *testing.T) {
	now := time.Date(2026, 9, 5, 10, 11, 12, 345000000, time.UTC)
	store := &fakeWishlistStore{items: map[int64]wishlist.WishlistItem{}}
	handler := wishlistTestHandler(store, now)
	task, other := seal("Today task"), seal("Uncategorized")
	created := serve(handler, http.MethodPost, "/api/wishlist", `{"title":"`+task+`","category":"`+other+`","startsOn":"2026-09-02","endsOn":"2026-09-04"}`, "https://daybook.test")
	if created.Code != 201 || !strings.Contains(created.Body.String(), `"title":"`+task+`","notes":"","category":"`+other+`","progress":0`) || !strings.Contains(created.Body.String(), `"state":"active"`) {
		t.Fatalf("created = %d %q", created.Code, created.Body.String())
	}
	if store.userID != 7 || !store.now.Equal(now) || store.today != "2026-09-02" {
		t.Fatalf("store received user=%d now=%s today=%q", store.userID, store.now, store.today)
	}
	listed := serve(handler, http.MethodGet, "/api/wishlist", "", "")
	if listed.Code != 200 || store.today != "2026-09-02" {
		t.Fatalf("listed = %d %q today=%q", listed.Code, listed.Body.String(), store.today)
	}
	completedAt := "2026-09-03T09:30:00.000Z"
	notes := seal("Some notes")
	updated := serve(handler, http.MethodPut, "/api/wishlist/1", `{"title":"`+task+`","notes":"`+notes+`","category":"`+other+`","startsOn":"2026-09-02","endsOn":"2026-09-04","completedAt":"`+completedAt+`"}`, "https://daybook.test")
	if updated.Code != 200 || !strings.Contains(updated.Body.String(), `"completedAt":"`+completedAt+`"`) || !strings.Contains(updated.Body.String(), `"notes":"`+notes+`"`) {
		t.Fatalf("updated = %d %q", updated.Code, updated.Body.String())
	}
	if response := serve(handler, http.MethodDelete, "/api/wishlist/1", "", "https://daybook.test"); response.Code != 204 {
		t.Fatalf("delete = %d", response.Code)
	}
	if response := serve(handler, http.MethodPut, "/api/wishlist/1", `{"title":"`+seal("Gone")+`","category":"`+other+`","startsOn":"2026-09-02","endsOn":"2026-09-04"}`, "https://daybook.test"); response.Code != 404 {
		t.Fatalf("missing update = %d", response.Code)
	}
}

func TestWishlistRouteErrorsMatchNode(t *testing.T) {
	store := &fakeWishlistStore{items: map[int64]wishlist.WishlistItem{}}
	handler := wishlistTestHandler(store, time.Now())
	tests := []struct {
		name, path, body string
		status           int
		code, message    string
	}{
		{"title", "/api/wishlist", `{"title":" ","category":"` + seal("c") + `","startsOn":"2026-09-02","endsOn":"2026-09-04"}`, 400, "invalid_input", "Invalid wishlist title."},
		{"plain title", "/api/wishlist", `{"title":"Today task","category":"` + seal("c") + `","startsOn":"2026-09-02","endsOn":"2026-09-04"}`, 400, "invalid_input", "Invalid wishlist title."},
		{"missing title", "/api/wishlist", `{"category":"` + seal("c") + `","startsOn":"2026-09-02","endsOn":"2026-09-04"}`, 400, "invalid_input", "Invalid wishlist item."},
		{"plain notes", "/api/wishlist", `{"title":"` + seal("x") + `","notes":"plain","category":"` + seal("c") + `","startsOn":"2026-09-02","endsOn":"2026-09-04"}`, 400, "invalid_input", "Invalid wishlist item."},
		{"category", "/api/wishlist", `{"title":"` + seal("x") + `","category":7,"startsOn":"2026-09-02","endsOn":"2026-09-04"}`, 400, "invalid_input", "Invalid wishlist category."},
		{"plain category", "/api/wishlist", `{"title":"` + seal("x") + `","category":"Uncategorized","startsOn":"2026-09-02","endsOn":"2026-09-04"}`, 400, "invalid_input", "Invalid wishlist category."},
		{"missing category", "/api/wishlist", `{"title":"` + seal("x") + `","startsOn":"2026-09-02","endsOn":"2026-09-04"}`, 400, "invalid_input", "Invalid wishlist category."},
		{"progress", "/api/wishlist", `{"title":"` + seal("x") + `","category":"` + seal("c") + `","progress":101,"startsOn":"2026-09-02","endsOn":"2026-09-04"}`, 400, "invalid_input", "Invalid wishlist progress."},
		{"range", "/api/wishlist", `{"title":"` + seal("x") + `","category":"` + seal("c") + `","startsOn":"2026-09-05","endsOn":"2026-09-04"}`, 400, "invalid_date_range", "Invalid date range."},
		{"completion", "/api/wishlist", `{"title":"` + seal("x") + `","category":"` + seal("c") + `","startsOn":"2026-09-02","endsOn":"2026-09-04","completedAt":"2026-09-02T12:00:00Z"}`, 400, "invalid_input", "Invalid completion date."},
		{"status", "/api/wishlist", `{"title":"` + seal("x") + `","category":"` + seal("c") + `","startsOn":"2026-09-02","endsOn":"2026-09-04","completedAt":"2026-09-02T12:00:00.000Z","droppedAt":"2026-09-02T12:00:00.000Z"}`, 400, "invalid_input", "Invalid wishlist status."},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			response := serve(handler, http.MethodPost, test.path, test.body, "https://daybook.test")
			want := `{"error":{"code":"` + test.code + `","message":"` + test.message + `"}}` + "\n"
			if response.Code != test.status || response.Body.String() != want {
				t.Fatalf("response = %d %q, want %d %q", response.Code, response.Body.String(), test.status, want)
			}
		})
	}
	if store.calls != 0 {
		t.Fatalf("invalid items reached the store %d times", store.calls)
	}

	store.err = errors.New("database details")
	hidden := serve(handler, http.MethodGet, "/api/wishlist", "", "")
	if hidden.Code != 500 || strings.Contains(hidden.Body.String(), "database details") {
		t.Fatalf("hidden = %d %q", hidden.Code, hidden.Body.String())
	}
	store.err = nil
	calls := store.calls
	if response := serve(handler, http.MethodHead, "/api/wishlist", "", ""); response.Code != 404 || store.calls != calls {
		t.Fatalf("HEAD = %d calls=%d", response.Code, store.calls)
	}
	if response := serve(handler, http.MethodDelete, "/api/wishlist/not-an-id", "", "https://daybook.test"); response.Code != 404 {
		t.Fatalf("invalid ID = %d", response.Code)
	}
}

func wishlistTestHandler(store *fakeWishlistStore, now time.Time) http.Handler {
	return New(Options{
		Store: store, Authenticate: testAuth, Today: func() string { return "2026-09-02" }, Now: func() time.Time { return now },
		Logger: slog.New(slog.NewTextHandler(&strings.Builder{}, nil)),
	})
}

func TestTodayFollowsTimeZoneHeader(t *testing.T) {
	now := time.Date(2026, 9, 5, 3, 0, 0, 0, time.UTC)
	store := &fakeWishlistStore{items: map[int64]wishlist.WishlistItem{}}
	handler := wishlistTestHandler(store, now)
	for zone, want := range map[string]string{
		"America/New_York": "2026-09-04",
		"Asia/Tokyo":       "2026-09-05",
		"UTC":              "2026-09-05",
		"":                 "2026-09-02",
		"EST":              "2026-09-02",
		"Nowhere/Fake":     "2026-09-02",
	} {
		request := httptest.NewRequest(http.MethodGet, "/api/wishlist", nil)
		if zone != "" {
			request.Header.Set(TimeZoneHeader, zone)
		}
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		if response.Code != 200 || store.today != want {
			t.Errorf("zone %q: %d today=%q, want %q", zone, response.Code, store.today, want)
		}
	}
}
