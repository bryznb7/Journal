package readmodels

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestSummarizeMonthUsesElapsedDaysAndUnicodeWords(t *testing.T) {
	entries := []JournalRow{
		{Date: "2026-09-01", Words: 2},
		{Date: "2026-09-03", Words: 1},
		{Date: "2026-09-04", Words: 1},
		{Date: "2026-09-05", Words: 0},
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
	got := Activity([]JournalRow{{Date: "2026-09-01", Words: 2}, {Date: "2026-09-03", Words: 3}})
	want := []DayActivity{{Date: "2026-09-01", Words: 2}, {Date: "2026-09-03", Words: 3}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("Activity = %#v; want %#v", got, want)
	}
	if empty := Activity(nil); empty == nil || len(empty) != 0 {
		t.Fatalf("Activity(nil) = %#v; want non-nil empty", empty)
	}
}

func TestSummarizeYearCountsWordsAndBreaksTiesEarliest(t *testing.T) {
	rows := []JournalRow{
		{Date: "2025-03-03", Words: 2},
		{Date: "2025-03-04", Words: 2},
		{Date: "2025-03-05", Words: 0},
		{Date: "2025-03-10", Words: 1},
		{Date: "2025-03-11", Words: 1},
	}
	got := SummarizeYear(2025, rows)
	if got.Year != 2025 || got.DaysWritten != 4 || got.TotalWords != 6 {
		t.Fatalf("SummarizeYear totals = %#v", got)
	}
	if got.LongestEntry == nil || got.LongestEntry.Date != "2025-03-03" || got.LongestEntry.Words != 2 {
		t.Fatalf("LongestEntry = %#v; want earliest 2025-03-03 with 2 words", got.LongestEntry)
	}
	if got.BusiestWeekday == nil || got.BusiestWeekday.Weekday != 1 || got.BusiestWeekday.Days != 2 {
		t.Fatalf("BusiestWeekday = %#v; want Monday (1) with 2 days", got.BusiestWeekday)
	}
	if got.LongestStreak == nil || got.LongestStreak.Count != 2 || got.LongestStreak.StartsOn != "2025-03-03" || got.LongestStreak.EndsOn != "2025-03-04" {
		t.Fatalf("LongestStreak = %#v; want earliest 2025-03-03..2025-03-04", got.LongestStreak)
	}
	wantDays := []DayActivity{{Date: "2025-03-03", Words: 2}, {Date: "2025-03-04", Words: 2}, {Date: "2025-03-10", Words: 1}, {Date: "2025-03-11", Words: 1}}
	if !reflect.DeepEqual(got.Days, wantDays) {
		t.Fatalf("Days = %#v; want each written day of the year with its words, oldest first", got.Days)
	}
}

func TestSummarizeYearDaysStayInsideTheYear(t *testing.T) {
	rows := []JournalRow{{Date: "2024-12-31", Words: 1}, {Date: "2025-01-01", Words: 2}, {Date: "2025-12-31", Words: 0}, {Date: "2026-01-01", Words: 1}}
	got := SummarizeYear(2025, rows)
	if !reflect.DeepEqual(got.Days, []DayActivity{{Date: "2025-01-01", Words: 2}}) {
		t.Fatalf("Days = %#v", got.Days)
	}
}

func TestSummarizeYearWeekdayTieGoesMondayFirst(t *testing.T) {
	got := SummarizeYear(2025, []JournalRow{{Date: "2025-03-01", Words: 1}, {Date: "2025-03-02", Words: 1}})
	if got.BusiestWeekday == nil || got.BusiestWeekday.Weekday != 6 || got.BusiestWeekday.Days != 1 {
		t.Fatalf("BusiestWeekday = %#v; want Saturday (6) before Sunday (0)", got.BusiestWeekday)
	}
}

func TestSummarizeYearStreakStopsAtYearBoundary(t *testing.T) {
	rows := []JournalRow{
		{Date: "2024-12-30", Words: 1}, {Date: "2024-12-31", Words: 1},
		{Date: "2025-01-01", Words: 1}, {Date: "2025-01-02", Words: 1},
	}
	for year, want := range map[int][2]string{2024: {"2024-12-30", "2024-12-31"}, 2025: {"2025-01-01", "2025-01-02"}} {
		got := SummarizeYear(year, rows)
		if got.DaysWritten != 2 || got.LongestStreak == nil || got.LongestStreak.Count != 2 || got.LongestStreak.StartsOn != want[0] || got.LongestStreak.EndsOn != want[1] {
			t.Fatalf("SummarizeYear(%d) = %#v, streak %#v; want 2 days, %v", year, got, got.LongestStreak, want)
		}
	}
}

func TestSummarizeYearEmptyMarshalsNulls(t *testing.T) {
	encoded, err := json.Marshal(SummarizeYear(2019, nil))
	want := `{"year":2019,"daysWritten":0,"totalWords":0,"longestEntry":null,"busiestWeekday":null,"longestStreak":null,"days":[]}`
	if err != nil || string(encoded) != want {
		t.Fatalf("json = %s, %v; want %s", encoded, err, want)
	}
}

func TestParseYear(t *testing.T) {
	for _, value := range []string{"", "25", "20x5", "20250", "-202", " 2025", "\uff12\uff10\uff12\uff15"} {
		if _, err := ParseYear(value); err != ErrInvalidYear {
			t.Fatalf("ParseYear(%q) error = %v; want ErrInvalidYear", value, err)
		}
	}
	if year, err := ParseYear("2999"); err != nil || year != 2999 {
		t.Fatalf("ParseYear(2999) = %d, %v", year, err)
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

func TestMemoriesCursorStartsBeforeADayInTheTimeZone(t *testing.T) {
	encoded, err := MemoriesCursor("", "2026-12-02", "Asia/Taipei")
	if err != nil {
		t.Fatal(err)
	}
	decoded, err := DecodeCursor(encoded, "Asia/Taipei")
	want := Cursor{JournalBefore: stringPointer("2026-12-02"), ThoughtBefore: &ThoughtPosition{CreatedAt: "2026-12-01T15:59:59.999Z", ID: 9007199254740991}}
	if err != nil || !reflect.DeepEqual(decoded, want) {
		t.Fatalf("MemoriesCursor decodes to %#v, %v; want %#v", decoded, err, want)
	}
	if got, err := MemoriesCursor("opaque", "2026-12-02", "Asia/Taipei"); got != "opaque" || err != nil {
		t.Fatalf("a cursor must win over before: %q, %v", got, err)
	}
	if got, err := MemoriesCursor("", "", "UTC"); got != "" || err != nil {
		t.Fatalf("no before must start at the newest: %q, %v", got, err)
	}
	for _, before := range []string{"2026-13-01", "2026-12-2", "x"} {
		if _, err := MemoriesCursor("", before, "UTC"); !errors.Is(err, ErrInvalidDate) {
			t.Fatalf("MemoriesCursor(%q) error = %v", before, err)
		}
	}
	if _, err := MemoriesCursor("", "2026-12-02", "Not/AZone"); !errors.Is(err, ErrInvalidTimeZone) {
		t.Fatalf("invalid zone error = %v", err)
	}
}

func TestParseOnThisDayBuildsDaysAndRejectsAmbiguousZones(t *testing.T) {
	days := map[string][]string{
		"2027-02-28": {"02-28", "02-29"},
		"2028-02-28": {"02-28"},
		"2028-02-29": {"02-29"},
	}
	for date, want := range days {
		got, err := ParseOnThisDay(date, "UTC")
		if err != nil || !reflect.DeepEqual(got.Days, want) {
			t.Fatalf("ParseOnThisDay(%s).Days = %#v, %v; want %#v", date, got.Days, err, want)
		}
	}
	tokyo, err := ParseOnThisDay("2026-11-04", "Asia/Tokyo")
	if err != nil {
		t.Fatal(err)
	}
	if got := tokyo.Before.Format(time.RFC3339); got != "2026-11-04T00:00:00+09:00" {
		t.Fatalf("Before = %s", got)
	}
	if got := tokyo.BeforeDate.Format(time.DateOnly); got != "2026-11-04" || tokyo.TimeZone != "Asia/Tokyo" || !reflect.DeepEqual(tokyo.Days, []string{"11-04"}) {
		t.Fatalf("ParseOnThisDay = %#v", tokyo)
	}
	if _, err := ParseOnThisDay("2026-02-30", "UTC"); err != ErrInvalidDate {
		t.Fatalf("bad date error = %v", err)
	}
	for _, zone := range []string{"Nowhere/Zone", "Local", "CET", ""} {
		if _, err := ParseOnThisDay("2026-11-04", zone); err != ErrInvalidTimeZone {
			t.Fatalf("ParseOnThisDay(%q) error = %v", zone, err)
		}
	}
	for _, zone := range []string{"UTC", "Europe/London"} {
		if _, err := ParseOnThisDay("2026-11-04", zone); err != nil {
			t.Fatalf("ParseOnThisDay(%q) error = %v", zone, err)
		}
	}
}

func TestOnThisDayCandidatesCoverEveryYearOfData(t *testing.T) {
	day := func(value string) time.Time {
		parsed, err := time.Parse(time.DateOnly, value)
		if err != nil {
			t.Fatal(err)
		}
		return parsed
	}
	dates := func(values []time.Time) []string {
		out := []string{}
		for _, value := range values {
			out = append(out, value.Format(time.DateOnly))
		}
		return out
	}
	feb28, err := ParseOnThisDay("2027-02-28", "Asia/Tokyo")
	if err != nil {
		t.Fatal(err)
	}
	if got, want := dates(feb28.EntryDates(day("2023-06-01"), day("2030-01-01"))), []string{"2026-02-28", "2025-02-28", "2024-02-28", "2024-02-29", "2023-02-28"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("Feb 28 entry dates = %v, want %v", got, want)
	}
	spans := feb28.ThoughtSpans(day("2024-01-01"), day("2025-06-01"))
	if len(spans) != 4 || !spans[0].Start.Equal(day("2026-02-27")) || !spans[0].End.Equal(day("2026-03-02")) ||
		!spans[2].Start.Equal(day("2024-02-27")) || !spans[2].End.Equal(day("2024-03-02")) || !spans[3].Start.Equal(day("2023-02-27")) {
		t.Fatalf("Feb 28 thought spans = %v", spans)
	}
	for index := 1; index < len(spans); index++ {
		if !spans[index].End.Before(spans[index-1].Start) {
			t.Fatalf("thought spans overlap: %v", spans)
		}
	}
	feb29, err := ParseOnThisDay("2028-02-29", "UTC")
	if err != nil {
		t.Fatal(err)
	}
	if got, want := dates(feb29.EntryDates(day("2019-01-01"), day("2028-03-01"))), []string{"2024-02-29", "2020-02-29"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("Feb 29 entry dates = %v, want %v", got, want)
	}
	if got := feb29.ThoughtSpans(day("2026-01-01"), day("2026-06-01")); len(got) != 0 {
		t.Fatalf("Feb 29 spans without a leap year = %v", got)
	}
	if got := feb28.EntryDates(day("2027-03-01"), day("2027-03-01")); len(got) != 0 {
		t.Fatalf("entry dates after the request = %v", got)
	}
}

func TestMergeMemoriesOrdersKindsAndPaginates(t *testing.T) {
	entries := []JournalRow{{Date: "2026-09-11", Words: 3, Excerpt: "e1.journal"}}
	thoughtRows := []ThoughtRow{
		{ID: 2, CreatedAt: "2026-09-10T16:30:00.000Z", Title: stringPointer("Midnight"), TypeName: "Ideas", Excerpt: "e1.thought"},
		{ID: 1, CreatedAt: "2026-09-10T15:30:00.000Z", Title: nil, TypeName: "Uncategorized", Excerpt: "e1.earlier"},
	}
	for id := int64(3); id <= 22; id++ {
		thoughtRows = append(thoughtRows, ThoughtRow{ID: id, CreatedAt: "2026-08-01T01:00:00.000Z", TypeName: "Uncategorized", Excerpt: "e1.old"})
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
	if page.Items[0].WordCount == nil || *page.Items[0].WordCount != 3 || page.Items[0].Excerpt != "e1.journal" || page.Items[1].Excerpt != "e1.thought" {
		t.Fatalf("journal item = %#v", page.Items[0])
	}
}

func stringPointer(value string) *string { return &value }

func TestTimeZoneRule(t *testing.T) {
	for _, zone := range []string{"UTC", "Asia/Taipei"} {
		if got, err := TimeZone(zone); err != nil || got == nil {
			t.Fatalf("TimeZone(%q) = %v, %v", zone, got, err)
		}
	}
	for _, zone := range []string{"", "CET", "Local", "Nowhere/Zone", "Europe/" + strings.Repeat("a", 94)} {
		if _, err := TimeZone(zone); err != ErrInvalidTimeZone {
			t.Fatalf("TimeZone(%q) error = %v", zone, err)
		}
	}
}
