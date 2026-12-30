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
	"daybook/api/internal/envelope"
	"daybook/api/internal/journalimport"
	"daybook/api/internal/postgres"
)

func (*fakeSettingsStore) PreviewImport(context.Context, int64, []journalimport.Entry) (journalimport.Room, error) {
	return journalimport.Room{}, nil
}

func (*fakeSettingsStore) ImportDailyEntries(context.Context, int64, []journalimport.Entry, time.Time) (journalimport.Result, error) {
	return journalimport.Result{}, nil
}

type fakeImportStore struct {
	fakeSettingsStore
	room     journalimport.Room
	result   journalimport.Result
	err      error
	userID   int64
	entries  []journalimport.Entry
	now      time.Time
	previews int
	imports  int
}

func (store *fakeImportStore) PreviewImport(_ context.Context, userID int64, entries []journalimport.Entry) (journalimport.Room, error) {
	store.userID, store.entries, store.previews = userID, entries, store.previews+1
	return store.room, store.err
}

func (store *fakeImportStore) ImportDailyEntries(_ context.Context, userID int64, entries []journalimport.Entry, now time.Time) (journalimport.Result, error) {
	store.userID, store.entries, store.now, store.imports = userID, entries, now, store.imports+1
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
				next.ServeHTTP(w, r.WithContext(auth.WithEncryption(auth.WithUserID(r.Context(), id), "on")))
			})
		},
	})
}

func post(handler http.Handler, user, path, body string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Test-User", user)
	request.Header.Set("X-Nowment-Contract", strconv.Itoa(minWebContract))
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	return response
}

func importBody(dryRun bool, entries ...string) string {
	return `{"entries":[` + strings.Join(entries, ",") + `],"dryRun":` + strconv.FormatBool(dryRun) + `}`
}

func importDay(date, action, text string, words int) string {
	return `{"date":"` + date + `","action":"` + action + `",` + sealedDay(text, words) + `}`
}

func importEntry(date string, action journalimport.Action, text string, words int) journalimport.Entry {
	return journalimport.Entry{Date: date, Action: action, Sealed: daily.Sealed{Content: seal(text), Excerpt: seal("excerpt of " + text), Words: words}}
}

func TestImportRouteSendsDryRunsAndCommitsToTheStore(t *testing.T) {
	store := &fakeImportStore{
		room:   journalimport.Room{Bytes: 900, Used: 2048, Cap: 58720256},
		result: journalimport.Result{Created: 1, Merged: 1, Replaced: 1},
	}
	handler := importHandler(store, func() time.Time { return importClock })
	entries := []string{importDay("2026-09-01", "merge", "Kept & sent", 3), importDay("2026-09-02", "create", "New", 1), importDay("2026-09-03", "replace", "Over", 1)}
	want := []journalimport.Entry{importEntry("2026-09-01", journalimport.Merge, "Kept & sent", 3), importEntry("2026-09-02", journalimport.Create, "New", 1), importEntry("2026-09-03", journalimport.Replace, "Over", 1)}

	preview := post(handler, "7", "/api/import", importBody(true, entries...))
	if preview.Code != http.StatusOK || preview.Body.String() != `{"bytes":900,"used":2048,"cap":58720256}`+"\n" || store.previews != 1 || store.imports != 0 || store.userID != 7 || !reflect.DeepEqual(store.entries, want) {
		t.Fatalf("dry run = %d %q store=%+v", preview.Code, preview.Body.String(), store)
	}
	assertHeaders(t, preview, "application/json; charset=utf-8")

	store.entries = nil
	commit := post(handler, "7", "/api/import", importBody(false, entries...))
	if commit.Code != http.StatusOK || commit.Body.String() != `{"created":1,"merged":1,"replaced":1}`+"\n" {
		t.Fatalf("commit = %d %q", commit.Code, commit.Body.String())
	}
	if store.imports != 1 || store.previews != 1 || !store.now.Equal(importClock) || store.userID != 7 || !reflect.DeepEqual(store.entries, want) {
		t.Fatalf("commit reached the store as %+v", store)
	}
}

