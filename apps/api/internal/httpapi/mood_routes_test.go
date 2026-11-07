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

const (
	moodInvalid      = `{"error":{"code":"invalid_mood","message":"Mood must be a whole number from 1 to 5."}}` + "\n"
	moodInvalidDate  = `{"error":{"code":"invalid_date","message":"Date must be a real YYYY-MM-DD value."}}` + "\n"
	moodInvalidRange = `{"error":{"code":"invalid_date_range","message":"Invalid date range."}}` + "\n"
	moodOrigin       = "https://daybook.test"
)

type fakeMoodStore struct {
	fakeSettingsStore
	calls    int
	userID   int64
	from, to string
	date     string
	mood     int
	moods    []daily.Mood
	err      error
}

func (store *fakeMoodStore) ListMoods(_ context.Context, userID int64, from, to string) ([]daily.Mood, error) {
	store.userID, store.from, store.to, store.calls = userID, from, to, store.calls+1
	return store.moods, store.err
}

func (store *fakeMoodStore) SetMood(_ context.Context, userID int64, date string, mood int) (daily.Mood, error) {
	store.userID, store.date, store.mood, store.calls = userID, date, mood, store.calls+1
	if store.err != nil {
		return daily.Mood{}, store.err
	}
	return daily.Mood{Date: date, Mood: mood}, nil
}

func (store *fakeMoodStore) DeleteMood(_ context.Context, userID int64, date string) error {
	store.userID, store.date, store.calls = userID, date, store.calls+1
	return store.err
}

func (*fakeSettingsStore) ListMoods(context.Context, int64, string, string) ([]daily.Mood, error) {
	return []daily.Mood{}, nil
}
func (*fakeSettingsStore) SetMood(context.Context, int64, string, int) (daily.Mood, error) {
	return daily.Mood{}, nil
}
func (*fakeSettingsStore) DeleteMood(context.Context, int64, string) error { return nil }

func moodHandler(store store, authenticate func(http.Handler) http.Handler) http.Handler {
	return New(Options{
		Store: store, Authenticate: authenticate, Today: func() string { return "2026-11-08" }, Now: time.Now,
		Logger: slog.New(slog.NewTextHandler(&strings.Builder{}, nil)),
	})
}

func unauthenticatedHandler(store store) http.Handler {
	return moodHandler(store, func(http.Handler) http.Handler {
		return http.HandlerFunc(func(response http.ResponseWriter, _ *http.Request) {
			writeError(response, apiError{Status: 401, Code: "UNAUTHENTICATED", Message: "Sign in required."})
		})
	})
}

// deleteAuth also 403s a DELETE without the origin, since testAuth only checks PUT.
func deleteAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		if request.Method == http.MethodDelete && request.Header.Get("Origin") != moodOrigin {
			writeError(response, apiError{Status: 403, Code: "FORBIDDEN_ORIGIN", Message: "Request origin is not allowed."})
			return
		}
		testAuth(next).ServeHTTP(response, request)
	})
}

func TestMoodPut(t *testing.T) {
	store := &fakeMoodStore{}
	handler := moodHandler(store, testAuth)
	response := serve(handler, http.MethodPut, "/api/mood/2026-11-08", `{"mood":4}`, moodOrigin)
	if response.Code != 200 || response.Body.String() != `{"date":"2026-11-08","mood":4}`+"\n" || store.userID != 7 || store.mood != 4 || store.date != "2026-11-08" {
		t.Fatalf("put = %d %q user=%d mood=%d date=%q", response.Code, response.Body.String(), store.userID, store.mood, store.date)
	}
	assertHeaders(t, response, "application/json; charset=utf-8")

	rejected := &fakeMoodStore{}
	handler = moodHandler(rejected, testAuth)
	for _, body := range []string{`{"mood":0}`, `{"mood":6}`, `{"mood":3.5}`, `{"mood":"4"}`, `{"mood":null}`, `{}`, `{"mood":4,"energy":2}`} {
		// serve skips Content-Type for a {} body, so build the request by hand.
		request := httptest.NewRequest(http.MethodPut, "/api/mood/2026-11-08", strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("Origin", moodOrigin)
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, request)
		if recorder.Code != 400 || recorder.Body.String() != moodInvalid {
			t.Errorf("body %s = %d %q", body, recorder.Code, recorder.Body.String())
		}
	}
	if response := serve(handler, http.MethodPut, "/api/mood/2026-02-30", `{"mood":4}`, moodOrigin); response.Code != 400 || response.Body.String() != moodInvalidDate {
		t.Errorf("bad date = %d %q", response.Code, response.Body.String())
	}
	if response := serve(handler, http.MethodPut, "/api/mood/2026-11-08", `{"mood":4}`, ""); response.Code != 403 || !strings.Contains(response.Body.String(), "FORBIDDEN_ORIGIN") {
		t.Errorf("no origin = %d %q", response.Code, response.Body.String())
	}
	if response := serve(unauthenticatedHandler(rejected), http.MethodPut, "/api/mood/2026-11-08", `{"mood":4}`, moodOrigin); response.Code != 401 {
		t.Errorf("unauthenticated = %d", response.Code)
	}
	if rejected.calls != 0 {
		t.Errorf("rejected requests reached the store %d times", rejected.calls)
	}
}

