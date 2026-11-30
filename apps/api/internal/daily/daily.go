package daily

import (
	"bytes"
	"encoding/json"
	"errors"
	"strings"
	"time"
	"unicode"
)

var (
	ErrInvalidDate  = errors.New("Date must be a real YYYY-MM-DD value.")
	ErrInvalidEntry = errors.New("Content must be text.")
)

type DailyEntry struct {
	Date        string  `json:"date"`
	Content     string  `json:"content"`
	CreatedAt   *string `json:"createdAt"`
	UpdatedAt   *string `json:"updatedAt"`
	OtherDevice bool    `json:"otherDevice,omitempty"`
}

type JournalVersion struct {
	Content string `json:"content"`
	SavedAt string `json:"savedAt"`
}

type Streak struct {
	Count  int     `json:"count"`
	EndsOn *string `json:"endsOn"`
}

func Date(value string) (time.Time, error) {
	date, err := time.Parse(time.DateOnly, value)
	if err != nil || date.Format(time.DateOnly) != value {
		return time.Time{}, ErrInvalidDate
	}
	return date, nil
}

func Month(value string) (time.Time, time.Time, error) {
	start, err := time.Parse("2006-01", value)
	if err != nil || start.Format("2006-01") != value {
		return time.Time{}, time.Time{}, ErrInvalidDate
	}
	return start, start.AddDate(0, 1, 0), nil
}

func Content(object map[string]json.RawMessage) (string, error) {
	raw := bytes.TrimSpace(object["content"])
	if len(raw) == 0 || raw[0] != '"' {
		return "", ErrInvalidEntry
	}
	var content string
	// PostgreSQL text cannot store NUL, so it would fail every autosave as a storage error.
	if json.Unmarshal(raw, &content) != nil || strings.ContainsRune(content, 0) {
		return "", ErrInvalidEntry
	}
	return content, nil
}

func TrimBlank(value string) string {
	return strings.TrimFunc(value, func(r rune) bool { return unicode.IsSpace(r) || r == '\ufeff' })
}

const timestampLayout = "2006-01-02T15:04:05.000Z"

func Timestamp(value string) (time.Time, bool) {
	parsed, err := time.Parse(timestampLayout, value)
	return parsed, err == nil && parsed.UTC().Format(timestampLayout) == value
}

func SaveOptions(object map[string]json.RawMessage) (*string, bool, error) {
	var base *string
	var snapshot bool
	if raw := bytes.TrimSpace(object["base"]); len(raw) > 0 && !bytes.Equal(raw, []byte("null")) {
		var value string
		if json.Unmarshal(raw, &value) != nil {
			return nil, false, ErrInvalidEntry
		}
		base = &value
	}
	if raw := bytes.TrimSpace(object["snapshot"]); len(raw) > 0 && !bytes.Equal(raw, []byte("null")) {
		if json.Unmarshal(raw, &snapshot) != nil {
			return nil, false, ErrInvalidEntry
		}
	}
	return base, snapshot, nil
}

func CalculateStreak(dates []string, today string) Streak {
	todayDate, err := Date(today)
	if err != nil {
		return Streak{}
	}
	filtered := make([]string, 0, len(dates))
	for _, date := range dates {
		if date <= today {
			filtered = append(filtered, date)
		}
	}
	if len(filtered) == 0 {
		return Streak{}
	}

	yesterday := todayDate.AddDate(0, 0, -1).Format(time.DateOnly)
	expected := today
	if filtered[0] != today {
		expected = yesterday
	}
	count := 0
	for _, date := range filtered {
		if date != expected {
			break
		}
		count++
		parsed, _ := Date(expected)
		expected = parsed.AddDate(0, 0, -1).Format(time.DateOnly)
	}
	if count == 0 {
		return Streak{}
	}
	endsOn := yesterday
	if filtered[0] == today {
		endsOn = today
	}
	return Streak{Count: count, EndsOn: &endsOn}
}
