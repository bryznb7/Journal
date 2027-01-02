package httpapi

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"

	"nowment/api/internal/auth"
	"nowment/api/internal/encryption"
	"nowment/api/internal/thoughts"
	"nowment/api/internal/wishlist"
)

func (*fakeSettingsStore) EncryptionKeys(context.Context, int64) (encryption.Keys, bool, error) {
	return encryption.Keys{}, false, nil
}

func (*fakeSettingsStore) SetupEncryption(context.Context, int64, encryption.Setup) error {
	return nil
}

func (*fakeSettingsStore) BeginEncryption(context.Context, int64, encryption.Setup) error {
	return nil
}

func (*fakeSettingsStore) PlainPage(_ context.Context, _ int64, kind, _ string) (encryption.Page, error) {
	return encryption.Page{Kind: kind, Rows: []any{}}, nil
}

func (*fakeSettingsStore) SealRows(_ context.Context, _ int64, sealed encryption.Sealed) (int, error) {
	return sealed.Len(), nil
}

func (*fakeSettingsStore) FinishEncryption(context.Context, int64) error { return nil }

type fakeEncryptionStore struct {
	fakeSettingsStore
	keys   encryption.Keys
	found  bool
	page   encryption.Page
	count  int
	err    error
	userID int64
	calls  int
	step   string
	setup  encryption.Setup
	kind   string
	after  string
	sealed encryption.Sealed
}

func (store *fakeEncryptionStore) record(userID int64, step string) {
	store.userID, store.step, store.calls = userID, step, store.calls+1
}

func (store *fakeEncryptionStore) EncryptionKeys(_ context.Context, userID int64) (encryption.Keys, bool, error) {
	store.record(userID, "keys")
	return store.keys, store.found, store.err
}

func (store *fakeEncryptionStore) SetupEncryption(_ context.Context, userID int64, setup encryption.Setup) error {
	store.record(userID, "setup")
	store.setup = setup
	return store.err
}

func (store *fakeEncryptionStore) BeginEncryption(_ context.Context, userID int64, setup encryption.Setup) error {
	store.record(userID, "begin")
	store.setup = setup
	return store.err
}

func (store *fakeEncryptionStore) PlainPage(_ context.Context, userID int64, kind, after string) (encryption.Page, error) {
	store.record(userID, "plain")
	store.kind, store.after = kind, after
	return store.page, store.err
}

func (store *fakeEncryptionStore) SealRows(_ context.Context, userID int64, sealed encryption.Sealed) (int, error) {
	store.record(userID, "rows")
	store.sealed = sealed
	return store.count, store.err
}

func (store *fakeEncryptionStore) FinishEncryption(_ context.Context, userID int64) error {
	store.record(userID, "finish")
	return store.err
}

type passwordCheck struct {
	err    error
	calls  int
	userID int64
	secret string
}

func (check *passwordCheck) run(_ context.Context, userID int64, secret string) error {
	check.calls, check.userID, check.secret = check.calls+1, userID, secret
	return check.err
}

