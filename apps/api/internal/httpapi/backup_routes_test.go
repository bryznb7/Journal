package httpapi

import (
	"context"
	"encoding/json"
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
	document     postgres.BackupDocument
	counts       postgres.BackupCounts
	err          error
	userID       int64
	restored     postgres.BackupDocument
	calls        int
	journal      postgres.JournalExport
	journalCalls int
}

func (store *fakeBackupStore) ExportBackup(_ context.Context, userID int64, _ time.Time) (postgres.BackupDocument, error) {
	store.userID, store.calls = userID, store.calls+1
	return store.document, store.err
}

func (store *fakeBackupStore) ExportJournal(_ context.Context, userID int64) (postgres.JournalExport, error) {
	store.userID, store.journalCalls = userID, store.journalCalls+1
	return store.journal, store.err
}

func (store *fakeBackupStore) RestoreBackup(_ context.Context, userID int64, document postgres.BackupDocument) (postgres.BackupCounts, error) {
	store.userID, store.restored, store.calls = userID, document, store.calls+1
	return store.counts, store.err
}

func (*fakeSettingsStore) ExportBackup(context.Context, int64, time.Time) (postgres.BackupDocument, error) {
	return postgres.BackupDocument{DailyEntries: []postgres.BackupDailyEntry{}, ThoughtTypes: []postgres.BackupThoughtType{}, Thoughts: []postgres.BackupThought{}, WishlistItems: []postgres.BackupWishlistItem{}}, nil
}

func (*fakeSettingsStore) ExportJournal(context.Context, int64) (postgres.JournalExport, error) {
	return postgres.JournalExport{SchemaVersion: 4, DailyEntries: []postgres.BackupDailyEntry{}}, nil
}

func (*fakeSettingsStore) RestoreBackup(context.Context, int64, postgres.BackupDocument) (postgres.BackupCounts, error) {
	return postgres.BackupCounts{}, nil
}

func TestBackupRoutesPreserveDownloadAndRestoreContracts(t *testing.T) {
	store := &fakeBackupStore{
		document: postgres.BackupDocument{
			SchemaVersion: 4, ExportedAt: "2026-09-02T12:00:00.000Z", Settings: postgres.Settings{AppearanceMode: "system", AccentColor: "green"},
			DailyEntries: []postgres.BackupDailyEntry{}, ThoughtTypes: []postgres.BackupThoughtType{}, Thoughts: []postgres.BackupThought{}, WishlistItems: []postgres.BackupWishlistItem{},
		},
		counts: postgres.BackupCounts{DailyEntries: 1, ThoughtTypes: 2, Thoughts: 3, WishlistItems: 4},
	}
	handler := backupTestHandler(store)
	download := serve(handler, http.MethodGet, "/api/backup", "", "")
	if download.Code != 200 || !strings.HasPrefix(download.Body.String(), "{\n  \"schemaVersion\": 4,") || !strings.HasSuffix(download.Body.String(), "\n") {
		t.Fatalf("download = %d %q", download.Code, download.Body.String())
	}
	if got := download.Header().Get("Content-Disposition"); got != `attachment; filename="dearo-2026-09-22.json"` {
		t.Fatalf("Content-Disposition = %q", got)
	}
	assertHeaders(t, download, "application/json; charset=utf-8")

	restore := serve(handler, http.MethodPost, "/api/restore", minimalBackupJSON, "https://daybook.test")
	if restore.Code != 200 || restore.Body.String() != `{"dailyEntries":1,"thoughtTypes":2,"thoughts":3,"wishlistItems":4}`+"\n" || store.userID != 7 || store.restored.SchemaVersion != 4 {
		t.Fatalf("restore = %d %q store=%#v", restore.Code, restore.Body.String(), store)
	}
}

