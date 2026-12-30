package journalimport

import (
	"bytes"
	"encoding/json"
	"errors"
	"slices"
	"time"

	"nowment/api/internal/daily"
)

const MaxEntries = 5000

const rowBytes = 256

type Action string

const (
	Create  Action = "create"
	Merge   Action = "merge"
	Replace Action = "replace"
)

type Entry struct {
	Date   string
	Action Action
	Sealed daily.Sealed
}

type Request struct {
	Entries []Entry
	DryRun  bool
}

type Result struct {
	Created  int `json:"created"`
	Merged   int `json:"merged"`
	Replaced int `json:"replaced"`
}

type Room struct {
	Bytes int64 `json:"bytes"`
	Used  int64 `json:"used"`
	Cap   int64 `json:"cap"`
}

type Stored struct {
	Bytes int64
	Words int
}

type Write struct {
	Date  string
	Entry daily.Sealed
	Copy  bool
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
	if len(object) != 2 || object["entries"] == nil || object["dryRun"] == nil {
		return Request{}, invalid("Import must have entries and dryRun.")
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
	request := Request{Entries: make([]Entry, 0, len(values)), DryRun: dryRun[0] == 't'}
	seen := make(map[string]bool, len(values))
	for _, value := range values {
		var item map[string]json.RawMessage
		if json.Unmarshal(value, &item) != nil || item == nil || len(item) != 5 {
			return Request{}, invalid("Import contains an invalid day.")
		}
		date, dateOK := stringValue(item["date"])
		action, actionOK := stringValue(item["action"])
		if !dateOK || !actionOK || !slices.Contains([]Action{Create, Merge, Replace}, Action(action)) {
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
		sealed, err := daily.SealedEntry(item)
		if err != nil {
			return Request{}, invalid("Import contains a day Nowment cannot store.")
		}
		if sealed.Words == 0 {
			return Request{}, invalid("Import contains a day with no text.")
		}
		request.Entries = append(request.Entries, Entry{Date: date, Action: Action(action), Sealed: sealed})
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
		if index > start && (index-start >= maxDays || size+len(entry.Sealed.Content) > maxBytes) {
			chunks = append(chunks, entries[start:index])
			start, size = index, 0
		}
		size += len(entry.Sealed.Content)
	}
	if start < len(entries) {
		chunks = append(chunks, entries[start:])
	}
	return chunks
}

func (result Result) Add(other Result) Result {
	return Result{Created: result.Created + other.Created, Merged: result.Merged + other.Merged, Replaced: result.Replaced + other.Replaced}
}

func Plan(stored map[string]Stored, entries []Entry) Outcome {
	outcome := Outcome{}
	for _, entry := range entries {
		switch entry.Action {
		case Create:
			outcome.Result.Created++
		case Merge:
			outcome.Result.Merged++
		case Replace:
			outcome.Result.Replaced++
		}
		old, exists := stored[entry.Date]
		copyOld := exists && old.Words > 0
		outcome.Writes = append(outcome.Writes, Write{Date: entry.Date, Entry: entry.Sealed, Copy: copyOld})
		size := int64(len(entry.Sealed.Content) + len(entry.Sealed.Excerpt))
		if exists {
			outcome.Bytes += size - old.Bytes
		} else {
			outcome.Bytes += size + rowBytes
		}
		if copyOld {
			outcome.Bytes += old.Bytes + rowBytes
		}
	}
	return outcome
}
