package httpapi

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"nowment/api/internal/auth"
	"nowment/api/internal/postgres"
	"nowment/api/internal/thoughts"
	"nowment/api/internal/wishlist"
)

type fakeSettingsStore struct {
	settings postgres.Settings
	err      error
	userID   int64
}

func (store *fakeSettingsStore) GetSettings(_ context.Context, userID int64) (postgres.Settings, error) {
	store.userID = userID
	return store.settings, store.err
}

func (store *fakeSettingsStore) UpdateSettings(_ context.Context, userID int64, update postgres.SettingsUpdate) (postgres.Settings, error) {
	store.userID = userID
	if store.err != nil {
		return postgres.Settings{}, store.err
	}
	store.settings.AppearanceMode = update.AppearanceMode
	store.settings.AccentColor = update.AccentColor
	if update.SetBirthDate {
		store.settings.BirthDate = update.BirthDate
	}
	return store.settings, nil
}

func TestPublicRoutes(t *testing.T) {
	called := false
	handler := testHandler(&fakeSettingsStore{}, func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			called = true
			next.ServeHTTP(w, r)
		})
	})

	health := serve(handler, http.MethodGet, "/api/health", "", "")
	if health.Code != http.StatusOK || health.Body.String() != "{\"ok\":true}\n" {
		t.Fatalf("health = %d %q", health.Code, health.Body.String())
	}
	if called {
		t.Fatal("public route invoked authentication")
	}
	assertHeaders(t, health, "application/json; charset=utf-8")
}

func TestHealthMailNearLimit(t *testing.T) {
	handler := New(Options{
		Store: &fakeSettingsStore{}, Authenticate: testAuth, MailNearLimit: func() bool { return true },
		Today: func() string { return "2026-09-20" }, Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	health := serve(handler, http.MethodGet, "/api/health", "", "")
	if health.Code != http.StatusOK || health.Body.String() != "{\"mailNearLimit\":true,\"ok\":true}\n" {
		t.Fatalf("health = %d %q", health.Code, health.Body.String())
	}
}

func TestSettingsRoutes(t *testing.T) {
	birthDate := "2000-01-02"
	store := &fakeSettingsStore{settings: postgres.Settings{AppearanceMode: "system", AccentColor: "green", BirthDate: &birthDate}}
	handler := testHandler(store, testAuth)

	get := serve(handler, http.MethodGet, "/api/settings", "", "")
	if get.Code != http.StatusOK || get.Body.String() != `{"appearanceMode":"system","accentColor":"green","birthDate":"2000-01-02"}`+"\n" || store.userID != 7 {
		t.Fatalf("GET = %d %q user=%d", get.Code, get.Body.String(), store.userID)
	}

	put := serve(handler, http.MethodPut, "/api/settings", `{"appearanceMode":"dark","accentColor":"blue"}`, "https://nowment.test")
	if put.Code != http.StatusOK || put.Body.String() != `{"appearanceMode":"dark","accentColor":"blue","birthDate":"2000-01-02"}`+"\n" {
		t.Fatalf("PUT = %d %q", put.Code, put.Body.String())
	}
	clear := serve(handler, http.MethodPut, "/api/settings", `{"appearanceMode":"light","accentColor":"gold","birthDate":null}`, "https://nowment.test")
	if clear.Code != http.StatusOK || clear.Body.String() != `{"appearanceMode":"light","accentColor":"gold","birthDate":null}`+"\n" {
		t.Fatalf("clear = %d %q", clear.Code, clear.Body.String())
	}
}

func TestSettingsErrorsAndUnknownRoutes(t *testing.T) {
	handler := testHandler(&fakeSettingsStore{}, testAuth)
	tests := []struct {
		name, method, path, body, origin string
		status                           int
		code, message                    string
	}{
		{name: "origin first", method: http.MethodPut, path: "/api/settings", body: `{`, status: 403, code: "FORBIDDEN_ORIGIN", message: "Request origin is not allowed."},
		{name: "invalid json", method: http.MethodPut, path: "/api/settings", body: `{`, origin: "https://nowment.test", status: 400, code: "invalid_json", message: "Request body must be valid JSON object."},
		{name: "invalid setting", method: http.MethodPut, path: "/api/settings", body: `{"appearanceMode":"night","accentColor":"green"}`, origin: "https://nowment.test", status: 400, code: "invalid_input", message: "Invalid appearance mode."},
		{name: "unknown", method: http.MethodGet, path: "/api/missing", status: 404, code: "NOT_FOUND", message: "Not found"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			response := serve(handler, test.method, test.path, test.body, test.origin)
			want := `{"error":{"code":"` + test.code + `","message":"` + test.message + `"}}` + "\n"
			if response.Code != test.status || response.Body.String() != want {
				t.Fatalf("response = %d %q, want %d %q", response.Code, response.Body.String(), test.status, want)
			}
			assertHeaders(t, response, "application/json; charset=utf-8")
		})
	}

	missingContentType := serveWithoutContentType(handler, http.MethodPut, "/api/settings", `{}`, "https://nowment.test")
	if want := `{"error":{"code":"invalid_content_type","message":"Requests must use application/json."}}` + "\n"; missingContentType.Code != http.StatusBadRequest || missingContentType.Body.String() != want {
		t.Fatalf("missing content type = %d %q, want 400 %q", missingContentType.Code, missingContentType.Body.String(), want)
	}
	assertHeaders(t, missingContentType, "application/json; charset=utf-8")

	tooLarge := serve(handler, http.MethodPut, "/api/settings", strings.Repeat(" ", 2*1024*1024+1), "https://nowment.test")
	if tooLarge.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversize status = %d", tooLarge.Code)
	}
}

