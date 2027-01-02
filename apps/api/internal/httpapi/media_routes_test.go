package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"nowment/api/internal/auth"
	"nowment/api/internal/envelope"
	"nowment/api/internal/media"
	"nowment/api/internal/postgres"
)

func (*fakeSettingsStore) AddMedia(_ context.Context, _ int64, item postgres.NewMedia) (media.Item, error) {
	return media.Item{ID: item.ID, Kind: item.Kind}, nil
}

func (*fakeSettingsStore) ListMedia(context.Context, int64, media.Filter) ([]media.Item, error) {
	return []media.Item{}, nil
}

func (*fakeSettingsStore) GetMedia(context.Context, int64, string) (media.Item, error) {
	return media.Item{}, media.ErrNotFound
}

func (*fakeSettingsStore) DeleteMedia(context.Context, int64, string) error { return media.ErrNotFound }

func (*fakeSettingsStore) MediaUsage(context.Context, int64) (media.Usage, error) {
	return media.Usage{Cap: media.MaxAccountBytes}, nil
}

type fakeMediaStore struct {
	fakeSettingsStore
	items   map[string]media.Item
	added   []postgres.NewMedia
	filter  media.Filter
	addErr  error
	deleted []string
}

func (store *fakeMediaStore) AddMedia(_ context.Context, _ int64, item postgres.NewMedia) (media.Item, error) {
	if store.addErr != nil {
		return media.Item{}, store.addErr
	}
	store.added = append(store.added, item)
	saved := media.Item{ID: item.ID, Kind: item.Kind, Date: item.Date, ThoughtID: item.ThoughtID, Bytes: item.Bytes, ThumbBytes: item.ThumbBytes, Meta: item.Meta}
	store.items[item.ID] = saved
	return saved, nil
}

func (store *fakeMediaStore) ListMedia(_ context.Context, _ int64, filter media.Filter) ([]media.Item, error) {
	store.filter = filter
	items := []media.Item{}
	for _, item := range store.items {
		items = append(items, item)
	}
	return items, nil
}

func (store *fakeMediaStore) GetMedia(_ context.Context, _ int64, id string) (media.Item, error) {
	item, ok := store.items[id]
	if !ok {
		return media.Item{}, media.ErrNotFound
	}
	return item, nil
}

func (store *fakeMediaStore) DeleteMedia(_ context.Context, _ int64, id string) error {
	if _, ok := store.items[id]; !ok {
		return media.ErrNotFound
	}
	delete(store.items, id)
	store.deleted = append(store.deleted, id)
	return nil
}

const mediaID = "0123456789abcdef0123456789abcdef"

func mediaHandler(t *testing.T, store *fakeMediaStore, encryptionState string) (http.Handler, string) {
	t.Helper()
	dir := t.TempDir()
	handler := New(Options{
		Store:        store,
		Authenticate: authenticatedAs(42, encryptionState),
		Now:          func() time.Time { return time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC) },
		Media:        &media.Files{Dir: dir},
	})
	return handler, dir
}

func sealedMeta() string {
	return envelope.Prefix + strings.Repeat("A", envelope.MinLen()-len(envelope.Prefix)+4)
}