func stateAuth(state string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ctx := auth.WithUserID(r.Context(), 7)
			if state != "" {
				ctx = auth.WithEncryption(ctx, state)
			}
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

func encryptionHandler(store store, state string, check *passwordCheck) http.Handler {
	options := Options{
		Store: store, Authenticate: stateAuth(state), Now: func() time.Time { return time.Date(2026, 9, 20, 12, 0, 0, 0, time.UTC) },
		Today: func() string { return "2026-09-20" }, Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	}
	if check != nil {
		options.CheckPassword = check.run
	}
	return New(options)
}

func wrappedKey(fill byte) string {
	return "e1." + base64.RawURLEncoding.EncodeToString(bytes.Repeat([]byte{fill}, 60))
}

func authSecret(fill byte) string {
	return base64.RawURLEncoding.EncodeToString(bytes.Repeat([]byte{fill}, 32))
}

func errorBody(code, message string) string {
	return `{"error":{"code":"` + code + `","message":"` + message + `"}}` + "\n"
}

const encryptionStamp = "2026-01-02T03:04:05.000Z"

func entryRow(date, text string, words int) string {
	return `{"date":"` + date + `",` + sealedDay(text, words) + `,"updatedAt":"` + encryptionStamp + `"}`
}

func versionRow(id int, text string) string {
	return `{"id":` + strconv.Itoa(id) + `,"date":"2026-01-02",` + sealedDay(text, 1) + `}`
}

func thoughtRow(id int, title, text string) string {
	titleJSON := "null"
	if title != "" {
		titleJSON = `"` + seal(title) + `"`
	}
	return `{"id":` + strconv.Itoa(id) + `,"title":` + titleJSON + `,` + sealedDay(text, 2) + `,"updatedAt":"` + encryptionStamp + `"}`
}

func typeRow(id int, name string) string {
	return `{"id":` + strconv.Itoa(id) + `,"name":"` + seal(name) + `"}`
}

func wishRow(id int, title, notes string) string {
	notesJSON := `""`
	if notes != "" {
		notesJSON = `"` + seal(notes) + `"`
	}
	return `{"id":` + strconv.Itoa(id) + `,"title":"` + seal(title) + `","notes":` + notesJSON + `,"category":"` + seal("c") + `","updatedAt":"` + encryptionStamp + `"}`
}

func rowsBody(kind string, rows ...string) string {
	return `{"kind":"` + kind + `","rows":[` + strings.Join(rows, ",") + `]}`
}

func keysBody(types ...string) string {
	body := `{"currentPassword":"` + authSecret(9) + `","password":"` + wrappedKey(1) + `","recovery":"` + wrappedKey(2) + `"`
	if len(types) > 0 {
		sealed := make([]string, len(types))
		for index, name := range types {
			sealed[index] = `"` + seal(name) + `"`
		}
		body += `,"types":[` + strings.Join(sealed, ",") + `]`
	}
	return body + "}"
}

func gateStore() *fakeBackupStore {
	store := &fakeBackupStore{}
	store.fakeWishlistStore.items = map[int64]wishlist.WishlistItem{1: {ID: 1}}
	store.fakeThoughtStore.items = map[int64]thoughts.Thought{1: {ID: 1}}
	store.fakeThoughtStore.types = []thoughts.ThoughtType{{ID: 1}}
	return store
}

func gateCalls(store *fakeBackupStore) int {
	return store.calls + store.fakeReadModelStore.calls + store.fakeWishlistStore.calls + store.fakeThoughtStore.calls + store.fakeJournalStore.calls
}

func TestProductWritesNeedEncryption(t *testing.T) {
	wish := `{"title":"` + seal("W") + `","category":"` + seal("c") + `","startsOn":"2026-09-02","endsOn":"2026-09-04"}`
	thought := `{"typeId":1,"title":"` + seal("T") + `",` + sealedDay("c", 1) + `}`
	writes := []struct {
		method, path, body string
		on                 int
	}{
		{http.MethodPut, "/api/journal/2026-09-20", `{` + sealedDay("x", 1) + `}`, 200},
		{http.MethodPut, "/api/journal/2026-09-20/place", `{"place":"` + seal("place") + `"}`, 200},
		{http.MethodPatch, "/api/journal/2026-09-20", `{` + sealedDay("x", 1) + `}`, 404},
		{http.MethodDelete, "/api/journal/versions/2026-09-20", "", 204},
		{http.MethodPost, "/api/thought-types", `{"name":"` + seal("Work") + `"}`, 201},
		{http.MethodPut, "/api/thought-types/1", `{"name":"` + seal("Career") + `"}`, 200},
		{http.MethodDelete, "/api/thought-types/1", "", 204},
		{http.MethodPost, "/api/thoughts", thought, 201},
		{http.MethodPut, "/api/thoughts/1", thought, 200},
		{http.MethodPut, "/api/thoughts/1/place", `{"place":"` + seal("place") + `"}`, 200},
		{http.MethodDelete, "/api/thoughts/1", "", 204},
		{http.MethodPost, "/api/wishlist", wish, 201},
		{http.MethodPut, "/api/wishlist/1", wish, 200},
		{http.MethodDelete, "/api/wishlist/1", "", 204},
		{http.MethodPost, "/api/restore", minimalBackupJSON, 200},
		{http.MethodPost, "/api/import", importBody(true, importDay("2026-09-01", "create", "a", 1)), 200},
	}
	required := errorBody("encryption_required", "Protect your journal with encryption before writing. Reload the page to start.")
	migrating := errorBody("encryption_in_progress", "Nowment is encrypting your journal. Wait until it finishes, then try again.")
	for _, state := range []struct{ name, want string }{{"none", required}, {"", required}, {"migrating", migrating}} {
		store := gateStore()
		handler := encryptionHandler(store, state.name, &passwordCheck{})
		for _, write := range writes {
			response := serve(handler, write.method, write.path, write.body, origin)
			if response.Code != http.StatusConflict || response.Body.String() != state.want {
				t.Errorf("state %q %s %s = %d %q", state.name, write.method, write.path, response.Code, response.Body.String())
			}
			assertHeaders(t, response, "application/json; charset=utf-8")
		}
		if response := serve(handler, http.MethodPut, "/api/journal/2026-09-20", "{", origin); response.Code != http.StatusConflict || response.Body.String() != state.want {
			t.Errorf("state %q invalid body = %d %q", state.name, response.Code, response.Body.String())
		}
		if calls := gateCalls(store); calls != 0 {
			t.Errorf("state %q: refused writes reached the store %d times", state.name, calls)
		}
	}
	store := gateStore()
	handler := encryptionHandler(store, "on", &passwordCheck{})
	for _, write := range writes {
		if response := serve(handler, write.method, write.path, write.body, origin); response.Code != write.on {
			t.Errorf("on %s %s = %d %q, want %d", write.method, write.path, response.Code, response.Body.String(), write.on)
		}
	}
}

func TestReadsAndAccountWritesAreNotGated(t *testing.T) {
	setup := keysBody()
	for _, state := range []string{"none", "migrating"} {
		check := &passwordCheck{}
		handler := encryptionHandler(gateStore(), state, check)
		for _, request := range []struct {
			method, path, body string
			status             int
		}{
			{http.MethodGet, "/api/journal/2026-09-20", "", 200},
			{http.MethodGet, "/api/journal/status", "", 200},
			{http.MethodGet, "/api/journal/versions/2026-09-20", "", 200},
			{http.MethodGet, "/api/thought-types", "", 200},
			{http.MethodGet, "/api/thoughts", "", 200},
			{http.MethodGet, "/api/wishlist", "", 200},
			{http.MethodGet, "/api/dashboard?month=2026-09", "", 200},
			{http.MethodGet, "/api/backup", "", 200},
			{http.MethodGet, "/api/settings", "", 200},
			{http.MethodPut, "/api/settings", `{"appearanceMode":"dark","accentColor":"blue"}`, 200},
			{http.MethodDelete, "/api/reminder", "", 200},
			{http.MethodPost, "/api/reminder/device", `{"endpoint":"E"}`, 200},
			{http.MethodGet, "/api/encryption/keys", "", 404},
			{http.MethodPost, "/api/encryption/setup", setup, 204},
			{http.MethodPost, "/api/encryption/begin", setup, 204},
			{http.MethodGet, "/api/encryption/plain?kind=entries", "", 200},
			{http.MethodPut, "/api/encryption/rows", rowsBody("types", typeRow(1, "Work")), 200},
			{http.MethodPost, "/api/encryption/finish", "", 204},
		} {
			if response := serve(handler, request.method, request.path, request.body, origin); response.Code != request.status {
				t.Errorf("state %q %s %s = %d %q, want %d", state, request.method, request.path, response.Code, response.Body.String(), request.status)
			}
		}
		if check.calls != 2 {
			t.Errorf("state %q: password checks = %d, want 2", state, check.calls)
		}
	}
}

func TestEncryptionKeysRoute(t *testing.T) {
	store := &fakeEncryptionStore{}
	handler := encryptionHandler(store, "none", nil)
	if response := serve(handler, http.MethodGet, "/api/encryption/keys", "", ""); response.Code != 404 || response.Body.String() != errorBody("no_keys", "This journal has no keys yet.") || store.userID != 7 {
		t.Fatalf("no keys = %d %q user=%d", response.Code, response.Body.String(), store.userID)
	}
	store.keys, store.found = encryption.Keys{Version: 1, Password: wrappedKey(1), Recovery: wrappedKey(2)}, true
	response := serve(encryptionHandler(store, "on", nil), http.MethodGet, "/api/encryption/keys", "", "")
	if want := `{"version":1,"password":"` + wrappedKey(1) + `","recovery":"` + wrappedKey(2) + `"}` + "\n"; response.Code != 200 || response.Body.String() != want {
		t.Fatalf("keys = %d %q", response.Code, response.Body.String())
	}
	assertHeaders(t, response, "application/json; charset=utf-8")
	store.err = errors.New("database details")
	if response := serve(handler, http.MethodGet, "/api/encryption/keys", "", ""); response.Code != 500 || response.Body.String() != errorBody("storage_error", "Unable to access local journal storage.") {
		t.Fatalf("storage error = %d %q", response.Code, response.Body.String())
	}
}

func TestEncryptionSetupAndBeginRoutes(t *testing.T) {
	store := &fakeEncryptionStore{}
	check := &passwordCheck{}
	handler := encryptionHandler(store, "none", check)

	response := serve(handler, http.MethodPost, "/api/encryption/setup", keysBody("Work", "Ideas"), origin)
	want := encryption.Setup{CurrentPassword: authSecret(9), Password: wrappedKey(1), Recovery: wrappedKey(2), Types: []string{seal("Work"), seal("Ideas")}}
	if response.Code != 204 || response.Body.Len() != 0 || store.step != "setup" || store.userID != 7 || !reflect.DeepEqual(store.setup, want) {
		t.Fatalf("setup = %d %q store=%+v", response.Code, response.Body.String(), store)
	}
	if check.calls != 1 || check.userID != 7 || check.secret != authSecret(9) {
		t.Fatalf("password check = %+v", check)
	}
	response = serve(handler, http.MethodPost, "/api/encryption/setup", keysBody(), origin)
	if response.Code != 204 || store.setup.Types != nil {
		t.Fatalf("setup without types = %d types=%v", response.Code, store.setup.Types)
	}

	store.calls = 0
	response = serve(handler, http.MethodPost, "/api/encryption/begin", keysBody(), origin)
	if response.Code != 204 || store.step != "begin" || store.calls != 1 || store.setup.Password != wrappedKey(1) || store.setup.Recovery != wrappedKey(2) {
		t.Fatalf("begin = %d %q store=%+v", response.Code, response.Body.String(), store)
	}
	store.calls = 0
	if response := serve(handler, http.MethodPost, "/api/encryption/begin", keysBody("Work"), origin); response.Code != 400 || response.Body.String() != errorBody("invalid_input", encryption.ErrInvalidKeys.Error()) || store.calls != 0 {
		t.Fatalf("begin with types = %d %q calls=%d", response.Code, response.Body.String(), store.calls)
	}

	for _, path := range []string{"/api/encryption/setup", "/api/encryption/begin"} {
		for _, test := range []struct {
			err    error
			status int
			want   string
		}{
			{encryption.ErrWrongState, 409, errorBody("encryption_state", encryption.ErrWrongState.Error())},
			{encryption.ErrNotEmpty, 409, errorBody("journal_not_empty", encryption.ErrNotEmpty.Error())},
			{encryption.ErrInvalidKeys, 400, errorBody("invalid_input", encryption.ErrInvalidKeys.Error())},
			{errors.New("database details"), 500, errorBody("storage_error", "Unable to access local journal storage.")},
		} {
			store.err = test.err
			if response := serve(handler, http.MethodPost, path, keysBody(), origin); response.Code != test.status || response.Body.String() != test.want {
				t.Errorf("%s store %v = %d %q", path, test.err, response.Code, response.Body.String())
			}
		}
		store.err = nil

		store.calls = 0
		for _, test := range []struct {
			err    error
			status int
			want   string
		}{
			{encryption.ErrWrongPassword, 401, errorBody("invalid_credentials", "Current password is incorrect.")},
			{encryption.ErrRateLimited, 429, errorBody("rate_limited", "Try again later.")},
			{auth.ErrBusy, 503, errorBody("busy", "Nowment is busy. Try again in a moment.")},
			{errors.New("database details"), 500, errorBody("storage_error", "Unable to access local journal storage.")},
		} {
			check.err = test.err
			if response := serve(handler, http.MethodPost, path, keysBody(), origin); response.Code != test.status || response.Body.String() != test.want {
				t.Errorf("%s check %v = %d %q", path, test.err, response.Code, response.Body.String())
			}
		}
		check.err = nil
		if response := serve(encryptionHandler(store, "none", nil), http.MethodPost, path, keysBody(), origin); response.Code != 401 || response.Body.String() != errorBody("invalid_credentials", "Current password is incorrect.") {
			t.Errorf("%s without a password checker = %d %q", path, response.Code, response.Body.String())
		}
		if store.calls != 0 {
			t.Errorf("%s: refused passwords reached the store %d times", path, store.calls)
		}
	}
}

func TestEncryptionKeysBodyValidation(t *testing.T) {
	secret, password, recovery := authSecret(9), wrappedKey(1), wrappedKey(2)
	tooMany := make([]string, encryption.MaxTypes+1)
	for index := range tooMany {
		tooMany[index] = `"` + seal("t"+strconv.Itoa(index)) + `"`
	}
	allowed := strings.Join(tooMany[:encryption.MaxTypes], ",")
	keys := func(fields string) string {
		return `{` + fields + `}`
	}
	invalid := []struct{ name, body string }{
		{"empty", `{}`},
		{"no current password", keys(`"password":"` + password + `","recovery":"` + recovery + `"`)},
		{"short current password", keys(`"currentPassword":"` + secret[:42] + `","password":"` + password + `","recovery":"` + recovery + `"`)},
		{"long current password", keys(`"currentPassword":"` + secret + `A","password":"` + password + `","recovery":"` + recovery + `"`)},
		{"current password alphabet", keys(`"currentPassword":"` + secret[:42] + `+","password":"` + password + `","recovery":"` + recovery + `"`)},
		{"plain current password", keys(`"currentPassword":"correct horse battery","password":"` + password + `","recovery":"` + recovery + `"`)},
		{"no password", keys(`"currentPassword":"` + secret + `","recovery":"` + recovery + `"`)},
		{"no recovery", keys(`"currentPassword":"` + secret + `","password":"` + password + `"`)},
		{"short password", keys(`"currentPassword":"` + secret + `","password":"` + password[:82] + `","recovery":"` + recovery + `"`)},
		{"long recovery", keys(`"currentPassword":"` + secret + `","password":"` + password + `","recovery":"` + recovery + `AAAA"`)},
		{"plain password", keys(`"currentPassword":"` + secret + `","password":"hunter2","recovery":"` + recovery + `"`)},
		{"password number", keys(`"currentPassword":"` + secret + `","password":7,"recovery":"` + recovery + `"`)},
		{"unknown field", keys(`"currentPassword":"` + secret + `","password":"` + password + `","recovery":"` + recovery + `","version":1`)},
		{"types object", keys(`"currentPassword":"` + secret + `","password":"` + password + `","recovery":"` + recovery + `","types":{"a":1}`)},
		{"plain type", keys(`"currentPassword":"` + secret + `","password":"` + password + `","recovery":"` + recovery + `","types":["Work"]`)},
		{"long type", keys(`"currentPassword":"` + secret + `","password":"` + password + `","recovery":"` + recovery + `","types":["` + seal(strings.Repeat("w", 201)) + `"]`)},
		{"too many types", keys(`"currentPassword":"` + secret + `","password":"` + password + `","recovery":"` + recovery + `","types":[` + strings.Join(tooMany, ",") + `]`)},
	}
	for _, path := range []string{"/api/encryption/setup", "/api/encryption/begin"} {
		store := &fakeEncryptionStore{}
		check := &passwordCheck{}
		handler := encryptionHandler(store, "none", check)
		for _, test := range invalid {
			if response := serve(handler, http.MethodPost, path, test.body, origin); response.Code != 400 || response.Body.String() != errorBody("invalid_input", encryption.ErrInvalidKeys.Error()) {
				t.Errorf("%s %s = %d %q", path, test.name, response.Code, response.Body.String())
			}
		}
		if response := serve(handler, http.MethodPost, path, `{`, origin); response.Code != 400 || response.Body.String() != errorBody("invalid_json", "Request body must be valid JSON object.") {
			t.Errorf("%s invalid json = %d %q", path, response.Code, response.Body.String())
		}
		if store.calls != 0 || check.calls != 0 {
			t.Errorf("%s: invalid bodies reached the store %d times and the password check %d times", path, store.calls, check.calls)
		}
	}
	store := &fakeEncryptionStore{}
	body := keys(`"currentPassword":"` + secret + `","password":"` + password + `","recovery":"` + recovery + `","types":[` + allowed + `]`)
	if response := serve(encryptionHandler(store, "none", &passwordCheck{}), http.MethodPost, "/api/encryption/setup", body, origin); response.Code != 204 || len(store.setup.Types) != encryption.MaxTypes {
		t.Fatalf("setup with %d types = %d %q", encryption.MaxTypes, response.Code, response.Body.String())
	}
}

func TestEncryptionPlainRoute(t *testing.T) {
	after := "2026-01-02"
	store := &fakeEncryptionStore{page: encryption.Page{
		Kind: "entries", After: &after, Left: 3, Total: 10,
		Rows: []encryption.Entry{{Date: "2026-01-02", Content: "plain text", UpdatedAt: time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)}},
	}}
	handler := encryptionHandler(store, "migrating", nil)
	response := serve(handler, http.MethodGet, "/api/encryption/plain?kind=entries&after=2026-01-01", "", "")
	want := `{"kind":"entries","rows":[{"date":"2026-01-02","content":"plain text","updatedAt":"2026-01-02T03:04:05Z"}],"after":"2026-01-02","left":3,"total":10}` + "\n"
	if response.Code != 200 || response.Body.String() != want || store.kind != "entries" || store.after != "2026-01-01" || store.userID != 7 {
		t.Fatalf("plain = %d %q kind=%q after=%q", response.Code, response.Body.String(), store.kind, store.after)
	}
	assertHeaders(t, response, "application/json; charset=utf-8")
	store.page = encryption.Page{Kind: "types", Rows: []encryption.Type{}}
	if response := serve(handler, http.MethodGet, "/api/encryption/plain?kind=types", "", ""); response.Code != 200 || response.Body.String() != `{"kind":"types","rows":[],"after":null,"left":0,"total":0}`+"\n" || store.after != "" {
		t.Fatalf("last page = %d %q after=%q", response.Code, response.Body.String(), store.after)
	}
	for _, kind := range []string{"versions", "thoughts", "wishlist"} {
		if response := serve(handler, http.MethodGet, "/api/encryption/plain?kind="+kind+"&after=12", "", ""); response.Code != 200 || store.kind != kind || store.after != "12" {
			t.Fatalf("%s = %d kind=%q after=%q", kind, response.Code, store.kind, store.after)
		}
	}
	calls := store.calls
	for _, query := range []string{"", "?kind=", "?kind=Entries", "?kind=notes", "?after=1"} {
		if response := serve(handler, http.MethodGet, "/api/encryption/plain"+query, "", ""); response.Code != 400 || response.Body.String() != errorBody("invalid_input", "Send encrypted rows of one kind.") {
			t.Errorf("query %q = %d %q", query, response.Code, response.Body.String())
		}
	}
	if store.calls != calls {
		t.Fatalf("invalid kinds reached the store %d times", store.calls-calls)
	}
	for _, test := range []struct {
		err    error
		status int
		want   string
	}{
		{encryption.ErrWrongState, 409, errorBody("encryption_state", encryption.ErrWrongState.Error())},
		{encryption.ErrInvalid, 400, errorBody("invalid_input", "Send encrypted rows of one kind.")},
		{errors.New("database details"), 500, errorBody("storage_error", "Unable to access local journal storage.")},
	} {
		store.err = test.err
		if response := serve(handler, http.MethodGet, "/api/encryption/plain?kind=entries&after=x", "", ""); response.Code != test.status || response.Body.String() != test.want {
			t.Errorf("store %v = %d %q", test.err, response.Code, response.Body.String())
		}
	}
}

