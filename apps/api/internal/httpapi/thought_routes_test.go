package httpapi

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"testing"
	"time"

	"nowment/api/internal/thoughts"
)

type fakeThoughtStore struct {
	fakeJournalStore
	types  []thoughts.ThoughtType
	items  map[int64]thoughts.Thought
	err    error
	userID int64
	input  thoughts.Input
	typeID *int64
	now    time.Time
	calls  int
	from   time.Time
	to     time.Time
}

func (store *fakeThoughtStore) ListThoughtTypes(_ context.Context, userID int64) ([]thoughts.ThoughtType, error) {
	store.userID, store.calls = userID, store.calls+1
	return store.types, store.err
}

func (store *fakeThoughtStore) CreateThoughtType(_ context.Context, userID int64, name string) (thoughts.ThoughtType, error) {
	store.userID, store.calls = userID, store.calls+1
	if store.err != nil {
		return thoughts.ThoughtType{}, store.err
	}
	value := thoughts.ThoughtType{ID: int64(len(store.types) + 1), Name: name}
	store.types = append(store.types, value)
	return value, nil
}

func (store *fakeThoughtStore) RenameThoughtType(_ context.Context, userID, id int64, name string) (thoughts.ThoughtType, error) {
	store.userID, store.calls = userID, store.calls+1
	if store.err != nil {
		return thoughts.ThoughtType{}, store.err
	}
	return thoughts.ThoughtType{ID: id, Name: name}, nil
}

func (store *fakeThoughtStore) DeleteThoughtType(_ context.Context, userID, id int64) error {
	store.userID, store.calls = userID, store.calls+1
	return store.err
}

func (store *fakeThoughtStore) GetThought(_ context.Context, userID, id int64) (thoughts.Thought, error) {
	store.userID, store.calls = userID, store.calls+1
	if store.err != nil {
		return thoughts.Thought{}, store.err
	}
	value, ok := store.items[id]
	if !ok {
		return thoughts.Thought{}, thoughts.ErrThoughtMissing
	}
	return value, nil
}

func (store *fakeThoughtStore) CreateThought(_ context.Context, userID int64, input thoughts.Input, now time.Time) (thoughts.Thought, error) {
	store.userID, store.calls, store.now, store.input = userID, store.calls+1, now, input
	if store.err != nil {
		return thoughts.Thought{}, store.err
	}
	stamp := now.UTC().Format("2006-01-02T15:04:05.000Z")
	value := thoughts.Thought{ID: int64(len(store.items) + 1), TypeID: input.TypeID, TypeName: "Work", Title: input.Title, Content: input.Content, CreatedAt: stamp, UpdatedAt: stamp}
	store.items[value.ID] = value
	return value, nil
}

func (store *fakeThoughtStore) UpdateThought(_ context.Context, userID, id int64, input thoughts.Input, now time.Time) (thoughts.Thought, error) {
	store.userID, store.calls, store.now, store.input = userID, store.calls+1, now, input
	if store.err != nil {
		return thoughts.Thought{}, store.err
	}
	value, ok := store.items[id]
	if !ok {
		return thoughts.Thought{}, thoughts.ErrThoughtMissing
	}
	value.TypeID, value.Title, value.Content, value.UpdatedAt = input.TypeID, input.Title, input.Content, now.UTC().Format("2006-01-02T15:04:05.000Z")
	store.items[id] = value
	return value, nil
}

func (store *fakeThoughtStore) DeleteThought(_ context.Context, userID, id int64) error {
	store.userID, store.calls = userID, store.calls+1
	if store.err != nil {
		return store.err
	}
	if _, ok := store.items[id]; !ok {
		return thoughts.ErrThoughtMissing
	}
	delete(store.items, id)
	return nil
}

