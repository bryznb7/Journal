package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"nowment/api/internal/daily"
	"nowment/api/internal/postgres"
)

type fakeBackupStore struct {
	fakeReadModelStore
	document     postgres.BackupDocument
	counts       postgres.BackupCounts
	err          error
	userID       int64
	restored     postgres.BackupDocument
	calls        int
	days         *daily.Range
	journal      postgres.JournalExport
	journalCalls int
	rev          int64
	revErr       error
	revCalls     int
}

func (store *fakeBackupStore) ContentRev(_ context.Context, userID int64) (int64, error) {
	store.userID, store.revCalls = userID, store.revCalls+1
	return store.rev, store.revErr
}

func (store *fakeBackupStore) ExportBackup(_ context.Context, userID int64, _ time.Time) (postgres.BackupDocument, error) {
	store.userID, store.calls = userID, store.calls+1
	return store.document, store.err
}

func (store *fakeBackupStore) ExportJournal(_ context.Context, userID int64, days *daily.Range) (postgres.JournalExport, error) {
	store.userID, store.journalCalls, store.days = userID, store.journalCalls+1, days
	return store.journal, store.err
}

func (store *fakeBackupStore) RestoreBackup(_ context.Context, userID int64, document postgres.BackupDocument) (postgres.BackupCounts, error) {
	store.userID, store.restored, store.calls = userID, document, store.calls+1
	return store.counts, store.err
}

func (*fakeSettingsStore) ExportBackup(context.Context, int64, time.Time) (postgres.BackupDocument, error) {
	return postgres.BackupDocument{DailyEntries: []postgres.BackupDailyEntry{}, ThoughtTypes: []postgres.BackupThoughtType{}, Thoughts: []postgres.BackupThought{}, WishlistItems: []postgres.BackupWishlistItem{}}, nil
}

func (*fakeSettingsStore) ExportJournal(context.Context, int64, *daily.Range) (postgres.JournalExport, error) {
	return postgres.JournalExport{SchemaVersion: postgres.BackupSchemaVersion, DailyEntries: []postgres.BackupDailyEntry{}}, nil
}

func (*fakeSettingsStore) ContentRev(context.Context, int64) (int64, error) { return 1, nil }

func (*fakeSettingsStore) RestoreBackup(context.Context, int64, postgres.BackupDocument) (postgres.BackupCounts, error) {
	return postgres.BackupCounts{}, nil
}

func TestBackupRoutesPreserveDownloadAndRestoreContracts(t *testing.T) {
	store := &fakeBackupStore{
		document: postgres.BackupDocument{
			SchemaVersion: 6, ExportedAt: "2026-09-02T12:00:00.000Z", Settings: postgres.Settings{AppearanceMode: "system", AccentColor: "green"},
			DailyEntries: []postgres.BackupDailyEntry{}, ThoughtTypes: []postgres.BackupThoughtType{}, Thoughts: []postgres.BackupThought{}, WishlistItems: []postgres.BackupWishlistItem{},
		},
		counts: postgres.BackupCounts{DailyEntries: 1, ThoughtTypes: 2, Thoughts: 3, WishlistItems: 4},
	}
	handler := backupTestHandler(store)
	download := serve(handler, http.MethodGet, "/api/backup", "", "")
	if download.Code != 200 || !strings.HasPrefix(download.Body.String(), "{\n  \"schemaVersion\": 6,") || !strings.HasSuffix(download.Body.String(), "\n") {
		t.Fatalf("download = %d %q", download.Code, download.Body.String())
	}
	if got := download.Header().Get("Content-Disposition"); got != `attachment; filename="nowment-2026-09-22.json"` {
		t.Fatalf("Content-Disposition = %q", got)
	}
	assertHeaders(t, download, "application/json; charset=utf-8")

	restore := serve(handler, http.MethodPost, "/api/restore", minimalBackupJSON, "https://nowment.test")
	if restore.Code != 200 || restore.Body.String() != `{"dailyEntries":1,"thoughtTypes":2,"thoughts":3,"wishlistItems":4}`+"\n" || store.userID != 7 || store.restored.SchemaVersion != 6 {
		t.Fatalf("restore = %d %q store=%#v", restore.Code, restore.Body.String(), store)
	}

	full := serve(handler, http.MethodPost, "/api/restore", sealedBackupJSON, "https://nowment.test")
	day, thought, wish := store.restored.DailyEntries, store.restored.Thoughts, store.restored.WishlistItems
	if full.Code != 200 || len(day) != 1 || day[0].Content != seal("day") || day[0].Excerpt != seal("excerpt of day") || day[0].Words != 1 ||
		len(store.restored.ThoughtTypes) != 1 || store.restored.ThoughtTypes[0].Name != seal("Work") ||
		len(thought) != 1 || thought[0].Title == nil || *thought[0].Title != seal("T") || thought[0].Content != seal("idea") || thought[0].Excerpt != seal("excerpt of idea") || thought[0].Words != 2 ||
		len(wish) != 1 || wish[0].Title != seal("W") || wish[0].Category != seal("c") || wish[0].Notes != "" {
		t.Fatalf("sealed restore = %d %q document=%+v", full.Code, full.Body.String(), store.restored)
	}
}

