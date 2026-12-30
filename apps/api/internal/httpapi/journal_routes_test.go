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

	sealed      daily.Sealed
	base        *string
	snapshot    bool
	otherDevice bool
	versions    []daily.JournalVersion
	previews    []daily.JournalVersionPreview
	texts       map[int64]daily.JournalVersionText
	versionDate string
	deletedDate string
	placeDate   string
	place       *string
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

func (store *fakeJournalStore) SaveDailyEntry(_ context.Context, userID int64, date string, entry daily.Sealed, base *string, snapshot bool, now time.Time) (daily.DailyEntry, error) {
	store.userID, store.calls, store.now = userID, store.calls+1, now
	store.sealed, store.base, store.snapshot = entry, base, snapshot
	if store.err != nil {
		return daily.DailyEntry{}, store.err
	}
	stamp := now.UTC().Format("2006-01-02T15:04:05.000Z")
	store.entry = daily.DailyEntry{Date: date, Content: entry.Content, CreatedAt: &stamp, UpdatedAt: &stamp, OtherDevice: store.otherDevice}
	store.hasEntries = entry.Words > 0
	return store.entry, nil
}

func (store *fakeJournalStore) SetDayPlace(_ context.Context, userID int64, date string, place *string, now time.Time) error {
	store.userID, store.calls, store.now = userID, store.calls+1, now
	store.placeDate, store.place = date, place
	return store.err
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

func (store *fakeJournalStore) ListJournalVersions(_ context.Context, userID int64, _ string) ([]daily.JournalVersion, error) {
	store.userID, store.calls = userID, store.calls+1
	return store.versions, store.err
}

func (store *fakeJournalStore) ListJournalVersionPreviews(_ context.Context, userID int64, date string) ([]daily.JournalVersionPreview, error) {
	store.userID, store.calls, store.versionDate = userID, store.calls+1, date
	return store.previews, store.err
}

func (store *fakeJournalStore) GetJournalVersion(_ context.Context, userID int64, date string, id int64) (daily.JournalVersionText, error) {
	store.userID, store.calls, store.versionDate = userID, store.calls+1, date
	if store.err != nil {
		return daily.JournalVersionText{}, store.err
	}
	text, ok := store.texts[id]
	if !ok {
		return daily.JournalVersionText{}, daily.ErrVersionMissing
	}
	return text, nil
}

func (store *fakeJournalStore) DeleteJournalVersions(_ context.Context, userID int64, date string) error {
	store.userID, store.calls, store.deletedDate = userID, store.calls+1, date
	return store.err
}

func (*fakeSettingsStore) GetDailyEntry(_ context.Context, _ int64, date string) (daily.DailyEntry, error) {
	return daily.DailyEntry{Date: date, Content: ""}, nil
}
func (*fakeSettingsStore) SaveDailyEntry(_ context.Context, _ int64, date string, entry daily.Sealed, _ *string, _ bool, _ time.Time) (daily.DailyEntry, error) {
	return daily.DailyEntry{Date: date, Content: entry.Content}, nil
}
func (*fakeSettingsStore) ListJournalVersions(context.Context, int64, string) ([]daily.JournalVersion, error) {
	return []daily.JournalVersion{}, nil
}
func (*fakeSettingsStore) ListJournalVersionPreviews(context.Context, int64, string) ([]daily.JournalVersionPreview, error) {
	return []daily.JournalVersionPreview{}, nil
}
func (*fakeSettingsStore) GetJournalVersion(context.Context, int64, string, int64) (daily.JournalVersionText, error) {
	return daily.JournalVersionText{}, daily.ErrVersionMissing
}
func (*fakeSettingsStore) DeleteJournalVersions(context.Context, int64, string) error { return nil }
func (*fakeSettingsStore) SetDayPlace(context.Context, int64, string, *string, time.Time) error {
	return nil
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
	saved := serve(handler, http.MethodPut, "/api/journal/2026-09-02", `{`+sealedDay("A local day", 3)+`,"extra":true}`, "https://daybook.test")
	if saved.Code != 200 || saved.Body.String() != "{\"date\":\"2026-09-02\",\"content\":\""+seal("A local day")+"\",\"place\":null,\"createdAt\":\"2026-09-02T10:11:12.345Z\",\"updatedAt\":\"2026-09-02T10:11:12.345Z\"}\n" {
		t.Fatalf("save = %d %q", saved.Code, saved.Body.String())
	}
	if want := (daily.Sealed{Content: seal("A local day"), Excerpt: seal("excerpt of A local day"), Words: 3}); store.userID != 7 || !store.now.Equal(now) || store.sealed != want {
		t.Fatalf("store received user=%d now=%s entry=%+v", store.userID, store.now, store.sealed)
	}
	if response := serve(handler, http.MethodGet, "/api/journal/status", "", ""); response.Code != 200 || response.Body.String() != "{\"hasEntries\":true}\n" {
		t.Fatalf("status after save = %d %q", response.Code, response.Body.String())
	}
	if response := serve(handler, http.MethodGet, "/api/journal/2026-09-02", "", ""); response.Code != 200 || !strings.Contains(response.Body.String(), seal("A local day")) {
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
		{"content", http.MethodPut, "/api/journal/2026-09-02", `{"content":null,"excerpt":"` + seal("e") + `","words":1}`, "https://daybook.test", 400, "invalid_entry", "Content must be encrypted text."},
		{"plain content", http.MethodPut, "/api/journal/2026-09-02", `{"content":"A local day","excerpt":"` + seal("e") + `","words":3}`, "https://daybook.test", 400, "invalid_entry", "Content must be encrypted text."},
		{"short envelope", http.MethodPut, "/api/journal/2026-09-02", `{"content":"e1.AAAA","excerpt":"` + seal("e") + `","words":1}`, "https://daybook.test", 400, "invalid_entry", "Content must be encrypted text."},
		{"envelope alphabet", http.MethodPut, "/api/journal/2026-09-02", `{"content":"` + seal("x")[:20] + "+" + seal("x")[21:] + `","excerpt":"` + seal("e") + `","words":1}`, "https://daybook.test", 400, "invalid_entry", "Content must be encrypted text."},
		{"missing excerpt", http.MethodPut, "/api/journal/2026-09-02", `{"content":"` + seal("x") + `","words":1}`, "https://daybook.test", 400, "invalid_entry", "Content must be encrypted text."},
		{"plain excerpt", http.MethodPut, "/api/journal/2026-09-02", `{"content":"` + seal("x") + `","excerpt":"x","words":1}`, "https://daybook.test", 400, "invalid_entry", "Content must be encrypted text."},
		{"missing words", http.MethodPut, "/api/journal/2026-09-02", `{"content":"` + seal("x") + `","excerpt":"` + seal("e") + `"}`, "https://daybook.test", 400, "invalid_entry", "Content must be encrypted text."},
		{"negative words", http.MethodPut, "/api/journal/2026-09-02", `{` + sealedDay("x", -1) + `}`, "https://daybook.test", 400, "invalid_entry", "Content must be encrypted text."},
		{"fractional words", http.MethodPut, "/api/journal/2026-09-02", `{"content":"` + seal("x") + `","excerpt":"` + seal("e") + `","words":1.5}`, "https://daybook.test", 400, "invalid_entry", "Content must be encrypted text."},
		{"text words", http.MethodPut, "/api/journal/2026-09-02", `{"content":"` + seal("x") + `","excerpt":"` + seal("e") + `","words":"1"}`, "https://daybook.test", 400, "invalid_entry", "Content must be encrypted text."},
		{"base type", http.MethodPut, "/api/journal/2026-09-02", `{"base":5,` + sealedDay("x", 1) + `}`, "https://daybook.test", 400, "invalid_entry", "Content must be encrypted text."},
		{"snapshot type", http.MethodPut, "/api/journal/2026-09-02", `{` + sealedDay("x", 1) + `,"snapshot":"yes"}`, "https://daybook.test", 400, "invalid_entry", "Content must be encrypted text."},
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
	if store.calls != 0 {
		t.Fatalf("invalid saves reached the store %d times", store.calls)
	}

	missingContentType := serveWithoutContentType(handler, http.MethodPut, "/api/journal/2026-09-02", `{}`, "https://daybook.test")
	if want := `{"error":{"code":"invalid_content_type","message":"Requests must use application/json."}}` + "\n"; missingContentType.Code != http.StatusBadRequest || missingContentType.Body.String() != want {
		t.Fatalf("missing content type = %d %q, want 400 %q", missingContentType.Code, missingContentType.Body.String(), want)
	}

	request := httptest.NewRequest(http.MethodPut, "/api/journal/2026-09-02", strings.NewReader(strings.Repeat(" ", maxSealedBodyBytes+1)))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Origin", "https://daybook.test")
	request.Header.Set("X-Nowment-Contract", "1")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversize status = %d", response.Code)
	}
}

func TestJournalPutPassesSaveOptions(t *testing.T) {
	store := &fakeJournalStore{}
	handler := journalTestHandler(store, time.Date(2026, 9, 2, 10, 0, 0, 0, time.UTC))
	response := serve(handler, http.MethodPut, "/api/journal/2026-09-02", `{`+sealedDay("x", 1)+`,"base":"b","snapshot":true}`, "https://daybook.test")
	if response.Code != 200 || store.base == nil || *store.base != "b" || !store.snapshot || strings.Contains(response.Body.String(), "otherDevice") {
		t.Fatalf("passed = %d base=%v snapshot=%v body=%q", response.Code, store.base, store.snapshot, response.Body.String())
	}
	response = serve(handler, http.MethodPut, "/api/journal/2026-09-02", `{`+sealedDay("x", 1)+`,"base":null,"snapshot":null}`, "https://daybook.test")
	if response.Code != 200 || store.base != nil || store.snapshot {
		t.Fatalf("nulls = %d base=%v snapshot=%v", response.Code, store.base, store.snapshot)
	}
	response = serve(handler, http.MethodPut, "/api/journal/2026-09-02", `{`+sealedDay("", 0)+`}`, "https://daybook.test")
	if response.Code != 200 || store.sealed.Words != 0 || store.sealed.Content != seal("") {
		t.Fatalf("an emptied day = %d %q entry=%+v", response.Code, response.Body.String(), store.sealed)
	}
	store.otherDevice = true
	response = serve(handler, http.MethodPut, "/api/journal/2026-09-02", `{`+sealedDay("x", 1)+`}`, "https://daybook.test")
	if response.Code != 200 || !strings.Contains(response.Body.String(), `"otherDevice":true`) {
		t.Fatalf("other device = %d %q", response.Code, response.Body.String())
	}
}

func TestJournalVersionRoutes(t *testing.T) {
	const invalidDate = `{"error":{"code":"invalid_date","message":"Date must be a real YYYY-MM-DD value."}}` + "\n"
	logger := slog.New(slog.NewTextHandler(&strings.Builder{}, nil))
	store := &fakeJournalStore{versions: []daily.JournalVersion{}}
	handler := journalTestHandler(store, time.Now())
	if response := serve(handler, http.MethodGet, "/api/journal/versions/2026-02-30", "", ""); response.Code != 400 || response.Body.String() != invalidDate {
		t.Fatalf("bad date = %d %q", response.Code, response.Body.String())
	}
	if response := serve(handler, http.MethodGet, "/api/journal/versions/2026-11-07", "", ""); response.Code != 200 || response.Body.String() != "[]\n" {
		t.Fatalf("empty = %d %q", response.Code, response.Body.String())
	}
	store.userID = 0
	store.versions = []daily.JournalVersion{{Content: "earlier", SavedAt: "2026-11-07T08:01:44.512Z"}}
	response := serve(handler, http.MethodGet, "/api/journal/versions/2026-11-07", "", "")
	if response.Code != 200 || response.Body.String() != `[{"content":"earlier","savedAt":"2026-11-07T08:01:44.512Z"}]`+"\n" || store.userID != 7 {
		t.Fatalf("list = %d %q user=%d", response.Code, response.Body.String(), store.userID)
	}
	assertHeaders(t, response, "application/json; charset=utf-8")
	store.versions = []daily.JournalVersion{{Content: "<b>new</b> & \u2028 \"q\"", SavedAt: "2026-11-07T09:00:00.000Z"}, {Content: "earlier", SavedAt: "2026-11-07T08:01:44.512Z"}}
	response = serve(handler, http.MethodGet, "/api/journal/versions/2026-11-07", "", "")
	if want := `[{"content":"<b>new</b> & \u2028 \"q\"","savedAt":"2026-11-07T09:00:00.000Z"},{"content":"earlier","savedAt":"2026-11-07T08:01:44.512Z"}]` + "\n"; response.Code != 200 || response.Body.String() != want {
		t.Fatalf("full list = %d %q, want %q", response.Code, response.Body.String(), want)
	}

	denied := &fakeJournalStore{}
	unauthenticated := New(Options{
		Store: denied, Today: func() string { return "2026-09-02" }, Now: time.Now, Logger: logger,
		Authenticate: func(http.Handler) http.Handler {
			return http.HandlerFunc(func(response http.ResponseWriter, _ *http.Request) {
				writeError(response, apiError{Status: 401, Code: "UNAUTHENTICATED", Message: "Sign in required."})
			})
		},
	})
	for _, path := range []string{"/api/journal/versions/2026-11-07", "/api/journal/versions/2026-11-07/previews", "/api/journal/versions/2026-11-07/3"} {
		if response := serve(unauthenticated, http.MethodGet, path, "", ""); response.Code != 401 || denied.calls != 0 {
			t.Fatalf("unauthenticated %s = %d calls=%d", path, response.Code, denied.calls)
		}
	}

	deleteStore := &fakeJournalStore{}
	deleteHandler := New(Options{
		Store: deleteStore, Today: func() string { return "2026-09-02" }, Now: time.Now, Logger: logger,
		Authenticate: func(next http.Handler) http.Handler {
			return http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
				if request.Method == http.MethodDelete && request.Header.Get("Origin") != "https://daybook.test" {
					writeError(response, apiError{Status: 403, Code: "FORBIDDEN_ORIGIN", Message: "Request origin is not allowed."})
					return
				}
				testAuth(next).ServeHTTP(response, request)
			})
		},
	})
	if response := serve(deleteHandler, http.MethodDelete, "/api/journal/versions/2026-09-02", "", ""); response.Code != 403 || !strings.Contains(response.Body.String(), "FORBIDDEN_ORIGIN") || deleteStore.calls != 0 {
		t.Fatalf("no origin = %d %q calls=%d", response.Code, response.Body.String(), deleteStore.calls)
	}
	if response := serve(deleteHandler, http.MethodDelete, "/api/journal/versions/2026-02-30", "", "https://daybook.test"); response.Code != 400 || response.Body.String() != invalidDate {
		t.Fatalf("delete bad date = %d %q", response.Code, response.Body.String())
	}
	response = serve(deleteHandler, http.MethodDelete, "/api/journal/versions/2026-09-02", "", "https://daybook.test")
	if response.Code != 204 || response.Body.Len() != 0 || deleteStore.userID != 7 || deleteStore.deletedDate != "2026-09-02" {
		t.Fatalf("delete = %d %q user=%d date=%q", response.Code, response.Body.String(), deleteStore.userID, deleteStore.deletedDate)
	}
}