func TestEncryptionRowsRoute(t *testing.T) {
	stamp := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	title := seal("T")
	tests := []struct {
		body string
		want encryption.Sealed
	}{
		{rowsBody("entries", entryRow("2026-01-02", "one", 1), entryRow("2026-01-03", "", 0)), encryption.Sealed{Kind: "entries", Entries: []encryption.Entry{
			{Date: "2026-01-02", Content: seal("one"), Excerpt: seal("excerpt of one"), Words: 1, UpdatedAt: stamp},
			{Date: "2026-01-03", Content: seal(""), Excerpt: seal("excerpt of "), Words: 0, UpdatedAt: stamp},
		}}},
		{rowsBody("versions", versionRow(4, "old")), encryption.Sealed{Kind: "versions", Versions: []encryption.Version{{ID: 4, Date: "2026-01-02", Content: seal("old"), Excerpt: seal("excerpt of old"), Words: 1}}}},
		{rowsBody("thoughts", thoughtRow(5, "T", "idea"), thoughtRow(6, "", "untitled")), encryption.Sealed{Kind: "thoughts", Thoughts: []encryption.Thought{
			{ID: 5, Title: &title, Content: seal("idea"), Excerpt: seal("excerpt of idea"), Words: 2, UpdatedAt: stamp},
			{ID: 6, Content: seal("untitled"), Excerpt: seal("excerpt of untitled"), Words: 2, UpdatedAt: stamp},
		}}},
		{rowsBody("types", typeRow(7, "Work")), encryption.Sealed{Kind: "types", Types: []encryption.Type{{ID: 7, Name: seal("Work")}}}},
		{rowsBody("wishlist", wishRow(8, "W", ""), wishRow(9, "V", "notes")), encryption.Sealed{Kind: "wishlist", Wishlist: []encryption.Wish{
			{ID: 8, Title: seal("W"), Notes: "", Category: seal("c"), UpdatedAt: stamp},
			{ID: 9, Title: seal("V"), Notes: seal("notes"), Category: seal("c"), UpdatedAt: stamp},
		}}},
	}
	for _, test := range tests {
		store := &fakeEncryptionStore{count: test.want.Len()}
		response := serve(encryptionHandler(store, "migrating", nil), http.MethodPut, "/api/encryption/rows", test.body, origin)
		if response.Code != 200 || response.Body.String() != `{"sealed":`+strconv.Itoa(test.want.Len())+`}`+"\n" || store.userID != 7 || !reflect.DeepEqual(store.sealed, test.want) {
			t.Errorf("%s = %d %q sealed=%+v", test.want.Kind, response.Code, response.Body.String(), store.sealed)
		}
	}

	store := &fakeEncryptionStore{}
	handler := encryptionHandler(store, "migrating", nil)
	for _, test := range []struct {
		err    error
		status int
		want   string
	}{
		{encryption.ErrWrongState, 409, errorBody("encryption_state", encryption.ErrWrongState.Error())},
		{encryption.ErrInvalid, 400, errorBody("invalid_input", "Send encrypted rows of one kind.")},
		{errors.New("database details"), 500, errorBody("storage_error", "Unable to access local journal storage.")},
	} {
		store.err = test.err
		if response := serve(handler, http.MethodPut, "/api/encryption/rows", rowsBody("types", typeRow(1, "Work")), origin); response.Code != test.status || response.Body.String() != test.want {
			t.Errorf("store %v = %d %q", test.err, response.Code, response.Body.String())
		}
	}
	store.err = nil

	big := "e1." + strings.Repeat("A", 2_700_000)
	large := `{"kind":"entries","rows":[` +
		`{"date":"2026-01-02","content":"` + big + `","excerpt":"` + seal("e") + `","words":1,"updatedAt":"` + encryptionStamp + `"},` +
		`{"date":"2026-01-03","content":"` + big + `","excerpt":"` + seal("e") + `","words":1,"updatedAt":"` + encryptionStamp + `"}]}`
	if len(large) <= maxSealedBodyBytes || len(large) > encryption.MaxBodyBytes {
		t.Fatalf("the large body is %d bytes", len(large))
	}
	if response := serve(handler, http.MethodPut, "/api/encryption/rows", large, origin); response.Code != 200 || len(store.sealed.Entries) != 2 {
		t.Fatalf("a %d byte page = %d %.200q", len(large), response.Code, response.Body.String())
	}
	if response := serve(handler, http.MethodPut, "/api/encryption/rows", strings.Repeat(" ", encryption.MaxBodyBytes+1), origin); response.Code != http.StatusRequestEntityTooLarge || !strings.Contains(response.Body.String(), "request_too_large") {
		t.Fatalf("oversize = %d %q", response.Code, response.Body.String())
	}
}

