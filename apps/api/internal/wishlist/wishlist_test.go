package wishlist

import (
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"
)

func TestParseInputAppliesDefaultsAndTrims(t *testing.T) {
	input, err := ParseInput(map[string]json.RawMessage{
		"title": json.RawMessage(`"  Trip  "`), "startsOn": json.RawMessage(`"2026-09-03"`), "endsOn": json.RawMessage(`"2026-09-05"`),
	})
	want := Input{Title: "Trip", Notes: "", Category: "Uncategorized", Progress: 0, StartsOn: "2026-09-03", EndsOn: "2026-09-05"}
	if err != nil || !reflect.DeepEqual(input, want) {
		t.Fatalf("ParseInput = %#v, %v; want %#v", input, err, want)
	}
}

func TestParseInputValidatesFieldsAndStatuses(t *testing.T) {
	valid := map[string]json.RawMessage{
		"title": json.RawMessage(`"Ship"`), "notes": json.RawMessage(`"notes"`), "category": json.RawMessage(`"Work"`),
		"progress": json.RawMessage(`35`), "startsOn": json.RawMessage(`"2026-09-01"`), "endsOn": json.RawMessage(`"2026-09-30"`),
	}
	tests := []struct {
		name, key string
		raw       json.RawMessage
		want      error
	}{
		{"title", "title", json.RawMessage(`"` + strings.Repeat("x", 201) + `"`), ErrInvalidTitle},
		{"NUL title", "title", json.RawMessage(`"a\u0000b"`), ErrInvalidTitle},
		{"notes", "notes", json.RawMessage(`7`), ErrInvalidItem},
		{"NUL notes", "notes", json.RawMessage(`"a\u0000b"`), ErrInvalidItem},
		{"category", "category", json.RawMessage(`" "`), ErrInvalidCategory},
		{"NUL category", "category", json.RawMessage(`"a\u0000b"`), ErrInvalidCategory},
		{"progress", "progress", json.RawMessage(`101`), ErrInvalidProgress},
		{"fractional progress", "progress", json.RawMessage(`1.5`), ErrInvalidProgress},
		{"start", "startsOn", json.RawMessage(`"2026-02-30"`), ErrInvalidDate},
		{"end", "endsOn", json.RawMessage(`"2026-02-30"`), ErrInvalidEndDate},
		{"completion", "completedAt", json.RawMessage(`"2026-09-02T12:00:00Z"`), ErrInvalidCompletionDate},
		{"drop", "droppedAt", json.RawMessage(`"tomorrow"`), ErrInvalidDropDate},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			object := clone(valid)
			object[test.key] = test.raw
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