func (store *fakeThoughtStore) SetThoughtPlace(_ context.Context, userID, id int64, place *string) error {
	store.userID, store.calls = userID, store.calls+1
	if store.err != nil {
		return store.err
	}
	value, ok := store.items[id]
	if !ok {
		return thoughts.ErrThoughtMissing
	}
	value.Place = place
	store.items[id] = value
	return nil
}

func (store *fakeThoughtStore) ListThoughts(_ context.Context, userID int64, typeID *int64) ([]thoughts.Thought, error) {
	store.userID, store.calls, store.typeID = userID, store.calls+1, typeID
	if store.err != nil {
		return nil, store.err
	}
	values := make([]thoughts.Thought, 0, len(store.items))
	for _, value := range store.items {
		values = append(values, value)
	}
	return values, nil
}

func (store *fakeThoughtStore) ListThoughtsCreatedBetween(_ context.Context, userID int64, from, to time.Time) ([]thoughts.Thought, error) {
	store.userID, store.calls, store.from, store.to = userID, store.calls+1, from, to
	return []thoughts.Thought{}, store.err
}

func (store *fakeThoughtStore) ThoughtStamps(_ context.Context, userID int64) (map[int64]string, error) {
	store.userID, store.calls = userID, store.calls+1
	stamps := map[int64]string{}
	for id, value := range store.items {
		stamps[id] = thoughts.Stamp(value.UpdatedAt, value.Place)
	}
	return stamps, store.err
}

func (*fakeSettingsStore) ThoughtStamps(context.Context, int64) (map[int64]string, error) {
	return map[int64]string{}, nil
}

func (*fakeSettingsStore) SetThoughtPlace(context.Context, int64, int64, *string) error { return nil }

func (*fakeSettingsStore) ListThoughtTypes(context.Context, int64) ([]thoughts.ThoughtType, error) {
	return []thoughts.ThoughtType{}, nil
}
func (*fakeSettingsStore) CreateThoughtType(context.Context, int64, string) (thoughts.ThoughtType, error) {
	return thoughts.ThoughtType{}, nil
}
func (*fakeSettingsStore) RenameThoughtType(context.Context, int64, int64, string) (thoughts.ThoughtType, error) {
	return thoughts.ThoughtType{}, nil
}
func (*fakeSettingsStore) DeleteThoughtType(context.Context, int64, int64) error { return nil }
func (*fakeSettingsStore) GetThought(context.Context, int64, int64) (thoughts.Thought, error) {
	return thoughts.Thought{}, thoughts.ErrThoughtMissing
}
func (*fakeSettingsStore) CreateThought(context.Context, int64, thoughts.Input, time.Time) (thoughts.Thought, error) {
	return thoughts.Thought{}, nil
}
func (*fakeSettingsStore) UpdateThought(context.Context, int64, int64, thoughts.Input, time.Time) (thoughts.Thought, error) {
	return thoughts.Thought{}, nil
}
func (*fakeSettingsStore) DeleteThought(context.Context, int64, int64) error { return nil }
func (*fakeSettingsStore) ListThoughts(context.Context, int64, *int64) ([]thoughts.Thought, error) {
	return []thoughts.Thought{}, nil
}

