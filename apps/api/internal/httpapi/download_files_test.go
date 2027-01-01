package httpapi

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"nowment/api/internal/auth"
	"nowment/api/internal/postgres"
)

type downloadStore struct {
	*fakeBackupStore
	during func()
}

func (store *downloadStore) WriteBackup(_ context.Context, _ int64, _ time.Time, out io.Writer) (int64, error) {
	err := writeBackupDocument(out, store.document, store.err)
	if store.during != nil {
		store.during()
	}
	return 1, err
}

func (*downloadStore) ContentRev(context.Context, int64) (int64, error) { return 1, nil }

func largeDocument() postgres.BackupDocument {
	entries := make([]postgres.BackupDailyEntry, 24)
	for index := range entries {
		entries[index].Content = strings.Repeat("a", 1<<20)
	}
	return postgres.BackupDocument{SchemaVersion: 6, DailyEntries: entries}
}

func downloadHandler(store store, log io.Writer) http.Handler {
	return New(Options{
		Store: store, Now: time.Now, Today: func() string { return "2026-11-18" }, Logger: slog.New(slog.NewTextHandler(log, nil)),
		Authenticate: func(next http.Handler) http.Handler {
			return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				id, _ := strconv.ParseInt(r.Header.Get("X-Test-User"), 10, 64)
				next.ServeHTTP(w, r.WithContext(auth.WithEncryption(auth.WithUserID(r.Context(), id), "on")))
			})
		},
	})
}

func fetch(t *testing.T, server *httptest.Server, user, path, tag string) *http.Response {
	t.Helper()
	request, err := http.NewRequest(http.MethodGet, server.URL+path, nil)
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("X-Test-User", user)
	if tag != "" {
		request.Header.Set("If-None-Match", tag)
	}
	response, err := server.Client().Do(request)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = response.Body.Close() })
	return response
}

func TestAStalledDownloadHoldsNoHeavySlot(t *testing.T) {
	defer func(old time.Duration) { heavyReadWait = old }(heavyReadWait)
	heavyReadWait = 20 * time.Millisecond
	store := &downloadStore{fakeBackupStore: &fakeBackupStore{document: largeDocument()}}
	server := httptest.NewServer(downloadHandler(store, io.Discard))
	t.Cleanup(server.Close)
	for held := 1; held <= maxDownloadsPerAccount; held++ {
		if stalled := fetch(t, server, "1", "/api/backup", ""); stalled.StatusCode != http.StatusOK || stalled.Header.Get("ETag") != `"6-1"` || stalled.ContentLength < 24<<20 {
			t.Fatalf("download %d = %d etag %q length %d", held, stalled.StatusCode, stalled.Header.Get("ETag"), stalled.ContentLength)
		}
		if same := fetch(t, server, "1", "/api/backup", `"6-1"`); same.StatusCode != http.StatusNotModified {
			t.Fatalf("matching tag with %d stalled = %d", held, same.StatusCode)
		}
		if previews := fetch(t, server, "1", "/api/journal/versions/2026-11-18/previews", ""); previews.StatusCode != http.StatusOK {
			t.Fatalf("previews with %d stalled = %d", held, previews.StatusCode)
		}
	}
	if extra := fetch(t, server, "1", "/api/backup", ""); extra.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("download past the account's limit = %d", extra.StatusCode)
	}
	if same := fetch(t, server, "1", "/api/backup", `"6-1"`); same.StatusCode != http.StatusNotModified {
		t.Fatalf("matching tag at the limit = %d", same.StatusCode)
	}
	if other := fetch(t, server, "2", "/api/backup", ""); other.StatusCode != http.StatusOK {
		t.Fatalf("another account = %d", other.StatusCode)
	}
}

func TestMatchingTagNeedsNoHeavySlot(t *testing.T) {
	defer func(old time.Duration) { heavyReadWait = old }(heavyReadWait)
	heavyReadWait = 20 * time.Millisecond
	store := &downloadStore{fakeBackupStore: &fakeBackupStore{}}
	server := httptest.NewServer(downloadHandler(store, io.Discard))
	t.Cleanup(server.Close)
	store.during = func() {
		if same := fetch(t, server, "1", "/api/backup", `"6-1"`); same.StatusCode != http.StatusNotModified {
			t.Errorf("matching tag during a build = %d", same.StatusCode)
		}
	}
	if response := fetch(t, server, "1", "/api/backup", ""); response.StatusCode != http.StatusOK {
		t.Fatalf("download = %d", response.StatusCode)
	}
}