func TestStoreErrorsAreHidden(t *testing.T) {
	var logs bytes.Buffer
	store := &fakeSettingsStore{err: errors.New("database details")}
	handler := New(Options{
		Store: store, Authenticate: testAuth, Today: func() string { return "2026-09-20" },
		Logger: slog.New(slog.NewJSONHandler(&logs, nil)),
	})
	response := serve(handler, http.MethodGet, "/api/settings", "", "")
	if response.Code != 500 || response.Body.String() != `{"error":{"code":"storage_error","message":"Unable to access local journal storage."}}`+"\n" {
		t.Fatalf("response = %d %q", response.Code, response.Body.String())
	}
	if strings.Contains(logs.String(), "database details") || !strings.Contains(logs.String(), `"kind":"*errors.errorString"`) {
		t.Fatalf("log = %q", logs.String())
	}
}

func TestStorageErrorLogsCodeOnly(t *testing.T) {
	const want = `{"error":{"code":"storage_error","message":"Unable to access local journal storage."}}` + "\n"
	get := func(err error) string {
		var logs bytes.Buffer
		handler := New(Options{
			Store: &fakeSettingsStore{err: err}, Authenticate: testAuth, Today: func() string { return "2026-09-20" },
			Logger: slog.New(slog.NewJSONHandler(&logs, nil)),
		})
		response := serve(handler, http.MethodGet, "/api/settings", "", "")
		if response.Code != 500 || response.Body.String() != want {
			t.Fatalf("response = %d %q", response.Code, response.Body.String())
		}
		return logs.String()
	}
	logs := get(&pgconn.PgError{Code: "23505", ConstraintName: "users_local_email", Detail: "Key (lower(email))=(canary@example.test)"})
	if strings.Count(logs, `"level":"ERROR"`) != 1 || !strings.Contains(logs, `"msg":"storage"`) ||
		!strings.Contains(logs, `"code":"23505"`) || !strings.Contains(logs, `"constraint":"users_local_email"`) || strings.Contains(logs, "canary") {
		t.Fatalf("pg log = %q", logs)
	}
	logs = get(errors.New("canary text"))
	if !strings.Contains(logs, `"kind"`) || strings.Contains(logs, "canary") {
		t.Fatalf("plain log = %q", logs)
	}
}