func TestBackupDownloadAnswersAMatchingETagWithNotModified(t *testing.T) {
	store := &fakeBackupStore{rev: 42, document: postgres.BackupDocument{SchemaVersion: 6, DailyEntries: []postgres.BackupDailyEntry{}, ThoughtTypes: []postgres.BackupThoughtType{}, Thoughts: []postgres.BackupThought{}, WishlistItems: []postgres.BackupWishlistItem{}}}
	handler := backupTestHandler(store)
	get := func(tag string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(http.MethodGet, "/api/backup", nil)
		if tag != "" {
			request.Header.Set("If-None-Match", tag)
		}
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		return response
	}

	first := get("")
	if first.Code != 200 || first.Header().Get("ETag") != `"6-42"` || !strings.Contains(first.Body.String(), `"schemaVersion": 6`) || store.calls != 1 || store.revCalls != 1 || store.userID != 7 {
		t.Fatalf("first = %d etag=%q calls=%d rev calls=%d", first.Code, first.Header().Get("ETag"), store.calls, store.revCalls)
	}
	assertHeaders(t, first, "application/json; charset=utf-8")

	same := get(`"6-42"`)
	if same.Code != http.StatusNotModified || same.Body.Len() != 0 || same.Header().Get("ETag") != `"6-42"` || same.Header().Get("Content-Disposition") != "" || store.calls != 1 || store.revCalls != 2 {
		t.Fatalf("matching tag = %d %q etag=%q calls=%d", same.Code, same.Body.String(), same.Header().Get("ETag"), store.calls)
	}
	if got := same.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("304 Cache-Control = %q", got)
	}

	for _, tag := range []string{`"6-41"`, `6-42`, `W/"6-42"`, `"6-42", "6-43"`, `*`} {
		if response := get(tag); response.Code != 200 || response.Header().Get("ETag") != `"6-42"` {
			t.Fatalf("tag %s = %d etag=%q", tag, response.Code, response.Header().Get("ETag"))
		}
	}
	store.rev = 43
	if response := get(`"6-42"`); response.Code != 200 || response.Header().Get("ETag") != `"6-43"` {
		t.Fatalf("after a write = %d etag=%q", response.Code, response.Header().Get("ETag"))
	}

	markdown := httptest.NewRequest(http.MethodGet, "/api/backup?markdown=1", nil)
	markdown.Header.Set("If-None-Match", `"6-43"`)
	recorder := httptest.NewRecorder()
	revCalls := store.revCalls
	handler.ServeHTTP(recorder, markdown)
	if recorder.Code != 200 || recorder.Header().Get("ETag") != "" || store.revCalls != revCalls || store.journalCalls != 1 {
		t.Fatalf("markdown = %d etag=%q rev calls=%d", recorder.Code, recorder.Header().Get("ETag"), store.revCalls-revCalls)
	}

	calls := store.calls
	store.revErr = errors.New("database details")
	if response := get(`"6-43"`); response.Code != 500 || strings.Contains(response.Body.String(), "database details") || response.Header().Get("ETag") != "" || store.calls != calls {
		t.Fatalf("rev error = %d %q calls=%d", response.Code, response.Body.String(), store.calls-calls)
	}
}

