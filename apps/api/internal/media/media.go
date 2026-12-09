package media

import (
	"errors"
	"regexp"
	"time"

	"daybook/api/internal/envelope"
)

const (
	MaxFileBytes    = 25 * 1024 * 1024
	MaxThumbBytes   = 512 * 1024
	MaxAccountBytes = 1024 * 1024 * 1024
	MaxMetaBytes    = 1024
	MinCipherBytes  = 12 + 16
	MaxUploadBytes  = MaxFileBytes + MaxThumbBytes + 64*1024
	OrphanAge       = time.Hour
)

const (
	Photo = "photo"
	Audio = "audio"
)

var (
	ErrInvalid  = errors.New("Send one encrypted photo or audio clip.")
	ErrTooLarge = errors.New("That file is too large. Photos and audio can be up to 25 MiB each.")
	ErrFull     = errors.New("Your photos and audio are full (1 GiB). Delete some to add more.")
	ErrNotFound = errors.New("That photo or audio clip was not found.")
	ErrExists   = errors.New("That photo or audio clip is already saved.")
	ErrNoOwner  = errors.New("That thought was not found.")
)

var idPattern = regexp.MustCompile(`^[0-9a-f]{32}$`)

type Item struct {
	ID         string  `json:"id"`
	Kind       string  `json:"kind"`
	Date       *string `json:"date"`
	ThoughtID  *int64  `json:"thoughtId"`
	Bytes      int64   `json:"bytes"`
	ThumbBytes int64   `json:"thumbBytes"`
	Meta       string  `json:"meta"`
	CreatedAt  string  `json:"createdAt"`
}

type Usage struct {
	Used int64 `json:"used"`
	Cap  int64 `json:"cap"`
}

type Filter struct {
	Date      *string
	ThoughtID *int64
	From, To  *string
}

func ValidID(id string) bool {
	return idPattern.MatchString(id)
}

func ValidKind(kind string) bool {
	return kind == Photo || kind == Audio
}

func ValidMeta(meta string) bool {
	return envelope.Valid(meta, MaxMetaBytes)
}

func ValidDate(value string) bool {
	parsed, err := time.Parse(time.DateOnly, value)
	return err == nil && parsed.Format(time.DateOnly) == value
}