func TestCancelledRequestsAreNotStorageErrors(t *testing.T) {
	var logs bytes.Buffer
	handler := New(Options{
		Store: &fakeSettingsStore{err: fmt.Errorf("get settings: %w", context.Canceled)}, Authenticate: testAuth, Today: func() string { return "2026-09-20" },
		Logger: slog.New(slog.NewJSONHandler(&logs, nil)),
	})
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	gone := httptest.NewRecorder()
	handler.ServeHTTP(gone, httptest.NewRequest(http.MethodGet, "/api/settings", nil).WithContext(ctx))
	if gone.Code != 499 || logs.Len() != 0 {
		t.Fatalf("cancelled request = %d %q, log %q", gone.Code, gone.Body.String(), logs.String())
	}
	live := serve(handler, http.MethodGet, "/api/settings", "", "")
	if live.Code != 500 || strings.Count(logs.String(), `"level":"ERROR"`) != 1 || !strings.Contains(logs.String(), `"msg":"storage"`) {
		t.Fatalf("a cancellation the client did not cause = %d, log %q", live.Code, logs.String())
	}
}

func TestHealthDatabasePing(t *testing.T) {
	start := time.Date(2026, 11, 18, 0, 0, 0, 0, time.UTC)
	now := start
	var logs bytes.Buffer
	build := func(ping func(context.Context) error, nearLimit func() bool) http.Handler {
		return New(Options{
			Store: &fakeSettingsStore{}, Authenticate: testAuth, Today: func() string { return "2026-11-18" },
			Now: func() time.Time { return now }, Logger: slog.New(slog.NewJSONHandler(&logs, nil)),
			DBPing: ping, MailNearLimit: nearLimit,
		})
	}
	check := func(handler http.Handler, status int, body string) *httptest.ResponseRecorder {
		t.Helper()
		response := serve(handler, http.MethodGet, "/api/health", "", "")
		if response.Code != status || response.Body.String() != body {
			t.Fatalf("health = %d %q, want %d %q", response.Code, response.Body.String(), status, body)
		}
		return response
	}

	calls := 0
	check(build(func(context.Context) error { calls++; return nil }, nil), 200, "{\"ok\":true}\n")
	if calls != 1 {
		t.Fatalf("calls = %d", calls)
	}
	check(build(func(context.Context) error { return nil }, func() bool { return true }), 200, "{\"mailNearLimit\":true,\"ok\":true}\n")
	check(build(nil, nil), 200, "{\"ok\":true}\n")

	down := check(build(func(context.Context) error { return errors.New("db down") }, nil), 503, "{\"ok\":false}\n")
	if down.Header().Get("Cache-Control") != "no-store" || logs.Len() != 0 {
		t.Fatalf("cache-control = %q, logs = %q", down.Header().Get("Cache-Control"), logs.String())
	}

	began := time.Now()
	check(build(func(ctx context.Context) error { <-ctx.Done(); return ctx.Err() }, nil), 503, "{\"ok\":false}\n")
	if time.Since(began) > 2*time.Second {
		t.Fatalf("blocked ping took %v", time.Since(began))
	}

	calls = 0
	cached := build(func(context.Context) error { calls++; return nil }, nil)
	check(cached, 200, "{\"ok\":true}\n")
	now = start.Add(4 * time.Second)
	check(cached, 200, "{\"ok\":true}\n")
	if calls != 1 {
		t.Fatalf("calls after 4s = %d, want 1", calls)
	}
	now = start.Add(5 * time.Second)
	check(cached, 200, "{\"ok\":true}\n")
	if calls != 2 {
		t.Fatalf("calls after 5s = %d, want 2", calls)
	}
}

func TestUnknownAPIRouteAuthenticatesFirst(t *testing.T) {
	handler := testHandler(&fakeSettingsStore{}, func(http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			writeError(w, apiError{Status: http.StatusUnauthorized, Code: "UNAUTHENTICATED", Message: "Sign in required."})
		})
	})
	response := serve(handler, http.MethodGet, "/api/missing", "", "")
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d", response.Code)
	}
}

