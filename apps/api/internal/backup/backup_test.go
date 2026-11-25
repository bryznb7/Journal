package backup

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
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

func TestParseAcceptsCurrentAndLegacyBackups(t *testing.T) {
	document, err := Parse(object(t, validBackup), "2026-09-22")
	if err != nil {
		t.Fatal(err)
	}
	if document.SchemaVersion != 4 || document.Settings.BirthDate == nil || len(document.Thoughts) != 1 || document.Thoughts[0].TypeID == nil {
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
	if legacy.Settings.AppearanceMode != "system" || legacy.Settings.AccentColor != "green" || item.Timeframe != "custom" || item.Category != "Uncategorized" || item.Progress != 100 || item.DroppedAt != nil {
		t.Fatalf("legacy = %#v", legacy)
	}

	for _, version := range []int{2, 3} {
		value := strings.Replace(validBackup, `"schemaVersion":4`, `"schemaVersion":`+string(rune('0'+version)), 1)
		if version == 2 {
			value = strings.Replace(value, `,"birthDate":"2000-01-02"`, "", 1)
		}
		if _, err := Parse(object(t, value), "2026-09-22"); err != nil {
			t.Fatalf("version %d: %v", version, err)
		}
	}
}

func TestParseRejectsMalformedBackupsBeforeStorage(t *testing.T) {
	tests := map[string]string{
		"unsupported":       strings.Replace(validBackup, `"schemaVersion":4`, `"schemaVersion":5`, 1),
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

// The services and Postgres char_length count code points, so a backup must too.
func TestParseCountsCodePointsLikeServices(t *testing.T) {
	emoji := func(count int) string { return strings.Repeat("\U0001F600", count) }
	fields := []struct {
		name, old, prefix string
		limit             int
	}{
		{"type name", `"name":"Work"`, `"name":"`, 50},
		{"thought title", `"title":"Plan"`, `"title":"`, 200},
		{"wishlist title", `"title":"Ship"`, `"title":"`, 200},
		{"wishlist category", `"category":"Work"`, `"category":"`, 50},
	}
	value := validBackup
	for _, field := range fields {
		value = strings.Replace(value, field.old, field.prefix+emoji(field.limit)+`"`, 1)
	}
	document, err := Parse(object(t, value), "2026-09-22")
	if err != nil {
		t.Fatalf("emoji at each limit rejected: %v", err)
	}
	if document.ThoughtTypes[0].Name != emoji(50) || *document.Thoughts[0].Title != emoji(200) || document.WishlistItems[0].Title != emoji(200) || document.WishlistItems[0].Category != emoji(50) {
		t.Fatalf("document = %#v", document)
	}
	for _, field := range fields {
		t.Run(field.name, func(t *testing.T) {
			over := strings.Replace(validBackup, field.old, field.prefix+emoji(field.limit+1)+`"`, 1)
			if _, err := Parse(object(t, over), "2026-09-22"); !errors.Is(err, ErrInvalidBackup) {
				t.Fatalf("over-limit error = %v", err)
			}
		})
	}
}

func TestParsePreservesBackupErrorMessages(t *testing.T) {
	tests := []struct {
		name, value, message string
	}{
		{"identifier", strings.Replace(validBackup, `"wishlistItems":[{"id":1`, `"wishlistItems":[{"id":0`, 1), "Backup contains an invalid identifier."},
		{"text", strings.Replace(validBackup, `"category":"Work"`, `"category":"`+strings.Repeat("x", 51)+`"`, 1), "Backup contains invalid text."},
		// PostgreSQL text cannot store NUL, so it must be a 400, not a storage error at insert time.
		{"NUL in text", strings.Replace(validBackup, `"category":"Work"`, `"category":"Wo\u0000rk"`, 1), "Backup contains invalid text."},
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
