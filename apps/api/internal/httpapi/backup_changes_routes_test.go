package httpapi

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"nowment/api/internal/postgres"
)

func (store *fakeBackupStore) BackupChanges(_ context.Context, userID int64, known []uint32, _ time.Time) (postgres.BackupChanges, string, error) {
	store.userID, store.known, store.calls = userID, known, store.calls+1
	return postgres.BackupChanges{BackupDocument: store.document, Removed: []int{2}, Digest: "digest"}, store.version, store.err
}

func (*fakeSettingsStore) BackupChanges(context.Context, int64, []uint32, time.Time) (postgres.BackupChanges, string, error) {
	return postgres.BackupChanges{}, "1-a", nil
}

func TestBackupAnswersWithoutABodyWhenTheBrowserWantsOnlyTheChanges(t *testing.T) {
	store := &fakeBackupStore{version: "42-a"}
	var log strings.Builder
	handler := New(Options{Store: store, Authenticate: testAuth, Now: time.Now, Today: func() string { return "2026-09-22" }, Logger: slog.New(slog.NewTextHandler(&log, nil))})
	for _, test := range []struct {
		name, tag, changes string
		status, exports    int
	}{
		{"the same copy", `"6-42-a"`, "wanted", 304, 0},
		{"an earlier copy", `"6-41-9"`, "wanted", 204, 0},
		{"a repeated revision with other rows", `"6-42-b"`, "wanted", 204, 0},
		{"the tag of an earlier release", `"6-42"`, "wanted", 204, 0},
		{"an earlier copy of an app that does not know changes", `"6-41-9"`, "", 200, 1},
		{"changes that were refused", "", "refused", 200, 1},
		{"changes that did not match", "", "mismatched", 200, 1},
	} {
		store.calls = 0
		log.Reset()
		request := httptest.NewRequest(http.MethodGet, "/api/backup", nil)
		request.Header.Set("If-None-Match", test.tag)
		request.Header.Set("X-Nowment-Changes", test.changes)
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		if response.Code != test.status || store.calls != test.exports || response.Header().Get("Cache-Control") != "no-store" || (response.Body.Len() == 0) != (test.status != 200) {
			t.Errorf("%s = %d %q exports=%d", test.name, response.Code, response.Body.String(), store.calls)
		}
		if warned := strings.Contains(log.String(), "backup changes did not rebuild the backup"); warned != (test.changes == "mismatched") {
			t.Errorf("%s: log = %q", test.name, log.String())
		}
	}
}

func TestBackupChangesAnswerTheRowsACopyLacks(t *testing.T) {
	store := &fakeBackupStore{version: "43-b", document: postgres.BackupDocument{SchemaVersion: 6, DailyEntries: []postgres.BackupDailyEntry{}, ThoughtTypes: []postgres.BackupThoughtType{}, Thoughts: []postgres.BackupThought{}, WishlistItems: []postgres.BackupWishlistItem{}}}
	handler := backupTestHandler(store)
	post := func(body string) *httptest.ResponseRecorder {
		return serveWithContentType(handler, http.MethodPost, "/api/backup/changes", "application/octet-stream", body, "https://nowment.test")
	}
	response := post("\x00\x00\x00\x01\xff\xff\xff\xff")
	if response.Code != 200 || response.Header().Get("ETag") != `"6-43-b"` || store.userID != 7 || !slices.Equal(store.known, []uint32{1, 0xffffffff}) ||
		!strings.Contains(response.Body.String(), `"dailyEntries":[]`) || !strings.HasSuffix(response.Body.String(), `"removed":[2],"digest":"digest"}`) {
		t.Fatalf("changes = %d %q known=%v", response.Code, response.Body.String(), store.known)
	}
	assertHeaders(t, response, "application/json; charset=utf-8")
	if response = post(""); response.Code != 200 || len(store.known) != 0 {
		t.Fatalf("no rows = %d known=%v", response.Code, store.known)
	}
	calls := store.calls
	for _, response := range []*httptest.ResponseRecorder{post("\x00\x00\x00\x01\xff"), post(strings.Repeat("rows", maxBodyBytes/4+1)), serve(handler, http.MethodPost, "/api/backup/changes", "rows", "https://nowment.test")} {
		if response.Code != 400 || store.calls != calls {
			t.Errorf("bad rows = %d %q, store calls %d", response.Code, response.Body.String(), store.calls-calls)
		}
	}
	store.err = postgres.ErrTooManyBackupChanges
	if response := post(""); response.Code != 413 || !strings.Contains(response.Body.String(), `"code":"too_many_changes"`) {
		t.Fatalf("too many changes = %d %q", response.Code, response.Body.String())
	}
	store.err = errors.New("database details")
	if response := post(""); response.Code != 500 || strings.Contains(response.Body.String(), "details") || response.Header().Get("ETag") != "" {
		t.Fatalf("failed read = %d %q", response.Code, response.Body.String())
	}
}

type stalledClient struct {
	*httptest.ResponseRecorder
	writing chan struct{}
	resume  chan struct{}
}

func (client *stalledClient) Write(data []byte) (int, error) {
	client.writing <- struct{}{}
	<-client.resume
	return client.ResponseRecorder.Write(data)
}

func TestBackupChangesFreeTheAccountSlotBeforeTheClientReads(t *testing.T) {
	defer func(old time.Duration) { heavyReadWait = old }(heavyReadWait)
	heavyReadWait = 20 * time.Millisecond
	handler := backupTestHandler(&fakeBackupStore{})
	request := httptest.NewRequest(http.MethodPost, "/api/backup/changes", strings.NewReader(""))
	request.Header.Set("Content-Type", "application/octet-stream")
	request.Header.Set("Origin", "https://nowment.test")
	request.Header.Set("X-Nowment-Contract", "1")
	client := &stalledClient{httptest.NewRecorder(), make(chan struct{}), make(chan struct{})}
	done := make(chan struct{})
	go func() { handler.ServeHTTP(client, request); close(done) }()
	<-client.writing
	if response := serve(handler, http.MethodGet, "/api/backup", "", ""); response.Code != 200 {
		t.Fatalf("a backup beside a slow client = %d %q", response.Code, response.Body.String())
	}
	close(client.resume)
	<-done
	if client.Code != 200 {
		t.Fatalf("changes = %d", client.Code)
	}
}
