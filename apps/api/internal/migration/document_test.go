package migration

import (
	"bytes"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"
)

const emptySHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"

func TestDecodeRejectsUnknownFieldsAndTrailingJSON(t *testing.T) {
	encoded, err := json.Marshal(validDocument())
	if err != nil {
		t.Fatal(err)
	}
	tests := map[string]string{
		"unknown field": strings.Replace(string(encoded), `"formatVersion":1`, `"formatVersion":1,"sensitive-key":"private-value"`, 1),
		"trailing JSON": string(encoded) + `{}`,
	}
	for name, input := range tests {
		t.Run(name, func(t *testing.T) {
			_, err := Decode(strings.NewReader(input))
			if err == nil {
				t.Fatal("expected decode error")
			}
			if strings.Contains(err.Error(), "private-value") || strings.Contains(err.Error(), "sensitive-key") {
				t.Fatalf("error leaks input value: %v", err)
			}
		})
	}
}

func TestDecodeErrorsAreRedactionSafe(t *testing.T) {
	encoded, err := json.Marshal(validDocument())
	if err != nil {
		t.Fatal(err)
	}
	overflow := "9223372036854775808"
	tests := map[string]struct {
		reader   interface{ Read([]byte) (int, error) }
		sentinel string
	}{
		"numeric overflow": {reader: strings.NewReader(strings.Replace(string(encoded), `"id":2`, `"id":`+overflow, 1)), sentinel: overflow},
		"reader error":     {reader: errorReader{}, sentinel: "reader-private-sentinel"},
	}
	for name, test := range tests {
		t.Run(name, func(t *testing.T) {
			_, err := Decode(test.reader)
			if err == nil {
				t.Fatal("expected decode error")
			}
			if strings.Contains(err.Error(), test.sentinel) {
				t.Fatalf("error leaks input value: %v", err)
			}
		})
	}
}

func TestDecodeRequiresCompleteUnambiguousShape(t *testing.T) {
	encoded, err := json.Marshal(validDocument())
	if err != nil {
		t.Fatal(err)
	}
	input := string(encoded)
	tests := map[string]string{
		"missing tables":         jsonWithoutTopLevelField(t, encoded, "tables"),
		"missing content":        strings.Replace(input, `,"content":"Two"`, ``, 1),
		"null content":           strings.Replace(input, `"content":"Two"`, `"content":null`, 1),
		"omitted nullable field": strings.Replace(input, `,"birthDate":null`, ``, 1),
		"duplicate member":       strings.Replace(input, `"formatVersion":1`, `"formatVersion":1,"formatVersion":1`, 1),
	}
	for name, input := range tests {
		t.Run(name, func(t *testing.T) {
			if _, err := Decode(strings.NewReader(input)); err == nil {
				t.Fatal("expected strict shape error")
			}
		})
	}
}

func TestDecodeRejectsCaseAliasedMembers(t *testing.T) {
	encoded, err := json.Marshal(validDocument())
	if err != nil {
		t.Fatal(err)
	}
	input := string(encoded)
	tests := map[string]string{
		"header alias":            strings.Replace(input, `"formatVersion":1`, `"FormatVersion":1`, 1),
		"tables alias":            strings.Replace(input, `"appSettings":`, `"AppSettings":`, 1),
		"row alias":               strings.Replace(input, `"clerkUserId":"user_two"`, `"ClerkUserId":"user_two"`, 1),
		"conflicting table alias": strings.Replace(input, `"users":`, `"Users":[],"users":`, 1),
	}
	for name, input := range tests {
		t.Run(name, func(t *testing.T) {
			if _, err := Decode(strings.NewReader(input)); err == nil {
				t.Fatal("expected exact-key error")
			}
		})
	}
}

func TestDecodeRejectsMalformedUnicode(t *testing.T) {
	encoded, err := json.Marshal(validDocument())
	if err != nil {
		t.Fatal(err)
	}
	tests := map[string][]byte{
		"raw invalid UTF-8 identity":   bytes.Replace(encoded, []byte("user_two"), []byte{'u', 0xff}, 1),
		"lone high surrogate identity": []byte(strings.Replace(string(encoded), "user_two", `user_\uD800`, 1)),
		"lone low surrogate content":   []byte(strings.Replace(string(encoded), `"Two"`, `"bad_\uDC00"`, 1)),
		"invalid surrogate pair":       []byte(strings.Replace(string(encoded), `"Two"`, `"bad_\uD800\u0041"`, 1)),
	}
	for name, input := range tests {
		t.Run(name, func(t *testing.T) {
			if _, err := Decode(bytes.NewReader(input)); err == nil {
				t.Fatal("expected malformed Unicode error")
			}
		})
	}
}

