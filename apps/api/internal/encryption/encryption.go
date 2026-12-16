package encryption

import (
	"bytes"
	"encoding/json"
	"errors"
	"time"

	"daybook/api/internal/envelope"
)

const (
	Entries  = "entries"
	Versions = "versions"
	Thoughts = "thoughts"
	Types    = "types"
	Wishlist = "wishlist"
)

const (
	PageBudget   = 2 * 1024 * 1024
	MaxBodyBytes = 8 * 1024 * 1024
	MaxRows      = 500
	MaxTypes     = 50
)

var (
	ErrInvalid       = errors.New("Send encrypted rows of one kind.")
	ErrInvalidKeys   = errors.New("Send your password and both wrapped keys.")
	ErrWrongPassword = errors.New("Current password is incorrect.")
	ErrRateLimited   = errors.New("Try again later.")
	ErrWrongState    = errors.New("Your journal is not in the right state for this step. Reload the page.")
	ErrNotEmpty      = errors.New("This journal already has writing in it.")
	ErrPlainRowsLeft = errors.New("Some of your journal is not encrypted yet. Keep this page open while Nowment finishes.")
)

type Keys struct {
	Version  int    `json:"version"`
	Password string `json:"password"`
	Recovery string `json:"recovery"`
}

type Setup struct {
	CurrentPassword string   `json:"currentPassword"`
	Password        string   `json:"password"`
	Recovery        string   `json:"recovery"`
	Types           []string `json:"types"`
}

type Page struct {
	Kind  string  `json:"kind"`
	Rows  any     `json:"rows"`
	After *string `json:"after"`
	Left  int64   `json:"left"`
	Total int64   `json:"total"`
}

type Entry struct {
	Date      string    `json:"date"`
	Content   string    `json:"content"`
	Excerpt   string    `json:"excerpt,omitempty"`
	Words     int       `json:"words,omitempty"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type Version struct {
	ID      int64  `json:"id"`
	Date    string `json:"date"`
	Content string `json:"content"`
	Excerpt string `json:"excerpt,omitempty"`
	Words   int    `json:"words,omitempty"`
}

type Thought struct {
	ID        int64     `json:"id"`
	Title     *string   `json:"title"`
	Content   string    `json:"content"`
	Excerpt   string    `json:"excerpt,omitempty"`
	Words     int       `json:"words,omitempty"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type Type struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

type Wish struct {
	ID        int64     `json:"id"`
	Title     string    `json:"title"`
	Notes     string    `json:"notes"`
	Category  string    `json:"category"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type Sealed struct {
	Kind     string
	Entries  []Entry
	Versions []Version
	Thoughts []Thought
	Types    []Type
	Wishlist []Wish
}

func (s Sealed) Len() int {
	return len(s.Entries) + len(s.Versions) + len(s.Thoughts) + len(s.Types) + len(s.Wishlist)
}

func ValidKind(kind string) bool {
	switch kind {
	case Entries, Versions, Thoughts, Types, Wishlist:
		return true
	}
	return false
}

func decodeStrict(raw []byte, value any) error {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(value); err != nil {
		return err
	}
	if decoder.More() {
		return ErrInvalid
	}
	return nil
}

func ParseKeys(raw []byte) (Setup, error) {
	var setup Setup
	if decodeStrict(raw, &setup) != nil || !envelope.ValidAuthSecret(setup.CurrentPassword) || !envelope.ValidKey(setup.Password) || !envelope.ValidKey(setup.Recovery) || len(setup.Types) > MaxTypes {
		return Setup{}, ErrInvalidKeys
	}
	for _, name := range setup.Types {
		if !envelope.Valid(name, envelope.MaxNameBytes) {
			return Setup{}, ErrInvalidKeys
		}
	}
	return setup, nil
}

func validDate(value string) bool {
	_, err := time.Parse(time.DateOnly, value)
	return err == nil
}

func ParseSealed(raw []byte) (Sealed, error) {
	var input struct {
		Kind string          `json:"kind"`
		Rows json.RawMessage `json:"rows"`
	}
	if decodeStrict(raw, &input) != nil || !ValidKind(input.Kind) {
		return Sealed{}, ErrInvalid
	}
	sealed := Sealed{Kind: input.Kind}
	var target any
	switch input.Kind {
	case Entries:
		target = &sealed.Entries
	case Versions:
		target = &sealed.Versions
	case Thoughts:
		target = &sealed.Thoughts
	case Types:
		target = &sealed.Types
	case Wishlist:
		target = &sealed.Wishlist
	}
	if decodeStrict(input.Rows, target) != nil || sealed.Len() == 0 || sealed.Len() > MaxRows {
		return Sealed{}, ErrInvalid
	}
	body := func(content, excerpt string, words int) bool {
		return envelope.Valid(content, envelope.MaxDayBytes) && envelope.Valid(excerpt, envelope.MaxExcerptBytes) && words >= 0 && words <= envelope.MaxWordsInDay
	}
	for _, row := range sealed.Entries {
		if !validDate(row.Date) || !body(row.Content, row.Excerpt, row.Words) || row.UpdatedAt.IsZero() {
			return Sealed{}, ErrInvalid
		}
	}
	for _, row := range sealed.Versions {
		if row.ID <= 0 || !body(row.Content, row.Excerpt, row.Words) {
			return Sealed{}, ErrInvalid
		}
	}
	for _, row := range sealed.Thoughts {
		if row.ID <= 0 || !body(row.Content, row.Excerpt, row.Words) || row.UpdatedAt.IsZero() || (row.Title != nil && !envelope.Valid(*row.Title, envelope.MaxTitleBytes)) {
			return Sealed{}, ErrInvalid
		}
	}
	for _, row := range sealed.Types {
		if row.ID <= 0 || !envelope.Valid(row.Name, envelope.MaxNameBytes) {
			return Sealed{}, ErrInvalid
		}
	}
	for _, row := range sealed.Wishlist {
		if row.ID <= 0 || row.UpdatedAt.IsZero() || !envelope.Valid(row.Title, envelope.MaxTitleBytes) || !envelope.Valid(row.Category, envelope.MaxNameBytes) || (row.Notes != "" && !envelope.Valid(row.Notes, envelope.MaxDayBytes)) {
			return Sealed{}, ErrInvalid
		}
	}
	return sealed, nil
}
