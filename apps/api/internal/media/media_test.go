package media

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestValidatorsAcceptOnlyTheirShapes(t *testing.T) {
	if !ValidID(strings.Repeat("a1", 16)) || ValidID(strings.Repeat("A1", 16)) || ValidID(strings.Repeat("a", 31)) || ValidID("../"+strings.Repeat("a", 29)) {
		t.Fatal("ValidID")
	}
	if !ValidKind(Photo) || !ValidKind(Audio) || ValidKind("video") {
		t.Fatal("ValidKind")
	}
	if !ValidDate("2026-02-28") || ValidDate("2026-02-30") || ValidDate("2026-2-28") {
		t.Fatal("ValidDate")
	}
}

func TestStageStopsAtTheLimitAndLeavesNothing(t *testing.T) {
	files := Files{Dir: t.TempDir()}
	if _, _, err := files.Stage(5, bytes.NewReader(make([]byte, 11)), 10); !errors.Is(err, ErrTooLarge) {
		t.Fatalf("over the limit: %v", err)
	}
	left, _ := os.ReadDir(filepath.Join(files.Dir, "5"))
	if len(left) != 0 {
		t.Fatalf("left %d files", len(left))
	}
	name, size, err := files.Stage(5, bytes.NewReader(make([]byte, 10)), 10)
	if err != nil || size != 10 {
		t.Fatalf("at the limit: %d, %v", size, err)
	}
	if info, err := os.Stat(name); err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("staged file: %v, %v", info, err)
	}
	if err := files.Publish(5, strings.Repeat("b", 32), name, ""); err != nil {
		t.Fatal(err)
	}
	again, _, _ := files.Stage(5, bytes.NewReader(make([]byte, 3)), 10)
	if err := files.Publish(5, strings.Repeat("b", 32), again, ""); !errors.Is(err, ErrExists) {
		t.Fatalf("publish over an existing file: %v", err)
	}
	opened, size, err := files.Open(5, strings.Repeat("b", 32), false)
	if err != nil || size != 10 {
		t.Fatalf("open: %d, %v", size, err)
	}
	_ = opened.Close()
	if _, _, err := files.Open(5, strings.Repeat("b", 32), true); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing thumb: %v", err)
	}
}