func TestDownloadEndsOnlyWhenItStopsMoving(t *testing.T) {
	defer func(old time.Duration) { downloadStall = old }(downloadStall)
	downloadStall = 400 * time.Millisecond
	store := &downloadStore{fakeBackupStore: &fakeBackupStore{document: largeDocument()}}
	server := httptest.NewServer(downloadHandler(store, io.Discard))
	t.Cleanup(server.Close)

	slow := fetch(t, server, "1", "/api/backup", "")
	started := time.Now()
	var read int64
	for {
		count, err := io.CopyN(io.Discard, slow.Body, 1<<20)
		read += count
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			t.Fatalf("a slow download failed after %d bytes: %v", read, err)
		}
		time.Sleep(50 * time.Millisecond)
	}
	if read != slow.ContentLength || time.Since(started) < 2*downloadStall {
		t.Fatalf("slow download read %d of %d bytes in %s", read, slow.ContentLength, time.Since(started))
	}
	time.Sleep(downloadStall + 100*time.Millisecond)
	if again := fetch(t, server, "1", "/api/backup", `"6-1"`); again.StatusCode != http.StatusNotModified {
		t.Fatalf("next request on the connection = %d", again.StatusCode)
	}

	stalled := fetch(t, server, "1", "/api/backup", "")
	time.Sleep(3 * downloadStall)
	if read, err := io.Copy(io.Discard, stalled.Body); err == nil || read >= stalled.ContentLength {
		t.Fatalf("a stalled download went on: %d of %d bytes, %v", read, stalled.ContentLength, err)
	}
}

func TestBuildsAreLimitedAcrossTheServer(t *testing.T) {
	defer func(old time.Duration) { heavyReadWait = old }(heavyReadWait)
	heavyReadWait = 20 * time.Millisecond
	started, finish := make(chan struct{}), make(chan struct{})
	store := &downloadStore{fakeBackupStore: &fakeBackupStore{}, during: func() {
		started <- struct{}{}
		<-finish
	}}
	handler := downloadHandler(store, io.Discard)
	get := func(user int) *httptest.ResponseRecorder {
		request := httptest.NewRequest(http.MethodGet, "/api/backup", nil)
		request.Header.Set("X-Test-User", strconv.Itoa(user))
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, request)
		return recorder
	}
	answers := make(chan int, maxConcurrentBuilds)
	for user := range maxConcurrentBuilds {
		go func() { answers <- get(user + 1).Code }()
		<-started
	}
	const busy = `{"error":{"code":"busy","message":"Nowment is busy. Try again in a moment."}}` + "\n"
	if response := get(9); response.Code != http.StatusServiceUnavailable || response.Body.String() != busy {
		t.Fatalf("build past the server's limit = %d %q", response.Code, response.Body.String())
	}
	close(finish)
	for range maxConcurrentBuilds {
		if code := <-answers; code != http.StatusOK {
			t.Fatalf("held build = %d", code)
		}
	}
}

func TestDownloadFilesLeaveNothingBehind(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("TMPDIR", dir)
	files := func() int {
		entries, err := os.ReadDir(dir)
		if err != nil {
			t.Fatal(err)
		}
		return len(entries)
	}
	store := &downloadStore{fakeBackupStore: &fakeBackupStore{document: largeDocument()}}
	store.during = func() {
		if got := files(); got != 0 {
			t.Errorf("%d files have a name during the build", got)
		}
	}
	if response := serve(downloadHandler(store, io.Discard), http.MethodGet, "/api/backup", "", ""); response.Code != http.StatusOK || files() != 0 {
		t.Fatalf("download = %d with %d files left", response.Code, files())
	}
}

func TestFailedBuildSendsAnErrorAndFreesItsSpace(t *testing.T) {
	store := &downloadStore{fakeBackupStore: &fakeBackupStore{document: largeDocument(), err: errors.New("database details")}}
	var log bytes.Buffer
	handler := downloadHandler(store, &log)
	for range maxDownloadFileBytes/(24<<20) + 2 {
		response := serve(handler, http.MethodGet, "/api/backup", "", "")
		if response.Code != http.StatusInternalServerError || response.Header().Get("ETag") != "" || response.Header().Get("Content-Disposition") != "" || response.Body.Len() > 200 {
			t.Fatalf("failed build = %d %.200q", response.Code, response.Body.String())
		}
	}
	store.err = nil
	t.Setenv("TMPDIR", filepath.Join(t.TempDir(), "missing"))
	response := serve(handler, http.MethodGet, "/api/backup", "", "")
	if response.Code != http.StatusInternalServerError || !strings.Contains(response.Body.String(), `"storage_error"`) || strings.Contains(log.String(), "missing") || !strings.Contains(log.String(), `reason="no such file or directory"`) {
		t.Fatalf("no temporary folder = %d %q log %q", response.Code, response.Body.String(), log.String())
	}
}

func TestDownloadFilesShareOneSpaceLimit(t *testing.T) {
	files := &downloadFiles{}
	first, err := files.create(1 << 40)
	if err != nil {
		t.Fatal(err)
	}
	files.bytes.Add(maxDownloadFileBytes - 4)
	if _, err := first.Write([]byte("1234")); err != nil {
		t.Fatal(err)
	}
	second, err := files.create(4)
	if err != nil {
		t.Fatal(err)
	}
	defer second.close()
	if _, err := second.Write([]byte("1")); !errors.Is(err, errDownloadsFull) {
		t.Fatalf("write past the space = %v", err)
	}
	first.close()
	if _, err := second.Write([]byte("1234")); err != nil {
		t.Fatalf("write after space was freed = %v", err)
	}
	if _, err := second.Write([]byte("5")); !errors.Is(err, errDownloadTooLarge) {
		t.Fatalf("write past the download's limit = %v", err)
	}
}
