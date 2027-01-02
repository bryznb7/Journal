package daily

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/url"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"nowment/api/internal/envelope"
)

var (
	ErrInvalidDate    = errors.New("Date must be a real YYYY-MM-DD value.")
	ErrInvalidRange   = errors.New("Invalid date range.")
	ErrInvalidEntry   = errors.New("Content must be encrypted text.")
	ErrVersionMissing = errors.New("Version not found.")
)

type DailyEntry struct {
	Date        string  `json:"date"`
	Content     string  `json:"content"`
	Place       *string `json:"place"`
	CreatedAt   *string `json:"createdAt"`
	UpdatedAt   *string `json:"updatedAt"`
	OtherDevice bool    `json:"otherDevice,omitempty"`
}

type JournalVersion struct {
	Content string `json:"content"`
	SavedAt string `json:"savedAt"`
}

type JournalVersionPreview struct {
	ID      int64  `json:"id"`
	SavedAt string `json:"savedAt"`
	Words   int    `json:"words"`
	Excerpt string `json:"excerpt"`
}

type JournalVersionText struct {
	ID      int64  `json:"id"`
	SavedAt string `json:"savedAt"`
	Content string `json:"content"`
}

const excerptRunes = 320

func Preview(content string) (int, string) {
	words, inWord, more := 0, false, false
	excerpt := make([]rune, 0, min(len(content), excerptRunes))
	keep := func(r rune) {
		if len(excerpt) < excerptRunes {
			excerpt = append(excerpt, r)
		} else {
			more = true
		}
	}
	for _, r := range content {
		if unicode.IsSpace(r) || r == '\ufeff' {
			inWord = false
			continue
		}
		if !inWord {
			inWord = true
			words++
			if words > 1 {
				keep(' ')
			}
		}
		keep(r)
	}
	if !more {
		return words, string(excerpt)
	}
	return words, strings.TrimRightFunc(string(excerpt[:excerptRunes-1]), unicode.IsSpace) + "…"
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

type Range struct{ From, To time.Time }

func ParseRange(query url.Values) (*Range, error) {
	if query.Get("from") == "" && query.Get("to") == "" {
		return nil, nil
	}
	from, err := Date(query.Get("from"))
	if err != nil {
		return nil, err
	}
	to, err := Date(query.Get("to"))
	if err != nil {
		return nil, err
	}
	if from.After(to) {
		return nil, ErrInvalidRange
	}
	return &Range{From: from, To: to}, nil
}

func Month(value string) (time.Time, time.Time, error) {
	start, err := time.Parse("2006-01", value)
	if err != nil || start.Format("2006-01") != value {
		return time.Time{}, time.Time{}, ErrInvalidDate
	}
	return start, start.AddDate(0, 1, 0), nil
}

type Sealed struct {
	Content string
	Excerpt string
	Words   int
}

func SealedEntry(object map[string]json.RawMessage) (Sealed, error) {
	content, ok := envelope.Field(object, "content", envelope.MaxDayBytes)
	if !ok {
		return Sealed{}, ErrInvalidEntry
	}
	excerpt, ok := envelope.Field(object, "excerpt", envelope.MaxExcerptBytes)
	if !ok {
		return Sealed{}, ErrInvalidEntry
	}
	words, ok := envelope.Words(object, "words")
	if !ok {
		return Sealed{}, ErrInvalidEntry
	}
	return Sealed{Content: content, Excerpt: excerpt, Words: words}, nil
}

func IsBlank(r rune) bool {
	return unicode.IsSpace(r) || r == '\ufeff'
}

func TrimBlank(value string) string {
	return strings.TrimFunc(value, IsBlank)
}

const MaxDayBytes = 2*1024*1024 - 1024

func SaveBodyBytes(content string) int {
	size := 2
	for _, r := range content {
		switch {
		case r == '"' || r == '\\' || r == '\n' || r == '\r' || r == '\t' || r == '\b' || r == '\f':
			size += 2
		case r < 0x20:
			size += 6
		default:
			size += utf8.RuneLen(r)
		}
	}
	return size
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
