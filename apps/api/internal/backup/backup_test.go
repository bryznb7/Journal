package backup

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"daybook/api/internal/postgres"
)

const validBackup = `{
  "schemaVersion":4,
  "exportedAt":"2026-09-02T12:00:00.000Z",
  "settings":{"appearanceMode":"system","accentColor":"green","birthDate":"2000-01-02"},
  "dailyEntries":[{"date":"2026-09-02","content":"Day","createdAt":"2026-09-02T09:00:00.000Z","updatedAt":"2026-09-02T09:00:00.000Z"}],
  "thoughtTypes":[{"id":1,"name":"Work"}],
  "thoughts":[{"id":1,"typeId":1,"title":"Plan","content":"Write","createdAt":"2026-09-02T09:00:00.000Z","updatedAt":"2026-09-02T09:00:00.000Z"}],
  "wishlistItems":[{"id":1,"title":"Ship","notes":"","timeframe":"custom","category":"Work","progress":10,"startsOn":"2026-09-02","endsOn":"2026-09-03","completedAt":null,"droppedAt":null,"createdAt":"2026-09-02T09:00:00.000Z","updatedAt":"2026-09-02T09:00:00.000Z"}]
}`

const validMoods = `"moods":[{"date":"2026-09-02","mood":4,"updatedAt":"2026-09-02T09:00:00.000Z"}]`

var validBackupV5 = strings.Replace(strings.Replace(validBackup, `"schemaVersion":4`, `"schemaVersion":5`, 1), `"wishlistItems":[`, validMoods+`,"wishlistItems":[`, 1)

func TestParseAcceptsCurrentAndLegacyBackups(t *testing.T) {
	current, err := Parse(object(t, validBackupV5), "2026-09-22")
	if err != nil {
		t.Fatal(err)
	}
	if current.SchemaVersion != 5 || len(current.Moods) != 1 || current.Moods[0] != (postgres.BackupMood{Date: "2026-09-02", Mood: 4, UpdatedAt: "2026-09-02T09:00:00.000Z"}) {
		t.Fatalf("current = %#v", current)
	}

	document, err := Parse(object(t, validBackup), "2026-09-22")
	if err != nil {
		t.Fatal(err)
	}
	if document.SchemaVersion != 4 || document.Settings.BirthDate == nil || len(document.Thoughts) != 1 || document.Thoughts[0].TypeID == nil || document.Moods == nil || len(document.Moods) != 0 {
		t.Fatalf("document = %#v", document)
	}

	v1 := `{
      "schemaVersion":1,"exportedAt":"2026-09-02T12:00:00.000Z",
      "dailyEntries":[],"thoughtTypes":[],"thoughts":[],
      "wishlistItems":[{"id":1,"title":"Ship","notes":"","timeframe":"day","startsOn":"2026-09-02","endsOn":"2026-09-02","completedAt":"2026-09-02T09:00:00.000Z","createdAt":"2026-09-02T09:00:00.000Z","updatedAt":"2026-09-02T09:00:00.000Z"}]
    }`
	legacy, err := Parse(object(t, v1), "2026-09-22")
	if err != nil {
		t.Fatal(err)
	}
	item := legacy.WishlistItems[0]
	if legacy.Settings.AppearanceMode != "system" || legacy.Settings.AccentColor != "green" || item.Timeframe != "custom" || item.Category != "Uncategorized" || item.Progress != 100 || item.DroppedAt != nil || legacy.Moods == nil || len(legacy.Moods) != 0 {
		t.Fatalf("legacy = %#v", legacy)
	}

	for _, version := range []int{2, 3} {
		value := strings.Replace(validBackup, `"schemaVersion":4`, `"schemaVersion":`+string(rune('0'+version)), 1)
		if version == 2 {
			value = strings.Replace(value, `,"birthDate":"2000-01-02"`, "", 1)
		}
		parsed, err := Parse(object(t, value), "2026-09-22")
		if err != nil {
			t.Fatalf("version %d: %v", version, err)
		}
		if parsed.Moods == nil || len(parsed.Moods) != 0 {
			t.Fatalf("version %d moods = %#v", version, parsed.Moods)
		}
	}
}

