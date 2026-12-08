package journalimport

import (
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"

	"daybook/api/internal/daily"
)

func object(t *testing.T, body string) map[string]json.RawMessage {
	t.Helper()
	var value map[string]json.RawMessage
	if err := json.Unmarshal([]byte(body), &value); err != nil {
		t.Fatal(err)
	}
	return value
}

func body(entries string) string {
	return `{"entries":` + entries + `,"policy":"skip","dryRun":true}`
}

func days(count int, content string) string {
	items := make([]string, count)
	start := time.Date(2000, 1, 1, 0, 0, 0, 0, time.UTC)
	for index := range items {
		items[index] = fmt.Sprintf(`{"date":%q,"content":%q}`, start.AddDate(0, 0, index).Format(time.DateOnly), content)
	}
	return "[" + strings.Join(items, ",") + "]"
}

func TestParseRefusesEachInvalidImportWithItsOwnMessage(t *testing.T) {
	const today = "2026-12-07"
	for _, test := range []struct{ body, message string }{
		{`{"entries":[],"policy":"skip"}`, "Import must have entries, policy and dryRun."},
		{`{"entries":[],"policy":"skip","dryRun":true,"extra":1}`, "Import must have entries, policy and dryRun."},
		{`{"entries":[{"date":"2026-01-01","content":"a"}],"policy":"overwrite","dryRun":true}`, "Import policy must be skip, merge or replace."},
		{`{"entries":[{"date":"2026-01-01","content":"a"}],"policy":1,"dryRun":true}`, "Import policy must be skip, merge or replace."},
		{`{"entries":[{"date":"2026-01-01","content":"a"}],"policy":null,"dryRun":true}`, "Import policy must be skip, merge or replace."},
		{`{"entries":[{"date":"2026-01-01","content":"a"}],"policy":"skip","dryRun":"yes"}`, "Import dryRun must be true or false."},
		{`{"entries":[{"date":"2026-01-01","content":"a"}],"policy":"skip","dryRun":null}`, "Import dryRun must be true or false."},
		{body(`{}`), "Import must have 1 to 5000 days."},
		{body(`null`), "Import must have 1 to 5000 days."},
		{body(`[]`), "Import must have 1 to 5000 days."},
		{body(days(MaxEntries+1, "a")), "Import must have 1 to 5000 days."},
		{body(`[{"date":"2026-01-01","content":"a","extra":1}]`), "Import contains an invalid day."},
		{body(`[{"date":"2026-01-01"}]`), "Import contains an invalid day."},
		{body(`[{"date":20260101,"content":"a"}]`), "Import contains an invalid day."},
		{body(`[{"date":"2026-01-01","content":5}]`), "Import contains an invalid day."},
		{body(`[{"date":"2026-01-01","content":null}]`), "Import contains an invalid day."},
		{body(`["2026-01-01"]`), "Import contains an invalid day."},
		{body(`[{"date":"2023-02-30","content":"a"}]`), "Import contains an invalid date."},
		{body(`[{"date":"2026-1-01","content":"a"}]`), "Import contains an invalid date."},
		{body(`[{"date":"2026-12-09","content":"a"}]`), "Import contains a date in the future."},
		{body(`[{"date":"2026-01-01","content":"a"},{"date":"2026-01-01","content":"b"}]`), "Import contains the same date twice."},
		{body(`[{"date":"2026-01-01","content":"a\u0000b"}]`), "Import contains text Dearo cannot store."},
		{body(`[{"date":"2026-01-01","content":" \t\n\u3000\ufeff"}]`), "Import contains a day with no text."},
		{body(`[{"date":"2026-01-01","content":"` + strings.Repeat("a", daily.MaxDayBytes-1) + `"}]`), "Import contains a day longer than one journal page can hold."},
		{body(`[{"date":"2026-01-01","content":"` + strings.Repeat(`\"`, daily.MaxDayBytes/2) + `"}]`), "Import contains a day longer than one journal page can hold."},
	} {
		_, err := Parse(object(t, test.body), today)
		if !errors.Is(err, ErrInvalidImport) || err.Error() != test.message {
			t.Fatalf("Parse(%.120s) = %v, want %q", test.body, err, test.message)
		}
	}
}