func TestThoughtRoutesPreserveTheLegacyContract(t *testing.T) {
	now := time.Date(2026, 9, 2, 10, 11, 12, 345000000, time.UTC)
	store := &fakeThoughtStore{items: map[int64]thoughts.Thought{}}
	handler := thoughtTestHandler(store, now)

	work := seal("Work")
	createdType := serve(handler, http.MethodPost, "/api/thought-types", `{"name":"`+work+`"}`, "https://nowment.test")
	if createdType.Code != 201 || createdType.Body.String() != `{"id":1,"name":"`+work+`"}`+"\n" {
		t.Fatalf("create type = %d %q", createdType.Code, createdType.Body.String())
	}
	created := serve(handler, http.MethodPost, "/api/thoughts", `{"typeId":1,"title":"`+seal("Planning")+`",`+sealedDay("Case insensitive", 2)+`}`, "https://nowment.test")
	if created.Code != 201 || !strings.Contains(created.Body.String(), `"createdAt":"2026-09-02T10:11:12.345Z"`) || !strings.Contains(created.Body.String(), `"title":"`+seal("Planning")+`","content":"`+seal("Case insensitive")+`"`) {
		t.Fatalf("create thought = %d %q", created.Code, created.Body.String())
	}
	if store.userID != 7 || !store.now.Equal(now) || store.input.TypeID == nil || *store.input.TypeID != 1 || store.input.Title == nil || *store.input.Title != seal("Planning") ||
		store.input.Content != seal("Case insensitive") || store.input.Excerpt != seal("excerpt of Case insensitive") || store.input.Words != 2 {
		t.Fatalf("store received user=%d now=%s input=%+v", store.userID, store.now, store.input)
	}
	untitled := serve(handler, http.MethodPut, "/api/thoughts/1", `{"typeId":null,"title":null,`+sealedDay("Later", 1)+`}`, "https://nowment.test")
	if untitled.Code != 200 || !strings.Contains(untitled.Body.String(), `"typeId":null,"typeName":"Work","title":null,"content":"`+seal("Later")+`"`) || store.input.Title != nil || store.input.TypeID != nil || store.input.Words != 1 {
		t.Fatalf("update thought = %d %q input=%+v", untitled.Code, untitled.Body.String(), store.input)
	}
	listed := serve(handler, http.MethodGet, "/api/thoughts?typeId=1e0", "", "")
	if listed.Code != 200 || store.typeID == nil || *store.typeID != 1 {
		t.Fatalf("list = %d %q type=%v", listed.Code, listed.Body.String(), store.typeID)
	}
	if response := serve(handler, http.MethodGet, "/api/thoughts", "", ""); response.Code != 200 || store.typeID != nil {
		t.Fatalf("list all = %d %q type=%v", response.Code, response.Body.String(), store.typeID)
	}
	renamed := serve(handler, http.MethodPut, "/api/thought-types/1", `{"name":"`+seal("Career")+`"}`, "https://nowment.test")
	if renamed.Code != 200 || renamed.Body.String() != `{"id":1,"name":"`+seal("Career")+`"}`+"\n" {
		t.Fatalf("rename = %d %q", renamed.Code, renamed.Body.String())
	}
	if response := serve(handler, http.MethodDelete, "/api/thought-types/1", "", "https://nowment.test"); response.Code != 204 {
		t.Fatalf("delete type = %d", response.Code)
	}
	if response := serve(handler, http.MethodDelete, "/api/thoughts/1", "", "https://nowment.test"); response.Code != 204 {
		t.Fatalf("delete thought = %d", response.Code)
	}
	if response := serve(handler, http.MethodGet, "/api/thoughts/1", "", ""); response.Code != 404 {
		t.Fatalf("missing thought = %d", response.Code)
	}
}

func (*fakeSettingsStore) ListThoughtsCreatedBetween(context.Context, int64, time.Time, time.Time) ([]thoughts.Thought, error) {
	return []thoughts.Thought{}, nil
}

func TestThoughtStampsRouteListsOneStampForEachThought(t *testing.T) {
	store := &fakeThoughtStore{items: map[int64]thoughts.Thought{}}
	handler := thoughtTestHandler(store, time.Now())
	if response := serve(handler, http.MethodGet, "/api/thoughts/stamps", "", ""); response.Code != 200 || response.Body.String() != `{"stamps":{}}`+"\n" || store.userID != 7 {
		t.Fatalf("no thoughts = %d %q user=%d", response.Code, response.Body.String(), store.userID)
	}
	const updated = "2026-09-02T10:11:12.345Z"
	place := seal("place")
	store.items[3] = thoughts.Thought{ID: 3, UpdatedAt: updated}
	store.items[12] = thoughts.Thought{ID: 12, UpdatedAt: updated, Place: &place}
	want := `{"stamps":{"12":"` + thoughts.Stamp(updated, &place) + `","3":"` + thoughts.Stamp(updated, nil) + `"}}` + "\n"
	if response := serve(handler, http.MethodGet, "/api/thoughts/stamps", "", ""); response.Code != 200 || response.Body.String() != want || thoughts.Stamp(updated, &place) == thoughts.Stamp(updated, nil) {
		t.Fatalf("stamps = %d %q, want %q", response.Code, response.Body.String(), want)
	}
	store.err = errors.New("database details")
	if response := serve(handler, http.MethodGet, "/api/thoughts/stamps", "", ""); response.Code != 500 || strings.Contains(response.Body.String(), "database details") {
		t.Fatalf("failure = %d %q", response.Code, response.Body.String())
	}
}

