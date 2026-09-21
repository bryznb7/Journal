package settings

import (
	"encoding/json"
	"testing"
)

func TestParseUpdate(t *testing.T) {
	tests := []struct {
		name, body, error string
		setBirthDate      bool
		birthDate         *string
	}{
		{name: "omitted birth date", body: `{"appearanceMode":"system","accentColor":"green"}`},
		{name: "null birth date", body: `{"appearanceMode":"dark","accentColor":"blue","birthDate":null}`, setBirthDate: true},
		{name: "leap day", body: `{"appearanceMode":"light","accentColor":"gold","birthDate":"2000-02-29"}`, setBirthDate: true, birthDate: stringPointer("2000-02-29")},
		{name: "plum", body: `{"appearanceMode":"system","accentColor":"plum"}`},
		{name: "terracotta", body: `{"appearanceMode":"system","accentColor":"terracotta"}`},
		{name: "invalid appearance", body: `{"appearanceMode":"night","accentColor":"green"}`, error: "Invalid appearance mode."},
		{name: "invalid accent", body: `{"appearanceMode":"system","accentColor":"red"}`, error: "Invalid accent color."},
		{name: "invalid date", body: `{"appearanceMode":"system","accentColor":"green","birthDate":"2026-02-30"}`, error: "Invalid birth date."},
		{name: "future date", body: `{"appearanceMode":"system","accentColor":"green","birthDate":"2026-09-21"}`, error: "Birth date cannot be in the future."},
		{name: "extra key", body: `{"appearanceMode":"system","accentColor":"green","extra":true}`, error: "Invalid settings."},
		{name: "missing key", body: `{"appearanceMode":"system"}`, error: "Invalid settings."},
		{name: "wrong appearance type", body: `{"appearanceMode":true,"accentColor":"green"}`, error: "Invalid appearance mode."},
		{name: "null appearance", body: `{"appearanceMode":null,"accentColor":"green"}`, error: "Invalid appearance mode."},
		{name: "wrong accent type", body: `{"appearanceMode":"system","accentColor":true}`, error: "Invalid accent color."},
		{name: "noncanonical date", body: `{"appearanceMode":"system","accentColor":"green","birthDate":"2000-2-29"}`, error: "Invalid birth date."},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			var object map[string]json.RawMessage
			if err := json.Unmarshal([]byte(test.body), &object); err != nil {
				t.Fatal(err)
			}
			update, err := ParseUpdate(object, "2026-09-20")
			if test.error != "" {
				if err == nil || err.Error() != test.error {
					t.Fatalf("error = %v, want %q", err, test.error)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if update.SetBirthDate != test.setBirthDate {
				t.Fatalf("SetBirthDate = %v, want %v", update.SetBirthDate, test.setBirthDate)
			}
			if !equalStrings(update.BirthDate, test.birthDate) {
				t.Fatalf("BirthDate = %#v, want %#v", update.BirthDate, test.birthDate)
			}
		})
	}
}

func stringPointer(value string) *string { return &value }

func equalStrings(left, right *string) bool {
	return left == nil && right == nil || left != nil && right != nil && *left == *right
}
