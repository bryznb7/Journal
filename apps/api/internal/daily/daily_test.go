package daily

import (
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestDateRejectsNonCanonicalAndImpossibleValues(t *testing.T) {
	for _, value := range []string{"2026-2-01", "2026-02-30", ""} {
		if _, err := Date(value); err == nil {
			t.Fatalf("Date(%q) succeeded", value)
		}
	}
	got, err := Date("2024-02-29")
	if err != nil || got.Format(time.DateOnly) != "2024-02-29" {
		t.Fatalf("Date(leap day) = %v, %v", got, err)
	}
}

func TestMonthReturnsExactUTCBounds(t *testing.T) {
	start, end, err := Month("2026-12")
	if err != nil || start.Format(time.DateOnly) != "2026-12-01" || end.Format(time.DateOnly) != "2027-01-01" {
		t.Fatalf("Month = %v, %v, %v", start, end, err)
	}
	for _, value := range []string{"2026-2", "2026-13", ""} {
		if _, _, err := Month(value); err == nil {
			t.Fatalf("Month(%q) succeeded", value)
		}
	}
}

func TestContentRequiresAStringAndIgnoresExtraKeys(t *testing.T) {
	content, err := Content(map[string]json.RawMessage{
		"content": json.RawMessage(`"written"`),
		"extra":   json.RawMessage(`true`),
	})
	if err != nil || content != "written" {
		t.Fatalf("Content = %q, %v", content, err)
	}
	for _, object := range []map[string]json.RawMessage{
		{},
		{"content": json.RawMessage(`null`)},
		{"content": json.RawMessage(`7`)},
	} {
		if _, err := Content(object); err == nil {
			t.Fatalf("Content(%s) succeeded", object["content"])
		}
	}
}

func TestSaveOptions(t *testing.T) {
	str := func(s string) *string { return &s }
	raw := func(pairs ...string) map[string]json.RawMessage {
		object := map[string]json.RawMessage{}
		for i := 0; i < len(pairs); i += 2 {
			object[pairs[i]] = json.RawMessage(pairs[i+1])
		}
		return object
	}
	tests := []struct {
		name        string
		object      map[string]json.RawMessage
		base        *string
		snapshot    bool
		wantInvalid bool
	}{
		{name: "empty", object: raw()},
		{name: "nulls", object: raw("base", "null", "snapshot", "null")},
		{name: "empty base and snapshot", object: raw("base", `""`, "snapshot", "true"), base: str(""), snapshot: true},
		{name: "timestamp base", object: raw("base", `"2026-11-07T09:15:02.123Z"`), base: str("2026-11-07T09:15:02.123Z")},
		{name: "numeric base", object: raw("base", "5"), wantInvalid: true},
		{name: "boolean base", object: raw("base", "true"), wantInvalid: true},
		{name: "string snapshot", object: raw("snapshot", `"yes"`), wantInvalid: true},
		{name: "numeric snapshot", object: raw("snapshot", "1"), wantInvalid: true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			base, snapshot, err := SaveOptions(test.object)
			if test.wantInvalid {
				if !errors.Is(err, ErrInvalidEntry) {
					t.Fatalf("SaveOptions err = %v, want ErrInvalidEntry", err)
				}
				return
			}
			if err != nil || snapshot != test.snapshot || !reflect.DeepEqual(base, test.base) {
				t.Fatalf("SaveOptions = %v, %v, %v", base, snapshot, err)
			}
		})
	}
}

func TestDailyEntryOmitsOtherDevice(t *testing.T) {
	plain, err := json.Marshal(DailyEntry{Date: "2026-09-02"})
	if err != nil || strings.Contains(string(plain), "otherDevice") {
		t.Fatalf("plain entry = %s, %v", plain, err)
	}
	flagged, err := json.Marshal(DailyEntry{Date: "2026-09-02", OtherDevice: true})
	if err != nil || !strings.HasSuffix(string(flagged), `,"otherDevice":true}`) {
		t.Fatalf("flagged entry = %s, %v", flagged, err)
	}
}

func TestCalculateStreakEndsTodayYesterdayOrAtZero(t *testing.T) {
	tests := []struct {
		name  string
		dates []string
		want  Streak
	}{
		{"today", []string{"2026-09-03", "2026-09-02", "2026-09-01"}, Streak{Count: 3, EndsOn: stringPointer("2026-09-03")}},
		{"yesterday", []string{"2026-09-02", "2026-09-01"}, Streak{Count: 2, EndsOn: stringPointer("2026-09-02")}},
		{"old gap", []string{"2026-09-01"}, Streak{}},
		{"future ignored", []string{"2026-09-10", "2026-09-03", "2026-09-02"}, Streak{Count: 2, EndsOn: stringPointer("2026-09-03")}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := CalculateStreak(test.dates, "2026-09-03"); !reflect.DeepEqual(got, test.want) {
				t.Fatalf("CalculateStreak = %#v, want %#v", got, test.want)
			}
		})
	}
}

func stringPointer(value string) *string { return &value }

func TestParseMood(t *testing.T) {
	for body, want := range map[string]int{`{"mood":1}`: 1, `{"mood":5}`: 5} {
		var object map[string]json.RawMessage
		if err := json.Unmarshal([]byte(body), &object); err != nil {
			t.Fatal(err)
		}
		if got, err := ParseMood(object); err != nil || got != want {
			t.Fatalf("ParseMood(%s) = %d, %v", body, got, err)
		}
	}
	for _, body := range []string{`{"mood":0}`, `{"mood":6}`, `{"mood":3.5}`, `{"mood":4.0}`, `{"mood":"4"}`, `{"mood":null}`, `{"mood":true}`, `{}`, `{"mood":4,"energy":2}`} {
		var object map[string]json.RawMessage
		if err := json.Unmarshal([]byte(body), &object); err != nil {
			t.Fatal(err)
		}
		got, err := ParseMood(object)
		if !errors.Is(err, ErrInvalidMood) || err.Error() != "Mood must be a whole number from 1 to 5." || got != 0 {
			t.Fatalf("ParseMood(%s) = %d, %v", body, got, err)
		}
	}
}

func TestMoodRange(t *testing.T) {
	for _, c := range []struct {
		from, to string
		want     error
	}{
		{"2026-11-01", "2026-11-07", nil},
		{"2026-11-08", "2026-11-08", nil},
		{"2026-01-01", "2027-01-06", nil},
		{"2026-01-01", "2027-01-07", ErrInvalidDateRange},
		{"2026-11-08", "2026-11-07", ErrInvalidDateRange},
		{"", "2026-11-07", ErrInvalidDate},
		{"2026-02-30", "2026-03-01", ErrInvalidDate},
		{"2026-11-01", "", ErrInvalidDate},
	} {
		if err := MoodRange(c.from, c.to); !errors.Is(err, c.want) {
			t.Fatalf("MoodRange(%q, %q) = %v, want %v", c.from, c.to, err, c.want)
		}
	}
	if ErrInvalidDateRange.Error() != "Invalid date range." {
		t.Fatalf("message = %q", ErrInvalidDateRange)
	}
}
