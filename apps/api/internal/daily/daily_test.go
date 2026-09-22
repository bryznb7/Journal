package daily

import (
	"encoding/json"
	"reflect"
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