func TestEncryptionRowsBodyValidation(t *testing.T) {
	tooMany := make([]string, encryption.MaxRows+1)
	for index := range tooMany {
		tooMany[index] = typeRow(index+1, "t")
	}
	entry := func(fields string) string {
		return rowsBody("entries", `{`+fields+`}`)
	}
	day := sealedDay("x", 1)
	invalid := []struct{ name, body string }{
		{"unknown kind", rowsBody("diary", typeRow(1, "Work"))},
		{"kind case", rowsBody("Types", typeRow(1, "Work"))},
		{"kind number", `{"kind":5,"rows":[` + typeRow(1, "Work") + `]}`},
		{"no kind", `{"rows":[` + typeRow(1, "Work") + `]}`},
		{"no rows", `{"kind":"types"}`},
		{"null rows", `{"kind":"types","rows":null}`},
		{"empty rows", rowsBody("types")},
		{"rows object", `{"kind":"types","rows":` + typeRow(1, "Work") + `}`},
		{"unknown top field", `{"kind":"types","rows":[` + typeRow(1, "Work") + `],"more":true}`},
		{"too many rows", rowsBody("types", tooMany...)},
		{"rows of another kind", rowsBody("entries", versionRow(1, "x"))},
		{"unknown row field", entry(`"date":"2026-01-02",` + day + `,"updatedAt":"` + encryptionStamp + `","mood":"ok"`)},
		{"plain content", entry(`"date":"2026-01-02","content":"plain","excerpt":"` + seal("e") + `","words":1,"updatedAt":"` + encryptionStamp + `"`)},
		{"plain excerpt", entry(`"date":"2026-01-02","content":"` + seal("x") + `","excerpt":"plain","words":1,"updatedAt":"` + encryptionStamp + `"`)},
		{"no excerpt", entry(`"date":"2026-01-02","content":"` + seal("x") + `","words":1,"updatedAt":"` + encryptionStamp + `"`)},
		{"negative words", entry(`"date":"2026-01-02",` + sealedDay("x", -1) + `,"updatedAt":"` + encryptionStamp + `"`)},
		{"words past the day", entry(`"date":"2026-01-02",` + sealedDay("x", 2*1024*1024) + `,"updatedAt":"` + encryptionStamp + `"`)},
		{"impossible date", rowsBody("entries", entryRow("2026-02-30", "x", 1))},
		{"slashed date", rowsBody("entries", entryRow("2026/01/02", "x", 1))},
		{"no date", entry(day + `,"updatedAt":"` + encryptionStamp + `"`)},
		{"no updatedAt", entry(`"date":"2026-01-02",` + day)},
		{"null updatedAt", entry(`"date":"2026-01-02",` + day + `,"updatedAt":null`)},
		{"bad updatedAt", entry(`"date":"2026-01-02",` + day + `,"updatedAt":"yesterday"`)},
		{"version id 0", rowsBody("versions", versionRow(0, "x"))},
		{"version plain content", rowsBody("versions", `{"id":1,"date":"2026-01-02","content":"plain","excerpt":"`+seal("e")+`","words":1}`)},
		{"thought plain title", rowsBody("thoughts", `{"id":1,"title":"Plain",`+day+`,"updatedAt":"`+encryptionStamp+`"}`)},
		{"thought no updatedAt", rowsBody("thoughts", `{"id":1,"title":null,`+day+`}`)},
		{"thought id 0", rowsBody("thoughts", thoughtRow(0, "T", "x"))},
		{"type plain name", rowsBody("types", `{"id":1,"name":"Work"}`)},
		{"type long name", rowsBody("types", `{"id":1,"name":"`+seal(strings.Repeat("w", 201))+`"}`)},
		{"type id 0", rowsBody("types", typeRow(0, "Work"))},
		{"wish plain title", rowsBody("wishlist", `{"id":1,"title":"Plain","notes":"","category":"`+seal("c")+`","updatedAt":"`+encryptionStamp+`"}`)},
		{"wish plain notes", rowsBody("wishlist", `{"id":1,"title":"`+seal("W")+`","notes":"plain","category":"`+seal("c")+`","updatedAt":"`+encryptionStamp+`"}`)},
		{"wish plain category", rowsBody("wishlist", `{"id":1,"title":"`+seal("W")+`","notes":"","category":"Uncategorized","updatedAt":"`+encryptionStamp+`"}`)},
		{"wish no updatedAt", rowsBody("wishlist", `{"id":1,"title":"`+seal("W")+`","notes":"","category":"`+seal("c")+`"}`)},
	}
	store := &fakeEncryptionStore{}
	handler := encryptionHandler(store, "migrating", nil)
	for _, test := range invalid {
		if response := serve(handler, http.MethodPut, "/api/encryption/rows", test.body, origin); response.Code != 400 || response.Body.String() != errorBody("invalid_input", "Send encrypted rows of one kind.") {
			t.Errorf("%s = %d %q", test.name, response.Code, response.Body.String())
		}
	}
	if store.calls != 0 {
		t.Fatalf("invalid pages reached the store %d times", store.calls)
	}
	store.count = encryption.MaxRows
	if response := serve(handler, http.MethodPut, "/api/encryption/rows", rowsBody("types", tooMany[:encryption.MaxRows]...), origin); response.Code != 200 || len(store.sealed.Types) != encryption.MaxRows {
		t.Fatalf("a page of %d rows = %d %q", encryption.MaxRows, response.Code, response.Body.String())
	}
}