func TestJournalVersionPreviewAndTextRoutes(t *testing.T) {
	const invalidDate = `{"error":{"code":"invalid_date","message":"Date must be a real YYYY-MM-DD value."}}` + "\n"
	const notFound = `{"error":{"code":"NOT_FOUND","message":"Not found"}}` + "\n"
	store := &fakeJournalStore{previews: []daily.JournalVersionPreview{}, texts: map[int64]daily.JournalVersionText{
		3: {ID: 3, SavedAt: "2026-11-07T08:01:44.512Z", Content: "<p>earlier</p>\n\nsecond line"},
	}}
	handler := journalTestHandler(store, time.Now())

	if response := serve(handler, http.MethodGet, "/api/journal/versions/2026-02-30/previews", "", ""); response.Code != 400 || response.Body.String() != invalidDate || store.calls != 0 {
		t.Fatalf("previews bad date = %d %q calls=%d", response.Code, response.Body.String(), store.calls)
	}
	if response := serve(handler, http.MethodGet, "/api/journal/versions/2026-11-07/previews", "", ""); response.Code != 200 || response.Body.String() != "[]\n" {
		t.Fatalf("empty previews = %d %q", response.Code, response.Body.String())
	}
	store.previews = []daily.JournalVersionPreview{{ID: 4, SavedAt: "2026-11-07T09:00:00.000Z", Words: 2, Excerpt: "<b>later</b> text"}, {ID: 3, SavedAt: "2026-11-07T08:01:44.512Z", Words: 3, Excerpt: "<p>earlier</p> second line"}}
	store.userID, store.versionDate = 0, ""
	response := serve(handler, http.MethodGet, "/api/journal/versions/2026-11-07/previews", "", "")
	want := `[{"id":4,"savedAt":"2026-11-07T09:00:00.000Z","words":2,"excerpt":"<b>later</b> text"},{"id":3,"savedAt":"2026-11-07T08:01:44.512Z","words":3,"excerpt":"<p>earlier</p> second line"}]` + "\n"
	if response.Code != 200 || response.Body.String() != want || store.userID != 7 || store.versionDate != "2026-11-07" {
		t.Fatalf("previews = %d %q user=%d date=%q", response.Code, response.Body.String(), store.userID, store.versionDate)
	}
	assertHeaders(t, response, "application/json; charset=utf-8")

	store.userID, store.versionDate = 0, ""
	response = serve(handler, http.MethodGet, "/api/journal/versions/2026-11-07/3", "", "")
	if want := `{"id":3,"savedAt":"2026-11-07T08:01:44.512Z","content":"<p>earlier</p>\n\nsecond line"}` + "\n"; response.Code != 200 || response.Body.String() != want || store.userID != 7 || store.versionDate != "2026-11-07" {
		t.Fatalf("version = %d %q user=%d date=%q", response.Code, response.Body.String(), store.userID, store.versionDate)
	}
	assertHeaders(t, response, "application/json; charset=utf-8")
	if response := serve(handler, http.MethodGet, "/api/journal/versions/2026-02-30/3", "", ""); response.Code != 400 || response.Body.String() != invalidDate {
		t.Fatalf("version bad date = %d %q", response.Code, response.Body.String())
	}
	calls := store.calls
	for _, id := range []string{"0", "-3", "abc", "3.0", "9007199254740992"} {
		if response := serve(handler, http.MethodGet, "/api/journal/versions/2026-11-07/"+id, "", ""); response.Code != 404 || response.Body.String() != notFound || store.calls != calls {
			t.Fatalf("version id %q = %d %q calls=%d", id, response.Code, response.Body.String(), store.calls-calls)
		}
	}
	if response := serve(handler, http.MethodGet, "/api/journal/versions/2026-11-07/5", "", ""); response.Code != 404 || response.Body.String() != notFound || store.calls != calls+1 {
		t.Fatalf("another account's or day's version = %d %q", response.Code, response.Body.String())
	}
	store.err = errors.New("database details")
	if response := serve(handler, http.MethodGet, "/api/journal/versions/2026-11-07/3", "", ""); response.Code != 500 || strings.Contains(response.Body.String(), "database") {
		t.Fatalf("version storage error = %d %q", response.Code, response.Body.String())
	}
	if response := serve(handler, http.MethodGet, "/api/journal/versions/2026-11-07/previews", "", ""); response.Code != 500 || strings.Contains(response.Body.String(), "database") {
		t.Fatalf("previews storage error = %d %q", response.Code, response.Body.String())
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