func TestImportRouteRefusesInvalidBodiesBeforeTheStore(t *testing.T) {
	store := &fakeImportStore{}
	handler := importHandler(store, func() time.Time { return importClock })
	valid := importDay("2026-12-01", "create", "a", 1)
	for _, test := range []struct {
		body   string
		status int
		code   string
		text   string
	}{
		{importBody(true, importDay("2026-12-09", "create", "a", 1)), 400, "invalid_import", "Import contains a date in the future."},
		{importBody(true, importDay("2026-02-30", "create", "a", 1)), 400, "invalid_import", "Import contains an invalid date."},
		{importBody(true, valid, importDay("2026-12-01", "merge", "b", 1)), 400, "invalid_import", "Import contains the same date twice."},
		{importBody(true, importDay("2026-12-01", "overwrite", "a", 1)), 400, "invalid_import", "Import contains an invalid day."},
		{importBody(true, importDay("2026-12-01", "skip", "a", 1)), 400, "invalid_import", "Import contains an invalid day."},
		{importBody(true, `{"date":"2026-12-01","action":"create",`+sealedDay("a", 1)+`,"extra":1}`), 400, "invalid_import", "Import contains an invalid day."},
		{importBody(true, `{"date":"2026-12-01",`+sealedDay("a", 1)+`}`), 400, "invalid_import", "Import contains an invalid day."},
		{importBody(true, `"2026-12-01"`), 400, "invalid_import", "Import contains an invalid day."},
		{importBody(true, `{"date":"2026-12-01","action":"create","content":"a","excerpt":"`+seal("a")+`","words":1}`), 400, "invalid_import", "Import contains a day Nowment cannot store."},
		{importBody(true, `{"date":"2026-12-01","action":"create","content":"`+seal("a")+`","excerpt":"a","words":1}`), 400, "invalid_import", "Import contains a day Nowment cannot store."},
		{importBody(true, importDay("2026-12-01", "create", "a", -1)), 400, "invalid_import", "Import contains a day Nowment cannot store."},
		{importBody(true, importDay("2026-12-01", "create", "", 0)), 400, "invalid_import", "Import contains a day with no text."},
		{importBody(false), 400, "invalid_import", "Import must have 1 to 5000 days."},
		{`{"entries":[` + valid + `],"policy":"skip","dryRun":true}`, 400, "invalid_import", "Import must have entries and dryRun."},
		{`{"entries":[` + valid + `]}`, 400, "invalid_import", "Import must have entries and dryRun."},
		{`{"entries":[` + valid + `],"dryRun":"yes"}`, 400, "invalid_import", "Import dryRun must be true or false."},
		{`{"entries":`, 400, "invalid_json", "Request body must be valid JSON object."},
		{`{"entries":[` + strings.Repeat(" ", maxRestoreBodyBytes) + `]}`, 413, "request_too_large", "Request body is too large."},
	} {
		response := post(handler, "7", "/api/import", test.body)
		var envelope errorEnvelope
		if err := json.Unmarshal(response.Body.Bytes(), &envelope); err != nil || response.Code != test.status || envelope.Error.Code != test.code || envelope.Error.Message != test.text {
			t.Fatalf("%.120s = %d %q", test.body, response.Code, response.Body.String())
		}
	}
	request := httptest.NewRequest(http.MethodPost, "/api/import", strings.NewReader(importBody(true, valid)))
	request.Header.Set("X-Nowment-Contract", strconv.Itoa(minWebContract))
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), "invalid_content_type") {
		t.Fatalf("no content type = %d %q", response.Code, response.Body.String())
	}
	if store.previews != 0 || store.imports != 0 {
		t.Fatalf("invalid bodies reached the store: %+v", store)
	}
	if response := post(handler, "7", "/api/import", importBody(true, importDay("2026-12-08", "create", "tomorrow", 1))); response.Code != http.StatusOK || store.previews != 1 {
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
		{postgres.ErrBusy, 503, `{"error":{"code":"busy","message":"Nowment is busy. Try again in a moment."}}` + "\n"},
		{errors.New("secret journal text"), 500, `{"error":{"code":"storage_error","message":"Unable to access local journal storage."}}` + "\n"},
	} {
		var logs bytes.Buffer
		store := &fakeImportStore{err: test.err}
		handler := New(Options{
			Store: store, Authenticate: testAuth, Now: func() time.Time { return importClock }, Today: func() string { return "2026-12-07" },
			Logger: slog.New(slog.NewJSONHandler(&logs, nil)),
		})
		for _, dryRun := range []bool{true, false} {
			response := serve(handler, http.MethodPost, "/api/import", importBody(dryRun, importDay("2026-12-01", "merge", "secret journal text", 3)), "https://daybook.test")
			if response.Code != test.status || response.Body.String() != test.body {
				t.Fatalf("%v dryRun=%v = %d %q", test.err, dryRun, response.Code, response.Body.String())
			}
		}
		if strings.Contains(logs.String(), "secret") || strings.Contains(logs.String(), seal("secret journal text")[:40]) || strings.Contains(logs.String(), "2026-12-01") {
			t.Fatalf("the log holds request data: %s", logs.String())
		}
	}
}