func TestHeadDoesNotInheritGetRoutes(t *testing.T) {
	rejectingAuth := func(http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			writeError(w, apiError{Status: http.StatusUnauthorized, Code: "UNAUTHENTICATED", Message: "Sign in required."})
		})
	}
	if response := serve(testHandler(&fakeSettingsStore{}, rejectingAuth), http.MethodHead, "/api/health", "", ""); response.Code != http.StatusUnauthorized {
		t.Fatalf("HEAD health status = %d", response.Code)
	}
	store := &fakeSettingsStore{}
	if response := serve(testHandler(store, testAuth), http.MethodHead, "/api/settings", "", ""); response.Code != http.StatusNotFound || store.userID != 0 {
		t.Fatalf("HEAD settings = %d, store user = %d", response.Code, store.userID)
	}
	if response := serve(testHandler(store, testAuth), http.MethodHead, "/auth/config.js", "", ""); response.Code != http.StatusNotFound {
		t.Fatalf("HEAD config status = %d", response.Code)
	}
	if response := serve(testHandler(store, testAuth), http.MethodPost, "/auth/config.js", "", ""); response.Code != http.StatusNotFound {
		t.Fatalf("POST config status = %d", response.Code)
	}
}

func testHandler(store store, authenticate func(http.Handler) http.Handler) http.Handler {
	return New(Options{
		Store: store, Authenticate: authenticate,
		Today: func() string { return "2026-09-20" }, Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
}

func testAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPut && r.Header.Get("Origin") != "https://nowment.test" {
			writeError(w, apiError{Status: 403, Code: "FORBIDDEN_ORIGIN", Message: "Request origin is not allowed."})
			return
		}
		next.ServeHTTP(w, r.WithContext(auth.WithEncryption(auth.WithUserID(r.Context(), 7), "on")))
	})
}

func serve(handler http.Handler, method, path, body, origin string) *httptest.ResponseRecorder {
	contentType := ""
	if body != "" {
		contentType = "application/json"
	}
	return serveWithContentType(handler, method, path, contentType, body, origin)
}

func serveWithoutContentType(handler http.Handler, method, path, body, origin string) *httptest.ResponseRecorder {
	return serveWithContentType(handler, method, path, "", body, origin)
}

func serveWithContentType(handler http.Handler, method, path, contentType, body, origin string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	if contentType != "" {
		request.Header.Set("Content-Type", contentType)
	}
	if origin != "" {
		request.Header.Set("Origin", origin)
	}
	request.Header.Set("X-Nowment-Contract", strconv.Itoa(minWebContract))
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	return response
}

func seal(text string) string {
	return "e1." + base64.RawURLEncoding.EncodeToString(append([]byte(strings.Repeat("#", 28)), text...))
}

func sealedDay(text string, words int) string {
	return `"content":"` + seal(text) + `","excerpt":"` + seal("excerpt of "+text) + `","words":` + strconv.Itoa(words)
}

func assertHeaders(t *testing.T, response *httptest.ResponseRecorder, contentType string) {
	t.Helper()
	for name, want := range map[string]string{
		"Content-Type": contentType, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
		"Referrer-Policy": "strict-origin-when-cross-origin", "X-Frame-Options": "DENY",
	} {
		if got := response.Header().Get(name); got != want {
			t.Errorf("%s = %q, want %q", name, got, want)
		}
	}
}

