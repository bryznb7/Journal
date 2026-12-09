package thoughts

import (
	"encoding/base64"
	"encoding/json"
	"net/url"
	"reflect"
	"strings"
	"testing"
	"time"
)

func sealed(text string) string {
	return "e1." + base64.RawURLEncoding.EncodeToString(append(make([]byte, 28), text...))
}

func raw(value string) json.RawMessage {
	encoded, _ := json.Marshal(value)
	return encoded
}

func TestParseTypeNameNeedsAnEnvelope(t *testing.T) {
	name, err := ParseTypeName(map[string]json.RawMessage{"name": raw(sealed("Work"))})
	if err != nil || name != sealed("Work") {
		t.Fatalf("ParseTypeName = %q, %v", name, err)
	}
	for _, value := range []json.RawMessage{json.RawMessage(`null`), json.RawMessage(`7`), raw("Work"), raw(sealed(strings.Repeat("x", 4*50+1)))} {
		if _, err := ParseTypeName(map[string]json.RawMessage{"name": value}); err == nil {
			t.Fatalf("ParseTypeName(%s) succeeded", value)
		}
	}
}

func TestParseThoughtNeedsEnvelopesAndWords(t *testing.T) {
	body := func(pairs ...any) map[string]json.RawMessage {
		object := map[string]json.RawMessage{"content": raw(sealed("Body")), "excerpt": raw(sealed("Body")), "words": json.RawMessage(`1`)}
		for i := 0; i < len(pairs); i += 2 {
			if pairs[i+1] == nil {
				delete(object, pairs[i].(string))
				continue
			}
			object[pairs[i].(string)] = pairs[i+1].(json.RawMessage)
		}
		return object
	}
	input, err := ParseThought(body("typeId", json.RawMessage(`7`), "title", json.RawMessage(` null `)))
	if err != nil || input.TypeID == nil || *input.TypeID != 7 || input.Title != nil || input.Content != sealed("Body") || input.Excerpt != sealed("Body") || input.Words != 1 {
		t.Fatalf("ParseThought = %#v, %v", input, err)
	}
	titled, err := ParseThought(body("title", raw(sealed("Title"))))
	if err != nil || titled.Title == nil || *titled.Title != sealed("Title") {
		t.Fatalf("titled ParseThought = %#v, %v", titled, err)
	}
	minimal, err := ParseThought(body("words", json.RawMessage(`0`)))
	if err != nil || !reflect.DeepEqual(minimal, Input{Content: sealed("Body"), Excerpt: sealed("Body")}) {
		t.Fatalf("minimal ParseThought = %#v, %v", minimal, err)
	}
	for name, object := range map[string]map[string]json.RawMessage{
		"no content":       body("content", nil),
		"null content":     body("content", json.RawMessage(` null `)),
		"plain content":    body("content", raw("Body")),
		"no excerpt":       body("excerpt", nil),
		"plain excerpt":    body("excerpt", raw("Body")),
		"no words":         body("words", nil),
		"negative words":   body("words", json.RawMessage(`-1`)),
		"fractional words": body("words", json.RawMessage(`1.5`)),
		"zero type":        body("typeId", json.RawMessage(`0`)),
		"fractional type":  body("typeId", json.RawMessage(`1.5`)),
		"unsafe type":      body("typeId", json.RawMessage(`9007199254740992`)),
	} {
		if _, err := ParseThought(object); err != ErrInvalidThought && err != ErrInvalidThoughtType {
			t.Fatalf("%s: error = %v", name, err)
		}
	}
	for name, title := range map[string]json.RawMessage{"number": json.RawMessage(`7`), "plain": raw("Title"), "too long": raw(sealed(strings.Repeat("x", 4*200+1)))} {
		if _, err := ParseThought(body("title", title)); err != ErrInvalidTitle {
			t.Fatalf("%s title error = %v", name, err)
		}
	}
}

func TestIDs(t *testing.T) {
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
		"only from":   {"from": {"2026-11-04T05:00:00Z"}},
		"only to":     {"to": {"2026-11-04T05:00:00Z"}},
		"equal":       {"from": {"2026-11-04T05:00:00Z"}, "to": {"2026-11-04T05:00:00Z"}},
		"reversed":    {"from": {"2026-11-05T05:00:00Z"}, "to": {"2026-11-04T05:00:00Z"}},
		"date only":   {"from": {"2026-11-04"}, "to": {"2026-11-05T05:00:00Z"}},
		"with typeId": {"from": {"2026-11-04T05:00:00Z"}, "to": {"2026-11-05T05:00:00Z"}, "typeId": {"1"}},
	}
	for name, q := range cases {
		if r, err := ParseCreatedRange(q); r != nil || err != ErrInvalidRange {
			t.Fatalf("%s = %v, %v", name, r, err)
		}
	}
}
