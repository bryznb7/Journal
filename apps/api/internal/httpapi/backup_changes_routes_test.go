package httpapi

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"nowment/api/internal/postgres"
)

func (store *fakeBackupStore) NewestBackupChange(context.Context, int64) (string, error) {
	store.newestCalls++
	return store.newest, store.err
}

func (store *fakeBackupStore) BackupChanges(_ context.Context, userID int64, known []uint32, _ time.Time) (postgres.BackupChanges, int64, error) {
	store.userID, store.known, store.calls = userID, known, store.calls+1
	return postgres.BackupChanges{BackupDocument: store.document, Removed: []int{2}, Digest: "digest"}, store.rev, store.err
}

func (*fakeSettingsStore) NewestBackupChange(context.Context, int64) (string, error) {
	return "", nil
}

func (*fakeSettingsStore) BackupChanges(context.Context, int64, []uint32, time.Time) (postgres.BackupChanges, int64, error) {
	return postgres.BackupChanges{}, 1, nil
}

func TestBackupCheckSaysWhetherASavedCopyIsCurrent(t *testing.T) {
	const newest = "2026-09-02T12:00:00.000Z"
	store := &fakeBackupStore{rev: 42, newest: newest}
	handler := backupTestHandler(store)
	check := func(tag, seen string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(http.MethodGet, "/api/backup/changes?newest="+seen, nil)
		request.Header.Set("If-None-Match", tag)
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		return response
	}
	for _, test := range []struct {
		name, tag, newest string
		status            int
	}{
		{"the same copy", `"6-42"`, newest, 304},
		{"a tag the proxy marked as compressed", `"6-42-zstd"`, newest, 304},
		{"an earlier revision", `"6-41"`, newest, 204},
		{"a later revision, after a database restore", `"6-420"`, newest, 204},
		{"another format", `"5-42"`, newest, 204},
		{"a repeated revision with other rows", `"6-42"`, "2026-09-03T12:00:00.000Z", 204},
		{"no tag", "", newest, 204},
	} {
		response := check(test.tag, test.newest)
		if response.Code != test.status || response.Body.Len() != 0 || response.Header().Get("ETag") != `"6-42"` || response.Header().Get("Cache-Control") != "no-store" {
			t.Errorf("%s = %d %q %v", test.name, response.Code, response.Body.String(), response.Header())
		}
	}
	if store.calls != 0 || store.newestCalls != 3 {
		t.Fatalf("the check read rows %d times and the newest change %d times", store.calls, store.newestCalls)
	}
	store.err = errors.New("database details")
	if response := check(`"6-42"`, newest); response.Code != 500 || strings.Contains(response.Body.String(), "details") {
		t.Fatalf("failed check = %d %q", response.Code, response.Body.String())
	}
}

func TestBackupChangesAnswerTheRowsACopyLacks(t *testing.T) {
	store := &fakeBackupStore{rev: 43, document: postgres.BackupDocument{SchemaVersion: 6, DailyEntries: []postgres.BackupDailyEntry{}, ThoughtTypes: []postgres.BackupThoughtType{}, Thoughts: []postgres.BackupThought{}, WishlistItems: []postgres.BackupWishlistItem{}}}
	handler := backupTestHandler(store)
	post := func(body string) *httptest.ResponseRecorder {
		return serve(handler, http.MethodPost, "/api/backup/changes", body, "https://nowment.test")
	}
	response := post(`{"rows":"AAAAAf____8"}`)
	if response.Code != 200 || response.Header().Get("ETag") != `"6-43"` || store.userID != 7 || !slices.Equal(store.known, []uint32{1, 0xffffffff}) ||
		!strings.Contains(response.Body.String(), `"dailyEntries":[]`) || !strings.HasSuffix(response.Body.String(), `"removed":[2],"digest":"digest"}`) {
		t.Fatalf("changes = %d %q known=%v", response.Code, response.Body.String(), store.known)
	}
	assertHeaders(t, response, "application/json; charset=utf-8")
	if response = post(`{"rows":""}`); response.Code != 200 || len(store.known) != 0 {
		t.Fatalf("no rows = %d known=%v", response.Code, store.known)
	}
	calls := store.calls
	for _, body := range []string{`{}`, `{"rows":null}`, `{"rows":[1]}`, `{"rows":"AAA"}`, `{"rows":"A A="}`, `[]`} {
		if response := post(body); response.Code != 400 || store.calls != calls {
			t.Errorf("%s = %d, store calls %d", body, response.Code, store.calls-calls)
		}
	}
	store.err = postgres.ErrTooManyBackupChanges
	if response := post(`{"rows":""}`); response.Code != 413 || !strings.Contains(response.Body.String(), `"code":"too_many_changes"`) {
		t.Fatalf("too many changes = %d %q", response.Code, response.Body.String())
	}
	store.err = errors.New("database details")
	if response := post(`{"rows":""}`); response.Code != 500 || strings.Contains(response.Body.String(), "details") || response.Header().Get("ETag") != "" {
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
	request := httptest.NewRequest(http.MethodPost, "/api/backup/changes", strings.NewReader(`{"rows":""}`))
	request.Header.Set("Content-Type", "application/json")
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
