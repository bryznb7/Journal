package journalimport

import (
	"bytes"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"

	"daybook/api/internal/daily"
)

const MaxEntries = 5000

const rowBytes = 256

type Policy string

const (
	Skip    Policy = "skip"
	Merge   Policy = "merge"
	Replace Policy = "replace"
)

type Entry struct {
	Date    string
	Content string
}

type Request struct {
	Entries []Entry
	Policy  Policy
	DryRun  bool
}

type Result struct {
	Created   int      `json:"created"`
	Merged    int      `json:"merged"`
	Replaced  int      `json:"replaced"`
	Skipped   int      `json:"skipped"`
	Identical int      `json:"identical"`
	TooLong   []string `json:"tooLong"`
}

type Plan struct {
	Result
	Bytes int64 `json:"bytes"`
}

type Conflict struct {
	Date          string `json:"date"`
	ExistingWords int    `json:"existingWords"`
	ImportedWords int    `json:"importedWords"`
}

type Preview struct {
	Skip      Plan       `json:"skip"`
	Merge     Plan       `json:"merge"`
	Replace   Plan       `json:"replace"`
	Conflicts []Conflict `json:"conflicts"`
	Used      int64      `json:"used"`
	Cap       int64      `json:"cap"`
}

type Write struct {
	Date    string
	Content string
	Copy    bool
}

type Outcome struct {
	Result Result
	Writes []Write
	Bytes  int64
}

var ErrInvalidImport = errors.New("invalid import")

type invalidImport struct{ message string }

func (err invalidImport) Error() string { return err.message }
func (invalidImport) Unwrap() error     { return ErrInvalidImport }

func invalid(message string) error { return invalidImport{message: message} }

func Parse(object map[string]json.RawMessage, today string) (Request, error) {
	start, err := daily.Date(today)
	if err != nil {
		return Request{}, err
	}
	tomorrow := start.AddDate(0, 0, 1).Format(time.DateOnly)
	if len(object) != 3 || object["entries"] == nil || object["policy"] == nil || object["dryRun"] == nil {
		return Request{}, invalid("Import must have entries, policy and dryRun.")
	}
	policy, ok := stringValue(object["policy"])
	if !ok || !slices.Contains([]Policy{Skip, Merge, Replace}, Policy(policy)) {
		return Request{}, invalid("Import policy must be skip, merge or replace.")
	}
	dryRun := bytes.TrimSpace(object["dryRun"])
	if !bytes.Equal(dryRun, []byte("true")) && !bytes.Equal(dryRun, []byte("false")) {
		return Request{}, invalid("Import dryRun must be true or false.")
	}
	var values []json.RawMessage
	raw := bytes.TrimSpace(object["entries"])
	if len(raw) == 0 || raw[0] != '[' || json.Unmarshal(raw, &values) != nil || len(values) == 0 || len(values) > MaxEntries {
		return Request{}, invalid("Import must have 1 to 5000 days.")
	}
	request := Request{Entries: make([]Entry, 0, len(values)), Policy: Policy(policy), DryRun: dryRun[0] == 't'}
	seen := make(map[string]bool, len(values))
	for _, value := range values {
		var item map[string]json.RawMessage
		if json.Unmarshal(value, &item) != nil || item == nil || len(item) != 2 {
			return Request{}, invalid("Import contains an invalid day.")
		}
		date, dateOK := stringValue(item["date"])
		content, contentOK := stringValue(item["content"])
		if !dateOK || !contentOK {
			return Request{}, invalid("Import contains an invalid day.")
		}
		if _, err := daily.Date(date); err != nil {
			return Request{}, invalid("Import contains an invalid date.")
		}
		if date > tomorrow {
			return Request{}, invalid("Import contains a date in the future.")
		}
		if seen[date] {
			return Request{}, invalid("Import contains the same date twice.")
		}
		seen[date] = true
		if strings.ContainsRune(content, 0) {
			return Request{}, invalid("Import contains text Dearo cannot store.")
		}
		if daily.TrimBlank(content) == "" {
			return Request{}, invalid("Import contains a day with no text.")
		}
		if daily.SaveBodyBytes(content) > daily.MaxDayBytes {
			return Request{}, invalid("Import contains a day longer than one journal page can hold.")
		}
		request.Entries = append(request.Entries, Entry{Date: date, Content: content})
	}
	return request, nil
}