func TestParseAcceptsTomorrowFiveThousandDaysAndTheLargestDay(t *testing.T) {
	request, err := Parse(object(t, `{"entries":[{"date":"2026-12-08","content":" kept as sent \n"}],"policy":"replace","dryRun":false}`), "2026-12-07")
	if err != nil || request.DryRun || request.Policy != Replace || !reflect.DeepEqual(request.Entries, []Entry{{Date: "2026-12-08", Content: " kept as sent \n"}}) {
		t.Fatalf("tomorrow = %#v, %v", request, err)
	}
	request, err = Parse(object(t, body(days(MaxEntries, "day"))), "2026-12-07")
	if err != nil || len(request.Entries) != MaxEntries || !request.DryRun || request.Policy != Skip {
		t.Fatalf("5000 days = %d, %v", len(request.Entries), err)
	}
	largest := strings.Repeat("a", daily.MaxDayBytes-2)
	if request, err = Parse(object(t, body(`[{"date":"2026-01-01","content":"`+largest+`"}]`)), "2026-12-07"); err != nil || request.Entries[0].Content != largest {
		t.Fatalf("the largest day: %v", err)
	}
	if _, err := Parse(object(t, body(`[{"date":"2026-01-01","content":"a"}]`)), "not a date"); err == nil || errors.Is(err, ErrInvalidImport) {
		t.Fatalf("a broken today must not read as the client's error: %v", err)
	}
}

func TestClassifyAppliesEachPolicyToEachKindOfDay(t *testing.T) {
	stored := map[string]string{
		"2026-01-02": " \n\ufeff",
		"2026-01-03": "Same text\n",
		"2026-01-04": "Mine",
		"2026-01-05": "Mine and more",
		"2026-01-06": "Mine",
	}
	entries := []Entry{
		{Date: "2026-01-01", Content: "New day"},
		{Date: "2026-01-02", Content: "Over blank"},
		{Date: "2026-01-03", Content: "  Same text"},
		{Date: "2026-01-04", Content: "Theirs\n"},
		{Date: "2026-01-05", Content: "and more"},
		{Date: "2026-01-06", Content: "Mine\n\nTheirs"},
	}
	for _, test := range []struct {
		policy Policy
		result Result
		writes []Write
	}{
		{Skip, Result{Created: 2, Skipped: 3, Identical: 1, TooLong: []string{}}, []Write{
			{Date: "2026-01-01", Content: "New day"}, {Date: "2026-01-02", Content: "Over blank"},
		}},
		{Replace, Result{Created: 2, Replaced: 3, Identical: 1, TooLong: []string{}}, []Write{
			{Date: "2026-01-01", Content: "New day"}, {Date: "2026-01-02", Content: "Over blank"},
			{Date: "2026-01-04", Content: "Theirs\n", Copy: true}, {Date: "2026-01-05", Content: "and more", Copy: true},
			{Date: "2026-01-06", Content: "Mine\n\nTheirs", Copy: true},
		}},
		{Merge, Result{Created: 2, Merged: 2, Identical: 2, TooLong: []string{}}, []Write{
			{Date: "2026-01-01", Content: "New day"}, {Date: "2026-01-02", Content: "Over blank"},
			{Date: "2026-01-04", Content: "Mine\n\nTheirs\n", Copy: true}, {Date: "2026-01-06", Content: "Mine\n\nTheirs", Copy: true},
		}},
	} {
		outcome := Classify(stored, entries, test.policy)
		if !reflect.DeepEqual(outcome.Result, test.result) || !reflect.DeepEqual(outcome.Writes, test.writes) {
			t.Fatalf("%s: result %#v writes %#v", test.policy, outcome.Result, outcome.Writes)
		}
	}
}

