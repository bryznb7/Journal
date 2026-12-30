package postgres

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"nowment/api/internal/daily"
	"nowment/api/internal/postgres/gen"
	"nowment/api/internal/thoughts"
	"nowment/api/internal/wishlist"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

func TestUserStorageBytesIsTenantScoped(t *testing.T) {
	ctx, tx, store := journalTx(t)
	userA, userB := newTestUser(t, tx), newTestUser(t, tx)
	stamp := time.Date(2026, 9, 1, 12, 0, 0, 0, time.UTC)
	big, title := strings.Repeat("B", 10000), strings.Repeat("B", 200)

	for _, user := range []struct {
		id                                int64
		entry, version, title, content    string
		typeName, wishTitle, notes, categ string
	}{
		{userA, "abc", "héllo", "t", "xy", "Idea", "w", "nn", "c"},
		{userB, big, big, title, big, "Big", title, big, "Big"},
	} {
		if _, err := store.SaveDailyEntry(ctx, user.id, "2026-09-01", sealed(user.entry), nil, false, stamp); err != nil {
			t.Fatal(err)
		}
		if err := gen.New(tx).InsertJournalVersion(ctx, gen.InsertJournalVersionParams{
			UserID: user.id, Date: pgtype.Date{Time: stamp, Valid: true}, Content: user.version, Words: 1, Excerpt: "é",
			SavedAt: pgtype.Timestamptz{Time: stamp, Valid: true}, CreatedAt: pgtype.Timestamptz{Time: stamp, Valid: true},
		}); err != nil {
			t.Fatal(err)
		}
		if _, err := store.CreateThought(ctx, user.id, thoughtInput(stringPointerPG(user.title), user.content), stamp); err != nil {
			t.Fatal(err)
		}
		if _, err := store.CreateThoughtType(ctx, user.id, seal(user.typeName)); err != nil {
			t.Fatal(err)
		}
		if _, err := store.CreateWishlistItem(ctx, user.id, wishlist.Input{Title: seal(user.wishTitle), Notes: seal(user.notes), Category: seal(user.categ), StartsOn: "2026-09-01", EndsOn: "2026-09-02"}, stamp, "2026-09-01"); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := store.CreateThought(ctx, userA, thoughtInput(nil, "hello"), stamp); err != nil {
		t.Fatal(err)
	}

	size := func(values ...string) int {
		total := 256
		for _, value := range values {
			total += len(value)
		}
		return total
	}
	entry, titled, untitled := sealed("abc"), thoughtInput(stringPointerPG("t"), "xy"), thoughtInput(nil, "hello")
	want := int64(size(entry.Content, entry.Excerpt) + (6 + 2 + 256) + size(*titled.Title, titled.Content, titled.Excerpt) + size(untitled.Content, untitled.Excerpt) +
		size(seal("w"), seal("nn"), seal("c")) + size(seal("Idea")))
	if got, err := gen.New(tx).UserStorageBytes(ctx, userA); err != nil || got != want {
		t.Fatalf("UserStorageBytes(A) = %d, %v; want %d", got, err, want)
	}
	if counter, sum := storageCounter(t, tx, userA); counter != sum {
		t.Fatalf("counter(A) = %d, sum %d", counter, sum)
	}
	if got, err := gen.New(tx).UserStorageBytes(ctx, newTestUser(t, tx)); err != nil || got != 0 {
		t.Fatalf("UserStorageBytes(fresh) = %d, %v; want 0", got, err)
	}
}

func TestCappedWritesRefuseGrowthPastTheCap(t *testing.T) {
	t.Parallel()
	ctx, tx, store := journalTx(t)
	store.storageCap = 4096
	user := newTestUser(t, tx)
	stamp := time.Date(2026, 9, 1, 12, 0, 0, 0, time.UTC)
	wish := wishlist.Input{Title: seal("w"), Notes: seal("n"), Category: seal("c"), StartsOn: "2026-09-01", EndsOn: "2026-09-02"}

	kind, err := store.CreateThoughtType(ctx, user, seal("Idea"))
	if err != nil {
		t.Fatal(err)
	}
	titled, err := store.CreateThought(ctx, user, thoughtInput(stringPointerPG("t"), "xy"), stamp)
	if err != nil {
		t.Fatal(err)
	}
	untitled, err := store.CreateThought(ctx, user, thoughtInput(nil, "u"), stamp)
	if err != nil {
		t.Fatal(err)
	}
	item, err := store.CreateWishlistItem(ctx, user, wish, stamp, "2026-09-01")
	if err != nil {
		t.Fatal(err)
	}
	bytes := func() int64 {
		value, err := gen.New(tx).UserStorageBytes(ctx, user)
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
	fill := 4050 - bytes() - 256
	if _, err := tx.Exec(ctx, "INSERT INTO daily_entries (user_id, date, content, created_at, updated_at) VALUES ($1, '2026-09-01', $2, now(), now())", user, strings.Repeat("f", int(fill))); err != nil {
		t.Fatal(err)
	}
	if total := bytes(); total < 4000 || total > store.storageCap {
		t.Fatalf("setup: UserStorageBytes = %d, want 4000..%d", total, store.storageCap)
	}
	state := func() string {
		var value string
		if err := tx.QueryRow(ctx, `SELECT concat_ws('|',
			(SELECT count(*) FROM thoughts WHERE user_id = $1), (SELECT string_agg(coalesce(title, '-') || ':' || content, ',' ORDER BY id) FROM thoughts WHERE user_id = $1),
			(SELECT count(*) FROM thought_types WHERE user_id = $1), (SELECT string_agg(name, ',' ORDER BY id) FROM thought_types WHERE user_id = $1),
			(SELECT count(*) FROM wishlist_items WHERE user_id = $1), (SELECT string_agg(title || ':' || notes, ',' ORDER BY id) FROM wishlist_items WHERE user_id = $1))`, user).Scan(&value); err != nil {
			t.Fatal(err)
		}
		return value
	}

	emoji := seal(strings.Repeat("\U0001F600", 50))
	if name, err := thoughts.ParseTypeName(map[string]json.RawMessage{"name": json.RawMessage(`"` + emoji + `"`)}); err != nil || name != emoji {
		t.Fatalf("ParseTypeName(50 emoji) = %q, %v", name, err)
	}
	grown := wish
	grown.Notes = seal("n" + strings.Repeat("n", 500))
	for _, write := range []struct {
		name string
		run  func() error
	}{
		{"CreateThought titled", func() error {
			_, err := store.CreateThought(ctx, user, thoughtInput(stringPointerPG("new"), strings.Repeat("c", 100)), stamp)
			return err
		}},
		{"CreateThought untitled", func() error {
			_, err := store.CreateThought(ctx, user, thoughtInput(nil, "c"), stamp)
			return err
		}},
		{"UpdateThought grown", func() error {
			_, err := store.UpdateThought(ctx, user, titled.ID, withTitle(thoughtInput(nil, "xy"+strings.Repeat("c", 500)), titled.Title), stamp)
			return err
		}},
		{"CreateThoughtType", func() error { _, err := store.CreateThoughtType(ctx, user, seal("Plan")); return err }},
		{"RenameThoughtType", func() error { _, err := store.RenameThoughtType(ctx, user, kind.ID, emoji); return err }},
		{"CreateWishlistItem", func() error { _, err := store.CreateWishlistItem(ctx, user, wish, stamp, "2026-09-01"); return err }},
		{"UpdateWishlistItem grown", func() error {
			_, err := store.UpdateWishlistItem(ctx, user, item.ID, grown, stamp, "2026-09-01")
			return err
		}},
	} {
		before := state()
		if err := write.run(); !errors.Is(err, ErrStorageFull) {
			t.Fatalf("%s: err = %v, want ErrStorageFull", write.name, err)
		}
		if after := state(); after != before {
			t.Fatalf("%s changed rows: %q -> %q", write.name, before, after)
		}
	}

	if _, err := tx.Exec(ctx, "UPDATE daily_entries SET content = content || repeat('f', 1000) WHERE user_id = $1", user); err != nil {
		t.Fatal(err)
	}
	if _, err := store.UpdateThought(ctx, user, titled.ID, withTitle(thoughtInput(nil, "x"), titled.Title), stamp); err != nil {
		t.Fatalf("shrinking UpdateThought over the cap: %v", err)
	}
	if err := store.DeleteThought(ctx, user, untitled.ID); err != nil {
		t.Fatalf("DeleteThought over the cap: %v", err)
	}
	if err := store.DeleteWishlistItem(ctx, user, item.ID); err != nil {
		t.Fatalf("DeleteWishlistItem over the cap: %v", err)
	}
}

func TestLockTimeoutReturnsBusy(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	userA, userB := newTestUser(t, pool), newTestUser(t, pool)
	t.Cleanup(func() { _, _ = pool.Exec(ctx, "DELETE FROM users WHERE id = ANY($1)", []int64{userA, userB}) })
	holder, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = holder.Rollback(ctx) }()
	if _, err := gen.New(holder).LockBackupUser(ctx, userA); err != nil {
		t.Fatal(err)
	}
	store := NewStore(pool)

	start := time.Now()
	if _, err := store.CreateThought(ctx, userA, thoughtInput(nil, "waits"), time.Now()); !errors.Is(err, ErrBusy) {
		t.Fatalf("CreateThought while locked: err = %v, want ErrBusy", err)
	}
	if elapsed := time.Since(start); elapsed >= 5*time.Second {
		t.Fatalf("CreateThought took %v, want < 5s", elapsed)
	}
	start = time.Now()
	if _, err := store.GetDailyEntry(ctx, userB, "2026-09-01"); err != nil {
		t.Fatal(err)
	}
	if elapsed := time.Since(start); elapsed >= time.Second {
		t.Fatalf("GetDailyEntry for another user took %v, want < 1s", elapsed)
	}
	if err := holder.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
}

func TestJournalSaveRespectsTheCap(t *testing.T) {
	t.Parallel()
	ctx, tx, store := journalTx(t)
	store.storageCap = 4096
	user := newTestUser(t, tx)
	stamp := time.Date(2026, 9, 1, 12, 0, 0, 0, time.UTC)
	old := sealed(strings.Repeat("a", 100))
	if _, err := store.SaveDailyEntry(ctx, user, "2026-09-01", old, nil, false, stamp); err != nil {
		t.Fatal(err)
	}
	pad := func(date string, bytes int) {
		t.Helper()
		if _, err := tx.Exec(ctx, "INSERT INTO daily_entries (user_id, date, content, created_at, updated_at) VALUES ($1, $2, $3, now(), now())", user, date, strings.Repeat("f", bytes)); err != nil {
			t.Fatal(err)
		}
	}
	pad("2026-08-01", 4050-(len(old.Content)+len(old.Excerpt)+256)-256)
	content := func() string {
		entry, err := store.GetDailyEntry(ctx, user, "2026-09-01")
		if err != nil {
			t.Fatal(err)
		}
		return entry.Content
	}

	if _, err := store.SaveDailyEntry(ctx, user, "2026-09-01", sealed(strings.Repeat("a", 200)), nil, false, stamp); !errors.Is(err, ErrStorageFull) {
		t.Fatalf("growing save: err = %v, want ErrStorageFull", err)
	}
	if got := content(); got != old.Content {
		t.Fatalf("growing save changed the day to %d bytes", len(got))
	}

	pad("2026-08-02", 1000)
	shorter := sealed(strings.Repeat("a", 60))
	if _, err := store.SaveDailyEntry(ctx, user, "2026-09-01", shorter, nil, false, stamp); err != nil {
		t.Fatalf("shrinking save over the cap: %v", err)
	}
	if got := content(); got != shorter.Content {
		t.Fatalf("shrinking save stored %d bytes, want %d", len(got), len(shorter.Content))
	}
	if err := store.DeleteJournalVersions(ctx, user, "2026-09-01"); err != nil {
		t.Fatalf("DeleteJournalVersions over the cap: %v", err)
	}
}

func TestJournalVersionsNearTheCap(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 9, 1, 12, 0, 0, 0, time.UTC)
	const date = "2026-09-01"
	old := sealed(strings.Repeat("o", 500))
	oldBytes := int64(len(old.Content) + len(old.Excerpt))
	stale := "2000-01-01T00:00:00.000Z"

	setup := func(t *testing.T, before int64) (context.Context, pgx.Tx, *Store, int64, *string) {
		ctx, tx, store := journalTx(t)
		store.storageCap = 4096
		user := newTestUser(t, tx)
		entry, err := store.SaveDailyEntry(ctx, user, date, old, nil, false, now.Add(-11*time.Minute))
		if err != nil {
			t.Fatal(err)
		}
		padding := strings.Repeat("p", int(before-(oldBytes+256)-256))
		if _, err := tx.Exec(ctx, "INSERT INTO thoughts (user_id, content, created_at, updated_at) VALUES ($1, $2, now(), now())", user, padding); err != nil {
			t.Fatal(err)
		}
		if got, err := gen.New(tx).UserStorageBytes(ctx, user); err != nil || got != before {
			t.Fatalf("setup: UserStorageBytes = %d, %v; want %d", got, err, before)
		}
		return ctx, tx, store, user, entry.UpdatedAt
	}
	refused := func(t *testing.T, before int64, content daily.Sealed, base func(*string) *string, snapshot bool) {
		t.Helper()
		ctx, tx, store, user, current := setup(t, before)
		if _, err := store.SaveDailyEntry(ctx, user, date, content, base(current), snapshot, now); !errors.Is(err, ErrStorageFull) {
			t.Fatalf("err = %v, want ErrStorageFull", err)
		}
		if entry, err := store.GetDailyEntry(ctx, user, date); err != nil || entry.Content != old.Content {
			t.Fatalf("day changed: %d bytes, %v", len(entry.Content), err)
		}
		if got := versions(t, tx, user, date); len(got) != 0 {
			t.Fatalf("versions = %d, want 0", len(got))
		}
	}
	copied := func(t *testing.T, before int64, content daily.Sealed, base func(*string) *string, snapshot bool) daily.DailyEntry {
		t.Helper()
		ctx, tx, store, user, current := setup(t, before)
		entry, err := store.SaveDailyEntry(ctx, user, date, content, base(current), snapshot, now)
		if err != nil {
			t.Fatal(err)
		}
		if got := versions(t, tx, user, date); len(got) != 1 || got[0] != strings.Repeat("o", 500) {
			t.Fatalf("versions = %d, want one holding the old text", len(got))
		}
		return entry
	}
	currentBase := func(current *string) *string { return current }
	staleBase := func(*string) *string { return &stale }

	t.Run("same-size save skips the interval copy", func(t *testing.T) {
		ctx, tx, store, user, current := setup(t, 3800)
		entry, err := store.SaveDailyEntry(ctx, user, date, sealed(strings.Repeat("n", 500)), current, false, now)
		if err != nil {
			t.Fatal(err)
		}
		if got := versions(t, tx, user, date); len(got) != 0 || entry.OtherDevice {
			t.Fatalf("versions = %d, OtherDevice = %v; want 0, false", len(got), entry.OtherDevice)
		}
	})
	t.Run("stale base is refused", func(t *testing.T) { refused(t, 3800, sealed(strings.Repeat("n", 500)), staleBase, false) })
	t.Run("growing snapshot is refused", func(t *testing.T) { refused(t, 3800, sealed(strings.Repeat("n", 600)), currentBase, true) })
	t.Run("shrinking snapshot is exempt", func(t *testing.T) { copied(t, 3800, sealed(strings.Repeat("n", 400)), currentBase, true) })
	t.Run("shrinking snapshot over the cap is exempt", func(t *testing.T) { copied(t, 4300, sealed(strings.Repeat("n", 400)), currentBase, true) })
	t.Run("past twice the cap a snapshot counts", func(t *testing.T) { refused(t, 8100, sealed(strings.Repeat("n", 400)), currentBase, true) })
	t.Run("past twice the cap a clear counts", func(t *testing.T) { refused(t, 8100, sealed(""), currentBase, false) })
	t.Run("clear is exempt", func(t *testing.T) { copied(t, 3800, sealed(""), currentBase, false) })
	t.Run("stale base with room copies", func(t *testing.T) {
		if entry := copied(t, 2000, sealed(strings.Repeat("n", 500)), staleBase, false); !entry.OtherDevice {
			t.Fatal("OtherDevice = false, want true")
		}
	})
	t.Run("growing save skips the copy by the new length", func(t *testing.T) {
		ctx, tx, store, user, current := setup(t, 3000)
		grown := sealed(strings.Repeat("n", 900))
		if _, err := store.SaveDailyEntry(ctx, user, date, grown, current, false, now); err != nil {
			t.Fatal(err)
		}
		if entry, err := store.GetDailyEntry(ctx, user, date); err != nil || entry.Content != grown.Content {
			t.Fatalf("day = %d bytes, %v; want %d", len(entry.Content), err, len(grown.Content))
		}
		if got := versions(t, tx, user, date); len(got) != 0 {
			t.Fatalf("versions = %d, want 0", len(got))
		}
		if want := 3000 - oldBytes + int64(len(grown.Content)+len(grown.Excerpt)); want <= 3000 {
			t.Fatalf("setup: the grown day is not larger than the old one")
		} else if got, err := gen.New(tx).UserStorageBytes(ctx, user); err != nil || got != want {
			t.Fatalf("UserStorageBytes = %d, %v; want %d", got, err, want)
		}
	})
}

func TestStorageCapFixture(t *testing.T) {
	t.Parallel()
	got, err := json.MarshalIndent(struct {
		MaxUserStorageMiB  int    `json:"maxUserStorageMiB"`
		StorageFullMessage string `json:"storageFullMessage"`
	}{maxUserStorageMiB, ErrStorageFull.Error()}, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	got = append(got, '\n')
	if limit := NewStore(nil).storageCap; limit != int64(maxUserStorageMiB)<<20 {
		t.Fatalf("NewStore caps an account at %d bytes, want %d MiB", limit, maxUserStorageMiB)
	}
	path := filepath.Join("testdata", "storage-cap.json")
	want, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, got, 0o644); err != nil {
			t.Fatal(err)
		}
		t.Fatalf("%s was missing and has been written; review it, then run the tests again", path)
	}
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(bytes.ReplaceAll(want, []byte("\r\n"), []byte("\n")), got) {
		t.Fatalf("%s no longer matches maxUserStorageMiB and ErrStorageFull; delete it and run the tests again to regenerate it", path)
	}
}