func TestDecodePreservesValidSurrogatePair(t *testing.T) {
	encoded, err := json.Marshal(validDocument())
	if err != nil {
		t.Fatal(err)
	}
	input := strings.Replace(string(encoded), `"Two"`, `"\uD83D\uDE00"`, 1)
	document, err := Decode(strings.NewReader(input))
	if err != nil {
		t.Fatal(err)
	}
	if got := document.Tables.DailyEntries[0].Content; got != "😀" {
		t.Fatalf("content = %q, want emoji", got)
	}
}

func TestDecodeAcceptsValidDocument(t *testing.T) {
	encoded, err := json.Marshal(validDocument())
	if err != nil {
		t.Fatal(err)
	}
	document, err := Decode(strings.NewReader(string(encoded)))
	if err != nil {
		t.Fatal(err)
	}
	if err := Validate(document); err != nil {
		t.Fatal(err)
	}
}

func TestValidateRejectsInvalidDocuments(t *testing.T) {
	secret := strings.Repeat("private-value", 200000)
	tests := map[string]func(*Document){
		"format version":          func(d *Document) { d.FormatVersion = 2 },
		"SQLite schema version":   func(d *Document) { d.SQLiteSchemaVersion = 4 },
		"noncanonical timestamp":  func(d *Document) { d.Tables.Users[0].CreatedAt = "2026-01-01T00:00:00Z" },
		"invalid calendar date":   func(d *Document) { d.Tables.DailyEntries[0].Date = "2026-02-30" },
		"missing settings":        func(d *Document) { d.Tables.AppSettings = d.Tables.AppSettings[1:] },
		"unknown owner":           func(d *Document) { d.Tables.DailyEntries[0].UserID = 1 },
		"duplicate primary key":   func(d *Document) { d.Tables.Thoughts[1].ID = d.Tables.Thoughts[0].ID },
		"duplicate composite key": func(d *Document) { d.Tables.DailyEntries[1] = d.Tables.DailyEntries[0] },
		"duplicate ASCII type name": func(d *Document) {
			d.Tables.ThoughtTypes = append(d.Tables.ThoughtTypes[:1], ThoughtType{ID: 5, UserID: 2, Name: "work"}, d.Tables.ThoughtTypes[1])
		},
		"cross-user type reference":    func(d *Document) { d.Tables.Thoughts[0].TypeID = int64Pointer(20) },
		"bad appearance enum":          func(d *Document) { d.Tables.AppSettings[0].AppearanceMode = "night" },
		"bad accent enum":              func(d *Document) { d.Tables.AppSettings[0].AccentColor = "red" },
		"bad timeframe enum":           func(d *Document) { d.Tables.WishlistItems[0].Timeframe = "week" },
		"text limit":                   func(d *Document) { d.Tables.Thoughts[0].Content = secret },
		"wishlist date range":          func(d *Document) { d.Tables.WishlistItems[0].EndsOn = "2026-01-01" },
		"wishlist progress":            func(d *Document) { d.Tables.WishlistItems[0].Progress = 101 },
		"completion and drop together": func(d *Document) { d.Tables.WishlistItems[0].DroppedAt = stringPointer("2026-02-04T00:00:00.000Z") },
		"unsafe identifier":            func(d *Document) { d.Tables.Users[1].ID = 9007199254740992 },
	}
	for name, mutate := range tests {
		t.Run(name, func(t *testing.T) {
			document := validDocument()
			mutate(&document)
			err := Validate(document)
			if err == nil {
				t.Fatal("expected validation error")
			}
			if strings.Contains(err.Error(), "private-value") {
				t.Fatalf("error leaks input value: %v", err)
			}
		})
	}
}

func TestBuildReportIsPerUserPerTableAndDeterministic(t *testing.T) {
	document := validDocument()
	first, err := BuildReport(document)
	if err != nil {
		t.Fatal(err)
	}
	document.Tables.Thoughts[0], document.Tables.Thoughts[1] = document.Tables.Thoughts[1], document.Tables.Thoughts[0]
	if err := Validate(document); err == nil {
		t.Fatal("expected noncanonical row order to be rejected")
	}
	second, err := BuildReport(validDocument())
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(first, second) {
		t.Fatalf("reports differ: %#v %#v", first, second)
	}
	if got := first.Users[0].Tables["thoughts"].Count; got != 1 {
		t.Fatalf("count = %d", got)
	}
	if got := first.Users[0].Tables["wishlist_items"].SHA256; got != emptySHA256 {
		t.Fatalf("empty hash = %s", got)
	}
}