func mediaBody(t *testing.T, parts map[string][]byte, order ...string) (*bytes.Buffer, string) {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	for _, name := range order {
		part, err := writer.CreateFormFile(name, name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := part.Write(parts[name]); err != nil {
			t.Fatal(err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return &body, writer.FormDataContentType()
}

func uploadMedia(handler http.Handler, query string, body *bytes.Buffer, contentType string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(http.MethodPost, "/api/media?"+query, body)
	request.Header.Set("Content-Type", contentType)
	request.Header.Set("X-Nowment-Contract", "1")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	return response
}

func TestMediaUploadStoresCiphertextAndServesIt(t *testing.T) {
	store := &fakeMediaStore{items: map[string]media.Item{}}
	handler, dir := mediaHandler(t, store, "on")
	file := bytes.Repeat([]byte{7}, 4096)
	thumb := bytes.Repeat([]byte{9}, 64)
	body, contentType := mediaBody(t, map[string][]byte{"meta": []byte(sealedMeta()), "thumb": thumb, "file": file}, "meta", "thumb", "file")
	response := uploadMedia(handler, "id="+mediaID+"&kind=photo&date=2026-12-09", body, contentType)
	if response.Code != http.StatusCreated {
		t.Fatalf("status = %d, body = %s", response.Code, response.Body)
	}
	if len(store.added) != 1 || store.added[0].Bytes != 4096 || store.added[0].ThumbBytes != 64 || *store.added[0].Date != "2026-12-09" || store.added[0].Meta != sealedMeta() {
		t.Fatalf("added = %+v", store.added)
	}
	onDisk, err := os.ReadFile(filepath.Join(dir, "42", mediaID))
	if err != nil || !bytes.Equal(onDisk, file) {
		t.Fatalf("file on disk = %d bytes, %v", len(onDisk), err)
	}
	leftovers, _ := filepath.Glob(filepath.Join(dir, "42", ".tmp-*"))
	if len(leftovers) != 0 {
		t.Fatalf("staged files left behind: %v", leftovers)
	}
	for path, want := range map[string][]byte{"/api/media/" + mediaID: file, "/api/media/" + mediaID + "/thumb": thumb} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
		if response.Code != http.StatusOK || !bytes.Equal(response.Body.Bytes(), want) {
			t.Fatalf("%s: status = %d, %d bytes", path, response.Code, response.Body.Len())
		}
		if got := response.Header().Get("Cache-Control"); got != "private, max-age=31536000, immutable" {
			t.Fatalf("%s: Cache-Control = %q", path, got)
		}
		if got := response.Header().Get("Content-Type"); got != "application/octet-stream" {
			t.Fatalf("%s: Content-Type = %q", path, got)
		}
	}
}

func TestMediaUploadRefusesBadInput(t *testing.T) {
	good := map[string][]byte{"meta": []byte(sealedMeta()), "file": bytes.Repeat([]byte{1}, 64), "thumb": bytes.Repeat([]byte{2}, 64)}
	cases := []struct {
		name, query string
		parts       []string
		values      map[string][]byte
		status      int
		code        string
	}{
		{"bad id", "id=XYZ&kind=photo&date=2026-12-09", []string{"meta", "file"}, good, 400, "invalid_input"},
		{"bad kind", "id=" + mediaID + "&kind=video&date=2026-12-09", []string{"meta", "file"}, good, 400, "invalid_input"},
		{"no owner", "id=" + mediaID + "&kind=photo", []string{"meta", "file"}, good, 400, "invalid_input"},
		{"two owners", "id=" + mediaID + "&kind=photo&date=2026-12-09&thoughtId=3", []string{"meta", "file"}, good, 400, "invalid_input"},
		{"bad date", "id=" + mediaID + "&kind=photo&date=2026-02-30", []string{"meta", "file"}, good, 400, "invalid_input"},
		{"bad thought", "id=" + mediaID + "&kind=audio&thoughtId=03", []string{"meta", "file"}, good, 400, "invalid_input"},
		{"no file", "id=" + mediaID + "&kind=photo&date=2026-12-09", []string{"meta"}, good, 400, "invalid_input"},
		{"plain meta", "id=" + mediaID + "&kind=photo&date=2026-12-09", []string{"meta", "file"}, map[string][]byte{"meta": []byte("a beach"), "file": good["file"]}, 400, "invalid_input"},
		{"tiny file", "id=" + mediaID + "&kind=photo&date=2026-12-09", []string{"meta", "file"}, map[string][]byte{"meta": good["meta"], "file": []byte("x")}, 400, "invalid_input"},
		{"thumb on audio", "id=" + mediaID + "&kind=audio&date=2026-12-09", []string{"meta", "thumb", "file"}, good, 400, "invalid_input"},
		{"two files", "id=" + mediaID + "&kind=audio&date=2026-12-09", []string{"meta", "file", "file"}, good, 400, "invalid_input"},
		{"big thumb", "id=" + mediaID + "&kind=photo&date=2026-12-09", []string{"meta", "thumb", "file"}, map[string][]byte{"meta": good["meta"], "file": good["file"], "thumb": make([]byte, media.MaxThumbBytes+1)}, 413, "media_too_large"},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			store := &fakeMediaStore{items: map[string]media.Item{}}
			handler, dir := mediaHandler(t, store, "on")
			body, contentType := mediaBody(t, test.values, test.parts...)
			response := uploadMedia(handler, test.query, body, contentType)
			if response.Code != test.status || !strings.Contains(response.Body.String(), `"code":"`+test.code+`"`) {
				t.Fatalf("status = %d, body = %s", response.Code, response.Body)
			}
			if len(store.added) != 0 {
				t.Fatalf("stored %+v", store.added)
			}
			files, _ := filepath.Glob(filepath.Join(dir, "42", "*"))
			hidden, _ := filepath.Glob(filepath.Join(dir, "42", ".*"))
			if len(files)+len(hidden) != 0 {
				t.Fatalf("files left: %v %v", files, hidden)
			}
		})
	}
}

func TestMediaUploadRefusesAFileOverTheLimitBeforeReadingIt(t *testing.T) {
	store := &fakeMediaStore{items: map[string]media.Item{}}
	handler, _ := mediaHandler(t, store, "on")
	request := httptest.NewRequest(http.MethodPost, "/api/media?id="+mediaID+"&kind=audio&date=2026-12-09", strings.NewReader(""))
	request.Header.Set("Content-Type", "multipart/form-data; boundary=x")
	request.Header.Set("X-Nowment-Contract", "1")
	request.ContentLength = media.MaxUploadBytes + 1
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusRequestEntityTooLarge || !strings.Contains(response.Body.String(), "media_too_large") {
		t.Fatalf("status = %d, body = %s", response.Code, response.Body)
	}
}

type canceledStore struct {
	fakeMediaStore
	leave context.CancelFunc
}

func (store *canceledStore) AddMedia(ctx context.Context, userID int64, item postgres.NewMedia) (media.Item, error) {
	store.leave()
	if _, err := store.fakeMediaStore.AddMedia(ctx, userID, item); err != nil {
		return media.Item{}, err
	}
	return store.items[item.ID], ctx.Err()
}

func TestMediaUploadKeepsTheFileWhenTheBrowserLeavesWhileItIsSaved(t *testing.T) {
	ctx, leave := context.WithCancel(context.Background())
	defer leave()
	store := &canceledStore{fakeMediaStore: fakeMediaStore{items: map[string]media.Item{}}, leave: leave}
	dir := t.TempDir()
	handler := New(Options{Store: store, Authenticate: authenticatedAs(42, "on"), Media: &media.Files{Dir: dir}})
	body, contentType := mediaBody(t, map[string][]byte{"meta": []byte(sealedMeta()), "file": bytes.Repeat([]byte{1}, 64)}, "meta", "file")
	request := httptest.NewRequestWithContext(ctx, http.MethodPost, "/api/media?id="+mediaID+"&kind=audio&date=2026-12-09", body)
	request.Header.Set("Content-Type", contentType)
	request.Header.Set("X-Nowment-Contract", "1")
	handler.ServeHTTP(httptest.NewRecorder(), request)
	if len(store.items) != 1 {
		t.Fatalf("items = %d, want the upload saved", len(store.items))
	}
	if _, err := os.Stat(filepath.Join(dir, "42", mediaID)); err != nil {
		t.Fatalf("the saved item has no file: %v", err)
	}
}

func TestMediaUploadAnswersFullAndRemovesTheFile(t *testing.T) {
	store := &fakeMediaStore{items: map[string]media.Item{}, addErr: media.ErrFull}
	handler, dir := mediaHandler(t, store, "on")
	body, contentType := mediaBody(t, map[string][]byte{"meta": []byte(sealedMeta()), "file": bytes.Repeat([]byte{1}, 64)}, "meta", "file")
	response := uploadMedia(handler, "id="+mediaID+"&kind=audio&thoughtId=5", body, contentType)
	if response.Code != http.StatusRequestEntityTooLarge || !strings.Contains(response.Body.String(), "Your photos and audio are full (1 GiB). Delete some to add more.") {
		t.Fatalf("status = %d, body = %s", response.Code, response.Body)
	}
	if _, err := os.Stat(filepath.Join(dir, "42", mediaID)); !os.IsNotExist(err) {
		t.Fatalf("file kept after a refused insert: %v", err)
	}
}

func TestMediaUploadNeverReplacesAnExistingFile(t *testing.T) {
	store := &fakeMediaStore{items: map[string]media.Item{}}
	handler, dir := mediaHandler(t, store, "on")
	first, contentType := mediaBody(t, map[string][]byte{"meta": []byte(sealedMeta()), "file": bytes.Repeat([]byte{1}, 64)}, "meta", "file")
	if response := uploadMedia(handler, "id="+mediaID+"&kind=audio&date=2026-12-09", first, contentType); response.Code != http.StatusCreated {
		t.Fatalf("first upload: %d %s", response.Code, response.Body)
	}
	second, contentType := mediaBody(t, map[string][]byte{"meta": []byte(sealedMeta()), "file": bytes.Repeat([]byte{2}, 64)}, "meta", "file")
	response := uploadMedia(handler, "id="+mediaID+"&kind=audio&date=2026-12-09", second, contentType)
	if response.Code != http.StatusConflict || !strings.Contains(response.Body.String(), "media_exists") {
		t.Fatalf("status = %d, body = %s", response.Code, response.Body)
	}
	onDisk, _ := os.ReadFile(filepath.Join(dir, "42", mediaID))
	if !bytes.Equal(onDisk, bytes.Repeat([]byte{1}, 64)) {
		t.Fatal("the second upload replaced the first file")
	}
}

func TestMediaWritesNeedAnEncryptedJournal(t *testing.T) {
	for _, state := range []string{"none", "migrating"} {
		store := &fakeMediaStore{items: map[string]media.Item{}}
		handler, _ := mediaHandler(t, store, state)
		body, contentType := mediaBody(t, map[string][]byte{"meta": []byte(sealedMeta()), "file": bytes.Repeat([]byte{1}, 64)}, "meta", "file")
		response := uploadMedia(handler, "id="+mediaID+"&kind=audio&date=2026-12-09", body, contentType)
		if response.Code != http.StatusConflict || len(store.added) != 0 {
			t.Fatalf("%s: status = %d, body = %s", state, response.Code, response.Body)
		}
	}
}

func TestMediaListFiltersAndDeleteRemovesFiles(t *testing.T) {
	store := &fakeMediaStore{items: map[string]media.Item{}}
	handler, dir := mediaHandler(t, store, "on")
	body, contentType := mediaBody(t, map[string][]byte{"meta": []byte(sealedMeta()), "file": bytes.Repeat([]byte{1}, 64), "thumb": bytes.Repeat([]byte{2}, 64)}, "meta", "file", "thumb")
	if response := uploadMedia(handler, "id="+mediaID+"&kind=photo&date=2026-12-09", body, contentType); response.Code != http.StatusCreated {
		t.Fatalf("upload: %d %s", response.Code, response.Body)
	}
	for query, check := range map[string]func(media.Filter) bool{
		"date=2026-12-09":               func(f media.Filter) bool { return f.Date != nil && *f.Date == "2026-12-09" },
		"thoughtId=7":                   func(f media.Filter) bool { return f.ThoughtID != nil && *f.ThoughtID == 7 },
		"from=2026-01-01&to=2026-12-31": func(f media.Filter) bool { return f.From != nil && *f.To == "2026-12-31" },
		"":                              func(f media.Filter) bool { return f.Date == nil && f.ThoughtID == nil && f.From == nil },
	} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/media?"+query, nil))
		var list mediaList
		if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &list) != nil || len(list.Items) != 1 || list.Cap != media.MaxAccountBytes || !check(store.filter) {
			t.Fatalf("%q: status = %d, body = %s, filter = %+v", query, response.Code, response.Body, store.filter)
		}
	}
	for _, query := range []string{"date=2026-13-01", "thoughtId=x", "from=2026-02-01&to=2026-01-01", "from=2026-01-01", "date=2026-01-01&thoughtId=3"} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/media?"+query, nil))
		if response.Code != http.StatusBadRequest {
			t.Fatalf("%q: status = %d", query, response.Code)
		}
	}
	request := httptest.NewRequest(http.MethodDelete, "/api/media/"+mediaID, nil)
	request.Header.Set("X-Nowment-Contract", "1")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusNoContent || len(store.deleted) != 1 {
		t.Fatalf("delete: %d %s", response.Code, response.Body)
	}
	for _, name := range []string{mediaID, mediaID + ".thumb"} {
		if _, err := os.Stat(filepath.Join(dir, "42", name)); !os.IsNotExist(err) {
			t.Fatalf("%s kept after delete: %v", name, err)
		}
	}
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/media/"+mediaID, nil))
	if response.Code != http.StatusNotFound {
		t.Fatalf("get after delete: %d", response.Code)
	}
}

func TestMediaRoutesWithoutADirectoryAnswerUnavailable(t *testing.T) {
	store := &fakeMediaStore{items: map[string]media.Item{}}
	handler := New(Options{Store: store, Authenticate: authenticatedAs(42, "on")})
	body, contentType := mediaBody(t, map[string][]byte{"meta": []byte(sealedMeta()), "file": bytes.Repeat([]byte{1}, 64)}, "meta", "file")
	response := uploadMedia(handler, "id="+mediaID+"&kind=audio&date=2026-12-09", body, contentType)
	if response.Code != http.StatusServiceUnavailable || !strings.Contains(response.Body.String(), "media_unavailable") {
		t.Fatalf("status = %d, body = %s", response.Code, response.Body)
	}
}

func authenticatedAs(id int64, state string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			next.ServeHTTP(w, r.WithContext(auth.WithEncryption(auth.WithUserID(r.Context(), id), state)))
		})
	}
}
