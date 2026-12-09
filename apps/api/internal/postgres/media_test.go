package postgres

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"daybook/api/internal/media"
	"daybook/api/internal/postgres/gen"
)

func mediaBytes(t *testing.T, db gen.DBTX, user int64) int64 {
	t.Helper()
	var used int64
	if err := db.QueryRow(context.Background(), "SELECT media_bytes FROM users WHERE id = $1", user).Scan(&used); err != nil {
		t.Fatal(err)
	}
	return used
}

func newMedia(id string, date *string, thought *int64, size int64) NewMedia {
	return NewMedia{ID: id, Kind: media.Photo, Date: date, ThoughtID: thought, Bytes: size, ThumbBytes: 100, Meta: seal("meta"), CreatedAt: time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)}
}

func mediaID(n byte) string {
	id := []byte("00000000000000000000000000000000")
	id[31] = "0123456789abcdef"[n]
	return string(id)
}

func TestMediaRowsAreCountedCappedAndTenantScoped(t *testing.T) {
	ctx := context.Background()
	pool := testPool(t)
	store := NewStore(pool)
	store.mediaCapBytes = 10_000
	alice, bob := newTestUser(t, pool), newTestUser(t, pool)
	day := "2026-12-09"
	added, err := store.AddMedia(ctx, alice, newMedia(mediaID(1), &day, nil, 4000))
	if err != nil || added.ID != mediaID(1) || *added.Date != day || added.CreatedAt != "2026-12-09T10:00:00.000Z" {
		t.Fatalf("add = %+v, %v", added, err)
	}
	if used := mediaBytes(t, pool, alice); used != 4100 {
		t.Fatalf("media_bytes = %d, want 4100", used)
	}
	if _, err := store.AddMedia(ctx, alice, newMedia(mediaID(1), &day, nil, 10)); !errors.Is(err, media.ErrExists) {
		t.Fatalf("same id again: %v", err)
	}
	if _, err := store.AddMedia(ctx, alice, newMedia(mediaID(2), &day, nil, 5801)); !errors.Is(err, media.ErrFull) {
		t.Fatalf("over the cap: %v", err)
	}
	if _, err := store.AddMedia(ctx, alice, newMedia(mediaID(2), &day, nil, 5800)); err != nil {
		t.Fatalf("up to the cap: %v", err)
	}
	if _, err := store.AddMedia(ctx, bob, newMedia(mediaID(1), &day, nil, 10)); err != nil {
		t.Fatalf("another account may use the same id: %v", err)
	}
	if _, err := store.GetMedia(ctx, bob, mediaID(2)); !errors.Is(err, media.ErrNotFound) {
		t.Fatalf("bob reads alice's item: %v", err)
	}
	if err := store.DeleteMedia(ctx, bob, mediaID(2)); !errors.Is(err, media.ErrNotFound) {
		t.Fatalf("bob deletes alice's item: %v", err)
	}
	list, err := store.ListMedia(ctx, alice, media.Filter{Date: &day})
	if err != nil || len(list) != 2 {
		t.Fatalf("list = %+v, %v", list, err)
	}
	usage, err := store.MediaUsage(ctx, alice)
	if err != nil || usage.Used != 10_000 || usage.Cap != 10_000 {
		t.Fatalf("usage = %+v, %v", usage, err)
	}
	if err := store.DeleteMedia(ctx, alice, mediaID(1)); err != nil {
		t.Fatal(err)
	}
	if used := mediaBytes(t, pool, alice); used != 5900 {
		t.Fatalf("media_bytes after delete = %d, want 5900", used)
	}
	if used := mediaBytes(t, pool, bob); used != 110 {
		t.Fatalf("bob's media_bytes = %d, want 110", used)
	}
}

