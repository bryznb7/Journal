package daily

import (
	"encoding/base64"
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

func sealed(text string) string {
	return "e1." + base64.RawURLEncoding.EncodeToString(append(make([]byte, 28), text...))
}

func TestSealedEntryNeedsEnvelopesAndWordsAndIgnoresExtraKeys(t *testing.T) {
	quote := func(value string) json.RawMessage {
		encoded, _ := json.Marshal(value)
		return encoded
	}
	valid := func() map[string]json.RawMessage {
		return map[string]json.RawMessage{
			"content": quote(sealed("written")), "excerpt": quote(sealed("written")), "words": json.RawMessage(`1`), "extra": json.RawMessage(`true`),
		}
	}
	entry, err := SealedEntry(valid())
	if err != nil || entry != (Sealed{Content: sealed("written"), Excerpt: sealed("written"), Words: 1}) {
		t.Fatalf("SealedEntry = %#v, %v", entry, err)
	}
	for name, change := range map[string][2]any{
		"no content":     {"content", nil},
		"null content":   {"content", json.RawMessage(`null`)},
		"number content": {"content", json.RawMessage(`7`)},
		"plain content":  {"content", quote("written")},
		"short envelope": {"content", quote("e1.AAAA")},
		"bad alphabet":   {"content", quote(sealed("written") + "+")},
		"too long":       {"content", quote(sealed(strings.Repeat("x", MaxDayBytes+1)))},
		"no excerpt":     {"excerpt", nil},
		"plain excerpt":  {"excerpt", quote("written")},
		"long excerpt":   {"excerpt", quote(sealed(strings.Repeat("x", 4*320+1)))},
		"no words":       {"words", nil},
		"text words":     {"words", quote("1")},
		"negative words": {"words", json.RawMessage(`-1`)},
	} {
		object := valid()
		if change[1] == nil {
			delete(object, change[0].(string))
		} else {
			object[change[0].(string)] = change[1].(json.RawMessage)
		}
		if _, err := SealedEntry(object); !errors.Is(err, ErrInvalidEntry) {
			t.Fatalf("%s: SealedEntry error = %v", name, err)
		}
	}
}

func TestTrimBlankRemovesUnicodeSpaceAndByteOrderMark(t *testing.T) {
	if got := TrimBlank("\ufeff\u3000 a b\u00a0\t\ufeff"); got != "a b" {
		t.Fatalf("TrimBlank = %q", got)
	}
}

func TestTimestampAcceptsOnlyCanonicalMillisecondUTC(t *testing.T) {
	got, ok := Timestamp("2026-09-02T12:00:00.123Z")
	if !ok || !got.Equal(time.Date(2026, 9, 2, 12, 0, 0, 123e6, time.UTC)) {
		t.Fatalf("Timestamp = %v, %v", got, ok)
	}
	for _, value := range []string{"", "2026-09-02T12:00:00Z", "2026-09-02T12:00:00.1234Z", "2026-02-30T12:00:00.000Z", "2026-09-02T12:00:00.000+00:00"} {
		if _, ok := Timestamp(value); ok {
			t.Fatalf("Timestamp(%q) succeeded", value)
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
