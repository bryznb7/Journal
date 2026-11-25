package httpapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

// The web app mirrors these JSON shapes by hand in apps/web/lib/types.ts, and apps/web/test/api-shapes.test.ts
// checks each fixture against its type. A fixture is what one store method returns, which the handlers write unchanged.
var responseShapes = map[string]any{ // file -> store method name, or a response type a handler builds itself
	"settings.json":         "GetSettings",
	"journal-entry.json":    "GetDailyEntry",
	"journal-versions.json": "ListJournalVersions",
	"thought-types.json":    "ListThoughtTypes",
	"thought.json":          "GetThought",
	"wishlist-item.json":    "GetWishlistItem",
	"dashboard.json":        "GetDashboard",
	"search.json":           "SearchAll",
	"memories.json":         "ListMemories",
	"on-this-day.json":      "ListOnThisDay",
	"year-review.json":      "GetYearReview",
	"journal-export.json":   "ExportJournal",
	"restore-counts.json":   "RestoreBackup",
	"reminder.json":         reminderResponse{},
}

func TestResponseShapes(t *testing.T) {
	methods := reflect.TypeOf((*store)(nil)).Elem()
	for name, source := range responseShapes {
		shape := reflect.TypeOf(source)
		if method, ok := source.(string); ok {
			found, ok := methods.MethodByName(method)
			if !ok {
				t.Fatalf("%s: the store has no method %s", name, method)
			}
			shape = found.Type.Out(0)
		}
		value := reflect.New(shape).Elem()
		fill(value)
		got, err := json.MarshalIndent(value.Interface(), "", "  ")
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		got = append(got, '\n')
		path := filepath.Join("testdata", "shapes", name)
		want, err := os.ReadFile(path)
		if errors.Is(err, os.ErrNotExist) {
			// A missing fixture is written, and the run still fails so it gets reviewed and committed.
			if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(path, got, 0o644); err != nil {
				t.Fatal(err)
			}
			t.Errorf("%s was missing and has been written; review it, then run the tests again", name)
			continue
		}
		// A Windows checkout may hold CRLF.
		if !bytes.Equal(bytes.ReplaceAll(want, []byte("\r\n"), []byte("\n")), got) {
			t.Errorf("%s no longer matches what the API sends; delete it and run the tests again to regenerate it", name)
		}
	}
}

// fill makes every field non-zero, so omitempty drops no key and no pointer is null.
func fill(value reflect.Value) {
	switch value.Kind() {
	case reflect.String:
		value.SetString("text")
	case reflect.Bool:
		value.SetBool(true)
	case reflect.Int, reflect.Int32, reflect.Int64:
		value.SetInt(1)
	case reflect.Pointer:
		value.Set(reflect.New(value.Type().Elem()))
		fill(value.Elem())
	case reflect.Slice:
		value.Set(reflect.MakeSlice(value.Type(), 1, 1))
		fill(value.Index(0))
	case reflect.Struct:
		if value.Type() == reflect.TypeOf(time.Time{}) {
			value.Set(reflect.ValueOf(time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)))
			return
		}
		for i := range value.NumField() {
			if value.Field(i).CanSet() {
				fill(value.Field(i))
			}
		}
	}
}
