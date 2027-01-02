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

	"nowment/api/internal/encryption"
	"nowment/api/internal/postgres"
)

var responseShapes = map[string]any{
	"settings.json":                 "GetSettings",
	"journal-entry.json":            "GetDailyEntry",
	"journal-versions.json":         "ListJournalVersions",
	"journal-version-previews.json": "ListJournalVersionPreviews",
	"journal-version.json":          "GetJournalVersion",
	"thought-types.json":            "ListThoughtTypes",
	"thought.json":                  "GetThought",
	"wishlist-item.json":            "GetWishlistItem",
	"dashboard.json":                "GetDashboard",
	"memories.json":                 "ListMemories",
	"on-this-day.json":              "ListOnThisDay",
	"year-review.json":              "GetYearReview",
	"written-days.json":             "ListWrittenDays",
	"journal-export.json":           postgres.JournalExport{},
	"restore-counts.json":           "RestoreBackup",
	"import-preview.json":           "PreviewImport",
	"import-result.json":            "ImportDailyEntries",
	"reminder.json":                 reminderResponse{},
	"encryption-keys.json":          "EncryptionKeys",
	"encryption-entries.json":       []encryption.Entry{},
	"encryption-versions.json":      []encryption.Version{},
	"encryption-thoughts.json":      []encryption.Thought{},
	"encryption-types.json":         []encryption.Type{},
	"encryption-wishlist.json":      []encryption.Wish{},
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
			if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(path, got, 0o644); err != nil {
				t.Fatal(err)
			}
			t.Errorf("%s was missing and has been written; review it, then run the tests again", name)
			continue
		}
		if !bytes.Equal(want, got) {
			t.Errorf("%s no longer matches what the API sends; delete it and run the tests again to regenerate it", name)
		}
	}
}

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
