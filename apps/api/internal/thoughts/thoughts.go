package thoughts

import (
	"bytes"
	"encoding/json"
	"errors"
	"math"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"daybook/api/internal/daily"
)

const maxSafeInteger = int64(9007199254740991)

var (
	ErrInvalidThoughtType = errors.New("Invalid thought type.")
	ErrInvalidThought     = errors.New("Invalid thought.")
	ErrInvalidTitle       = errors.New("Invalid title.")
	ErrThoughtTypeMissing = errors.New("Thought type not found.")
	ErrThoughtMissing     = errors.New("Thought not found.")
	ErrDuplicateType      = errors.New("A thought type with this name already exists.")
	ErrInvalidRange       = errors.New("Invalid date range.")
	ErrInvalidSearch      = errors.New("Invalid search.")
)

type ThoughtType struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

type Thought struct {
	ID        int64   `json:"id"`
	TypeID    *int64  `json:"typeId"`
	TypeName  string  `json:"typeName"`
	Title     *string `json:"title"`
	Content   string  `json:"content"`
	CreatedAt string  `json:"createdAt"`
	UpdatedAt string  `json:"updatedAt"`
}

type Input struct {
	TypeID  *int64
	Title   *string
	Content string
}

func ParseTypeName(object map[string]json.RawMessage) (string, error) {
	var name string
	if json.Unmarshal(object["name"], &name) != nil {
		return "", ErrInvalidThoughtType
	}
	name = daily.TrimBlank(name)
	if name == "" || utf8.RuneCountInString(name) > 50 || strings.ContainsRune(name, 0) {
		return "", ErrInvalidThoughtType
	}
	return name, nil
}

func ParseThought(object map[string]json.RawMessage) (Input, error) {
	var input Input
	rawContent, ok := object["content"]
	if !ok || isNull(rawContent) || json.Unmarshal(rawContent, &input.Content) != nil || strings.ContainsRune(input.Content, 0) {
		return Input{}, ErrInvalidThought
	}
	if raw, ok := object["title"]; ok && !isNull(raw) {
		var title string
		if json.Unmarshal(raw, &title) != nil || utf8.RuneCountInString(title) > 200 || strings.ContainsRune(title, 0) {
			return Input{}, ErrInvalidTitle
		}
		if title != "" {
			input.Title = &title
		}
	}
	if raw, ok := object["typeId"]; ok && !isNull(raw) {
		id, err := jsonID(raw)
		if err != nil {
			return Input{}, ErrInvalidThoughtType
		}
		input.TypeID = &id
	}
	return input, nil
}

func PositiveID(value string) (int64, error) {
	for _, digit := range value {
		if digit < '0' || digit > '9' {
			return 0, ErrInvalidThoughtType
		}
	}
	id, err := strconv.ParseInt(value, 10, 64)
	if err != nil || id < 1 || id > maxSafeInteger {
		return 0, ErrInvalidThoughtType
	}
	return id, nil
}

func NumericID(value string) (int64, error) {
	number, err := strconv.ParseFloat(value, 64)
	if err != nil || number < 1 || number > float64(maxSafeInteger) || math.Trunc(number) != number {
		return 0, ErrInvalidThoughtType
	}
	return int64(number), nil
}

// SearchQuery checks the GET /api/thoughts q value, which PostgreSQL would refuse if it held NUL.
func SearchQuery(value string) (string, error) {
	if strings.ContainsRune(value, 0) {
		return "", ErrInvalidSearch
	}
	return value, nil
}

func LikePattern(query string) string {
	query = strings.ToLower(query)
	query = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(query)
	return "%" + query + "%"
}

func ASCIIKey(value string) string {
	return strings.Map(func(r rune) rune {
		if r >= 'A' && r <= 'Z' {
			return r + ('a' - 'A')
		}
		return r
	}, value)
}

func jsonID(raw json.RawMessage) (int64, error) {
	var value float64
	if json.Unmarshal(raw, &value) != nil || value < 1 || value > float64(maxSafeInteger) || math.Trunc(value) != value {
		return 0, ErrInvalidThoughtType
	}
	return int64(value), nil
}

func isNull(raw json.RawMessage) bool {
	return bytes.Equal(bytes.TrimSpace(raw), []byte("null"))
}

type CreatedRange struct{ From, To time.Time }

func ParseCreatedRange(query url.Values) (*CreatedRange, error) {
	from, to := query.Get("from"), query.Get("to")
	if from == "" && to == "" {
		return nil, nil
	}
	if from == "" || to == "" || query.Get("q") != "" || query.Get("typeId") != "" {
		return nil, ErrInvalidRange
	}
	f, err := time.Parse(time.RFC3339Nano, from)
	if err != nil {
		return nil, ErrInvalidRange
	}
	t, err := time.Parse(time.RFC3339Nano, to)
	if err != nil || !f.Before(t) {
		return nil, ErrInvalidRange
	}
	return &CreatedRange{From: f, To: t}, nil
}