func TestBackupDownloadDoesNotReuseACopyOfAnotherFormat(t *testing.T) {
	store := &fakeBackupStore{rev: 42, document: postgres.BackupDocument{SchemaVersion: 6}}
	handler := backupTestHandler(store)
	for _, tag := range []string{`"42"`, `"5-42"`} {
		request := httptest.NewRequest(http.MethodGet, "/api/backup", nil)
		request.Header.Set("If-None-Match", tag)
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		if response.Code != 200 || response.Header().Get("ETag") != `"6-42"` {
			t.Fatalf("tag %s = %d etag=%q", tag, response.Code, response.Header().Get("ETag"))
		}
	}
}

func TestMarkdownExportPassesTheRestoreLimit(t *testing.T) {
	content := "e1." + strings.Repeat("a", 2000*1024)
	entries := make([]postgres.BackupDailyEntry, 37)
	for index := range entries {
		date := time.Date(2026, 8, 1+index, 0, 0, 0, 0, time.UTC).Format("2006-01-02")
		entries[index] = postgres.BackupDailyEntry{Date: date, Content: content, Words: 1, Excerpt: seal("excerpt"), CreatedAt: "2026-08-01T12:00:00.000Z", UpdatedAt: "2026-08-01T12:00:00.000Z"}
	}
	entries[0].Content = "<&>" + entries[0].Content
	newStore := func() *fakeBackupStore {
		return &fakeBackupStore{
			document: postgres.BackupDocument{
				SchemaVersion: 6, ExportedAt: "2026-09-02T12:00:00.000Z", Settings: postgres.Settings{AppearanceMode: "system", AccentColor: "green"},
				DailyEntries: entries, ThoughtTypes: []postgres.BackupThoughtType{}, Thoughts: []postgres.BackupThought{}, WishlistItems: []postgres.BackupWishlistItem{},
			},
			journal: postgres.JournalExport{SchemaVersion: 6, DailyEntries: entries},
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
	if err := json.Unmarshal([]byte(raw), &decoded); err != nil || len(decoded.DailyEntries) != 37 || decoded.SchemaVersion != 6 || decoded.DailyEntries[1].Words != 1 || decoded.DailyEntries[1].Excerpt != seal("excerpt") {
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

func TestMarkdownExportTakesARangeOfDays(t *testing.T) {
	journal := postgres.JournalExport{SchemaVersion: 6, DailyEntries: []postgres.BackupDailyEntry{{Date: "2026-12-31", Content: seal("<&>"), Words: 1}}}
	store := &fakeBackupStore{journal: journal}
	handler := backupTestHandler(store)
	whole := serve(handler, http.MethodGet, "/api/backup?markdown=1", "", "")
	if whole.Code != 200 || store.days != nil {
		t.Fatalf("no range = %d, days = %v", whole.Code, store.days)
	}
	ranged := serve(handler, http.MethodGet, "/api/backup?markdown=1&from=2026-12-31&to=2027-01-01", "", "")
	if ranged.Code != 200 || store.userID != 7 || store.days == nil || store.days.From.Format(time.DateOnly) != "2026-12-31" || store.days.To.Format(time.DateOnly) != "2027-01-01" {
		t.Fatalf("range = %d, user = %d, days = %v", ranged.Code, store.userID, store.days)
	}
	if ranged.Body.String() != whole.Body.String() || !reflect.DeepEqual(ranged.Header(), whole.Header()) {
		t.Fatalf("the ranged answer has another form: %q %v", ranged.Body.String(), ranged.Header())
	}
	calls := store.journalCalls
	for query, message := range map[string]string{
		"from=2026-12-31":                 "Date must be a real YYYY-MM-DD value.",
		"to=2026-12-31":                   "Date must be a real YYYY-MM-DD value.",
		"from=2026-02-30&to=2026-12-31":   "Date must be a real YYYY-MM-DD value.",
		"from=2026-01-01&to=2026-1-31":    "Date must be a real YYYY-MM-DD value.",
		"from=2027-01-01&to=2026-12-31":   "Invalid date range.",
		"from=-infinity&to=infinity":      "Date must be a real YYYY-MM-DD value.",
		"from=2026-01-01%27--&to=2026-12": "Date must be a real YYYY-MM-DD value.",
	} {
		response := serve(handler, http.MethodGet, "/api/backup?markdown=1&"+query, "", "")
		if want := `{"error":{"code":"invalid_date","message":"` + message + `"}}` + "\n"; response.Code != 400 || response.Body.String() != want {
			t.Fatalf("%s = %d %q", query, response.Code, response.Body.String())
		}
	}
	if store.journalCalls != calls {
		t.Fatalf("an invalid range read the journal")
	}
	full := serve(handler, http.MethodGet, "/api/backup?from=2026-02-30", "", "")
	if full.Code != 200 || store.calls != 1 {
		t.Fatalf("the full backup must go on ignoring from and to: %d", full.Code)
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
	if maxRestoreBodyBytes != 72*1024*1024 {
		t.Fatalf("restore limit = %d", maxRestoreBodyBytes)
	}
	store := &fakeBackupStore{}
	handler := backupTestHandler(store)
	tests := []struct {
		name, body, code, message string
		status                    int
	}{
		{"invalid json", `{`, "invalid_json", "Request body must be valid JSON object.", 400},
		{"schema 5", strings.Replace(minimalBackupJSON, `"schemaVersion":6`, `"schemaVersion":5`, 1), "invalid_backup", "Unsupported backup schema.", 400},
		{"schema 7", strings.Replace(minimalBackupJSON, `"schemaVersion":6`, `"schemaVersion":7`, 1), "invalid_backup", "Unsupported backup schema.", 400},
		{"plain place", strings.Replace(sealedBackupJSON, `"place":null`, `"place":"Home"`, 1), "invalid_backup", "Backup contains an invalid place.", 400},
		{"plain day", strings.Replace(sealedBackupJSON, `"content":"`+seal("day")+`"`, `"content":"day"`, 1), "invalid_backup", "Backup contains invalid text.", 400},
		{"day without words", strings.Replace(sealedBackupJSON, `"words":1,`, ``, 1), "invalid_backup", "Backup contains an invalid daily entry.", 400},
		{"plain thought type", strings.Replace(sealedBackupJSON, `"name":"`+seal("Work")+`"`, `"name":"Work"`, 1), "invalid_backup", "Backup contains invalid text.", 400},
		{"plain wishlist title", strings.Replace(sealedBackupJSON, `"title":"`+seal("W")+`"`, `"title":"W"`, 1), "invalid_backup", "Backup contains invalid text.", 400},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			response := serve(handler, http.MethodPost, "/api/restore", test.body, "https://nowment.test")
			want := `{"error":{"code":"` + test.code + `","message":"` + test.message + `"}}` + "\n"
			if response.Code != test.status || response.Body.String() != want {
				t.Fatalf("response = %d %q", response.Code, response.Body.String())
			}
		})
	}
	missingContentType := serveWithoutContentType(handler, http.MethodPost, "/api/restore", `{}`, "https://nowment.test")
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
				if request.Method == http.MethodPost && request.Header.Get("Origin") != "https://nowment.test" {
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

const minimalBackupJSON = `{"schemaVersion":6,"exportedAt":"2026-09-02T12:00:00.000Z","settings":{"appearanceMode":"system","accentColor":"green","birthDate":null},"dailyEntries":[],"thoughtTypes":[],"thoughts":[],"wishlistItems":[]}`

var sealedBackupJSON = `{"schemaVersion":6,"exportedAt":"2026-09-02T12:00:00.000Z","settings":{"appearanceMode":"system","accentColor":"green","birthDate":null},` +
	`"dailyEntries":[{"date":"2026-09-01",` + sealedDay("day", 1) + `,"place":null,"createdAt":"2026-09-01T12:00:00.000Z","updatedAt":"2026-09-01T12:00:00.000Z"}],` +
	`"thoughtTypes":[{"id":3,"name":"` + seal("Work") + `"}],` +
	`"thoughts":[{"id":4,"typeId":3,"title":"` + seal("T") + `",` + sealedDay("idea", 2) + `,"place":"` + seal("cafe") + `","createdAt":"2026-09-01T12:00:00.000Z","updatedAt":"2026-09-01T12:00:00.000Z"}],` +
	`"wishlistItems":[{"id":5,"title":"` + seal("W") + `","notes":"","timeframe":"custom","category":"` + seal("c") + `","progress":0,"startsOn":"2026-09-01","endsOn":"2026-09-07","completedAt":null,"droppedAt":null,"createdAt":"2026-09-01T12:00:00.000Z","updatedAt":"2026-09-01T12:00:00.000Z"}]}`
