package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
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

	"daybook/api/internal/auth"
	"daybook/api/internal/daily"
	"daybook/api/internal/journalimport"
	"daybook/api/internal/postgres"
)

func (*fakeSettingsStore) PreviewImport(context.Context, int64, []journalimport.Entry) (journalimport.Preview, error) {
	return journalimport.Preview{Conflicts: []journalimport.Conflict{}}, nil
}

func (*fakeSettingsStore) ImportDailyEntries(context.Context, int64, []journalimport.Entry, journalimport.Policy, time.Time) (journalimport.Result, error) {
	return journalimport.Result{TooLong: []string{}}, nil
}

type fakeImportStore struct {
	fakeSettingsStore
	preview  journalimport.Preview
	result   journalimport.Result
	err      error
	userID   int64
	entries  []journalimport.Entry
	policy   journalimport.Policy
	now      time.Time
	previews int
	imports  int
}

func (store *fakeImportStore) PreviewImport(_ context.Context, userID int64, entries []journalimport.Entry) (journalimport.Preview, error) {
	store.userID, store.entries, store.previews = userID, entries, store.previews+1
	return store.preview, store.err
}

func (store *fakeImportStore) ImportDailyEntries(_ context.Context, userID int64, entries []journalimport.Entry, policy journalimport.Policy, now time.Time) (journalimport.Result, error) {
	store.userID, store.entries, store.policy, store.now, store.imports = userID, entries, policy, now, store.imports+1
	return store.result, store.err
}

var importClock = time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC)

func importHandler(store store, now func() time.Time) http.Handler {
	return New(Options{
		Store: store, Now: now, Today: func() string { return "2026-12-07" }, Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		Authenticate: func(next http.Handler) http.Handler {
			return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				id, err := strconv.ParseInt(r.Header.Get("X-Test-User"), 10, 64)
				if err != nil {
					id = 7
				}
				next.ServeHTTP(w, r.WithContext(auth.WithUserID(r.Context(), id)))
			})
		},
	})
}

func post(handler http.Handler, user, path, body string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Test-User", user)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	return response
}

func importBody(policy string, dryRun bool, entries ...string) string {
	return `{"entries":[` + strings.Join(entries, ",") + `],"policy":"` + policy + `","dryRun":` + strconv.FormatBool(dryRun) + `}`
}

func TestImportRouteSendsDryRunsAndCommitsToTheStore(t *testing.T) {
	store := &fakeImportStore{
		preview: journalimport.Preview{
			Skip:      journalimport.Plan{Result: journalimport.Result{Created: 1, Skipped: 1, TooLong: []string{}}, Bytes: 300},
			Merge:     journalimport.Plan{Result: journalimport.Result{Created: 1, Merged: 1, TooLong: []string{}}, Bytes: 600},
			Replace:   journalimport.Plan{Result: journalimport.Result{Created: 1, Replaced: 1, TooLong: []string{}}, Bytes: 900},
			Conflicts: []journalimport.Conflict{{Date: "2026-09-01", ExistingWords: 3, ImportedWords: 1}},
			Used:      2048, Cap: 41943040,
		},
		result: journalimport.Result{Created: 1, Replaced: 1, TooLong: []string{}},
	}
	handler := importHandler(store, func() time.Time { return importClock })
	entries := []string{`{"date":"2026-09-01","content":"<b>Kept & sent</b>"}`, `{"date":"2026-09-02","content":"New"}`}
	want := []journalimport.Entry{{Date: "2026-09-01", Content: "<b>Kept & sent</b>"}, {Date: "2026-09-02", Content: "New"}}

	preview := post(handler, "7", "/api/import", importBody("skip", true, entries...))
	const previewBody = `{"skip":{"created":1,"merged":0,"replaced":0,"skipped":1,"identical":0,"tooLong":[],"bytes":300},` +
		`"merge":{"created":1,"merged":1,"replaced":0,"skipped":0,"identical":0,"tooLong":[],"bytes":600},` +
		`"replace":{"created":1,"merged":0,"replaced":1,"skipped":0,"identical":0,"tooLong":[],"bytes":900},` +
		`"conflicts":[{"date":"2026-09-01","existingWords":3,"importedWords":1}],"used":2048,"cap":41943040}` + "\n"
	if preview.Code != http.StatusOK || preview.Body.String() != previewBody || store.previews != 1 || store.imports != 0 || store.userID != 7 || !reflect.DeepEqual(store.entries, want) {
		t.Fatalf("dry run = %d %q store=%+v", preview.Code, preview.Body.String(), store)
	}
	assertHeaders(t, preview, "application/json; charset=utf-8")

	commit := post(handler, "7", "/api/import", importBody("replace", false, entries...))
	if commit.Code != http.StatusOK || commit.Body.String() != `{"created":1,"merged":0,"replaced":1,"skipped":0,"identical":0,"tooLong":[]}`+"\n" {
		t.Fatalf("commit = %d %q", commit.Code, commit.Body.String())
	}
	if store.imports != 1 || store.previews != 1 || store.policy != journalimport.Replace || !store.now.Equal(importClock) || store.userID != 7 || !reflect.DeepEqual(store.entries, want) {
		t.Fatalf("commit reached the store as %+v", store)
	}
}