func TestEncryptionFinishRoute(t *testing.T) {
	store := &fakeEncryptionStore{}
	handler := encryptionHandler(store, "migrating", nil)
	if response := serve(handler, http.MethodPost, "/api/encryption/finish", "", origin); response.Code != 204 || response.Body.Len() != 0 || store.step != "finish" || store.userID != 7 {
		t.Fatalf("finish = %d %q store=%+v", response.Code, response.Body.String(), store)
	}
	for _, test := range []struct {
		err    error
		status int
		want   string
	}{
		{encryption.ErrPlainRowsLeft, 409, errorBody("plain_rows_left", "Some of your journal is not encrypted yet. Keep this page open while Nowment finishes.")},
		{encryption.ErrWrongState, 409, errorBody("encryption_state", "Your journal is not in the right state for this step. Reload the page.")},
		{errors.New("database details"), 500, errorBody("storage_error", "Unable to access local journal storage.")},
	} {
		store.err = test.err
		if response := serve(handler, http.MethodPost, "/api/encryption/finish", "", origin); response.Code != test.status || response.Body.String() != test.want {
			t.Errorf("finish %v = %d %q", test.err, response.Code, response.Body.String())
		}
	}
}

func TestEncryptionRoutesNeedTheContract(t *testing.T) {
	store := &fakeEncryptionStore{}
	handler := encryptionHandler(store, "none", &passwordCheck{})
	for _, request := range []struct{ method, path, body string }{
		{http.MethodPost, "/api/encryption/setup", keysBody()},
		{http.MethodPost, "/api/encryption/begin", keysBody()},
		{http.MethodPut, "/api/encryption/rows", rowsBody("types", typeRow(1, "Work"))},
		{http.MethodPost, "/api/encryption/finish", ""},
	} {
		recorder := httptest.NewRecorder()
		sent := httptest.NewRequest(request.method, request.path, strings.NewReader(request.body))
		sent.Header.Set("Content-Type", "application/json")
		handler.ServeHTTP(recorder, sent)
		if recorder.Code != http.StatusUpgradeRequired || recorder.Body.String() != outdatedBody {
			t.Errorf("%s %s without the contract = %d %q", request.method, request.path, recorder.Code, recorder.Body.String())
		}
	}
	if store.calls != 0 {
		t.Fatalf("outdated clients reached the store %d times", store.calls)
	}
}
