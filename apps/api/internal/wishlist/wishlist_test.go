package wishlist

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"
)

func seal(text string) string {
	return "e1." + base64.RawURLEncoding.EncodeToString(append(make([]byte, 28), text...))
}

func quoted(value string) json.RawMessage { return json.RawMessage(`"` + value + `"`) }

func validObject() map[string]json.RawMessage {
	return map[string]json.RawMessage{
		"title": quoted(seal("Ship")), "notes": quoted(seal("notes")), "category": quoted(seal("Work")),
		"progress": json.RawMessage(`35`), "startsOn": json.RawMessage(`"2026-09-01"`), "endsOn": json.RawMessage(`"2026-09-30"`),
	}
}

func TestParseInputKeepsSealedValuesAndDefaults(t *testing.T) {
	title, category := seal("  Trip  "), seal(" Travel ")
	input, err := ParseInput(map[string]json.RawMessage{
		"title": quoted(title), "category": quoted(category), "startsOn": json.RawMessage(`"2026-09-03"`), "endsOn": json.RawMessage(`"2026-09-05"`),
	})
	want := Input{Title: title, Notes: "", Category: category, Progress: 0, StartsOn: "2026-09-03", EndsOn: "2026-09-05"}
	if err != nil || !reflect.DeepEqual(input, want) {
		t.Fatalf("ParseInput = %#v, %v; want %#v", input, err, want)
	}

	full, err := ParseInput(validObject())
	if err != nil || full.Notes != seal("notes") || full.Progress != 35 || full.Title != seal("Ship") || full.Category != seal("Work") {
		t.Fatalf("ParseInput = %#v, %v", full, err)
	}

	withEmptyNotes := validObject()
	withEmptyNotes["notes"] = json.RawMessage(`""`)
	if input, err := ParseInput(withEmptyNotes); err != nil || input.Notes != "" {
		t.Fatalf("empty notes = %#v, %v", input, err)
	}
	withNullNotes := validObject()
	withNullNotes["notes"] = json.RawMessage(`null`)
	if input, err := ParseInput(withNullNotes); err != nil || input.Notes != "" {
		t.Fatalf("null notes = %#v, %v", input, err)
	}
}

func TestParseInputValidatesFieldsAndStatuses(t *testing.T) {
	valid := validObject()
	tests := []struct {
		name, key string
		raw       json.RawMessage
		want      error
	}{
		{"missing title", "title", nil, ErrInvalidItem},
		{"null title", "title", json.RawMessage(`null`), ErrInvalidItem},
		{"numeric title", "title", json.RawMessage(`7`), ErrInvalidItem},
		{"plain title", "title", json.RawMessage(`"Ship"`), ErrInvalidTitle},
		{"long title", "title", quoted(seal(strings.Repeat("x", 801))), ErrInvalidTitle},
		{"notes", "notes", json.RawMessage(`7`), ErrInvalidItem},
		{"plain notes", "notes", json.RawMessage(`"notes"`), ErrInvalidItem},
		{"long notes", "notes", quoted(seal(strings.Repeat("x", 2*1024*1024))), ErrInvalidItem},
		{"missing category", "category", nil, ErrInvalidCategory},
		{"plain category", "category", json.RawMessage(`"Work"`), ErrInvalidCategory},
		{"long category", "category", quoted(seal(strings.Repeat("x", 201))), ErrInvalidCategory},
		{"progress", "progress", json.RawMessage(`101`), ErrInvalidProgress},
		{"negative progress", "progress", json.RawMessage(`-1`), ErrInvalidProgress},
		{"fractional progress", "progress", json.RawMessage(`1.5`), ErrInvalidProgress},
		{"missing start", "startsOn", nil, ErrInvalidDate},
		{"start", "startsOn", json.RawMessage(`"2026-02-30"`), ErrInvalidDate},
		{"missing end", "endsOn", nil, ErrInvalidEndDate},
		{"end", "endsOn", json.RawMessage(`"2026-02-30"`), ErrInvalidEndDate},
		{"completion", "completedAt", json.RawMessage(`"2026-09-02T12:00:00Z"`), ErrInvalidCompletionDate},
		{"drop", "droppedAt", json.RawMessage(`"tomorrow"`), ErrInvalidDropDate},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			object := clone(valid)
			if test.raw == nil {
				delete(object, test.key)
			} else {
				object[test.key] = test.raw
			}
			_, err := ParseInput(object)
			if !errors.Is(err, test.want) {
				t.Fatalf("error = %v, want %v", err, test.want)
			}
		})
	}

	reversed := clone(valid)
	reversed["endsOn"] = json.RawMessage(`"2026-08-31"`)
	if _, err := ParseInput(reversed); !errors.Is(err, ErrInvalidDateRange) {
		t.Fatalf("reversed error = %v", err)
	}
	both := clone(valid)
	both["completedAt"] = json.RawMessage(`"2026-09-02T12:00:00.000Z"`)
	both["droppedAt"] = json.RawMessage(`"2026-09-02T12:00:00.000Z"`)
	if _, err := ParseInput(both); !errors.Is(err, ErrInvalidStatus) {
		t.Fatalf("status error = %v", err)
	}
}

func TestStateUsesTerminalThenDatePriority(t *testing.T) {
	tests := []struct {
		input Input
		want  string
	}{
		{Input{StartsOn: "2026-09-03", EndsOn: "2026-09-05"}, "upcoming"},
		{Input{StartsOn: "2026-09-02", EndsOn: "2026-09-05"}, "active"},
		{Input{StartsOn: "2026-08-30", EndsOn: "2026-09-01"}, "overdue"},
		{Input{StartsOn: "2026-09-03", EndsOn: "2026-09-05", CompletedAt: pointer("2026-09-01T10:00:00.000Z")}, "complete"},
		{Input{StartsOn: "2026-09-03", EndsOn: "2026-09-05", DroppedAt: pointer("2026-09-01T10:00:00.000Z")}, "dropped"},
	}
	for _, test := range tests {
		if got := State(test.input, "2026-09-02"); got != test.want {
			t.Fatalf("State(%#v) = %q, want %q", test.input, got, test.want)
		}
	}
}

func clone(source map[string]json.RawMessage) map[string]json.RawMessage {
	copy := make(map[string]json.RawMessage, len(source))
	for key, value := range source {
		copy[key] = value
	}
	return copy
}

func pointer(value string) *string { return &value }
