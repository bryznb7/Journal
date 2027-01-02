package httpapi

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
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

func (store *downloadStore) ExportBackup(context.Context, int64, time.Time) (postgres.BackupDocument, error) {
	if store.during != nil {
		store.during()
	}
	return store.document, nil
}

func (store *downloadStore) ExportJournal(context.Context, int64) (postgres.JournalExport, error) {
	return postgres.JournalExport{SchemaVersion: 6, DailyEntries: store.document.DailyEntries}, nil
}

func (*downloadStore) ContentRev(context.Context, int64) (int64, error) { return 1, nil }

func downloadServer(t *testing.T, megabytes int, during func(*httptest.Server)) *httptest.Server {
	entries := make([]postgres.BackupDailyEntry, megabytes)
	for index := range entries {
		entries[index].Content = strings.Repeat("a", 1<<20)
	}
	store := &downloadStore{fakeBackupStore: &fakeBackupStore{document: postgres.BackupDocument{SchemaVersion: 6, DailyEntries: entries}}}
	server := httptest.NewServer(New(Options{
		Store: store, Now: time.Now, Today: func() string { return "2026-11-18" }, Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		Authenticate: func(next http.Handler) http.Handler {
			return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				id, _ := strconv.ParseInt(r.Header.Get("X-Test-User"), 10, 64)
				next.ServeHTTP(w, r.WithContext(auth.WithEncryption(auth.WithUserID(r.Context(), id), "on")))
			})
		},
	}))
	t.Cleanup(server.Close)
	if during != nil {
		store.during = func() { during(server) }
	}
	return server
}

func fetch(t *testing.T, server *httptest.Server, user, device, path, tag string) *http.Response {
	t.Helper()
	request, err := http.NewRequest(http.MethodGet, server.URL+path, nil)
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("X-Test-User", user)
	session := sha256.Sum256([]byte(user + device))
	request.AddCookie(&http.Cookie{Name: "nowment_session", Value: base64.RawURLEncoding.EncodeToString(session[:])})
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
	for _, path := range []string{"/api/backup", "/api/backup?markdown=1"} {
		server := downloadServer(t, 24, nil)
		for held := 0; held <= maxExtraDownloads; held++ {
			if stalled := fetch(t, server, "1", strconv.Itoa(held), path, ""); stalled.StatusCode != http.StatusOK {
				t.Fatalf("%s with %d stalled = %d", path, held, stalled.StatusCode)
			}
			if same := fetch(t, server, "1", "laptop", "/api/backup", `"6-1"`); same.StatusCode != http.StatusNotModified {
				t.Errorf("%s, matching tag with %d stalled = %d", path, held+1, same.StatusCode)
			}
			if previews := fetch(t, server, "1", "laptop", "/api/journal/versions/2026-11-18/previews", ""); previews.StatusCode != http.StatusOK {
				t.Errorf("%s, previews with %d stalled = %d", path, held+1, previews.StatusCode)
			}
		}
		if other := fetch(t, server, "2", "phone", path, ""); other.StatusCode != http.StatusOK {
			t.Errorf("%s, first download of another account = %d", path, other.StatusCode)
		}
		for _, user := range []string{"1", "2"} {
			if extra := fetch(t, server, user, "laptop", path, ""); extra.StatusCode != http.StatusTooManyRequests {
				t.Errorf("%s, account %s past the server's extra downloads = %d", path, user, extra.StatusCode)
			}
		}
	}
}

func TestOneDeviceRunsOneDownloadAtATime(t *testing.T) {
	defer func(old time.Duration) { heavyReadWait = old }(heavyReadWait)
	heavyReadWait = 20 * time.Millisecond
	server := downloadServer(t, 24, nil)
	first := fetch(t, server, "1", "phone", "/api/backup", "")
	if again := fetch(t, server, "1", "phone", "/api/backup", ""); again.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("second download of the same device = %d", again.StatusCode)
	}
	if laptop := fetch(t, server, "1", "laptop", "/api/backup", ""); laptop.StatusCode != http.StatusOK {
		t.Fatalf("download of another device = %d", laptop.StatusCode)
	}
	heavyReadWait = 5 * time.Second
	if _, err := io.Copy(io.Discard, first.Body); err != nil {
		t.Fatal(err)
	}
	if again := fetch(t, server, "1", "phone", "/api/backup", ""); again.StatusCode != http.StatusOK {
		t.Fatalf("download after the first ended = %d", again.StatusCode)
	}
}

func TestMatchingTagNeedsNoHeavySlot(t *testing.T) {
	defer func(old time.Duration) { heavyReadWait = old }(heavyReadWait)
	heavyReadWait = 20 * time.Millisecond
	server := downloadServer(t, 0, func(server *httptest.Server) {
		if same := fetch(t, server, "1", "phone", "/api/backup", `"6-1"`); same.StatusCode != http.StatusNotModified {
			t.Errorf("matching tag during a build = %d", same.StatusCode)
		}
	})
	if response := fetch(t, server, "1", "phone", "/api/backup", ""); response.StatusCode != http.StatusOK {
		t.Fatalf("download = %d", response.StatusCode)
	}
}

func TestDownloadEndsOnlyWhenItStopsMoving(t *testing.T) {
	defer func(old time.Duration) { downloadStall = old }(downloadStall)
	downloadStall = 400 * time.Millisecond
	server := downloadServer(t, 24, nil)
	started := time.Now()
	slow := fetch(t, server, "1", "phone", "/api/backup", "")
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
	if read < 24<<20 || time.Since(started) < 2*downloadStall {
		t.Fatalf("slow download read %d bytes in %s", read, time.Since(started))
	}
	time.Sleep(downloadStall + 100*time.Millisecond)
	if again := fetch(t, server, "1", "phone", "/api/backup", `"6-1"`); again.StatusCode != http.StatusNotModified {
		t.Fatalf("next request on the connection = %d", again.StatusCode)
	}

	stalled := fetch(t, server, "1", "phone", "/api/backup", "")
	time.Sleep(3 * downloadStall)
	if read, err := io.Copy(io.Discard, stalled.Body); err == nil || read >= 24<<20 {
		t.Fatalf("a stalled download went on: %d bytes, %v", read, err)
	}
}
