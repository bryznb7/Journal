package thoughts

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

func TestParseTypeNameTrimsAndValidates(t *testing.T) {
	name, err := ParseTypeName(map[string]json.RawMessage{"name": json.RawMessage("\"  Work  \"")})
	if err != nil || name != "Work" {
		t.Fatalf("ParseTypeName = %q, %v", name, err)
	}
	for _, raw := range []string{`null`, `7`, `"   "`, `"` + strings.Repeat("x", 51) + `"`} {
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
