package httpapi

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"testing"
	"time"

	"daybook/api/internal/postgres"
)

type fakeBackupStore struct {
	fakeReadModelStore
	document postgres.BackupDocument
	counts   postgres.BackupCounts
	err      error
	userID   int64
	restored postgres.BackupDocument
	calls    int
}

func (store *fakeBackupStore) ExportBackup(_ context.Context, userID int64, _ time.Time) (postgres.BackupDocument, error) {
	store.userID, store.calls = userID, store.calls+1
	return store.document, store.err
}

func (store *fakeBackupStore) RestoreBackup(_ context.Context, userID int64, document postgres.BackupDocument) (postgres.BackupCounts, error) {
	store.userID, store.restored, store.calls = userID, document, store.calls+1
	return store.counts, store.err
}

func (*fakeSettingsStore) ExportBackup(context.Context, int64, time.Time) (postgres.BackupDocument, error) {
	return postgres.BackupDocument{DailyEntries: []postgres.BackupDailyEntry{}, ThoughtTypes: []postgres.BackupThoughtType{}, Thoughts: []postgres.BackupThought{}, WishlistItems: []postgres.BackupWishlistItem{}}, nil
}

func (*fakeSettingsStore) RestoreBackup(context.Context, int64, postgres.BackupDocument) (postgres.BackupCounts, error) {
	return postgres.BackupCounts{}, nil
}

func TestBackupRoutesPreserveDownloadAndRestoreContracts(t *testing.T) {
	store := &fakeBackupStore{
		document: postgres.BackupDocument{
			SchemaVersion: 5, ExportedAt: "2026-09-02T12:00:00.000Z", Settings: postgres.Settings{AppearanceMode: "system", AccentColor: "green"},
			DailyEntries: []postgres.BackupDailyEntry{}, ThoughtTypes: []postgres.BackupThoughtType{}, Thoughts: []postgres.BackupThought{}, WishlistItems: []postgres.BackupWishlistItem{}, Moods: []postgres.BackupMood{},
		},
		counts: postgres.BackupCounts{DailyEntries: 1, ThoughtTypes: 2, Thoughts: 3, WishlistItems: 4, Moods: 5},
	}
	handler := backupTestHandler(store)
	download := serve(handler, http.MethodGet, "/api/backup", "", "")
	if download.Code != 200 || !strings.HasPrefix(download.Body.String(), "{\n  \"schemaVersion\": 5,") || !strings.HasSuffix(download.Body.String(), "\n") {
		t.Fatalf("download = %d %q", download.Code, download.Body.String())
	}
	if got := download.Header().Get("Content-Disposition"); got != `attachment; filename="daybook-2026-09-22.json"` {
		t.Fatalf("Content-Disposition = %q", got)
	}
	assertHeaders(t, download, "application/json; charset=utf-8")

	restore := serve(handler, http.MethodPost, "/api/restore", minimalBackupJSON, "https://daybook.test")
	if restore.Code != 200 || restore.Body.String() != `{"dailyEntries":1,"thoughtTypes":2,"thoughts":3,"wishlistItems":4,"moods":5}`+"\n" || store.userID != 7 || store.restored.SchemaVersion != 4 || len(store.restored.Moods) != 0 {
		t.Fatalf("restore = %d %q store=%#v", restore.Code, restore.Body.String(), store)
	}

	restoreV5 := serve(handler, http.MethodPost, "/api/restore", minimalBackupV5JSON, "https://daybook.test")
	if restoreV5.Code != 200 || store.restored.SchemaVersion != 5 || len(store.restored.Moods) != 0 {
		t.Fatalf("v5 restore = %d %q store=%#v", restoreV5.Code, restoreV5.Body.String(), store)
	}
}

func TestBackupRouteRejectsInvalidInputBeforeStorage(t *testing.T) {
	if maxRestoreBodyBytes != 50*1024*1024 {
		t.Fatalf("restore limit = %d", maxRestoreBodyBytes)
	}
	store := &fakeBackupStore{}
	handler := backupTestHandler(store)
	tests := []struct {
		name, body, code, message string
		status                    int
	}{
		{"content type", `{}`, "invalid_content_type", "Requests must use application/json.", 400},
		{"invalid json", `{`, "invalid_json", "Request body must be valid JSON object.", 400},
		{"invalid backup", strings.Replace(minimalBackupJSON, `"schemaVersion":4`, `"schemaVersion":6`, 1), "invalid_backup", "Unsupported backup schema.", 400},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			response := serve(handler, http.MethodPost, "/api/restore", test.body, "https://daybook.test")
			want := `{"error":{"code":"` + test.code + `","message":"` + test.message + `"}}` + "\n"
			if response.Code != test.status || response.Body.String() != want {
				t.Fatalf("response = %d %q", response.Code, response.Body.String())
			}
		})
	}
	if store.calls != 0 {
		t.Fatalf("storage calls = %d", store.calls)
	}
}

func TestBackupRestoreRejectsOriginBeforeReadingBody(t *testing.T) {
	store := &fakeBackupStore{}
	handler := New(Options{
		Store: store,
		Authenticate: func(next http.Handler) http.Handler {
			return http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
				if request.Method == http.MethodPost && request.Header.Get("Origin") != "https://daybook.test" {
					writeError(response, apiError{Status: 403, Code: "FORBIDDEN_ORIGIN", Message: "Request origin is not allowed."})
					return
				}
				testAuth(next).ServeHTTP(response, request)
			})
		},
		Now: time.Now, Today: func() string { return "2026-09-22" }, Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	response := serve(handler, http.MethodPost, "/api/restore", `{`, "")
	if response.Code != 403 || !strings.Contains(response.Body.String(), "FORBIDDEN_ORIGIN") || store.calls != 0 {
		t.Fatalf("response = %d %q calls=%d", response.Code, response.Body.String(), store.calls)
	}
}

func TestBackupRouteHidesStorageErrorsAndRejectsHead(t *testing.T) {
	store := &fakeBackupStore{err: errors.New("database details")}
	handler := backupTestHandler(store)
	response := serve(handler, http.MethodGet, "/api/backup", "", "")
	if response.Code != 500 || strings.Contains(response.Body.String(), "database details") {
		t.Fatalf("response = %d %q", response.Code, response.Body.String())
	}
	store.err = nil
	calls := store.calls
	if head := serve(handler, http.MethodHead, "/api/backup", "", ""); head.Code != 404 || store.calls != calls {
		t.Fatalf("HEAD = %d calls=%d", head.Code, store.calls)
	}
}

func backupTestHandler(store *fakeBackupStore) http.Handler {
	return New(Options{
		Store: store, Authenticate: testAuth, Now: func() time.Time { return time.Date(2026, 9, 22, 12, 0, 0, 0, time.UTC) },
		Today: func() string { return "2026-09-22" }, Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
}

const minimalBackupJSON = `{"schemaVersion":4,"exportedAt":"2026-09-02T12:00:00.000Z","settings":{"appearanceMode":"system","accentColor":"green","birthDate":null},"dailyEntries":[],"thoughtTypes":[],"thoughts":[],"wishlistItems":[]}`

const minimalBackupV5JSON = `{"schemaVersion":5,"exportedAt":"2026-09-02T12:00:00.000Z","settings":{"appearanceMode":"system","accentColor":"green","birthDate":null},"dailyEntries":[],"thoughtTypes":[],"thoughts":[],"wishlistItems":[],"moods":[]}`