func TestParseMoodErrors(t *testing.T) {
	mood := func(item string) string {
		return strings.Replace(validBackupV5, validMoods, `"moods":[`+item+`]`, 1)
	}
	tests := []struct {
		name, value, message string
	}{
		{"v4 with moods", strings.Replace(validBackup, `"wishlistItems":[`, `"moods":[],"wishlistItems":[`, 1), "Unsupported backup schema."},
		{"v5 without moods", strings.Replace(validBackupV5, validMoods+`,`, "", 1), "Unsupported backup schema."},
		{"v6", strings.Replace(validBackupV5, `"schemaVersion":5`, `"schemaVersion":6`, 1), "Unsupported backup schema."},
		{"extra key", mood(`{"date":"2026-09-02","mood":4,"updatedAt":"2026-09-02T09:00:00.000Z","note":"x"}`), "Backup contains an invalid mood."},
		{"mood 0", mood(`{"date":"2026-09-02","mood":0,"updatedAt":"2026-09-02T09:00:00.000Z"}`), "Backup contains an invalid mood."},
		{"mood 6", mood(`{"date":"2026-09-02","mood":6,"updatedAt":"2026-09-02T09:00:00.000Z"}`), "Backup contains an invalid mood."},
		{"fractional mood", mood(`{"date":"2026-09-02","mood":3.5,"updatedAt":"2026-09-02T09:00:00.000Z"}`), "Backup contains an invalid mood."},
		{"string mood", mood(`{"date":"2026-09-02","mood":"4","updatedAt":"2026-09-02T09:00:00.000Z"}`), "Backup contains an invalid mood."},
		{"bad date", mood(`{"date":"2026-02-30","mood":4,"updatedAt":"2026-09-02T09:00:00.000Z"}`), "Backup contains an invalid mood."},
		{"timestamp without millis", mood(`{"date":"2026-09-02","mood":4,"updatedAt":"2026-09-02T09:00:00Z"}`), "Backup contains an invalid mood."},
		{"duplicate date", mood(`{"date":"2026-09-02","mood":4,"updatedAt":"2026-09-02T09:00:00.000Z"},{"date":"2026-09-02","mood":2,"updatedAt":"2026-09-02T10:00:00.000Z"}`), "Backup contains duplicate moods."},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			_, err := Parse(object(t, test.value), "2026-09-22")
			if !errors.Is(err, ErrInvalidBackup) || err.Error() != test.message {
				t.Fatalf("error = %v, want %q", err, test.message)
			}
		})
	}
}

