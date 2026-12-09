package backup

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
)

func seal(text string) string {
	return "e1." + base64.RawURLEncoding.EncodeToString(append(make([]byte, 28), text...))
}

var (
	dayContent     = seal("day content")
	dayExcerpt     = seal("day excerpt")
	typeName       = seal("work")
	dayPlace       = seal(`{"lat":51.5,"lon":-0.1,"accuracy":20,"label":"Home"}`)
	thoughtTitle   = seal("plan")
	thoughtContent = seal("thought content")
	thoughtExcerpt = seal("thought excerpt")
	wishTitle      = seal("ship")
	wishNotes      = seal("notes")
	wishCategory   = seal("category")
)

var validBackup = fmt.Sprintf(`{
  "schemaVersion":6,
  "exportedAt":"2026-09-02T12:00:00.000Z",
  "settings":{"appearanceMode":"system","accentColor":"green","birthDate":"2000-01-02"},
  "dailyEntries":[{"date":"2026-09-02","content":%q,"words":2,"excerpt":%q,"place":%q,"createdAt":"2026-09-02T09:00:00.000Z","updatedAt":"2026-09-02T09:00:00.000Z"}],
  "thoughtTypes":[{"id":1,"name":%q}],
  "thoughts":[{"id":1,"typeId":1,"title":%q,"content":%q,"words":2,"excerpt":%q,"place":null,"createdAt":"2026-09-02T09:00:00.000Z","updatedAt":"2026-09-02T09:00:00.000Z"}],
  "wishlistItems":[{"id":1,"title":%q,"notes":%q,"timeframe":"custom","category":%q,"progress":10,"startsOn":"2026-09-02","endsOn":"2026-09-03","completedAt":null,"droppedAt":null,"createdAt":"2026-09-02T09:00:00.000Z","updatedAt":"2026-09-02T09:00:00.000Z"}]
}`, dayContent, dayExcerpt, dayPlace, typeName, thoughtTitle, thoughtContent, thoughtExcerpt, wishTitle, wishNotes, wishCategory)

func quoted(value string) string { return `"` + value + `"` }

func TestParseAcceptsCurrentBackup(t *testing.T) {
	document, err := Parse(object(t, validBackup), "2026-09-22")
	if err != nil {
		t.Fatal(err)
	}
	if document.SchemaVersion != 6 || document.Settings.BirthDate == nil || *document.Settings.BirthDate != "2000-01-02" {
		t.Fatalf("document = %#v", document)
	}
	entry := document.DailyEntries[0]
	if entry.Content != dayContent || entry.Excerpt != dayExcerpt || entry.Words != 2 || entry.Place == nil || *entry.Place != dayPlace {
		t.Fatalf("entry = %#v", entry)
	}
	thought := document.Thoughts[0]
	if thought.TypeID == nil || *thought.TypeID != 1 || thought.Title == nil || *thought.Title != thoughtTitle || thought.Content != thoughtContent || thought.Excerpt != thoughtExcerpt || thought.Words != 2 || thought.Place != nil {
		t.Fatalf("thought = %#v", thought)
	}
	item := document.WishlistItems[0]
	if document.ThoughtTypes[0].Name != typeName || item.Title != wishTitle || item.Notes != wishNotes || item.Category != wishCategory || item.Timeframe != "custom" || item.Progress != 10 {
		t.Fatalf("document = %#v", document)
	}
}

func TestParseAcceptsNullsAndEmptyNotes(t *testing.T) {
	value := validBackup
	value = strings.Replace(value, `"birthDate":"2000-01-02"`, `"birthDate":null`, 1)
	value = strings.Replace(value, `"typeId":1`, `"typeId":null`, 1)
	value = strings.Replace(value, quoted(thoughtTitle), `null`, 1)
	value = strings.Replace(value, `"notes":`+quoted(wishNotes), `"notes":""`, 1)
	document, err := Parse(object(t, value), "2026-09-22")
	if err != nil {
		t.Fatal(err)
	}
	if document.Settings.BirthDate != nil || document.Thoughts[0].TypeID != nil || document.Thoughts[0].Title != nil || document.WishlistItems[0].Notes != "" {
		t.Fatalf("document = %#v", document)
	}
}

