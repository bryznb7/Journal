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

	ErrInvalidMood      = errors.New("Mood must be a whole number from 1 to 5.")
	ErrInvalidDateRange = errors.New("Invalid date range.")
)

const MaxMoodDays = 371 // the year heatmap's worst case (lib/activity.ts heatmapDays)

type Mood struct {
	Date string `json:"date"`
	Mood int    `json:"mood"`
}

type DailyEntry struct {
	Date      string  `json:"date"`
	Content   string  `json:"content"`
	CreatedAt *string `json:"createdAt"`
	UpdatedAt *string `json:"updatedAt"`
	// OtherDevice is set only on a save response when another writer replaced the base.
	OtherDevice bool `json:"otherDevice,omitempty"`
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
	if json.Unmarshal(raw, &content) != nil {
		return "", ErrInvalidEntry
	}
	return content, nil
}

// ParseMood accepts exactly {"mood": n} with n a JSON integer from 1 to 5; null decodes to 0 and fails the range check.
func ParseMood(object map[string]json.RawMessage) (int, error) {
	var mood int
	if len(object) != 1 || json.Unmarshal(object["mood"], &mood) != nil || mood < 1 || mood > 5 {
		return 0, ErrInvalidMood
	}
	return mood, nil
}

// MoodRange validates an inclusive from..to date range of at most MaxMoodDays days.
func MoodRange(from, to string) error {
	start, err := Date(from)
	if err != nil {
		return err
	}
	end, err := Date(to)
	if err != nil {
		return err
	}
	if end.Before(start) || int(end.Sub(start)/(24*time.Hour))+1 > MaxMoodDays {
		return ErrInvalidDateRange
	}
	return nil
}

// SaveOptions reads the optional "base" (string) and "snapshot" (bool) keys; missing or null means absent.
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
