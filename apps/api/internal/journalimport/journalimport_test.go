package journalimport

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"

	"daybook/api/internal/daily"
)

func sealed(text string) string {
	return "e1." + base64.RawURLEncoding.EncodeToString(append(make([]byte, 28), text...))
}

func object(t *testing.T, body string) map[string]json.RawMessage {
	t.Helper()
	var value map[string]json.RawMessage
	if err := json.Unmarshal([]byte(body), &value); err != nil {
		t.Fatal(err)
	}
	return value
}

func body(entries string) string {
	return `{"entries":` + entries + `,"dryRun":true}`
}

func day(date, action, content string, words int) string {
	return fmt.Sprintf(`{"date":%q,"action":%q,"content":%q,"excerpt":%q,"words":%d}`, date, action, content, sealed("excerpt"), words)
}

func days(count int) string {
	items := make([]string, count)
	start := time.Date(2000, 1, 1, 0, 0, 0, 0, time.UTC)
	for index := range items {
		items[index] = day(start.AddDate(0, 0, index).Format(time.DateOnly), "create", sealed("day"), 1)
	}
	return "[" + strings.Join(items, ",") + "]"
}

func TestParseRefusesEachInvalidImportWithItsOwnMessage(t *testing.T) {
	const today = "2026-12-07"
	good := day("2026-01-01", "create", sealed("a"), 1)
	for _, test := range []struct{ body, message string }{
		{`{"entries":[]}`, "Import must have entries and dryRun."},
		{`{"entries":[],"dryRun":true,"extra":1}`, "Import must have entries and dryRun."},
		{`{"entries":[` + good + `],"policy":"skip","dryRun":true}`, "Import must have entries and dryRun."},
		{`{"entries":[` + good + `],"dryRun":"yes"}`, "Import dryRun must be true or false."},
		{`{"entries":[` + good + `],"dryRun":null}`, "Import dryRun must be true or false."},
		{body(`{}`), "Import must have 1 to 5000 days."},
		{body(`null`), "Import must have 1 to 5000 days."},
		{body(`[]`), "Import must have 1 to 5000 days."},
		{body(days(MaxEntries + 1)), "Import must have 1 to 5000 days."},
		{body(`[` + strings.TrimSuffix(good, "}") + `,"extra":1}]`), "Import contains an invalid day."},
		{body(`[{"date":"2026-01-01","action":"create","content":"` + sealed("a") + `","words":1}]`), "Import contains an invalid day."},
		{body(`["2026-01-01"]`), "Import contains an invalid day."},
		{body(`[` + day("2026-01-01", "skip", sealed("a"), 1) + `]`), "Import contains an invalid day."},
		{body(`[` + strings.Replace(good, `"date":"2026-01-01"`, `"date":20260101`, 1) + `]`), "Import contains an invalid day."},
		{body(`[` + day("2023-02-30", "create", sealed("a"), 1) + `]`), "Import contains an invalid date."},
		{body(`[` + day("2026-1-01", "create", sealed("a"), 1) + `]`), "Import contains an invalid date."},
		{body(`[` + day("2026-12-09", "create", sealed("a"), 1) + `]`), "Import contains a date in the future."},
		{body(`[` + good + `,` + day("2026-01-01", "merge", sealed("b"), 1) + `]`), "Import contains the same date twice."},
		{body(`[` + day("2026-01-01", "create", "plain text", 2) + `]`), "Import contains a day Nowment cannot store."},
		{body(`[` + day("2026-01-01", "create", sealed(strings.Repeat("a", daily.MaxDayBytes+1)), 1) + `]`), "Import contains a day Nowment cannot store."},
		{body(`[` + day("2026-01-01", "create", sealed("a"), -1) + `]`), "Import contains a day Nowment cannot store."},
		{body(`[` + day("2026-01-01", "create", sealed(""), 0) + `]`), "Import contains a day with no text."},
	} {
		_, err := Parse(object(t, test.body), today)
		if !errors.Is(err, ErrInvalidImport) || err.Error() != test.message {
			t.Fatalf("Parse(%.160s) = %v, want %q", test.body, err, test.message)
		}
	}
}

