package thoughts

import (
	"encoding/json"
	"net/url"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestParseTypeNameTrimsAndValidates(t *testing.T) {
	name, err := ParseTypeName(map[string]json.RawMessage{"name": json.RawMessage("\"  Work  \"")})
	if err != nil || name != "Work" {
		t.Fatalf("ParseTypeName = %q, %v", name, err)
	}
	for _, raw := range []string{`null`, `7`, `"   "`, `"` + strings.Repeat("x", 51) + `"`, `"Wo\u0000rk"`} {
		if _, err := ParseTypeName(map[string]json.RawMessage{"name": json.RawMessage(raw)}); err == nil {
			t.Fatalf("ParseTypeName(%s) succeeded", raw)
		}
	}
}

func TestParseThoughtMatchesNodeDefaultsAndValidation(t *testing.T) {
	input, err := ParseThought(map[string]json.RawMessage{
		"typeId": json.RawMessage(`7`), "title": json.RawMessage(` null `), "content": json.RawMessage(`"Body"`),
	})
	if err != nil || input.TypeID == nil || *input.TypeID != 7 || input.Title != nil || input.Content != "Body" {
		t.Fatalf("ParseThought = %#v, %v", input, err)
	}

	minimal, err := ParseThought(map[string]json.RawMessage{"content": json.RawMessage(`""`)})
	if err != nil || !reflect.DeepEqual(minimal, Input{Content: ""}) {
		t.Fatalf("minimal ParseThought = %#v, %v", minimal, err)
	}

	for _, object := range []map[string]json.RawMessage{
		{},
		{"content": json.RawMessage(`null`)},
		{"content": json.RawMessage(` null `)},
		{"content": json.RawMessage(`"ok"`), "title": json.RawMessage(`7`)},
		{"content": json.RawMessage(`"ok"`), "title": json.RawMessage(`"` + strings.Repeat("x", 201) + `"`)},
		{"content": json.RawMessage(`"ok"`), "typeId": json.RawMessage(`0`)},
		{"content": json.RawMessage(`"ok"`), "typeId": json.RawMessage(`1.5`)},
		{"content": json.RawMessage(`"ok"`), "typeId": json.RawMessage(`9007199254740992`)},
	} {
		if _, err := ParseThought(object); err == nil {
			t.Fatalf("ParseThought(%v) succeeded", object)
		}
	}
	if _, err := ParseThought(map[string]json.RawMessage{"content": json.RawMessage(`"a\u0000b"`)}); err != ErrInvalidThought {
		t.Fatalf("NUL content error = %v", err)
	}
	if _, err := ParseThought(map[string]json.RawMessage{"content": json.RawMessage(`"ok"`), "title": json.RawMessage(`"a\u0000b"`)}); err != ErrInvalidTitle {
		t.Fatalf("NUL title error = %v", err)
	}
}

func TestSearchQueryRejectsNUL(t *testing.T) {
	if query, err := SearchQuery(" Any text "); err != nil || query != " Any text " {
		t.Fatalf("SearchQuery = %q, %v", query, err)
	}
	if _, err := SearchQuery("a\x00b"); err != ErrInvalidSearch {
		t.Fatalf("SearchQuery(NUL) error = %v", err)
	}
}

func TestIDsPatternsAndASCIIKeys(t *testing.T) {
	if id, err := PositiveID("42"); err != nil || id != 42 {
		t.Fatalf("PositiveID = %d, %v", id, err)
	}
	for _, value := range []string{"", "0", "+1", "-1", "1.5", "9007199254740992"} {
		if _, err := PositiveID(value); err == nil {
			t.Fatalf("PositiveID(%q) succeeded", value)
		}
	}
	if id, err := NumericID("1e0"); err != nil || id != 1 {
		t.Fatalf("NumericID = %d, %v", id, err)
	}
	for _, value := range []string{"", "0", "1.5", "Infinity"} {
		if _, err := NumericID(value); err == nil {
			t.Fatalf("NumericID(%q) succeeded", value)
		}
	}
	if got := LikePattern(`%_\`); got != `%\%\_\\%` {
		t.Fatalf("LikePattern = %q", got)
	}
	if got := ASCIIKey("Work À"); got != "work À" {
		t.Fatalf("ASCIIKey = %q", got)
	}
}

func TestParseCreatedRange(t *testing.T) {
	if r, err := ParseCreatedRange(url.Values{}); r != nil || err != nil {
		t.Fatalf("empty = %v, %v", r, err)
	}
	r, err := ParseCreatedRange(url.Values{"from": {"2026-11-04T05:00:00Z"}, "to": {"2026-11-05T05:00:00.5Z"}})
	wantFrom := time.Date(2026, 11, 4, 5, 0, 0, 0, time.UTC)
	if err != nil || r == nil || !r.From.Equal(wantFrom) || !r.To.Equal(wantFrom.Add(24*time.Hour+500*time.Millisecond)) {
		t.Fatalf("valid = %v, %v", r, err)
	}
	cases := map[string]url.Values{
		"only from":        {"from": {"2026-11-04T05:00:00Z"}},
		"only to":          {"to": {"2026-11-04T05:00:00Z"}},
		"equal":            {"from": {"2026-11-04T05:00:00Z"}, "to": {"2026-11-04T05:00:00Z"}},
		"reversed":         {"from": {"2026-11-05T05:00:00Z"}, "to": {"2026-11-04T05:00:00Z"}},
		"date only":        {"from": {"2026-11-04"}, "to": {"2026-11-05T05:00:00Z"}},
		"with q":           {"from": {"2026-11-04T05:00:00Z"}, "to": {"2026-11-05T05:00:00Z"}, "q": {"x"}},
		"with typeId":      {"from": {"2026-11-04T05:00:00Z"}, "to": {"2026-11-05T05:00:00Z"}, "typeId": {"1"}},
		"only from with q": {"from": {"2026-11-04T05:00:00Z"}, "q": {"x"}},
	}
	for name, q := range cases {
		if r, err := ParseCreatedRange(q); r != nil || err != ErrInvalidRange {
			t.Fatalf("%s = %v, %v", name, r, err)
		}
	}
}
