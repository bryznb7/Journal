package thoughts

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"math"
	"net/url"
	"strconv"
	"time"

	"nowment/api/internal/envelope"
)

const maxSafeInteger = int64(9007199254740991)

var (
	ErrInvalidThoughtType = errors.New("Invalid thought type.")
	ErrInvalidThought     = errors.New("Invalid thought.")
	ErrInvalidTitle       = errors.New("Invalid title.")
	ErrThoughtTypeMissing = errors.New("Thought type not found.")
	ErrThoughtMissing     = errors.New("Thought not found.")
	ErrInvalidRange       = errors.New("Invalid date range.")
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
	Place     *string `json:"place"`
	CreatedAt string  `json:"createdAt"`
	UpdatedAt string  `json:"updatedAt"`
	Stamp     string  `json:"stamp"`
}

func Stamp(updatedAt string, place *string) string {
	version := updatedAt
	if place != nil {
		version += "\n" + *place
	}
	sum := sha256.Sum256([]byte(version))
	return base64.RawURLEncoding.EncodeToString(sum[:6])
}

type Input struct {
	TypeID  *int64
	Title   *string
	Content string
	Excerpt string
	Words   int
}

func ParseTypeName(object map[string]json.RawMessage) (string, error) {
	name, ok := envelope.Field(object, "name", envelope.MaxNameBytes)
	if !ok {
		return "", ErrInvalidThoughtType
	}
	return name, nil
}

func ParseThought(object map[string]json.RawMessage) (Input, error) {
	var input Input
	var ok bool
	if input.Content, ok = envelope.Field(object, "content", envelope.MaxDayBytes); !ok {
		return Input{}, ErrInvalidThought
	}
	if input.Excerpt, ok = envelope.Field(object, "excerpt", envelope.MaxExcerptBytes); !ok {
		return Input{}, ErrInvalidThought
	}
	if input.Words, ok = envelope.Words(object, "words"); !ok {
		return Input{}, ErrInvalidThought
	}
	if input.Title, ok = envelope.OptionalField(object, "title", envelope.MaxTitleBytes); !ok {
		return Input{}, ErrInvalidTitle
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
	if from == "" || to == "" || query.Get("typeId") != "" {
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