func TestParseRejectsMalformedBackupsBeforeStorage(t *testing.T) {
	sub := func(old, replacement string) string { return strings.Replace(validBackup, old, replacement, 1) }
	tests := map[string]string{
		"legacy schema":         sub(`"schemaVersion":6`, `"schemaVersion":5`),
		"future schema":         sub(`"schemaVersion":6`, `"schemaVersion":7`),
		"extra top key":         sub(`"schemaVersion":6`, `"schemaVersion":6,"extra":true`),
		"plain place":           sub(quoted(dayPlace), `"Home"`),
		"long place":            sub(quoted(dayPlace), quoted(seal(strings.Repeat("x", 1025)))),
		"missing day place":     sub(`,"place":`+quoted(dayPlace), ``),
		"missing thought place": sub(`,"place":null`, ``),
		"wrong arrays":          sub(`"dailyEntries":[`, `"dailyEntries":null,"ignored":[`),
		"bad exported time":     sub(`2026-09-02T12:00:00.000Z`, `2026-09-02T12:00:00Z`),
		"bad date":              sub(`"date":"2026-09-02"`, `"date":"2026-02-30"`),
		"duplicate day":         sub(`"dailyEntries":[{`, `"dailyEntries":[{"date":"2026-09-02","content":`+quoted(dayContent)+`,"words":1,"excerpt":`+quoted(dayExcerpt)+`,"place":null,"createdAt":"2026-09-02T09:00:00.000Z","updatedAt":"2026-09-02T09:00:00.000Z"},{`),
		"plain day content":     sub(quoted(dayContent), `"Day"`),
		"plain excerpt":         sub(quoted(dayExcerpt), `"Day"`),
		"missing words":         sub(`"words":2,"excerpt":`+quoted(dayExcerpt), `"excerpt":`+quoted(dayExcerpt)),
		"negative words":        sub(`"words":2,"excerpt":`+quoted(dayExcerpt), `"words":-1,"excerpt":`+quoted(dayExcerpt)),
		"plain type name":       sub(quoted(typeName), `"Work"`),
		"type too long":         sub(quoted(typeName), quoted(seal(strings.Repeat("x", 201)))),
		"duplicate type id":     sub(`"thoughtTypes":[{"id":1,"name":`+quoted(typeName)+`}]`, `"thoughtTypes":[{"id":1,"name":`+quoted(typeName)+`},{"id":1,"name":`+quoted(typeName)+`}]`),
		"missing type":          sub(`"typeId":1`, `"typeId":2`),
		"plain title":           sub(quoted(thoughtTitle), `"Plan"`),
		"long title":            sub(quoted(thoughtTitle), quoted(seal(strings.Repeat("x", 801)))),
		"plain thought body":    sub(quoted(thoughtContent), `"Write"`),
		"bad thought time": sub(`"updatedAt":"2026-09-02T09:00:00.000Z"}],
  "wishlistItems"`, `"updatedAt":"not-a-date"}],
  "wishlistItems"`),
		"bad settings":      sub(`"appearanceMode":"system"`, `"appearanceMode":"night"`),
		"bad accent":        sub(`"accentColor":"green"`, `"accentColor":"red"`),
		"future birth date": sub(`"birthDate":"2000-01-02"`, `"birthDate":"2027-01-01"`),
		"plain wish title":  sub(quoted(wishTitle), `"Ship"`),
		"plain notes":       sub(quoted(wishNotes), `"notes"`),
		"plain category":    sub(quoted(wishCategory), `"Work"`),
		"bad range":         sub(`"startsOn":"2026-09-02","endsOn":"2026-09-03"`, `"startsOn":"2026-09-04","endsOn":"2026-09-03"`),
		"bad timeframe":     sub(`"timeframe":"custom"`, `"timeframe":"day"`),
		"bad progress":      sub(`"progress":10`, `"progress":101`),
		"terminal conflict": sub(`"completedAt":null,"droppedAt":null`, `"completedAt":"2026-09-02T09:00:00.000Z","droppedAt":"2026-09-02T09:00:00.000Z"`),
		"duplicate wish id": sub(`"wishlistItems":[{`, `"wishlistItems":[{"id":1,"title":`+quoted(wishTitle)+`,"notes":"","timeframe":"custom","category":`+quoted(wishCategory)+`,"progress":0,"startsOn":"2026-09-02","endsOn":"2026-09-03","completedAt":null,"droppedAt":null,"createdAt":"2026-09-02T09:00:00.000Z","updatedAt":"2026-09-02T09:00:00.000Z"},{`),
	}
	for name, value := range tests {
		t.Run(name, func(t *testing.T) {
			if _, err := Parse(object(t, value), "2026-09-22"); !errors.Is(err, ErrInvalidBackup) {
				t.Fatalf("error = %v", err)
			}
		})
	}
}