func TestMoodDelete(t *testing.T) {
	store := &fakeMoodStore{}
	handler := moodHandler(store, deleteAuth)
	response := serve(handler, http.MethodDelete, "/api/mood/2026-11-08", "", moodOrigin)
	if response.Code != 204 || response.Body.Len() != 0 || store.userID != 7 || store.date != "2026-11-08" || store.calls != 1 {
		t.Fatalf("delete = %d %q user=%d date=%q calls=%d", response.Code, response.Body.String(), store.userID, store.date, store.calls)
	}

	rejected := &fakeMoodStore{}
	handler = moodHandler(rejected, deleteAuth)
	if response := serve(handler, http.MethodDelete, "/api/mood/2026-02-30", "", moodOrigin); response.Code != 400 || response.Body.String() != moodInvalidDate {
		t.Errorf("bad date = %d %q", response.Code, response.Body.String())
	}
	if response := serve(handler, http.MethodDelete, "/api/mood/2026-11-08", "", ""); response.Code != 403 || !strings.Contains(response.Body.String(), "FORBIDDEN_ORIGIN") {
		t.Errorf("no origin = %d %q", response.Code, response.Body.String())
	}
	if response := serve(unauthenticatedHandler(rejected), http.MethodDelete, "/api/mood/2026-11-08", "", moodOrigin); response.Code != 401 {
		t.Errorf("unauthenticated = %d", response.Code)
	}
	if rejected.calls != 0 {
		t.Errorf("rejected requests reached the store %d times", rejected.calls)
	}
}

func TestMoodList(t *testing.T) {
	store := &fakeMoodStore{moods: []daily.Mood{{Date: "2026-11-08", Mood: 4}}}
	handler := moodHandler(store, testAuth)
	response := serve(handler, http.MethodGet, "/api/mood?from=2026-11-01&to=2026-11-07", "", "")
	if response.Code != 200 || response.Body.String() != `[{"date":"2026-11-08","mood":4}]`+"\n" || store.userID != 7 || store.from != "2026-11-01" || store.to != "2026-11-07" {
		t.Fatalf("list = %d %q user=%d from=%q to=%q", response.Code, response.Body.String(), store.userID, store.from, store.to)
	}
	assertHeaders(t, response, "application/json; charset=utf-8")

	empty := &fakeMoodStore{moods: []daily.Mood{}}
	if response := serve(moodHandler(empty, testAuth), http.MethodGet, "/api/mood?from=2026-11-01&to=2026-11-07", "", ""); response.Code != 200 || response.Body.String() != "[]\n" {
		t.Errorf("empty = %d %q", response.Code, response.Body.String())
	}
	// 2026-01-01..2027-01-06 is exactly 371 inclusive days.
	if response := serve(moodHandler(empty, testAuth), http.MethodGet, "/api/mood?from=2026-01-01&to=2027-01-06", "", ""); response.Code != 200 {
		t.Errorf("371 days = %d %q", response.Code, response.Body.String())
	}

	rejected := &fakeMoodStore{}
	handler = moodHandler(rejected, testAuth)
	for name, test := range map[string]struct{ query, want string }{
		"missing from": {"to=2026-11-07", moodInvalidDate},
		"invalid from": {"from=2026-02-30&to=2026-11-07", moodInvalidDate},
		"missing to":   {"from=2026-11-01", moodInvalidDate},
		"reversed":     {"from=2026-11-08&to=2026-11-07", moodInvalidRange},
		"372 days":     {"from=2026-01-01&to=2027-01-07", moodInvalidRange},
	} {
		if response := serve(handler, http.MethodGet, "/api/mood?"+test.query, "", ""); response.Code != 400 || response.Body.String() != test.want {
			t.Errorf("%s = %d %q", name, response.Code, response.Body.String())
		}
	}
	if response := serve(unauthenticatedHandler(rejected), http.MethodGet, "/api/mood?from=2026-11-01&to=2026-11-07", "", ""); response.Code != 401 {
		t.Errorf("unauthenticated = %d", response.Code)
	}
	if rejected.calls != 0 {
		t.Errorf("rejected requests reached the store %d times", rejected.calls)
	}
}

func TestMoodStorageErrorsAreHidden(t *testing.T) {
	const want = `{"error":{"code":"storage_error","message":"Unable to access local journal storage."}}` + "\n"
	handler := moodHandler(&fakeMoodStore{err: errors.New("database details")}, deleteAuth)
	for name, test := range map[string]struct{ method, path, body string }{
		"list":   {http.MethodGet, "/api/mood?from=2026-11-01&to=2026-11-07", ""},
		"put":    {http.MethodPut, "/api/mood/2026-11-08", `{"mood":4}`},
		"delete": {http.MethodDelete, "/api/mood/2026-11-08", ""},
	} {
		response := serve(handler, test.method, test.path, test.body, moodOrigin)
		if response.Code != 500 || response.Body.String() != want || strings.Contains(response.Body.String(), "database details") {
			t.Errorf("%s = %d %q", name, response.Code, response.Body.String())
		}
	}
}