func TestThoughtRangeRouteRejectsBadRanges(t *testing.T) {
	store := &fakeThoughtStore{items: map[int64]thoughts.Thought{}}
	handler := thoughtTestHandler(store, time.Now())
	const from, to = "2026-11-04T05:00:00.000Z", "2026-11-05T05:00:00.000Z"
	want := `{"error":{"code":"invalid_input","message":"Invalid date range."}}` + "\n"
	for _, path := range []string{
		"/api/thoughts?from=" + from,
		"/api/thoughts?from=" + to + "&to=" + from,
		"/api/thoughts?from=" + from + "&to=" + from,
		"/api/thoughts?from=2026-11-04&to=" + to,
		"/api/thoughts?from=" + from + "&to=" + to + "&typeId=1",
	} {
		if response := serve(handler, http.MethodGet, path, "", ""); response.Code != 400 || response.Body.String() != want {
			t.Fatalf("%s = %d %q", path, response.Code, response.Body.String())
		}
	}
	if store.calls != 0 {
		t.Fatalf("store called %d times for bad ranges", store.calls)
	}

	if response := serve(handler, http.MethodGet, "/api/thoughts?from="+from+"&to="+to, "", ""); response.Code != 200 || response.Body.String() != "[]\n" {
		t.Fatalf("valid range = %d %q", response.Code, response.Body.String())
	}
	if wantFrom, _ := time.Parse(time.RFC3339Nano, from); store.calls != 1 || store.userID != 7 || !store.from.Equal(wantFrom) || !store.to.Equal(wantFrom.Add(24*time.Hour)) {
		t.Fatalf("store got calls=%d user=%d from=%s to=%s", store.calls, store.userID, store.from, store.to)
	}
	if response := serve(handler, http.MethodGet, "/api/thoughts?typeId=1e0", "", ""); response.Code != 200 || store.calls != 2 || store.typeID == nil || *store.typeID != 1 {
		t.Fatalf("list by type = %d calls=%d type=%v", response.Code, store.calls, store.typeID)
	}
}