func TestParseRejectsMalformedBackupsBeforeStorage(t *testing.T) {
	tests := map[string]string{
		"unsupported":       strings.Replace(validBackup, `"schemaVersion":4`, `"schemaVersion":6`, 1),
		"extra top key":     strings.Replace(validBackup, `"schemaVersion":4`, `"schemaVersion":4,"extra":true`, 1),
		"wrong arrays":      strings.Replace(validBackup, `"dailyEntries":[`, `"dailyEntries":null,"ignored":[`, 1),
		"bad exported time": strings.Replace(validBackup, `2026-09-02T12:00:00.000Z`, `2026-09-02T12:00:00Z`, 1),
		"bad date":          strings.Replace(validBackup, `"date":"2026-09-02"`, `"date":"2026-02-30"`, 1),
		"duplicate day":     strings.Replace(validBackup, `"dailyEntries":[{`, `"dailyEntries":[{"date":"2026-09-02","content":"duplicate","createdAt":"2026-09-02T09:00:00.000Z","updatedAt":"2026-09-02T09:00:00.000Z"},{`, 1),
		"type whitespace":   strings.Replace(validBackup, `"name":"Work"`, `"name":" Work"`, 1),
		"type too long":     strings.Replace(validBackup, `"name":"Work"`, `"name":"`+strings.Repeat("x", 51)+`"`, 1),
		"missing type":      strings.Replace(validBackup, `"typeId":1`, `"typeId":2`, 1),
		"long title":        strings.Replace(validBackup, `"title":"Plan"`, `"title":"`+strings.Repeat("x", 201)+`"`, 1),
		"bad thought time":  strings.Replace(validBackup, `"updatedAt":"2026-09-02T09:00:00.000Z"}],`, `"updatedAt":"not-a-date"}],`, 1),
		"bad settings":      strings.Replace(validBackup, `"appearanceMode":"system"`, `"appearanceMode":"night"`, 1),
		"future birth date": strings.Replace(validBackup, `"birthDate":"2000-01-02"`, `"birthDate":"2027-01-01"`, 1),
		"bad range":         strings.Replace(validBackup, `"startsOn":"2026-09-02","endsOn":"2026-09-03"`, `"startsOn":"2026-09-04","endsOn":"2026-09-03"`, 1),
		"bad timeframe":     strings.Replace(validBackup, `"timeframe":"custom"`, `"timeframe":"day"`, 1),
		"terminal conflict": strings.Replace(validBackup, `"completedAt":null,"droppedAt":null`, `"completedAt":"2026-09-02T09:00:00.000Z","droppedAt":"2026-09-02T09:00:00.000Z"`, 1),
	}
	for name, value := range tests {
		t.Run(name, func(t *testing.T) {
			if _, err := Parse(object(t, value), "2026-09-22"); !errors.Is(err, ErrInvalidBackup) {
				t.Fatalf("error = %v", err)
			}
		})
	}
}

func TestParseUsesSQLiteASCIIOnlyTypeUniqueness(t *testing.T) {
	duplicate := strings.Replace(validBackup, `"thoughtTypes":[{"id":1,"name":"Work"}]`, `"thoughtTypes":[{"id":1,"name":"Work"},{"id":2,"name":"work"}]`, 1)
	if _, err := Parse(object(t, duplicate), "2026-09-22"); !errors.Is(err, ErrInvalidBackup) {
		t.Fatalf("ASCII duplicate error = %v", err)
	}
	distinct := strings.Replace(validBackup, `"thoughtTypes":[{"id":1,"name":"Work"}]`, `"thoughtTypes":[{"id":1,"name":"Work"},{"id":2,"name":"É"},{"id":3,"name":"é"}]`, 1)
	if _, err := Parse(object(t, distinct), "2026-09-22"); err != nil {
		t.Fatalf("non-ASCII names rejected: %v", err)
	}
}

func TestParsePreservesBackupErrorMessages(t *testing.T) {
	tests := []struct {
		name, value, message string
	}{
		{"identifier", strings.Replace(validBackup, `"wishlistItems":[{"id":1`, `"wishlistItems":[{"id":0`, 1), "Backup contains an invalid identifier."},
		{"text", strings.Replace(validBackup, `"category":"Work"`, `"category":"`+strings.Repeat("x", 51)+`"`, 1), "Backup contains invalid text."},
		{"date", strings.Replace(validBackup, `"endsOn":"2026-09-03"`, `"endsOn":"2026-02-30"`, 1), "Backup contains an invalid date."},
		{"completed timestamp", strings.Replace(validBackup, `"completedAt":null`, `"completedAt":"bad"`, 1), "Backup contains an invalid timestamp."},
		{"dropped timestamp", strings.Replace(validBackup, `"droppedAt":null`, `"droppedAt":"bad"`, 1), "Backup contains an invalid wishlist item."},
		{"future birth date", strings.Replace(validBackup, `"birthDate":"2000-01-02"`, `"birthDate":"2027-01-01"`, 1), "Birth date cannot be in the future."},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			_, err := Parse(object(t, test.value), "2026-09-22")
			if err == nil || err.Error() != test.message {
				t.Fatalf("error = %v, want %q", err, test.message)
			}
		})
	}
}

func object(t *testing.T, value string) map[string]json.RawMessage {
	t.Helper()
	var result map[string]json.RawMessage
	if err := json.Unmarshal([]byte(value), &result); err != nil {
		t.Fatal(err)
	}
	return result
}