func TestQuotaAndBusyErrors(t *testing.T) {
	routes := []struct{ method, path, body string }{
		{http.MethodPut, "/api/journal/2026-09-20", `{` + sealedDay("x", 1) + `}`},
		{http.MethodPost, "/api/thought-types", `{"name":"` + seal("Work") + `"}`},
		{http.MethodPut, "/api/thought-types/1", `{"name":"` + seal("Career") + `"}`},
		{http.MethodPost, "/api/thoughts", `{"typeId":1,"title":"` + seal("T") + `",` + sealedDay("c", 1) + `}`},
		{http.MethodPut, "/api/thoughts/1", `{"typeId":1,"title":"` + seal("T") + `",` + sealedDay("c", 1) + `}`},
		{http.MethodPost, "/api/wishlist", `{"title":"` + seal("W") + `","category":"` + seal("Uncategorized") + `","startsOn":"2026-09-02","endsOn":"2026-09-04"}`},
		{http.MethodPut, "/api/wishlist/1", `{"title":"` + seal("W") + `","category":"` + seal("Uncategorized") + `","startsOn":"2026-09-02","endsOn":"2026-09-04"}`},
	}
	cases := []struct {
		err    error
		status int
		body   string
	}{
		{postgres.ErrStorageFull, 413, `{"error":{"code":"storage_full","message":"` + postgres.ErrStorageFull.Error() + `"}}` + "\n"},
		{postgres.ErrBusy, 503, `{"error":{"code":"busy","message":"Nowment is busy. Try again in a moment."}}` + "\n"},
	}
	for _, route := range routes {
		for _, c := range cases {
			t.Run(route.method+" "+route.path+" "+strconv.Itoa(c.status), func(t *testing.T) {
				var logs bytes.Buffer
				store := &fakeWishlistStore{
					items:            map[int64]wishlist.WishlistItem{1: {ID: 1, Title: "W"}},
					fakeThoughtStore: fakeThoughtStore{items: map[int64]thoughts.Thought{1: {ID: 1}}, types: []thoughts.ThoughtType{{ID: 1, Name: "Work"}}},
				}
				store.err, store.fakeThoughtStore.err, store.fakeThoughtStore.fakeJournalStore.err = c.err, c.err, c.err
				handler := New(Options{
					Store: store, Authenticate: testAuth, Today: func() string { return "2026-09-20" },
					Now: func() time.Time { return time.Date(2026, 9, 20, 0, 0, 0, 0, time.UTC) }, Logger: slog.New(slog.NewJSONHandler(&logs, nil)),
				})
				response := serve(handler, route.method, route.path, route.body, "https://nowment.test")
				if response.Code != c.status || response.Body.String() != c.body {
					t.Fatalf("response = %d %q", response.Code, response.Body.String())
				}
				if logs.Len() != 0 {
					t.Fatalf("log = %q", logs.String())
				}
			})
		}
	}
}

const outdatedBody = "{\"error\":{\"code\":\"client_outdated\",\"message\":\"Nowment has been updated. Reload to continue.\"}}\n"

func contractRequest(handler http.Handler, method, path, body, origin, contract string, set bool) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	if body != "" {
		request.Header.Set("Content-Type", "application/json")
	}
	if origin != "" {
		request.Header.Set("Origin", origin)
	}
	if set {
		request.Header.Set("X-Nowment-Contract", contract)
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	return response
}