func TestThoughtRouteErrorsMatchNode(t *testing.T) {
	store := &fakeThoughtStore{items: map[int64]thoughts.Thought{}}
	handler := thoughtTestHandler(store, time.Now())
	tests := []struct {
		name, method, path, body, origin string
		status                           int
		code, message                    string
	}{
		{"blank type", http.MethodPost, "/api/thought-types", `{"name":" "}`, "https://nowment.test", 400, "invalid_input", "Invalid thought type."},
		{"plain type", http.MethodPost, "/api/thought-types", `{"name":"Work"}`, "https://nowment.test", 400, "invalid_input", "Invalid thought type."},
		{"padded type", http.MethodPost, "/api/thought-types", `{"name":" ` + seal("Work") + ` "}`, "https://nowment.test", 400, "invalid_input", "Invalid thought type."},
		{"long type", http.MethodPost, "/api/thought-types", `{"name":"` + seal(strings.Repeat("w", 201)) + `"}`, "https://nowment.test", 400, "invalid_input", "Invalid thought type."},
		{"plain rename", http.MethodPut, "/api/thought-types/1", `{"name":"Career"}`, "https://nowment.test", 400, "invalid_input", "Invalid thought type."},
		{"missing content", http.MethodPost, "/api/thoughts", `{"extra":true}`, "https://nowment.test", 400, "invalid_input", "Invalid thought."},
		{"plain content", http.MethodPost, "/api/thoughts", `{"content":"ok","excerpt":"` + seal("ok") + `","words":1}`, "https://nowment.test", 400, "invalid_input", "Invalid thought."},
		{"missing excerpt", http.MethodPost, "/api/thoughts", `{"content":"` + seal("ok") + `","words":1}`, "https://nowment.test", 400, "invalid_input", "Invalid thought."},
		{"missing words", http.MethodPost, "/api/thoughts", `{"content":"` + seal("ok") + `","excerpt":"` + seal("ok") + `"}`, "https://nowment.test", 400, "invalid_input", "Invalid thought."},
		{"negative words", http.MethodPost, "/api/thoughts", `{` + sealedDay("ok", -1) + `}`, "https://nowment.test", 400, "invalid_input", "Invalid thought."},
		{"bad title", http.MethodPost, "/api/thoughts", `{"title":7,` + sealedDay("ok", 1) + `}`, "https://nowment.test", 400, "invalid_input", "Invalid title."},
		{"plain title", http.MethodPost, "/api/thoughts", `{"title":"Planning",` + sealedDay("ok", 1) + `}`, "https://nowment.test", 400, "invalid_input", "Invalid title."},
		{"empty title", http.MethodPost, "/api/thoughts", `{"title":"",` + sealedDay("ok", 1) + `}`, "https://nowment.test", 400, "invalid_input", "Invalid title."},
		{"bad type", http.MethodPost, "/api/thoughts", `{"typeId":0,` + sealedDay("ok", 1) + `}`, "https://nowment.test", 400, "invalid_input", "Invalid thought type."},
		{"bad filter", http.MethodGet, "/api/thoughts?typeId=1.5", "", "", 400, "invalid_input", "Invalid thought type."},
		{"bad path", http.MethodGet, "/api/thoughts/not-an-id", "", "", 404, "NOT_FOUND", "Not found"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			response := serve(handler, test.method, test.path, test.body, test.origin)
			want := `{"error":{"code":"` + test.code + `","message":"` + test.message + `"}}` + "\n"
			if response.Code != test.status || response.Body.String() != want {
				t.Fatalf("response = %d %q, want %d %q", response.Code, response.Body.String(), test.status, want)
			}
		})
	}
	if store.calls != 0 {
		t.Fatalf("invalid requests reached the store %d times", store.calls)
	}

	work := seal("Work")
	for range 2 {
		if response := serve(handler, http.MethodPost, "/api/thought-types", `{"name":"`+work+`"}`, "https://nowment.test"); response.Code != 201 {
			t.Fatalf("a type with the same sealed name = %d %q", response.Code, response.Body.String())
		}
	}
	store.err = errors.New("database details")
	hidden := serve(handler, http.MethodGet, "/api/thought-types", "", "")
	if hidden.Code != 500 || strings.Contains(hidden.Body.String(), "database details") {
		t.Fatalf("hidden = %d %q", hidden.Code, hidden.Body.String())
	}

	store.err = nil
	calls := store.calls
	if response := serve(handler, http.MethodHead, "/api/thoughts", "", ""); response.Code != 404 || store.calls != calls {
		t.Fatalf("HEAD = %d calls=%d", response.Code, store.calls)
	}
}

func thoughtTestHandler(store *fakeThoughtStore, now time.Time) http.Handler {
	return New(Options{
		Store: store, Authenticate: testAuth, Today: func() string { return "2026-09-02" }, Now: func() time.Time { return now },
		Logger: slog.New(slog.NewTextHandler(&strings.Builder{}, nil)),
	})
}