func TestImportRouteRefusesInvalidBodiesBeforeTheStore(t *testing.T) {
	store := &fakeImportStore{}
	handler := importHandler(store, func() time.Time { return importClock })
	for _, test := range []struct {
		body   string
		status int
		code   string
		text   string
	}{
		{importBody("skip", true, `{"date":"2026-12-09","content":"a"}`), 400, "invalid_import", "Import contains a date in the future."},
		{importBody("overwrite", true, `{"date":"2026-12-01","content":"a"}`), 400, "invalid_import", "Import policy must be skip, merge or replace."},
		{importBody("skip", false), 400, "invalid_import", "Import must have 1 to 5000 days."},
		{importBody("skip", true, `{"date":"2026-12-01","content":"a\u0000"}`), 400, "invalid_import", "Import contains text Dearo cannot store."},
		{`{"entries":`, 400, "invalid_json", "Request body must be valid JSON object."},
		{`{"entries":[` + strings.Repeat(" ", maxRestoreBodyBytes) + `]}`, 413, "request_too_large", "Request body is too large."},
	} {
		response := post(handler, "7", "/api/import", test.body)
		var envelope errorEnvelope
		if err := json.Unmarshal(response.Body.Bytes(), &envelope); err != nil || response.Code != test.status || envelope.Error.Code != test.code || envelope.Error.Message != test.text {
			t.Fatalf("%.80s = %d %q", test.body, response.Code, response.Body.String())
		}
	}
	request := httptest.NewRequest(http.MethodPost, "/api/import", strings.NewReader(importBody("skip", true, `{"date":"2026-12-01","content":"a"}`)))
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), "invalid_content_type") {
		t.Fatalf("no content type = %d %q", response.Code, response.Body.String())
	}
	if store.previews != 0 || store.imports != 0 {
		t.Fatalf("invalid bodies reached the store: %+v", store)
	}
	if response := post(handler, "7", "/api/import", importBody("skip", true, `{"date":"2026-12-08","content":"tomorrow"}`)); response.Code != http.StatusOK || store.previews != 1 {
		t.Fatalf("tomorrow = %d %q", response.Code, response.Body.String())
	}
}

func TestImportRouteAnswersStoreErrorsWithoutLoggingText(t *testing.T) {
	for _, test := range []struct {
		err    error
		status int
		body   string
	}{
		{postgres.ErrStorageFull, 413, `{"error":{"code":"storage_full","message":"` + postgres.ErrStorageFull.Error() + `"}}` + "\n"},
		{postgres.ErrBusy, 503, `{"error":{"code":"busy","message":"Dearo is busy. Try again in a moment."}}` + "\n"},
		{errors.New("secret journal text"), 500, `{"error":{"code":"storage_error","message":"Unable to access local journal storage."}}` + "\n"},
	} {
		var logs bytes.Buffer
		store := &fakeImportStore{err: test.err}
		handler := New(Options{
			Store: store, Authenticate: testAuth, Now: func() time.Time { return importClock }, Today: func() string { return "2026-12-07" },
			Logger: slog.New(slog.NewJSONHandler(&logs, nil)),
		})
		for _, dryRun := range []bool{true, false} {
			response := serve(handler, http.MethodPost, "/api/import", importBody("merge", dryRun, `{"date":"2026-12-01","content":"secret journal text"}`), "https://daybook.test")
			if response.Code != test.status || response.Body.String() != test.body {
				t.Fatalf("%v dryRun=%v = %d %q", test.err, dryRun, response.Code, response.Body.String())
			}
		}
		if strings.Contains(logs.String(), "secret") || strings.Contains(logs.String(), "2026-12-01") {
			t.Fatalf("the log holds request data: %s", logs.String())
		}
	}
}