func TestThoughtMediaFollowsItsThought(t *testing.T) {
	ctx := context.Background()
	pool := testPool(t)
	store := NewStore(pool)
	alice, bob := newTestUser(t, pool), newTestUser(t, pool)
	thought, err := store.CreateThought(ctx, alice, thoughtInput(nil, "a walk"), time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.AddMedia(ctx, bob, newMedia(mediaID(3), nil, &thought.ID, 50)); !errors.Is(err, media.ErrNoOwner) {
		t.Fatalf("bob attaches to alice's thought: %v", err)
	}
	if _, err := store.AddMedia(ctx, alice, newMedia(mediaID(3), nil, &thought.ID, 50)); err != nil {
		t.Fatal(err)
	}
	list, err := store.ListMedia(ctx, alice, media.Filter{ThoughtID: &thought.ID})
	if err != nil || len(list) != 1 || *list[0].ThoughtID != thought.ID || list[0].Date != nil {
		t.Fatalf("list = %+v, %v", list, err)
	}
	if err := store.DeleteThought(ctx, alice, thought.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := store.GetMedia(ctx, alice, mediaID(3)); !errors.Is(err, media.ErrNotFound) {
		t.Fatalf("media kept after its thought was deleted: %v", err)
	}
	if used := mediaBytes(t, pool, alice); used != 0 {
		t.Fatalf("media_bytes = %d after the thought went", used)
	}
}

func TestMediaListsByRangeAndAll(t *testing.T) {
	ctx := context.Background()
	pool := testPool(t)
	store := NewStore(pool)
	alice := newTestUser(t, pool)
	thought, err := store.CreateThought(ctx, alice, thoughtInput(nil, "a walk"), time.Now())
	if err != nil {
		t.Fatal(err)
	}
	for i, date := range []string{"2026-01-05", "2026-03-01", "2026-12-31"} {
		day := date
		if _, err := store.AddMedia(ctx, alice, newMedia(mediaID(byte(i)), &day, nil, 10)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := store.AddMedia(ctx, alice, newMedia(mediaID(9), nil, &thought.ID, 10)); err != nil {
		t.Fatal(err)
	}
	from, to := "2026-01-01", "2026-03-01"
	ranged, err := store.ListMedia(ctx, alice, media.Filter{From: &from, To: &to})
	if err != nil || len(ranged) != 2 || *ranged[0].Date != "2026-01-05" || *ranged[1].Date != "2026-03-01" {
		t.Fatalf("range = %+v, %v", ranged, err)
	}
	all, err := store.ListMedia(ctx, alice, media.Filter{})
	if err != nil || len(all) != 4 || all[3].ThoughtID == nil {
		t.Fatalf("all = %+v, %v", all, err)
	}
}

func TestSweepRemovesOnlyOldFilesWithoutARow(t *testing.T) {
	ctx := context.Background()
	pool := testPool(t)
	store := NewStore(pool)
	alice := newTestUser(t, pool)
	day := "2026-12-09"
	if _, err := store.AddMedia(ctx, alice, newMedia(mediaID(1), &day, nil, 10)); err != nil {
		t.Fatal(err)
	}
	var gone int64
	if err := pool.QueryRow(ctx, "SELECT coalesce(max(id), 0) + 1000 FROM users").Scan(&gone); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	now := time.Now()
	old := now.Add(-2 * time.Hour)
	write := func(user int64, name string, at time.Time) string {
		path := filepath.Join(dir, formatID(user), name)
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(path, at, at); err != nil {
			t.Fatal(err)
		}
		return path
	}
	kept := []string{
		write(alice, mediaID(1), old),
		write(alice, mediaID(1)+".thumb", old),
		write(alice, mediaID(2), now),
		write(alice, ".tmp-fresh", now),
	}
	removed := []string{
		write(alice, mediaID(3), old),
		write(alice, mediaID(3)+".thumb", old),
		write(alice, ".tmp-stale", old),
		write(gone, mediaID(1), old),
	}
	files := media.Files{Dir: dir, Now: func() time.Time { return now }}
	count, err := files.Sweep(ctx, store.KnownMediaIDs)
	if err != nil || count != len(removed) {
		t.Fatalf("sweep removed %d, %v; want %d", count, err, len(removed))
	}
	for _, path := range kept {
		if _, err := os.Stat(path); err != nil {
			t.Fatalf("%s removed: %v", path, err)
		}
	}
	for _, path := range removed {
		if _, err := os.Stat(path); !os.IsNotExist(err) {
			t.Fatalf("%s kept: %v", path, err)
		}
	}
	if _, err := os.Stat(filepath.Join(dir, formatID(gone))); !os.IsNotExist(err) {
		t.Fatalf("a deleted account's folder was kept: %v", err)
	}
}

func formatID(id int64) string {
	return strconv.FormatInt(id, 10)
}
