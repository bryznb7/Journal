package readmodels

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"math"
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"daybook/api/internal/daily"
	"daybook/api/internal/thoughts"
	"daybook/api/internal/wishlist"
)

const memoriesPageSize = 20

var (
	ErrInvalidMonth    = errors.New("Invalid month")
	ErrInvalidDate     = errors.New("Invalid date")
	ErrInvalidSearch   = errors.New("Invalid search.")
	ErrInvalidTimeZone = errors.New("Invalid time zone.")
	ErrInvalidCursor   = errors.New("Invalid memories cursor.")
)

type JournalRow struct {
	Date      string
	Content   string
	CreatedAt string
	UpdatedAt string
}

type ThoughtRow struct {
	ID        int64
	TypeID    *int64
	TypeName  string
	Title     *string
	Content   string
	CreatedAt string
	UpdatedAt string
}

type MonthSummary struct {
	DaysWritten       int `json:"daysWritten"`
	WordsWritten      int `json:"wordsWritten"`
	ElapsedDays       int `json:"elapsedDays"`
	CompletionPercent int `json:"completionPercent"`
}

type WishlistSummary struct {
	Active    int `json:"active"`
	Completed int `json:"completed"`
	Dropped   int `json:"dropped"`
}

type Dashboard struct {
	Month          MonthSummary       `json:"month"`
	Streak         daily.Streak       `json:"streak"`
	RecentThoughts []thoughts.Thought `json:"recentThoughts"`
	Wishlist       WishlistSummary    `json:"wishlist"`
	BirthDate      *string            `json:"birthDate"`
	Activity       []DayActivity      `json:"activity"`
}

type SearchResult struct {
	Journal  []daily.DailyEntry      `json:"journal"`
	Thoughts []thoughts.Thought      `json:"thoughts"`
	Wishlist []wishlist.WishlistItem `json:"wishlist"`
}

type ThoughtPosition struct {
	CreatedAt string `json:"createdAt"`
	ID        int64  `json:"id"`
}

type Cursor struct {
	JournalBefore *string          `json:"journalBefore"`
	ThoughtBefore *ThoughtPosition `json:"thoughtBefore"`
}

type memoryCursor struct {
	Version       int              `json:"v"`
	TimeZone      string           `json:"timeZone"`
	JournalBefore *string          `json:"journalBefore"`
	ThoughtBefore *ThoughtPosition `json:"thoughtBefore"`
}

type MemoryItem struct {
	Kind       string   `json:"kind"`
	Date       *string  `json:"date,omitempty"`
	ID         *int64   `json:"id,omitempty"`
	OccurredOn string   `json:"occurredOn"`
	CreatedAt  *string  `json:"createdAt,omitempty"`
	Title      **string `json:"title,omitempty"`
	TypeName   *string  `json:"typeName,omitempty"`
	Excerpt    string   `json:"excerpt"`
	WordCount  *int     `json:"wordCount,omitempty"`
}

type MemoryPage struct {
	Items      []MemoryItem `json:"items"`
	NextCursor *string      `json:"nextCursor"`
}

func SummarizeMonth(month, today string, entries []JournalRow) (MonthSummary, error) {
	start, end, err := MonthBounds(month)
	if err != nil {
		return MonthSummary{}, err
	}
	if _, err := daily.Date(today); err != nil {
		return MonthSummary{}, ErrInvalidDate
	}
	elapsedDays := 0
	switch current := today[:7]; {
	case month < current:
		elapsedDays = int(end.Sub(start).Hours() / 24)
	case month == current:
		elapsedDays = todayDateDay(today)
	}
	summary := MonthSummary{ElapsedDays: elapsedDays}
	elapsedWritten := 0
	for _, entry := range entries {
		words := countWords(entry.Content)
		if words == 0 {
			continue
		}
		summary.DaysWritten++
		summary.WordsWritten += words
		if entry.Date <= today {
			elapsedWritten++
		}
	}
	if elapsedDays > 0 {
		summary.CompletionPercent = int(math.Round(float64(elapsedWritten) / float64(elapsedDays) * 100))
	}
	return summary, nil
}

func MonthBounds(month string) (time.Time, time.Time, error) {
	if len(month) != 7 || month[4] != '-' {
		return time.Time{}, time.Time{}, ErrInvalidMonth
	}
	for index, character := range month {
		if index != 4 && (character < '0' || character > '9') {
			return time.Time{}, time.Time{}, ErrInvalidMonth
		}
	}
	start, end, err := daily.Month(month)
	if err != nil {
		return time.Time{}, time.Time{}, ErrInvalidDate
	}
	return start, end, nil
}

func SearchPattern(query string) (string, error) {
	query = strings.TrimFunc(query, func(r rune) bool { return unicode.IsSpace(r) || r == '\ufeff' })
	if query == "" || utf8.RuneCountInString(query) > 200 {
		return "", ErrInvalidSearch
	}
	return thoughts.LikePattern(query), nil
}

func Excerpt(value string) string {
	text := strings.Join(strings.Fields(strings.ReplaceAll(value, "\ufeff", " ")), " ")
	runes := []rune(text)
	if len(runes) <= 320 {
		return text
	}
	return strings.TrimRightFunc(string(runes[:319]), unicode.IsSpace) + "…"
}

func EncodeCursor(timeZone string, positions Cursor) (string, error) {
	if _, err := location(timeZone); err != nil {
		return "", err
	}
	encoded, err := json.Marshal(memoryCursor{Version: 1, TimeZone: timeZone, JournalBefore: positions.JournalBefore, ThoughtBefore: positions.ThoughtBefore})
	if err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(encoded), nil
}