func TestParseAcceptsTomorrowFiveThousandDaysAndTheLargestDay(t *testing.T) {
	request, err := Parse(object(t, `{"entries":[`+day("2026-12-08", "replace", sealed("kept"), 3)+`],"dryRun":false}`), "2026-12-07")
	want := []Entry{{Date: "2026-12-08", Action: Replace, Sealed: daily.Sealed{Content: sealed("kept"), Excerpt: sealed("excerpt"), Words: 3}}}
	if err != nil || request.DryRun || !reflect.DeepEqual(request.Entries, want) {
		t.Fatalf("tomorrow = %#v, %v", request, err)
	}
	request, err = Parse(object(t, body(days(MaxEntries))), "2026-12-07")
	if err != nil || len(request.Entries) != MaxEntries || !request.DryRun {
		t.Fatalf("5000 days = %d, %v", len(request.Entries), err)
	}
	largest := sealed(strings.Repeat("a", daily.MaxDayBytes))
	if request, err = Parse(object(t, body(`[`+day("2026-01-01", "merge", largest, 1)+`]`)), "2026-12-07"); err != nil || request.Entries[0].Sealed.Content != largest || request.Entries[0].Action != Merge {
		t.Fatalf("the largest day: %v", err)
	}
	if _, err := Parse(object(t, body(`[`+day("2026-01-01", "create", sealed("a"), 1)+`]`)), "not a date"); err == nil || errors.Is(err, ErrInvalidImport) {
		t.Fatalf("a broken today must not read as the client's error: %v", err)
	}
}

func TestPlanCountsActionsCopiesWrittenDaysAndCountsBytes(t *testing.T) {
	entry := func(date string, action Action, content string) Entry {
		return Entry{Date: date, Action: action, Sealed: daily.Sealed{Content: content, Excerpt: "ex", Words: 1}}
	}
	stored := map[string]Stored{
		"2026-01-02": {Bytes: 10, Words: 4},
		"2026-01-03": {Bytes: 6, Words: 0},
	}
	outcome := Plan(stored, []Entry{
		entry("2026-01-01", Create, "aaaa"),
		entry("2026-01-02", Merge, "bbbbbbbb"),
		entry("2026-01-03", Replace, "cc"),
	})
	if outcome.Result != (Result{Created: 1, Merged: 1, Replaced: 1}) {
		t.Fatalf("result = %#v", outcome.Result)
	}
	copies := []bool{}
	for _, write := range outcome.Writes {
		copies = append(copies, write.Copy)
	}
	if !reflect.DeepEqual(copies, []bool{false, true, false}) {
		t.Fatalf("copies = %v; only a stored day with words is copied", copies)
	}
	want := int64(6+rowBytes) + int64(10+rowBytes) + int64(4-6)
	if outcome.Bytes != want {
		t.Fatalf("bytes = %d, want %d", outcome.Bytes, want)
	}
	if outcome.Writes[1].Entry.Content != "bbbbbbbb" || outcome.Writes[1].Date != "2026-01-02" {
		t.Fatalf("write = %#v", outcome.Writes[1])
	}
}

func TestDatesRefuseRepeatsAndInvalidDates(t *testing.T) {
	if _, err := Dates([]Entry{{Date: "2026-01-01"}, {Date: "2026-01-01"}}); !errors.Is(err, ErrInvalidImport) {
		t.Fatalf("repeat = %v", err)
	}
	if _, err := Dates([]Entry{{Date: "2026-02-30"}}); !errors.Is(err, daily.ErrInvalidDate) {
		t.Fatalf("invalid = %v", err)
	}
	dates, err := Dates([]Entry{{Date: "2026-01-02"}})
	if err != nil || dates[0].Format(time.DateOnly) != "2026-01-02" {
		t.Fatalf("dates = %v, %v", dates, err)
	}
}

func TestChunksKeepOrderAndBoundBytesAndDays(t *testing.T) {
	entry := func(date, content string) Entry {
		return Entry{Date: date, Sealed: daily.Sealed{Content: content}}
	}
	entries := []Entry{entry("a", "1234"), entry("b", "56"), entry("c", "123456789"), entry("d", "1"), entry("e", "2"), entry("f", "3")}
	var got [][]string
	for _, chunk := range Chunks(entries, 6, 2) {
		var dates []string
		for _, entry := range chunk {
			dates = append(dates, entry.Date)
		}
		got = append(got, dates)
	}
	if want := [][]string{{"a", "b"}, {"c"}, {"d", "e"}, {"f"}}; !reflect.DeepEqual(got, want) {
		t.Fatalf("chunks = %v, want %v", got, want)
	}
	if chunks := Chunks(nil, 6, 2); len(chunks) != 0 {
		t.Fatalf("no entries gave %d chunks", len(chunks))
	}
	if sum := (Result{Created: 1, Replaced: 3}).Add(Result{Merged: 2, Replaced: 1}); sum != (Result{Created: 1, Merged: 2, Replaced: 4}) {
		t.Fatalf("sum = %#v", sum)
	}
}