func TestClassifyCountsGrowthInStorageCounterUnits(t *testing.T) {
	stored := map[string]string{"2026-01-02": "  ", "2026-01-03": "Mine"}
	entries := []Entry{{Date: "2026-01-01", Content: "é"}, {Date: "2026-01-02", Content: "Over"}, {Date: "2026-01-03", Content: "Theirs"}}
	if got := Classify(stored, entries, Skip).Bytes; got != (2+256)+(4-2) {
		t.Fatalf("skip growth = %d", got)
	}
	if got := Classify(stored, entries, Replace).Bytes; got != (2+256)+(4-2)+(6-4)+(4+256) {
		t.Fatalf("replace growth = %d", got)
	}
	if got := Classify(stored, entries, Merge).Bytes; got != int64((2+256)+(4-2)+(len("Mine\n\nTheirs")-4)+(4+256)) {
		t.Fatalf("merge growth = %d", got)
	}
}

func TestClassifyLeavesAJoinedDayThatWouldNotFitAsTooLong(t *testing.T) {
	half := strings.Repeat("日", daily.MaxDayBytes/6)
	other := strings.Repeat("語", daily.MaxDayBytes/6)
	stored := map[string]string{"2026-01-02": half}
	outcome := Classify(stored, []Entry{{Date: "2026-01-02", Content: half + "x" + half}}, Merge)
	if len(outcome.Writes) != 1 || outcome.Writes[0].Content != half+"x"+half || outcome.Result.Merged != 1 || !reflect.DeepEqual(outcome.Result.TooLong, []string{}) {
		t.Fatalf("an import that holds the stored text is written as sent: %d writes, %#v", len(outcome.Writes), outcome.Result)
	}
	outcome = Classify(stored, []Entry{{Date: "2026-01-02", Content: other}}, Merge)
	if len(outcome.Writes) != 0 || !reflect.DeepEqual(outcome.Result.TooLong, []string{"2026-01-02"}) || outcome.Bytes != 0 {
		t.Fatalf("joined over the bound = %d writes, %#v", len(outcome.Writes), outcome.Result)
	}
	if outcome = Classify(stored, []Entry{{Date: "2026-01-02", Content: other}}, Replace); outcome.Result.Replaced != 1 {
		t.Fatalf("replace never joins: %#v", outcome.Result)
	}
}

func TestPreviewsAnswerForEveryPolicyWithSortedConflicts(t *testing.T) {
	stored := map[string]string{"2026-01-03": "one two three", "2026-01-01": "four", "2026-01-02": "same"}
	preview := Previews(stored, []Entry{
		{Date: "2026-01-03", Content: "a b"}, {Date: "2026-01-02", Content: "same "}, {Date: "2026-01-01", Content: "five six"}, {Date: "2026-01-04", Content: "new"},
	})
	want := []Conflict{{Date: "2026-01-01", ExistingWords: 1, ImportedWords: 2}, {Date: "2026-01-03", ExistingWords: 3, ImportedWords: 2}}
	if !reflect.DeepEqual(preview.Conflicts, want) {
		t.Fatalf("conflicts = %#v", preview.Conflicts)
	}
	if preview.Skip.Skipped != 2 || preview.Replace.Replaced != 2 || preview.Merge.Merged != 2 || preview.Skip.Created != 1 || preview.Merge.Identical != 1 {
		t.Fatalf("plans = %#v", preview)
	}
	encoded, err := json.Marshal(Previews(map[string]string{}, []Entry{{Date: "2026-01-01", Content: "a"}}))
	if err != nil || !strings.Contains(string(encoded), `"conflicts":[]`) || !strings.Contains(string(encoded), `"skip":{"created":1,"merged":0,"replaced":0,"skipped":0,"identical":0,"tooLong":[],"bytes":257}`) {
		t.Fatalf("encoded = %s, %v", encoded, err)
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
	entries := []Entry{{Date: "a", Content: "1234"}, {Date: "b", Content: "56"}, {Date: "c", Content: "123456789"}, {Date: "d", Content: "1"}, {Date: "e", Content: "2"}, {Date: "f", Content: "3"}}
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
	sum := Result{Created: 1, TooLong: []string{}}.Add(Result{Merged: 2, TooLong: []string{}})
	if sum.Created != 1 || sum.Merged != 2 || sum.TooLong == nil {
		t.Fatalf("sum = %#v", sum)
	}
}