func DecodeCursor(value, timeZone string) (Cursor, error) {
	if _, err := location(timeZone); err != nil {
		return Cursor{}, err
	}
	if value == "" {
		return Cursor{}, nil
	}
	if len(value) > 1000 || !base64URL(value) {
		return Cursor{}, ErrInvalidCursor
	}
	decoded, err := base64.RawURLEncoding.DecodeString(value)
	if err != nil {
		return Cursor{}, ErrInvalidCursor
	}
	var keys map[string]json.RawMessage
	if json.Unmarshal(decoded, &keys) != nil || len(keys) != 4 {
		return Cursor{}, ErrInvalidCursor
	}
	for _, key := range []string{"v", "timeZone", "journalBefore", "thoughtBefore"} {
		if _, ok := keys[key]; !ok {
			return Cursor{}, ErrInvalidCursor
		}
	}
	decoder := json.NewDecoder(bytes.NewReader(decoded))
	decoder.DisallowUnknownFields()
	var stored memoryCursor
	if decoder.Decode(&stored) != nil || stored.Version != 1 || stored.TimeZone != timeZone {
		return Cursor{}, ErrInvalidCursor
	}
	if stored.JournalBefore != nil {
		if _, err := daily.Date(*stored.JournalBefore); err != nil {
			return Cursor{}, ErrInvalidCursor
		}
	}
	if stored.ThoughtBefore != nil && (!canonicalTimestamp(stored.ThoughtBefore.CreatedAt) || stored.ThoughtBefore.ID < 1 || stored.ThoughtBefore.ID > 9007199254740991) {
		return Cursor{}, ErrInvalidCursor
	}
	return Cursor{JournalBefore: stored.JournalBefore, ThoughtBefore: stored.ThoughtBefore}, nil
}

func MergeMemories(entries []JournalRow, thoughtRows []ThoughtRow, timeZone string, positions Cursor) (MemoryPage, error) {
	zone, err := location(timeZone)
	if err != nil {
		return MemoryPage{}, err
	}
	items := make([]MemoryItem, 0, len(entries)+len(thoughtRows))
	for _, entry := range entries {
		date := entry.Date
		count := len(strings.Fields(strings.ReplaceAll(entry.Content, "\ufeff", " ")))
		items = append(items, MemoryItem{Kind: "journal", Date: &date, OccurredOn: date, Excerpt: Excerpt(entry.Content), WordCount: &count})
	}
	for _, thought := range thoughtRows {
		parsed, err := time.Parse("2006-01-02T15:04:05.000Z", thought.CreatedAt)
		if err != nil {
			return MemoryPage{}, err
		}
		id, createdAt, typeName, title := thought.ID, thought.CreatedAt, thought.TypeName, thought.Title
		items = append(items, MemoryItem{
			Kind: "thought", ID: &id, OccurredOn: parsed.In(zone).Format(time.DateOnly), CreatedAt: &createdAt,
			Title: &title, TypeName: &typeName, Excerpt: Excerpt(thought.Content),
		})
	}
	sort.Slice(items, func(left, right int) bool {
		first, second := items[left], items[right]
		if first.OccurredOn != second.OccurredOn {
			return first.OccurredOn > second.OccurredOn
		}
		if first.Kind != second.Kind {
			return first.Kind == "journal"
		}
		if first.Kind == "thought" && *first.CreatedAt != *second.CreatedAt {
			return *first.CreatedAt > *second.CreatedAt
		}
		return first.Kind == "thought" && *first.ID > *second.ID
	})
	page := MemoryPage{Items: items}
	if len(items) <= memoriesPageSize {
		return page, nil
	}
	page.Items = items[:memoriesPageSize]
	for _, item := range page.Items {
		if item.Kind == "journal" {
			positions.JournalBefore = item.Date
		} else {
			positions.ThoughtBefore = &ThoughtPosition{CreatedAt: *item.CreatedAt, ID: *item.ID}
		}
	}
	encoded, err := EncodeCursor(timeZone, positions)
	if err != nil {
		return MemoryPage{}, err
	}
	page.NextCursor = &encoded
	return page, nil
}

func location(value string) (*time.Location, error) {
	if value == "" || len(value) > 100 {
		return nil, ErrInvalidTimeZone
	}
	zone, err := time.LoadLocation(value)
	if err != nil {
		return nil, ErrInvalidTimeZone
	}
	return zone, nil
}

func todayDateDay(value string) int {
	return int(value[8]-'0')*10 + int(value[9]-'0')
}

func base64URL(value string) bool {
	for _, character := range value {
		if (character < 'A' || character > 'Z') && (character < 'a' || character > 'z') && (character < '0' || character > '9') && character != '-' && character != '_' {
			return false
		}
	}
	return value != ""
}

func canonicalTimestamp(value string) bool {
	parsed, err := time.Parse("2006-01-02T15:04:05.000Z", value)
	return err == nil && parsed.UTC().Format("2006-01-02T15:04:05.000Z") == value
}

type DayActivity struct {
	Date  string `json:"date"`
	Words int    `json:"words"`
}

func countWords(content string) int {
	return len(strings.Fields(strings.ReplaceAll(content, "\ufeff", " ")))
}

// Activity lists the word count of each non-empty entry, keeping input order.
func Activity(entries []JournalRow) []DayActivity {
	out := []DayActivity{}
	for _, entry := range entries {
		if words := countWords(entry.Content); words > 0 {
			out = append(out, DayActivity{Date: entry.Date, Words: words})
		}
	}
	return out
}
