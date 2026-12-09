package httpapi

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"daybook/api/internal/thoughts"
)

func TestDayPlaceRoute(t *testing.T) {
	store := &fakeJournalStore{}
	now := time.Date(2026, 9, 2, 10, 0, 0, 0, time.UTC)
	handler := journalTestHandler(store, now)
	place := seal(`{"lat":51.5007,"lon":-0.1246,"accuracy":30,"label":"Home"}`)

	saved := serve(handler, http.MethodPut, "/api/journal/2026-09-01/place", `{"place":"`+place+`"}`, "https://daybook.test")
	if saved.Code != 200 || saved.Body.String() != `{"place":"`+place+`"}`+"\n" || store.placeDate != "2026-09-01" || store.place == nil || *store.place != place || !store.now.Equal(now) || store.userID != 7 {
		t.Fatalf("set = %d %q date=%q place=%v", saved.Code, saved.Body.String(), store.placeDate, store.place)
	}
	cleared := serve(handler, http.MethodPut, "/api/journal/2026-09-01/place", `{"place":null}`, "https://daybook.test")
	if cleared.Code != 200 || cleared.Body.String() != `{"place":null}`+"\n" || store.place != nil {
		t.Fatalf("clear = %d %q place=%v", cleared.Code, cleared.Body.String(), store.place)
	}

	invalid := errorBody("invalid_place", "Send one encrypted place, or null to remove it.")
	for name, body := range map[string]string{
		"missing":   `{}`,
		"plain":     `{"place":"Home"}`,
		"number":    `{"place":5}`,
		"too long":  `{"place":"` + seal(strings.Repeat("x", 1025)) + `"}`,
		"extra key": `{"place":null,"label":"Home"}`,
	} {
		store.calls = 0
		response := serve(handler, http.MethodPut, "/api/journal/2026-09-01/place", body, "https://daybook.test")
		if response.Code != 400 || response.Body.String() != invalid || store.calls != 0 {
			t.Errorf("%s = %d %q calls=%d", name, response.Code, response.Body.String(), store.calls)
		}
	}
	if response := serve(handler, http.MethodPut, "/api/journal/2026-02-30/place", `{"place":null}`, "https://daybook.test"); response.Code != 400 || !strings.Contains(response.Body.String(), "invalid_date") {
		t.Fatalf("bad date = %d %q", response.Code, response.Body.String())
	}
	if response := serve(handler, http.MethodPut, "/api/journal/2026-09-01/place", `{"place":null}`, ""); response.Code != 403 {
		t.Fatalf("no origin = %d", response.Code)
	}
}

func TestThoughtPlaceRoute(t *testing.T) {
	store := &fakeThoughtStore{items: map[int64]thoughts.Thought{4: {ID: 4, TypeName: "Uncategorized", Content: seal("idea")}}}
	handler := thoughtTestHandler(store, time.Date(2026, 9, 2, 10, 0, 0, 0, time.UTC))
	place := seal(`{"lat":null,"lon":null,"accuracy":null,"label":"Library"}`)

	saved := serve(handler, http.MethodPut, "/api/thoughts/4/place", `{"place":"`+place+`"}`, "https://daybook.test")
	if saved.Code != 200 || saved.Body.String() != `{"place":"`+place+`"}`+"\n" || store.items[4].Place == nil || *store.items[4].Place != place {
		t.Fatalf("set = %d %q", saved.Code, saved.Body.String())
	}
	read := serve(handler, http.MethodGet, "/api/thoughts/4", "", "")
	if read.Code != 200 || !strings.Contains(read.Body.String(), `"place":"`+place+`"`) {
		t.Fatalf("read = %d %q", read.Code, read.Body.String())
	}
	if response := serve(handler, http.MethodPut, "/api/thoughts/4/place", `{"place":null}`, "https://daybook.test"); response.Code != 200 || store.items[4].Place != nil {
		t.Fatalf("clear = %d %q", response.Code, response.Body.String())
	}
	if response := serve(handler, http.MethodPut, "/api/thoughts/9/place", `{"place":null}`, "https://daybook.test"); response.Code != 404 {
		t.Fatalf("missing thought = %d %q", response.Code, response.Body.String())
	}
	if response := serve(handler, http.MethodPut, "/api/thoughts/4/place", `{"place":"Library"}`, "https://daybook.test"); response.Code != 400 || !strings.Contains(response.Body.String(), "invalid_place") {
		t.Fatalf("plain = %d %q", response.Code, response.Body.String())
	}
}
