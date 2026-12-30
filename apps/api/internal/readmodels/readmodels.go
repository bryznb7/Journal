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

	"nowment/api/internal/daily"
	"nowment/api/internal/thoughts"
)

const memoriesPageSize = 20

var (
	ErrInvalidMonth    = errors.New("Invalid month")
	ErrInvalidDate     = errors.New("Invalid date")
	ErrInvalidTimeZone = errors.New("Invalid time zone.")
	ErrInvalidCursor   = errors.New("Invalid memories cursor.")
	ErrInvalidYear     = errors.New("Invalid year.")
)

type JournalRow struct {
	Date    string
	Words   int
	Excerpt string
}

type ThoughtRow struct {
	ID        int64
	TypeName  string
	Title     *string
	Excerpt   string
	CreatedAt string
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

type OnThisDayParams struct {
	Days       []string
	BeforeDate time.Time
	Before     time.Time
	TimeZone   string
}

type OnThisDay struct {
	Items []MemoryItem `json:"items"`
}

func ParseOnThisDay(date, timeZone string) (OnThisDayParams, error) {
	day, err := daily.Date(date)
	if err != nil {
		return OnThisDayParams{}, ErrInvalidDate
	}
	zone, err := TimeZone(timeZone)
	if err != nil {
		return OnThisDayParams{}, err
	}
	year, month, dayOfMonth := day.Date()
	days := []string{day.Format("01-02")}
	if month == time.February && dayOfMonth == 28 && time.Date(year, 2, 29, 0, 0, 0, 0, time.UTC).Month() != time.February {
		days = append(days, "02-29")
	}
	return OnThisDayParams{
		Days: days, BeforeDate: day, Before: time.Date(year, month, dayOfMonth, 0, 0, 0, 0, zone), TimeZone: timeZone,
	}, nil
}

type Span struct {
	Start, End time.Time
}

func (params OnThisDayParams) EntryDates(first, last time.Time) []time.Time {
	dates := []time.Time{}
	for year := min(params.BeforeDate.Year()-1, last.Year()); year >= first.Year(); year-- {
		dates = append(dates, params.daysIn(year)...)
	}
	return dates
}

func (params OnThisDayParams) ThoughtSpans(first, last time.Time) []Span {
	spans := []Span{}
	for year := min(params.Before.Year(), last.UTC().Year()+1); year >= first.UTC().Year()-1; year-- {
		if days := params.daysIn(year); len(days) > 0 {
			spans = append(spans, Span{Start: days[0].Add(-24 * time.Hour), End: days[len(days)-1].Add(48 * time.Hour)})
		}
	}
	return spans
}

func (params OnThisDayParams) daysIn(year int) []time.Time {
	days := []time.Time{}
	for _, value := range params.Days {
		monthDay, err := time.Parse("01-02", value)
		day := time.Date(year, monthDay.Month(), monthDay.Day(), 0, 0, 0, 0, time.UTC)
		if err == nil && day.Month() == monthDay.Month() {
			days = append(days, day)
		}
	}
	return days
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
		words := entry.Words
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
	if stored.ThoughtBefore != nil {
		if _, ok := daily.Timestamp(stored.ThoughtBefore.CreatedAt); !ok || stored.ThoughtBefore.ID < 1 || stored.ThoughtBefore.ID > 9007199254740991 {
			return Cursor{}, ErrInvalidCursor
		}
	}
	return Cursor{JournalBefore: stored.JournalBefore, ThoughtBefore: stored.ThoughtBefore}, nil
}

func MemoriesCursor(cursor, before, timeZone string) (string, error) {
	if cursor != "" || before == "" {
		return cursor, nil
	}
	day, err := daily.Date(before)
	if err != nil {
		return "", ErrInvalidDate
	}
	zone, err := location(timeZone)
	if err != nil {
		return "", err
	}
	start := time.Date(day.Year(), day.Month(), day.Day(), 0, 0, 0, 0, zone).Add(-time.Millisecond).UTC()
	return EncodeCursor(timeZone, Cursor{JournalBefore: &before, ThoughtBefore: &ThoughtPosition{CreatedAt: start.Format("2006-01-02T15:04:05.000Z"), ID: 9007199254740991}})
}

func MergeMemories(entries []JournalRow, thoughtRows []ThoughtRow, timeZone string, positions Cursor) (MemoryPage, error) {
	zone, err := location(timeZone)
	if err != nil {
		return MemoryPage{}, err
	}
	items := make([]MemoryItem, 0, len(entries)+len(thoughtRows))
	for _, entry := range entries {
		date := entry.Date
		count := entry.Words
		items = append(items, MemoryItem{Kind: "journal", Date: &date, OccurredOn: date, Excerpt: entry.Excerpt, WordCount: &count})
	}
	for _, thought := range thoughtRows {
		parsed, err := time.Parse("2006-01-02T15:04:05.000Z", thought.CreatedAt)
		if err != nil {
			return MemoryPage{}, err
		}
		id, createdAt, typeName, title := thought.ID, thought.CreatedAt, thought.TypeName, thought.Title
		items = append(items, MemoryItem{
			Kind: "thought", ID: &id, OccurredOn: parsed.In(zone).Format(time.DateOnly), CreatedAt: &createdAt,
			Title: &title, TypeName: &typeName, Excerpt: thought.Excerpt,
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

func TimeZone(value string) (*time.Location, error) {
	if value != "UTC" && !strings.Contains(value, "/") {
		return nil, ErrInvalidTimeZone
	}
	return location(value)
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

type DayActivity struct {
	Date  string `json:"date"`
	Words int    `json:"words"`
}

type YearLongestEntry struct {
	Date  string `json:"date"`
	Words int    `json:"words"`
}

type YearWeekday struct {
	Weekday int `json:"weekday"`
	Days    int `json:"days"`
}

type YearStreak struct {
	Count    int    `json:"count"`
	StartsOn string `json:"startsOn"`
	EndsOn   string `json:"endsOn"`
}

type YearReview struct {
	Year           int               `json:"year"`
	DaysWritten    int               `json:"daysWritten"`
	TotalWords     int               `json:"totalWords"`
	LongestEntry   *YearLongestEntry `json:"longestEntry"`
	BusiestWeekday *YearWeekday      `json:"busiestWeekday"`
	LongestStreak  *YearStreak       `json:"longestStreak"`
	Days           []DayActivity     `json:"days"`
}

type WrittenDays struct {
	Dates []string `json:"dates"`
}

func ParseYear(value string) (int, error) {
	if len(value) != 4 {
		return 0, ErrInvalidYear
	}
	year := 0
	for index := 0; index < 4; index++ {
		if value[index] < '0' || value[index] > '9' {
			return 0, ErrInvalidYear
		}
		year = year*10 + int(value[index]-'0')
	}
	return year, nil
}

func SummarizeYear(year int, rows []JournalRow) YearReview {
	review := YearReview{Year: year, Days: []DayActivity{}}
	var weekdays [7]int
	var previous time.Time
	run := YearStreak{}
	for _, row := range rows {
		day, err := daily.Date(row.Date)
		words := row.Words
		if err != nil || day.Year() != year || words == 0 {
			continue
		}
		review.DaysWritten++
		review.TotalWords += words
		review.Days = append(review.Days, DayActivity{Date: row.Date, Words: words})
		if review.LongestEntry == nil || words > review.LongestEntry.Words {
			review.LongestEntry = &YearLongestEntry{Date: row.Date, Words: words}
		}
		weekdays[day.Weekday()]++
		if run.Count > 0 && day.Equal(previous.AddDate(0, 0, 1)) {
			run.Count++
			run.EndsOn = row.Date
		} else {
			run = YearStreak{Count: 1, StartsOn: row.Date, EndsOn: row.Date}
		}
		previous = day
		if review.LongestStreak == nil || run.Count > review.LongestStreak.Count {
			streak := run
			review.LongestStreak = &streak
		}
	}
	for _, weekday := range []time.Weekday{time.Monday, time.Tuesday, time.Wednesday, time.Thursday, time.Friday, time.Saturday, time.Sunday} {
		if days := weekdays[weekday]; days > 0 && (review.BusiestWeekday == nil || days > review.BusiestWeekday.Days) {
			review.BusiestWeekday = &YearWeekday{Weekday: int(weekday), Days: days}
		}
	}
	return review
}

func Activity(entries []JournalRow) []DayActivity {
	out := []DayActivity{}
	for _, entry := range entries {
		if words := entry.Words; words > 0 {
			out = append(out, DayActivity{Date: entry.Date, Words: words})
		}
	}
	return out
}