func TestMarkdownExportPassesTheRestoreLimit(t *testing.T) {
	content := strings.Repeat("a", 2000*1024)
	entries := make([]postgres.BackupDailyEntry, 26)
	for index := range entries {
		date := time.Date(2026, 8, 1+index, 0, 0, 0, 0, time.UTC).Format("2006-01-02")
		entries[index] = postgres.BackupDailyEntry{Date: date, Content: content, CreatedAt: "2026-08-01T12:00:00.000Z", UpdatedAt: "2026-08-01T12:00:00.000Z"}
	}
	entries[0].Content = "<&>" + entries[0].Content
	newStore := func() *fakeBackupStore {
		return &fakeBackupStore{
			document: postgres.BackupDocument{
				SchemaVersion: 4, ExportedAt: "2026-09-02T12:00:00.000Z", Settings: postgres.Settings{AppearanceMode: "system", AccentColor: "green"},
				DailyEntries: entries, ThoughtTypes: []postgres.BackupThoughtType{}, Thoughts: []postgres.BackupThought{}, WishlistItems: []postgres.BackupWishlistItem{},
			},
			journal: postgres.JournalExport{SchemaVersion: 4, DailyEntries: entries},
		}
	}
	plain := serve(backupTestHandler(newStore()), http.MethodGet, "/api/backup", "", "")
	if plain.Code != http.StatusRequestEntityTooLarge || !strings.Contains(plain.Body.String(), `"backup_too_large"`) {
		t.Fatalf("plain export = %d %.200q", plain.Code, plain.Body.String())
	}
	store := newStore()
	markdown := serve(backupTestHandler(store), http.MethodGet, "/api/backup?markdown=1", "", "")
	if markdown.Code != 200 || markdown.Header().Get("Cache-Control") != "no-store" || markdown.Header().Get("Content-Disposition") != "" {
		t.Fatalf("markdown export = %d cache=%q disposition=%q", markdown.Code, markdown.Header().Get("Cache-Control"), markdown.Header().Get("Content-Disposition"))
	}
	var decoded struct {
		SchemaVersion int                         `json:"schemaVersion"`
		DailyEntries  []postgres.BackupDailyEntry `json:"dailyEntries"`
	}
	raw := markdown.Body.String()
	if err := json.Unmarshal([]byte(raw), &decoded); err != nil || len(decoded.DailyEntries) != 26 || decoded.SchemaVersion != 4 {
		t.Fatalf("decoded = %v entries=%d version=%d", err, len(decoded.DailyEntries), decoded.SchemaVersion)
	}
	if !strings.Contains(raw, "<&>") || strings.Contains(raw, `\u003c`) || strings.Contains(raw, `"thoughts"`) || strings.Contains(raw, "{\n  ") {
		t.Fatalf("body is escaped, indented or carries more than the journal")
	}
	if store.calls != 0 || store.journalCalls != 1 {
		t.Fatalf("ExportBackup calls = %d, ExportJournal calls = %d", store.calls, store.journalCalls)
	}
	zero := newStore()
	serve(backupTestHandler(zero), http.MethodGet, "/api/backup?markdown=0", "", "")
	if zero.calls != 1 || zero.journalCalls != 0 {
		t.Fatalf("markdown=0 calls = %d, journal calls = %d", zero.calls, zero.journalCalls)
	}
}

func TestBackupExportOverRestoreLimitIsRefused(t *testing.T) {
	store := &fakeBackupStore{document: postgres.BackupDocument{DailyEntries: []postgres.BackupDailyEntry{{Date: "2026-08-01", Content: strings.Repeat("a", maxRestoreBodyBytes)}}}}
	download := serve(backupTestHandler(store), http.MethodGet, "/api/backup", "", "")
	if download.Code != http.StatusRequestEntityTooLarge || !strings.Contains(download.Body.String(), `"backup_too_large"`) || download.Header().Get("Content-Disposition") != "" {
		t.Fatalf("download = %d %q disposition=%q", download.Code, download.Body.String(), download.Header().Get("Content-Disposition"))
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
		{"invalid json", `{`, "invalid_json", "Request body must be valid JSON object.", 400},
		{"invalid backup", strings.Replace(minimalBackupJSON, `"schemaVersion":4`, `"schemaVersion":5`, 1), "invalid_backup", "Unsupported backup schema.", 400},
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
	missingContentType := serveWithoutContentType(handler, http.MethodPost, "/api/restore", `{}`, "https://daybook.test")
	if want := `{"error":{"code":"invalid_content_type","message":"Requests must use application/json."}}` + "\n"; missingContentType.Code != http.StatusBadRequest || missingContentType.Body.String() != want {
		t.Fatalf("missing content type = %d %q", missingContentType.Code, missingContentType.Body.String())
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