func TestImportRouteLimitsEachUserBeforeReadingTheBody(t *testing.T) {
	store := &fakeImportStore{}
	clock := importClock
	handler := importHandler(store, func() time.Time { return clock })
	valid := importBody(true, importDay("2026-12-01", "create", "a", 1))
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
	valid := importBody(true, importDay("2026-12-01", "create", "a", 1))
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

func TestTheLargestSealedDayImportsAndSavesFromTheEditor(t *testing.T) {
	content := "e1." + strings.Repeat("A", envelope.MaxLen(envelope.MaxDayBytes)-3)
	excerpt := "e1." + strings.Repeat("B", envelope.MaxLen(envelope.MaxExcerptBytes)-3)
	if !envelope.Valid(content, envelope.MaxDayBytes) || !envelope.Valid(excerpt, envelope.MaxExcerptBytes) {
		t.Fatal("the test day is not a valid envelope")
	}
	day := map[string]any{"content": content, "excerpt": excerpt, "words": envelope.MaxWordsInDay}
	entry, err := json.Marshal(map[string]any{"date": "2026-12-01", "action": "replace", "content": content, "excerpt": excerpt, "words": envelope.MaxWordsInDay})
	if err != nil {
		t.Fatal(err)
	}
	importStore := &fakeImportStore{}
	if response := post(importHandler(importStore, func() time.Time { return importClock }), "7", "/api/import", importBody(true, string(entry))); response.Code != http.StatusOK || len(importStore.entries) != 1 || importStore.entries[0].Sealed.Content != content {
		t.Fatalf("import of the largest day = %d %.200q", response.Code, response.Body.String())
	}
	day["base"], day["snapshot"] = "2026-12-07T10:00:00.000Z", true
	save, err := json.Marshal(day)
	if err != nil {
		t.Fatal(err)
	}
	if len(save) <= maxBodyBytes || len(save) > maxSealedBodyBytes {
		t.Fatalf("the save body is %d bytes", len(save))
	}
	journal := &fakeJournalStore{}
	handler := New(Options{
		Store: journal, Authenticate: testAuth, Now: func() time.Time { return importClock }, Today: func() string { return "2026-12-07" },
		Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	if response := serve(handler, http.MethodPut, "/api/journal/2026-12-01", string(save), "https://daybook.test"); response.Code != http.StatusOK || journal.entry.Content != content || journal.sealed.Excerpt != excerpt || journal.sealed.Words != envelope.MaxWordsInDay {
		t.Fatalf("editor save of the largest imported day = %d %.200q", response.Code, response.Body.String())
	}
	day["content"] = content + "AAAA"
	over, err := json.Marshal(day)
	if err != nil {
		t.Fatal(err)
	}
	calls := journal.calls
	if response := serve(handler, http.MethodPut, "/api/journal/2026-12-01", string(over), "https://daybook.test"); response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), "invalid_entry") || journal.calls != calls {
		t.Fatalf("a day past the limit = %d %.200q", response.Code, response.Body.String())
	}
	day["content"], day["words"] = content, envelope.MaxWordsInDay+1
	tooMany, err := json.Marshal(day)
	if err != nil {
		t.Fatal(err)
	}
	if response := serve(handler, http.MethodPut, "/api/journal/2026-12-01", string(tooMany), "https://daybook.test"); response.Code != http.StatusBadRequest || journal.calls != calls {
		t.Fatalf("a word count past the limit = %d %.200q", response.Code, response.Body.String())
	}
}