func TestRequireContract(t *testing.T) {
	ok := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) })
	h := requireContract(1, ok)
	for _, c := range []struct {
		value string
		set   bool
	}{{"", false}, {"0", true}, {"abc", true}, {"1.5", true}} {
		response := contractRequest(h, http.MethodPut, "/api/settings", "", "", c.value, c.set)
		if response.Code != http.StatusUpgradeRequired || response.Body.String() != outdatedBody {
			t.Fatalf("contract %q = %d %q", c.value, response.Code, response.Body.String())
		}
	}
	if response := contractRequest(h, http.MethodPut, "/api/settings", "", "", "1", true); response.Code != http.StatusOK {
		t.Fatalf("contract 1 = %d", response.Code)
	}
	if response := contractRequest(h, http.MethodGet, "/api/settings", "", "", "", false); response.Code != http.StatusOK {
		t.Fatalf("headerless GET = %d", response.Code)
	}
	if minWebContract != 1 {
		t.Fatalf("minWebContract = %d, want 1", minWebContract)
	}
	if response := contractRequest(requireContract(minWebContract, ok), http.MethodPut, "/api/settings", "", "", "", false); response.Code != http.StatusUpgradeRequired || response.Body.String() != outdatedBody {
		t.Fatalf("minWebContract headerless PUT = %d %q", response.Code, response.Body.String())
	}
	if response := contractRequest(requireContract(minWebContract, ok), http.MethodPut, "/api/settings", "", "", "1", true); response.Code != http.StatusOK {
		t.Fatalf("minWebContract PUT with contract 1 = %d", response.Code)
	}
	defaults := New(Options{
		Store: &fakeSettingsStore{}, Authenticate: testAuth,
		Today: func() string { return "2026-09-20" }, Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	if response := contractRequest(defaults, http.MethodPut, "/api/settings", `{"appearanceMode":"system","accentColor":"green"}`, "https://nowment.test", "", false); response.Code != http.StatusUpgradeRequired || response.Body.String() != outdatedBody {
		t.Fatalf("headerless PUT with the default options = %d %q", response.Code, response.Body.String())
	}

	newHandler := func(authenticate func(http.Handler) http.Handler) http.Handler {
		return New(Options{
			Store: &fakeSettingsStore{}, Authenticate: authenticate, MinWebContract: 1,
			Today: func() string { return "2026-09-20" }, Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		})
	}
	body := `{"appearanceMode":"system","accentColor":"green"}`
	if response := contractRequest(newHandler(testAuth), http.MethodPut, "/api/settings", body, "https://evil.test", "", false); response.Code != http.StatusForbidden || !strings.Contains(response.Body.String(), "FORBIDDEN_ORIGIN") {
		t.Fatalf("bad origin = %d %q", response.Code, response.Body.String())
	}
	unauthorized := func(http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			writeError(w, apiError{Status: http.StatusUnauthorized, Code: "UNAUTHENTICATED", Message: "Sign in required."})
		})
	}
	if response := contractRequest(newHandler(unauthorized), http.MethodPut, "/api/settings", body, "https://nowment.test", "", false); response.Code != http.StatusUnauthorized {
		t.Fatalf("signed out = %d %q", response.Code, response.Body.String())
	}
}

func TestContractScope(t *testing.T) {
	store := &fakeBackupStore{}
	noContent := func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) }
	handler := New(Options{
		Store: store, Authenticate: testAuth, MinWebContract: 1, Now: time.Now,
		RegisterAuth: func(mux *http.ServeMux) {
			mux.HandleFunc("POST /api/auth/sign-in", noContent)
			mux.HandleFunc("PUT /api/account/name", noContent)
		},
		Today: func() string { return "2026-09-20" }, Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	good := "https://nowment.test"
	day := `{` + sealedDay("x", 1) + `}`
	if response := contractRequest(handler, http.MethodPut, "/api/journal/2026-09-20", day, good, "", false); response.Code != http.StatusUpgradeRequired || response.Body.String() != outdatedBody {
		t.Fatalf("journal PUT = %d %q", response.Code, response.Body.String())
	}
	if response := contractRequest(handler, http.MethodPut, "/api/journal/2026-09-20", day, good, "1", true); response.Code != http.StatusOK {
		t.Fatalf("journal PUT with contract 1 = %d %q", response.Code, response.Body.String())
	}
	if response := contractRequest(handler, http.MethodPost, "/api/restore", minimalBackupJSON, good, "", false); response.Code != http.StatusUpgradeRequired || store.calls != 0 {
		t.Fatalf("restore = %d calls=%d", response.Code, store.calls)
	}
	for _, route := range []struct{ method, path string }{{http.MethodPost, "/api/auth/sign-in"}, {http.MethodPut, "/api/account/name"}} {
		if response := contractRequest(handler, route.method, route.path, `{}`, good, "", false); response.Code != http.StatusNoContent {
			t.Fatalf("%s %s = %d", route.method, route.path, response.Code)
		}
	}
	if response := contractRequest(handler, http.MethodGet, "/api/settings", "", "", "", false); response.Code != http.StatusOK {
		t.Fatalf("GET settings = %d %q", response.Code, response.Body.String())
	}
	if response := contractRequest(handler, http.MethodPut, "/api/journal/2026-09-20", day, "https://evil.test", "", false); response.Code != http.StatusForbidden {
		t.Fatalf("journal bad origin = %d", response.Code)
	}
}
