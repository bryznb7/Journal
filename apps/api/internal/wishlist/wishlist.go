package wishlist

import (
	"bytes"
	"encoding/json"
	"errors"
	"math"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"daybook/api/internal/daily"
)

var (
	ErrInvalidItem           = errors.New("Invalid wishlist item.")
	ErrInvalidTitle          = errors.New("Invalid wishlist title.")
	ErrInvalidCategory       = errors.New("Invalid wishlist category.")
	ErrInvalidProgress       = errors.New("Invalid wishlist progress.")
	ErrInvalidDate           = errors.New("Invalid date")
	ErrInvalidEndDate        = errors.New("Invalid date range.")
	ErrInvalidDateRange      = errors.New("Invalid date range.")
	ErrInvalidCompletionDate = errors.New("Invalid completion date.")
	ErrInvalidDropDate       = errors.New("Invalid drop date.")
	ErrInvalidStatus         = errors.New("Invalid wishlist status.")
	ErrMissing               = errors.New("Wishlist item not found.")
)

type Input struct {
	Title       string
	Notes       string
	Category    string
	Progress    int32
	StartsOn    string
	EndsOn      string
	CompletedAt *string
	DroppedAt   *string
}

type WishlistItem struct {
	ID          int64   `json:"id"`
	Title       string  `json:"title"`
	Notes       string  `json:"notes"`
	Category    string  `json:"category"`
	Progress    int32   `json:"progress"`
	StartsOn    string  `json:"startsOn"`
	EndsOn      string  `json:"endsOn"`
	CompletedAt *string `json:"completedAt"`
	DroppedAt   *string `json:"droppedAt"`
	CreatedAt   string  `json:"createdAt"`
	UpdatedAt   string  `json:"updatedAt"`
	State       string  `json:"state"`
}

func ParseInput(object map[string]json.RawMessage) (Input, error) {
	title, ok := requiredString(object["title"])
	if !ok {
		return Input{}, ErrInvalidItem
	}
	title = trim(title)
	if title == "" || utf8.RuneCountInString(title) > 200 {
		return Input{}, ErrInvalidTitle
	}
	notes, err := optionalString(object, "notes", "", ErrInvalidItem)
	if err != nil {
		return Input{}, err
	}
	category, err := optionalString(object, "category", "Uncategorized", ErrInvalidCategory)
	if err != nil {
		return Input{}, err
	}
	category = trim(category)
	if category == "" || utf8.RuneCountInString(category) > 50 {
		return Input{}, ErrInvalidCategory
	}
	progress, err := progressValue(object["progress"])
	if err != nil {
		return Input{}, err
	}
	startsOn, ok := requiredString(object["startsOn"])
	if !ok {
		return Input{}, ErrInvalidDate
	}
	if _, err := daily.Date(startsOn); err != nil {
		return Input{}, ErrInvalidDate
	}
	endsOn, ok := requiredString(object["endsOn"])
	if !ok {
		return Input{}, ErrInvalidEndDate
	}
	if _, err := daily.Date(endsOn); err != nil {
		return Input{}, ErrInvalidEndDate
	}
	if endsOn < startsOn {
		return Input{}, ErrInvalidDateRange
	}
	completedAt, err := timestampValue(object["completedAt"], ErrInvalidCompletionDate)
	if err != nil {
		return Input{}, err
	}
	droppedAt, err := timestampValue(object["droppedAt"], ErrInvalidDropDate)
	if err != nil {
		return Input{}, err
	}
	if completedAt != nil && droppedAt != nil {
		return Input{}, ErrInvalidStatus
	}
	return Input{
		Title: title, Notes: notes, Category: category, Progress: progress, StartsOn: startsOn, EndsOn: endsOn,
		CompletedAt: completedAt, DroppedAt: droppedAt,
	}, nil
}

func State(input Input, today string) string {
	if input.CompletedAt != nil {
		return "complete"
	}
	if input.DroppedAt != nil {
		return "dropped"
	}
	if today < input.StartsOn {
		return "upcoming"
	}
	if today <= input.EndsOn {
		return "active"
	}
	return "overdue"
}

func requiredString(raw json.RawMessage) (string, bool) {
	if len(raw) == 0 || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return "", false
	}
	var value string
	if json.Unmarshal(raw, &value) != nil {
		return "", false
	}
	return value, true
}

func optionalString(object map[string]json.RawMessage, key, fallback string, invalid error) (string, error) {
	raw, ok := object[key]
	if !ok || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return fallback, nil
	}
	value, ok := requiredString(raw)
	if !ok {
		return "", invalid
	}
	return value, nil
}

func progressValue(raw json.RawMessage) (int32, error) {
	if len(raw) == 0 || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return 0, nil
	}
	var value float64
	if json.Unmarshal(raw, &value) != nil || math.Trunc(value) != value || value < 0 || value > 100 {
		return 0, ErrInvalidProgress
	}
	return int32(value), nil
}

func timestampValue(raw json.RawMessage, invalid error) (*string, error) {
	if len(raw) == 0 || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return nil, nil
	}
	value, ok := requiredString(raw)
	if !ok {
		return nil, invalid
	}
	parsed, err := time.Parse("2006-01-02T15:04:05.000Z", value)
	if err != nil || parsed.UTC().Format("2006-01-02T15:04:05.000Z") != value {
		return nil, invalid
	}
	return &value, nil
}

func trim(value string) string {
	return strings.TrimFunc(value, func(r rune) bool { return unicode.IsSpace(r) || r == '\ufeff' })
}
