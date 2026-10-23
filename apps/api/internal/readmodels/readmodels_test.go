package readmodels

import (
	"encoding/base64"
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

func TestSummarizeMonthUsesElapsedDaysAndUnicodeWords(t *testing.T) {
	entries := []JournalRow{
		{Date: "2026-09-01", Content: "one\u00a0two"},
		{Date: "2026-09-03", Content: "three"},
		{Date: "2026-09-04", Content: "future"},
		{Date: "2026-09-05", Content: "\u2003"},
	}
	tests := []struct {
		today string
		want  MonthSummary
	}{
		{"2026-09-01", MonthSummary{DaysWritten: 3, WordsWritten: 4, ElapsedDays: 1, CompletionPercent: 100}},
		{"2026-09-02", MonthSummary{DaysWritten: 3, WordsWritten: 4, ElapsedDays: 2, CompletionPercent: 50}},
		{"2026-09-04", MonthSummary{DaysWritten: 3, WordsWritten: 4, ElapsedDays: 4, CompletionPercent: 75}},
		{"2026-10-01", MonthSummary{DaysWritten: 3, WordsWritten: 4, ElapsedDays: 30, CompletionPercent: 10}},
		{"2026-08-31", MonthSummary{DaysWritten: 3, WordsWritten: 4, ElapsedDays: 0, CompletionPercent: 0}},
	}
	for _, test := range tests {
		got, err := SummarizeMonth("2026-09", test.today, entries)
		if err != nil || got != test.want {
			t.Fatalf("SummarizeMonth(%s) = %#v, %v; want %#v", test.today, got, err, test.want)
		}
	}
}

func TestActivityCountsWordsLikeSummarizeMonth(t *testing.T) {
	got := Activity([]JournalRow{{Date: "2026-09-01", Content: "one two"}, {Date: "2026-09-03", Content: "\ufeffuno  dos tres"}})
	want := []DayActivity{{Date: "2026-09-01", Words: 2}, {Date: "2026-09-03", Words: 3}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("Activity = %#v; want %#v", got, want)
	}
	if empty := Activity(nil); empty == nil || len(empty) != 0 {
		t.Fatalf("Activity(nil) = %#v; want non-nil empty", empty)
	}
}

func TestSearchAndExcerptAreLiteralBoundedAndCollapsed(t *testing.T) {
	if pattern, err := SearchPattern(`  %_\  `); err != nil || pattern != `%\%\_\\%` {
		t.Fatalf("SearchPattern = %q, %v", pattern, err)
	}
	for _, query := range []string{"", "   ", strings.Repeat("x", 201)} {
		if _, err := SearchPattern(query); err == nil {
			t.Fatalf("SearchPattern(%q) succeeded", query)
		}
	}
	value := "  alpha\n\tbeta   " + strings.Repeat("x", 400)
	excerpt := Excerpt(value)
	if len([]rune(excerpt)) != 320 || !strings.HasPrefix(excerpt, "alpha beta ") || !strings.HasSuffix(excerpt, "…") || strings.Contains(excerpt, "  ") {
		t.Fatalf("Excerpt = %q", excerpt)
	}
}

func TestCursorIsURLSafeStrictAndBoundToTimeZone(t *testing.T) {
	positions := Cursor{JournalBefore: stringPointer("2026-09-01"), ThoughtBefore: &ThoughtPosition{CreatedAt: "2026-09-02T10:00:00.000Z", ID: 7}}
	encoded, err := EncodeCursor("Asia/Taipei", positions)
	if err != nil {
		t.Fatal(err)
	}
	decoded, err := DecodeCursor(encoded, "Asia/Taipei")
	if err != nil || !reflect.DeepEqual(decoded, positions) {
		t.Fatalf("DecodeCursor = %#v, %v", decoded, err)
	}
	if _, err := DecodeCursor(encoded, "UTC"); err == nil {
		t.Fatal("cursor accepted another time zone")
	}
	invalid, _ := json.Marshal(map[string]any{"v": 1, "timeZone": "UTC", "journalBefore": nil, "thoughtBefore": nil, "extra": true})
	if _, err := DecodeCursor(base64.RawURLEncoding.EncodeToString(invalid), "UTC"); err == nil {
		t.Fatal("cursor accepted an extra key")
	}
	if _, err := DecodeCursor("%", "UTC"); err == nil {
		t.Fatal("cursor accepted invalid base64url")
	}
}

func TestMergeMemoriesOrdersKindsAndPaginates(t *testing.T) {
	entries := []JournalRow{{Date: "2026-09-11", Content: "  A journal\nentry  "}}
	thoughtRows := []ThoughtRow{
		{ID: 2, CreatedAt: "2026-09-10T16:30:00.000Z", Title: stringPointer("Midnight"), TypeName: "Ideas", Content: "A thought"},
		{ID: 1, CreatedAt: "2026-09-10T15:30:00.000Z", Title: nil, TypeName: "Uncategorized", Content: "Earlier"},
	}
	for id := int64(3); id <= 22; id++ {
		thoughtRows = append(thoughtRows, ThoughtRow{ID: id, CreatedAt: "2026-08-01T01:00:00.000Z", TypeName: "Uncategorized", Content: strings.Repeat("x", 400)})
	}
	page, err := MergeMemories(entries, thoughtRows, "Asia/Taipei", Cursor{})
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Items) != 20 || page.NextCursor == nil {
		t.Fatalf("page length=%d cursor=%v", len(page.Items), page.NextCursor)
	}
	if page.Items[0].Kind != "journal" || page.Items[1].OccurredOn != "2026-09-11" || page.Items[1].ID == nil || *page.Items[1].ID != 2 {
		t.Fatalf("first items = %#v", page.Items[:2])
	}
	if page.Items[0].WordCount == nil || *page.Items[0].WordCount != 3 || page.Items[0].Excerpt != "A journal entry" {
		t.Fatalf("journal item = %#v", page.Items[0])
	}
}

func stringPointer(value string) *string { return &value }