func stringValue(raw json.RawMessage) (string, bool) {
	trimmed := bytes.TrimSpace(raw)
	var value string
	return value, len(trimmed) > 0 && trimmed[0] == '"' && json.Unmarshal(trimmed, &value) == nil
}

func Dates(entries []Entry) ([]time.Time, error) {
	dates := make([]time.Time, len(entries))
	seen := make(map[string]bool, len(entries))
	for index, entry := range entries {
		date, err := daily.Date(entry.Date)
		if err != nil {
			return nil, err
		}
		if seen[entry.Date] {
			return nil, invalid("Import contains the same date twice.")
		}
		seen[entry.Date] = true
		dates[index] = date
	}
	return dates, nil
}

func Chunks(entries []Entry, maxBytes, maxDays int) [][]Entry {
	chunks := [][]Entry{}
	start, size := 0, 0
	for index, entry := range entries {
		if index > start && (index-start >= maxDays || size+len(entry.Content) > maxBytes) {
			chunks = append(chunks, entries[start:index])
			start, size = index, 0
		}
		size += len(entry.Content)
	}
	if start < len(entries) {
		chunks = append(chunks, entries[start:])
	}
	return chunks
}

func (result Result) Add(other Result) Result {
	return Result{
		Created: result.Created + other.Created, Merged: result.Merged + other.Merged, Replaced: result.Replaced + other.Replaced,
		Skipped: result.Skipped + other.Skipped, Identical: result.Identical + other.Identical, TooLong: append(append([]string{}, result.TooLong...), other.TooLong...),
	}
}

func Classify(stored map[string]string, entries []Entry, policy Policy) Outcome {
	outcome := Outcome{Result: Result{TooLong: []string{}}}
	for _, entry := range entries {
		old, exists := stored[entry.Date]
		kept := daily.TrimBlank(old)
		imported := daily.TrimBlank(entry.Content)
		switch {
		case kept == "":
			outcome.Result.Created++
			outcome.write(entry.Date, entry.Content, old, exists, false)
		case kept == imported:
			outcome.Result.Identical++
		case policy == Skip:
			outcome.Result.Skipped++
		case policy == Replace:
			outcome.Result.Replaced++
			outcome.write(entry.Date, entry.Content, old, exists, true)
		case strings.Contains(kept, imported):
			outcome.Result.Identical++
		case strings.Contains(imported, kept):
			outcome.Result.Merged++
			outcome.write(entry.Date, entry.Content, old, exists, true)
		default:
			joined := strings.TrimRightFunc(old, daily.IsBlank) + "\n\n" + strings.TrimLeftFunc(entry.Content, daily.IsBlank)
			if daily.SaveBodyBytes(joined) > daily.MaxDayBytes {
				outcome.Result.TooLong = append(outcome.Result.TooLong, entry.Date)
				continue
			}
			outcome.Result.Merged++
			outcome.write(entry.Date, joined, old, exists, true)
		}
	}
	slices.Sort(outcome.Result.TooLong)
	return outcome
}

func (outcome *Outcome) write(date, content, old string, exists, copyOld bool) {
	outcome.Writes = append(outcome.Writes, Write{Date: date, Content: content, Copy: copyOld})
	if exists {
		outcome.Bytes += int64(len(content) - len(old))
	} else {
		outcome.Bytes += int64(len(content)) + rowBytes
	}
	if copyOld {
		outcome.Bytes += int64(len(old)) + rowBytes
	}
}

func Previews(stored map[string]string, entries []Entry) Preview {
	plan := func(policy Policy) Plan {
		outcome := Classify(stored, entries, policy)
		return Plan{Result: outcome.Result, Bytes: outcome.Bytes}
	}
	preview := Preview{Skip: plan(Skip), Merge: plan(Merge), Replace: plan(Replace), Conflicts: []Conflict{}}
	for _, entry := range entries {
		kept := daily.TrimBlank(stored[entry.Date])
		if kept == "" || kept == daily.TrimBlank(entry.Content) {
			continue
		}
		existing, _ := daily.Preview(kept)
		imported, _ := daily.Preview(entry.Content)
		preview.Conflicts = append(preview.Conflicts, Conflict{Date: entry.Date, ExistingWords: existing, ImportedWords: imported})
	}
	slices.SortFunc(preview.Conflicts, func(a, b Conflict) int { return strings.Compare(a.Date, b.Date) })
	return preview
}