func TestBuildReportHashCoversEveryRowValue(t *testing.T) {
	baseline, err := BuildReport(validDocument())
	if err != nil {
		t.Fatal(err)
	}
	want := baseline.Users[0].Tables["thoughts"].SHA256
	tests := map[string]func(*Document){
		"content":     func(d *Document) { d.Tables.Thoughts[0].Content = "changed" },
		"ownership":   func(d *Document) { d.Tables.Thoughts[0].UserID, d.Tables.Thoughts[0].TypeID = 9, nil },
		"identifier":  func(d *Document) { d.Tables.Thoughts[0].ID = 7 },
		"timestamp":   func(d *Document) { d.Tables.Thoughts[0].UpdatedAt = "2026-01-04T00:00:01.000Z" },
		"nullability": func(d *Document) { d.Tables.Thoughts[0].Title = nil },
	}
	for name, mutate := range tests {
		t.Run(name, func(t *testing.T) {
			document := validDocument()
			mutate(&document)
			report, err := BuildReport(document)
			if err != nil {
				t.Fatal(err)
			}
			if got := report.Users[0].Tables["thoughts"].SHA256; got == want {
				t.Fatalf("hash did not change: %s", got)
			}
		})
	}
}

func validDocument() Document {
	return Document{
		FormatVersion:       1,
		SQLiteSchemaVersion: 5,
		ExportedAt:          "2026-09-22T00:00:00.000Z",
		Tables: Tables{
			Users: []User{
				{ID: 2, ClerkUserID: "user_two", CreatedAt: "2026-01-01T00:00:00.000Z"},
				{ID: 9, ClerkUserID: "user_nine", CreatedAt: "2026-01-02T00:00:00.000Z"},
			},
			AppSettings: []AppSettings{
				{UserID: 2, AppearanceMode: "system", AccentColor: "green"},
				{UserID: 9, AppearanceMode: "dark", AccentColor: "plum", BirthDate: stringPointer("1990-02-03")},
			},
			DailyEntries: []DailyEntry{
				{UserID: 2, Date: "2026-01-03", Content: "Two", CreatedAt: "2026-01-03T00:00:00.000Z", UpdatedAt: "2026-01-03T00:00:01.000Z"},
				{UserID: 9, Date: "2026-01-04", Content: "九", CreatedAt: "2026-01-04T00:00:00.000Z", UpdatedAt: "2026-01-04T00:00:01.000Z"},
			},
			ThoughtTypes: []ThoughtType{
				{ID: 4, UserID: 2, Name: "Work"},
				{ID: 20, UserID: 9, Name: "生活"},
			},
			Thoughts: []Thought{
				{ID: 6, UserID: 2, TypeID: int64Pointer(4), Title: stringPointer("Plan"), Content: "Ship", CreatedAt: "2026-01-03T00:00:00.000Z", UpdatedAt: "2026-01-03T00:00:01.000Z"},
				{ID: 21, UserID: 9, TypeID: int64Pointer(20), Title: nil, Content: "想法", CreatedAt: "2026-01-04T00:00:00.000Z", UpdatedAt: "2026-01-04T00:00:01.000Z"},
			},
			WishlistItems: []WishlistItem{
				{ID: 31, UserID: 9, Title: "Trip", Notes: "🏛️", Timeframe: "custom", StartsOn: "2026-02-01", EndsOn: "2026-02-03", CompletedAt: stringPointer("2026-02-04T00:00:00.000Z"), Category: "Travel", Progress: 100, CreatedAt: "2026-01-05T00:00:00.000Z", UpdatedAt: "2026-02-04T00:00:00.000Z"},
			},
		},
	}
}

func int64Pointer(value int64) *int64    { return &value }
func stringPointer(value string) *string { return &value }

type errorReader struct{}

func (errorReader) Read([]byte) (int, error) { return 0, errors.New("reader-private-sentinel") }

func jsonWithoutTopLevelField(t *testing.T, encoded []byte, field string) string {
	t.Helper()
	var object map[string]json.RawMessage
	if err := json.Unmarshal(encoded, &object); err != nil {
		t.Fatal(err)
	}
	delete(object, field)
	result, err := json.Marshal(object)
	if err != nil {
		t.Fatal(err)
	}
	return string(result)
}
