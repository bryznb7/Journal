package daily

import (
	"bytes"
	"encoding/json"
	"errors"
	"time"
)

var (
	ErrInvalidDate  = errors.New("Date must be a real YYYY-MM-DD value.")
	ErrInvalidEntry = errors.New("Content must be text.")
)

type DailyEntry struct {
	Date      string  `json:"date"`
	Content   string  `json:"content"`
	CreatedAt *string `json:"createdAt"`
	UpdatedAt *string `json:"updatedAt"`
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
	if json.Unmarshal(raw, &content) != nil {
		return "", ErrInvalidEntry
	}
	return content, nil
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