func TestParseAcceptsSealedValuesAtLimits(t *testing.T) {
	sub := func(value, old, replacement string) string { return strings.Replace(value, old, replacement, 1) }
	value := validBackup
	value = sub(value, quoted(typeName), quoted(seal(strings.Repeat("x", 200))))
	value = sub(value, quoted(thoughtTitle), quoted(seal(strings.Repeat("x", 800))))
	value = sub(value, quoted(wishTitle), quoted(seal(strings.Repeat("x", 800))))
	value = sub(value, quoted(wishCategory), quoted(seal(strings.Repeat("x", 200))))
	if _, err := Parse(object(t, value), "2026-09-22"); err != nil {
		t.Fatalf("limits rejected: %v", err)
	}
	for name, over := range map[string]struct{ old, sealed string }{
		"type name":         {quoted(typeName), seal(strings.Repeat("x", 201))},
		"thought title":     {quoted(thoughtTitle), seal(strings.Repeat("x", 801))},
		"wishlist title":    {quoted(wishTitle), seal(strings.Repeat("x", 801))},
		"wishlist category": {quoted(wishCategory), seal(strings.Repeat("x", 201))},
	} {
		t.Run(name, func(t *testing.T) {
			value := sub(validBackup, over.old, quoted(over.sealed))
			if _, err := Parse(object(t, value), "2026-09-22"); !errors.Is(err, ErrInvalidBackup) {
				t.Fatalf("over-limit error = %v", err)
			}
		})
	}
}

func TestParsePreservesBackupErrorMessages(t *testing.T) {
	sub := func(old, replacement string) string { return strings.Replace(validBackup, old, replacement, 1) }
	tests := []struct {
		name, value, message string
	}{
		{"schema", sub(`"schemaVersion":6`, `"schemaVersion":5`), "Unsupported backup schema."},
		{"identifier", sub(`"wishlistItems":[{"id":1`, `"wishlistItems":[{"id":0`), "Backup contains an invalid identifier."},
		{"text", sub(quoted(wishCategory), `"Work"`), "Backup contains invalid text."},
		{"notes", sub(quoted(wishNotes), `"notes"`), "Backup contains invalid text."},
		{"thought title", sub(quoted(thoughtTitle), `"Plan"`), "Backup contains an invalid thought title."},
		{"date", sub(`"endsOn":"2026-09-03"`, `"endsOn":"2026-02-30"`), "Backup contains an invalid date."},
		{"completed timestamp", sub(`"completedAt":null`, `"completedAt":"bad"`), "Backup contains an invalid timestamp."},
		{"dropped timestamp", sub(`"droppedAt":null`, `"droppedAt":"bad"`), "Backup contains an invalid wishlist item."},
		{"birth date", sub(`"birthDate":"2000-01-02"`, `"birthDate":"nope"`), "Invalid birth date."},
		{"future birth date", sub(`"birthDate":"2000-01-02"`, `"birthDate":"2027-01-01"`), "Birth date cannot be in the future."},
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