func TestImportRouteLimitsEachUserBeforeReadingTheBody(t *testing.T) {
	store := &fakeImportStore{}
	clock := importClock
	handler := importHandler(store, func() time.Time { return clock })
	valid := importBody("skip", true, `{"date":"2026-12-01","content":"a"}`)
	for index := range maxImportsPerWindow {
		body := valid
		if index%2 == 1 {
			body = "{"
		}
		if response := post(handler, "1", "/api/import", body); response.Code == http.StatusTooManyRequests {
			t.Fatalf("request %d was limited", index+1)
		}
	}
	calls := store.previews
	limited := post(handler, "1", "/api/import", "{")
	if limited.Code != http.StatusTooManyRequests || limited.Body.String() != `{"error":{"code":"rate_limited","message":"You have imported a lot in a short time. Try again in a few minutes."}}`+"\n" {
		t.Fatalf("request %d = %d %q", maxImportsPerWindow+1, limited.Code, limited.Body.String())
	}
	if response := post(handler, "1", "/api/import", valid); response.Code != http.StatusTooManyRequests || store.previews != calls {
		t.Fatalf("a limited request reached the store: %d, %d calls", response.Code, store.previews)
	}
	if response := post(handler, "2", "/api/import", valid); response.Code != http.StatusOK {
		t.Fatalf("another user = %d %q", response.Code, response.Body.String())
	}
	clock = clock.Add(importWindow)
	if response := post(handler, "1", "/api/import", valid); response.Code != http.StatusOK {
		t.Fatalf("after the window = %d %q", response.Code, response.Body.String())
	}
}

type heldRestoreStore struct {
	fakeImportStore
	started chan int64
	release chan struct{}
}

func (store *heldRestoreStore) RestoreBackup(_ context.Context, userID int64, _ postgres.BackupDocument) (postgres.BackupCounts, error) {
	store.started <- userID
	<-store.release
	return postgres.BackupCounts{}, nil
}

func TestImportSharesTheAccountSlotAndTheLargeBodySlotsWithRestore(t *testing.T) {
	defer func(old time.Duration) { heavyReadWait = old }(heavyReadWait)
	heavyReadWait = 20 * time.Millisecond
	store := &heldRestoreStore{started: make(chan int64, 2), release: make(chan struct{})}
	handler := importHandler(store, func() time.Time { return importClock })
	done := make(chan *httptest.ResponseRecorder, 2)
	go func() { done <- post(handler, "1", "/api/restore", minimalBackupJSON) }()
	<-store.started
	valid := importBody("skip", true, `{"date":"2026-12-01","content":"a"}`)
	if response := post(handler, "1", "/api/import", valid); response.Code != http.StatusTooManyRequests || !strings.Contains(response.Body.String(), "Another export, import, restore or version history request is still running.") {
		t.Fatalf("an import while the same account restores = %d %q", response.Code, response.Body.String())
	}
	if response := post(handler, "2", "/api/import", valid); response.Code != http.StatusOK {
		t.Fatalf("another account's import = %d %q", response.Code, response.Body.String())
	}
	go func() { done <- post(handler, "3", "/api/restore", minimalBackupJSON) }()
	<-store.started
	if response := post(handler, "4", "/api/import", valid); response.Code != http.StatusServiceUnavailable || !strings.Contains(response.Body.String(), `"busy"`) {
		t.Fatalf("an import while two restores hold the large-body slots = %d %q", response.Code, response.Body.String())
	}
	if store.previews != 1 {
		t.Fatalf("previews = %d, want 1", store.previews)
	}
	close(store.release)
	for range 2 {
		if response := <-done; response.Code != http.StatusOK {
			t.Fatalf("restore = %d %q", response.Code, response.Body.String())
		}
	}
}

func TestTheLargestImportableDayStillSavesFromTheEditor(t *testing.T) {
	content := strings.Repeat(`"`, (daily.MaxDayBytes-2)/2)
	if daily.SaveBodyBytes(content) != daily.MaxDayBytes {
		t.Fatalf("the test day is %d bytes as JSON", daily.SaveBodyBytes(content))
	}
	entry, err := json.Marshal(map[string]string{"date": "2026-12-01", "content": content})
	if err != nil {
		t.Fatal(err)
	}
	if response := post(importHandler(&fakeImportStore{}, func() time.Time { return importClock }), "7", "/api/import", importBody("skip", true, string(entry))); response.Code != http.StatusOK {
		t.Fatalf("import of the largest day = %d %.200q", response.Code, response.Body.String())
	}
	save, err := json.Marshal(map[string]any{"content": content, "base": "2026-12-07T10:00:00.000Z", "snapshot": true})
	if err != nil {
		t.Fatal(err)
	}
	journal := &fakeJournalStore{}
	handler := New(Options{
		Store: journal, Authenticate: testAuth, Now: func() time.Time { return importClock }, Today: func() string { return "2026-12-07" },
		Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	if response := serve(handler, http.MethodPut, "/api/journal/2026-12-01", string(save), "https://daybook.test"); response.Code != http.StatusOK || journal.entry.Content != content {
		t.Fatalf("editor save of the largest imported day = %d %.200q", response.Code, response.Body.String())
	}
}
