package postgres

import (
	"context"
	"errors"
	"math/rand/v2"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	"nowment/api/internal/daily"
	"nowment/api/internal/journalimport"
	"nowment/api/internal/postgres/gen"
	"nowment/api/internal/thoughts"
	"nowment/api/internal/wishlist"

	"github.com/jackc/pgx/v5"
)

func storageCounter(t *testing.T, db gen.DBTX, user int64) (counter, sum int64) {
	t.Helper()
	ctx := context.Background()
	if err := db.QueryRow(ctx, "SELECT storage_bytes FROM users WHERE id = $1", user).Scan(&counter); err != nil {
		t.Fatal(err)
	}
	sum, err := gen.New(db).UserStorageBytes(ctx, user)
	if err != nil {
		t.Fatal(err)
	}
	return counter, sum
}

func userIDs(t *testing.T, db gen.DBTX, query string, user int64) []int64 {
	t.Helper()
	rows, err := db.Query(context.Background(), query, user)
	if err != nil {
		t.Fatal(err)
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		t.Fatal(err)
	}
	return ids
}

func TestStorageBytesCounterMatchesTheSum(t *testing.T) {
	t.Parallel()
	seed := uint64(time.Now().UnixNano())
	random := rand.New(rand.NewPCG(seed, 0))
	ctx, tx, roomy := journalTx(t)
	tight := NewStore(tx)
	tight.storageCap = 48 << 10
	users := []int64{newTestUser(t, tx), newTestUser(t, tx)}
	check := func(step string) {
		t.Helper()
		for _, user := range users {
			if counter, sum := storageCounter(t, tx, user); counter != sum {
				t.Fatalf("seed %d, after %s: storage_bytes = %d, UserStorageBytes = %d", seed, step, counter, sum)
			}
		}
	}
	letters, pieces := []string{"a", "é", "\U0001F600"}, []string{"a", "word ", "é", "\U0001F600", "\n", "  "}
	build := func(from []string, limit int) string {
		var builder strings.Builder
		for range random.IntN(limit) {
			builder.WriteString(from[random.IntN(len(from))])
		}
		return builder.String()
	}
	text := func(limit int) string { return build(pieces, limit) }
	name := func(limit int) string { return build(letters, limit) }
	pick := func(ids []int64) int64 {
		if len(ids) == 0 {
			return -1
		}
		return ids[random.IntN(len(ids))]
	}
	clock := time.Date(2026, 9, 1, 12, 0, 0, 0, time.UTC)
	dates := []string{"2026-09-01", "2026-09-02", "2026-09-03"}
	stale := "2000-01-01T00:00:00.000Z"

	for index := range 26 {
		clock = clock.Add(time.Second)
		if _, err := roomy.SaveDailyEntry(ctx, users[0], dates[0], sealed(strings.Repeat("v", index+1)), nil, true, clock); err != nil {
			t.Fatal(err)
		}
	}
	if got := versions(t, tx, users[0], dates[0]); len(got) != maxJournalVersions {
		t.Fatalf("versions after 26 snapshots = %d, want %d", len(got), maxJournalVersions)
	}
	check("pruned snapshots")
	if _, err := roomy.SaveDailyEntry(ctx, users[0], dates[1], sealed(strings.Repeat("f", int(tight.storageCap))), nil, false, clock); err != nil {
		t.Fatal(err)
	}
	if _, err := tight.CreateThought(ctx, users[0], thoughtInput(nil, "grows"), clock); !errors.Is(err, ErrStorageFull) {
		t.Fatalf("CreateThought over the tight cap: err = %v, want ErrStorageFull", err)
	}
	check("a refused write")

	writes := []struct {
		name string
		run  func(store *Store, user int64) error
	}{
		{"SaveDailyEntry", func(store *Store, user int64) error {
			date := dates[random.IntN(len(dates))]
			clock = clock.Add(time.Duration(random.IntN(15)) * time.Minute)
			content := text(1500)
			if random.IntN(6) == 0 {
				content = ""
			}
			current, err := store.GetDailyEntry(ctx, user, date)
			if err != nil {
				return err
			}
			base := []*string{nil, current.UpdatedAt, &stale}[random.IntN(3)]
			_, err = store.SaveDailyEntry(ctx, user, date, sealed(content), base, random.IntN(3) == 0, clock)
			return err
		}},
		{"DeleteJournalVersions", func(store *Store, user int64) error {
			return store.DeleteJournalVersions(ctx, user, dates[random.IntN(len(dates))])
		}},
		{"CreateThoughtType", func(store *Store, user int64) error {
			_, err := store.CreateThoughtType(ctx, user, seal([]string{"Idea", "Plan", "Work", "Rêve", "\U0001F600"}[random.IntN(5)]))
			return err
		}},
		{"RenameThoughtType", func(store *Store, user int64) error {
			_, err := store.RenameThoughtType(ctx, user, pick(userIDs(t, tx, "SELECT id FROM thought_types WHERE user_id = $1", user)), seal("Renamed "+name(20)))
			return err
		}},
		{"DeleteThoughtType", func(store *Store, user int64) error {
			return store.DeleteThoughtType(ctx, user, pick(userIDs(t, tx, "SELECT id FROM thought_types WHERE user_id = $1", user)))
		}},
		{"CreateThought", func(store *Store, user int64) error {
			var title *string
			if random.IntN(2) == 0 {
				title = stringPointerPG("T" + name(40))
			}
			input := thoughtInput(title, text(800))
			if id := pick(userIDs(t, tx, "SELECT id FROM thought_types WHERE user_id = $1", user)); id > 0 && random.IntN(2) == 0 {
				input.TypeID = &id
			}
			_, err := store.CreateThought(ctx, user, input, clock)
			return err
		}},
		{"UpdateThought", func(store *Store, user int64) error {
			var title *string
			if random.IntN(2) == 0 {
				title = stringPointerPG("T" + name(40))
			}
			input := thoughtInput(title, text(800))
			_, err := store.UpdateThought(ctx, user, pick(userIDs(t, tx, "SELECT id FROM thoughts WHERE user_id = $1", user)), input, clock)
			return err
		}},
		{"DeleteThought", func(store *Store, user int64) error {
			return store.DeleteThought(ctx, user, pick(userIDs(t, tx, "SELECT id FROM thoughts WHERE user_id = $1", user)))
		}},
		{"CreateWishlistItem", func(store *Store, user int64) error {
			_, err := store.CreateWishlistItem(ctx, user, wishlist.Input{Title: seal("W" + name(40)), Notes: seal(text(400)), Category: seal("C" + name(10)), StartsOn: "2026-09-01", EndsOn: "2026-09-30"}, clock, "2026-09-01")
			return err
		}},
		{"UpdateWishlistItem", func(store *Store, user int64) error {
			id := pick(userIDs(t, tx, "SELECT id FROM wishlist_items WHERE user_id = $1", user))
			_, err := store.UpdateWishlistItem(ctx, user, id, wishlist.Input{Title: seal("W" + name(40)), Notes: seal(text(400)), Category: seal("C" + name(10)), StartsOn: "2026-09-01", EndsOn: "2026-09-30"}, clock, "2026-09-01")
			return err
		}},
		{"DeleteWishlistItem", func(store *Store, user int64) error {
			return store.DeleteWishlistItem(ctx, user, pick(userIDs(t, tx, "SELECT id FROM wishlist_items WHERE user_id = $1", user)))
		}},
		{"ImportDailyEntries", func(store *Store, user int64) error {
			entries := []journalimport.Entry{}
			for _, date := range dates {
				if random.IntN(2) == 0 {
					action := []journalimport.Action{journalimport.Create, journalimport.Merge, journalimport.Replace}[random.IntN(3)]
					entries = append(entries, entry(date, action, "imported "+text(1500)))
				}
			}
			if len(entries) == 0 {
				return nil
			}
			clock = clock.Add(time.Minute)
			_, err := store.ImportDailyEntries(ctx, user, entries, clock)
			return err
		}},
		{"RestoreBackup", func(store *Store, user int64) error {
			document, err := exportBackup(ctx, store, users[random.IntN(len(users))], clock)
			if err != nil {
				return err
			}
			_, err = store.RestoreBackup(ctx, user, document)
			return err
		}},
		{"delete account", func(store *Store, user int64) error {
			if random.IntN(4) != 0 {
				return nil
			}
			if _, err := tx.Exec(ctx, "DELETE FROM users WHERE id = $1", user); err != nil {
				return err
			}
			for index := range users {
				if users[index] == user {
					users[index] = newTestUser(t, tx)
				}
			}
			return nil
		}},
	}
	expected := []error{ErrStorageFull, thoughts.ErrThoughtTypeMissing, thoughts.ErrThoughtMissing, wishlist.ErrMissing}
	ran := map[string]bool{}
	for step := range 700 {
		write := writes[0]
		if step%2 == 1 {
			write = writes[random.IntN(len(writes))]
		}
		ran[write.name] = true
		err := write.run([]*Store{roomy, tight}[random.IntN(2)], users[random.IntN(len(users))])
		if err != nil && !func() bool {
			for _, want := range expected {
				if errors.Is(err, want) {
					return true
				}
			}
			return false
		}() {
			t.Fatalf("seed %d, step %d %s: %v", seed, step, write.name, err)
		}
		check(write.name)
	}
	if len(ran) != len(writes) {
		t.Fatalf("seed %d: ran %d of %d write kinds", seed, len(ran), len(writes))
	}
}

func TestEncryptionMigrationBackfillsPreviewsAndKeepsTheCounter(t *testing.T) {
	ctx, tx, store := journalTx(t)
	user, other := newTestUser(t, tx), newTestUser(t, tx)
	stamp := time.Date(2026, 9, 1, 12, 0, 0, 0, time.UTC)
	plain := func(text string) daily.Sealed { return daily.Sealed{Content: text, Words: goWordCount(text)} }
	long := strings.Repeat("word ", 100) + "\u00a0end"
	for _, id := range []int64{user, other} {
		if _, err := store.SaveDailyEntry(ctx, id, "2026-09-01", plain("first "+strings.Repeat("é", int(id%7)+1)), nil, false, stamp); err != nil {
			t.Fatal(err)
		}
		if _, err := store.SaveDailyEntry(ctx, id, "2026-09-01", plain(" second\u3000day "), nil, true, stamp.Add(time.Minute)); err != nil {
			t.Fatal(err)
		}
		if _, err := store.SaveDailyEntry(ctx, id, "2026-09-02", plain(long), nil, false, stamp); err != nil {
			t.Fatal(err)
		}
		kind, err := store.CreateThoughtType(ctx, id, "Idea")
		if err != nil {
			t.Fatal(err)
		}
		title := "title words"
		if _, err := store.CreateThought(ctx, id, thoughts.Input{TypeID: &kind.ID, Title: &title, Content: "\U0001F600 thought"}, stamp); err != nil {
			t.Fatal(err)
		}
		if _, err := store.CreateWishlistItem(ctx, id, wishlist.Input{Title: "w", Notes: "notes", Category: "Travel", StartsOn: "2026-09-01", EndsOn: "2026-09-02"}, stamp, "2026-09-01"); err != nil {
			t.Fatal(err)
		}
	}
	migrations := func(direction string) []string {
		paths, err := filepath.Glob(filepath.Join("..", "..", "db", "migrations", "*."+direction+".sql"))
		if err != nil {
			t.Fatal(err)
		}
		sort.Strings(paths)
		bodies := []string{}
		for _, path := range paths {
			if filepath.Base(path) < "000019_" {
				continue
			}
			body, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			bodies = append(bodies, string(body))
		}
		if len(bodies) == 0 {
			t.Fatalf("no %s migrations from 000019", direction)
		}
		return bodies
	}
	place := seal(`{"label":"Home"}`)
	if err := store.SetDayPlace(ctx, user, "2026-09-03", &place, stamp); err != nil {
		t.Fatal(err)
	}
	downs := migrations("down")
	for index := len(downs) - 1; index >= 0; index-- {
		if _, err := tx.Exec(ctx, downs[index]); err != nil {
			t.Fatal(err)
		}
	}
	for _, up := range migrations("up") {
		if _, err := tx.Exec(ctx, up); err != nil {
			t.Fatal(err)
		}
	}
	for _, id := range []int64{user, other} {
		if counter, sum := storageCounter(t, tx, id); counter != sum || sum == 0 {
			t.Fatalf("after the migration: storage_bytes = %d, UserStorageBytes = %d", counter, sum)
		}
	}
	for date, text := range map[string]string{"2026-09-01": " second\u3000day ", "2026-09-02": long} {
		words, excerpt := dayPreview(t, tx, user, date)
		wantWords, wantExcerpt := daily.Preview(text)
		if words != wantWords || excerpt != "plain:"+wantExcerpt {
			t.Fatalf("%s backfilled words = %d, excerpt = %q; want %d, %q", date, words, excerpt, wantWords, wantExcerpt)
		}
	}
	var versionWords int
	var versionExcerpt string
	if err := tx.QueryRow(ctx, "SELECT words, excerpt FROM journal_versions WHERE user_id = $1", user).Scan(&versionWords, &versionExcerpt); err != nil {
		t.Fatal(err)
	}
	if wantWords, wantExcerpt := daily.Preview("first " + strings.Repeat("é", int(user%7)+1)); versionWords != wantWords || versionExcerpt != wantExcerpt {
		t.Fatalf("version backfilled words = %d, excerpt = %q", versionWords, versionExcerpt)
	}
	var thoughtWords int
	var thoughtExcerpt string
	if err := tx.QueryRow(ctx, "SELECT words, excerpt FROM thoughts WHERE user_id = $1", user).Scan(&thoughtWords, &thoughtExcerpt); err != nil {
		t.Fatal(err)
	}
	if _, wantExcerpt := daily.Preview("\U0001F600 thought"); thoughtWords != 4 || thoughtExcerpt != wantExcerpt {
		t.Fatalf("thought backfilled words = %d, excerpt = %q", thoughtWords, thoughtExcerpt)
	}
	var state string
	var rev int64
	if err := tx.QueryRow(ctx, "SELECT encryption_state, content_rev FROM users WHERE id = $1", user).Scan(&state, &rev); err != nil || state != "none" || rev == 0 {
		t.Fatalf("after the migration: state = %q, content_rev = %d, %v", state, rev, err)
	}
	if _, err := store.SaveDailyEntry(ctx, user, "2026-09-03", sealed("after"), nil, false, stamp); err != nil {
		t.Fatal(err)
	}
	if counter, sum := storageCounter(t, tx, user); counter != sum {
		t.Fatalf("after a save: storage_bytes = %d, UserStorageBytes = %d", counter, sum)
	}
}

func TestDeletesWaitForTheUserLockBeforeTheirRows(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	user := newTestUser(t, pool)
	t.Cleanup(func() { _, _ = pool.Exec(ctx, "DELETE FROM users WHERE id = $1", user) })
	store := NewStore(pool)
	stamp := time.Date(2026, 9, 1, 12, 0, 0, 0, time.UTC)
	kind, err := store.CreateThoughtType(ctx, user, seal("Idea"))
	if err != nil {
		t.Fatal(err)
	}
	thought, err := store.CreateThought(ctx, user, thoughtInput(nil, "thought"), stamp)
	if err != nil {
		t.Fatal(err)
	}
	item, err := store.CreateWishlistItem(ctx, user, wishlist.Input{Title: seal("w"), Category: seal("c"), StartsOn: "2026-09-01", EndsOn: "2026-09-02"}, stamp, "2026-09-01")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveDailyEntry(ctx, user, "2026-09-01", sealed("old"), nil, false, stamp); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveDailyEntry(ctx, user, "2026-09-01", sealed("new"), nil, true, stamp.Add(time.Minute)); err != nil {
		t.Fatal(err)
	}

	for _, c := range []struct {
		name   string
		remove func() error
		touch  string
		id     any
	}{
		{"DeleteThought", func() error { return store.DeleteThought(ctx, user, thought.ID) }, "UPDATE thoughts SET content = 'held' WHERE id = $1", thought.ID},
		{"DeleteWishlistItem", func() error { return store.DeleteWishlistItem(ctx, user, item.ID) }, "UPDATE wishlist_items SET notes = 'held' WHERE id = $1", item.ID},
		{"DeleteThoughtType", func() error { return store.DeleteThoughtType(ctx, user, kind.ID) }, "UPDATE thought_types SET name = 'Held' WHERE id = $1", kind.ID},
		{"DeleteJournalVersions", func() error { return store.DeleteJournalVersions(ctx, user, "2026-09-01") }, "UPDATE journal_versions SET content = 'held' WHERE user_id = $1", user},
	} {
		holder, err := pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		var pid int32
		if err := holder.QueryRow(ctx, "SELECT pg_backend_pid()").Scan(&pid); err != nil {
			t.Fatal(err)
		}
		if _, err := gen.New(holder).LockStorageBytes(ctx, user); err != nil {
			t.Fatal(err)
		}
		done := make(chan error, 1)
		go func() { done <- c.remove() }()
		for waited := 0; ; waited++ {
			var blocked bool
			if err := pool.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid)))", pid).Scan(&blocked); err != nil {
				t.Fatal(err)
			}
			if blocked {
				break
			}
			if waited == 500 {
				t.Fatalf("%s did not wait for the user lock", c.name)
			}
			time.Sleep(10 * time.Millisecond)
		}
		if _, err := holder.Exec(ctx, c.touch, c.id); err != nil {
			t.Fatalf("%s: a capped write holding the user lock could not update the row: %v", c.name, err)
		}
		if err := holder.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		if err := <-done; err != nil {
			t.Fatalf("%s: %v", c.name, err)
		}
		if counter, sum := storageCounter(t, pool, user); counter != sum {
			t.Fatalf("%s: storage_bytes = %d, UserStorageBytes = %d", c.name, counter, sum)
		}
	}
}

func TestTheStorageCounterPausesUnderTheOldAndTheNewSettingName(t *testing.T) {
	ctx, tx, store := journalTx(t)
	user := newTestUser(t, tx)
	stamp := time.Date(2026, 9, 1, 12, 0, 0, 0, time.UTC)
	day := 0
	counts := func(setting string) bool {
		t.Helper()
		before, _ := storageCounter(t, tx, user)
		if setting != "" {
			if _, err := tx.Exec(ctx, "SET LOCAL "+setting+" = on"); err != nil {
				t.Fatal(err)
			}
		}
		day++
		if _, err := store.SaveDailyEntry(ctx, user, time.Date(2026, 9, day, 0, 0, 0, 0, time.UTC).Format(time.DateOnly), daily.Sealed{Content: "text", Words: 1}, nil, false, stamp); err != nil {
			t.Fatal(err)
		}
		if setting != "" {
			if _, err := tx.Exec(ctx, "SET LOCAL "+setting+" = off"); err != nil {
				t.Fatal(err)
			}
		}
		after, _ := storageCounter(t, tx, user)
		return after != before
	}
	run := func(name string) {
		t.Helper()
		body, err := os.ReadFile(filepath.Join("..", "..", "db", "migrations", name))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec(ctx, string(body)); err != nil {
			t.Fatal(err)
		}
	}
	function := func() (source string) {
		t.Helper()
		if err := tx.QueryRow(ctx, "SELECT replace(prosrc, E'\\r', '') FROM pg_proc WHERE proname = 'count_storage_bytes'").Scan(&source); err != nil {
			t.Fatal(err)
		}
		return source
	}
	type settings map[string]bool
	expect := func(step string, want settings) {
		t.Helper()
		for setting, counted := range want {
			if got := counts(setting); got != counted {
				t.Errorf("%s: with %q on, a new day is counted: %v, want %v", step, setting, got, counted)
			}
		}
	}

	expect("after the migration", settings{"": true, "daybook.recount_storage": false, "nowment.recount_storage": false})

	run("000023_count_storage_under_both_names.down.sql")
	expect("after its down migration", settings{"": true, "daybook.recount_storage": false, "nowment.recount_storage": true})
	place, err := os.ReadFile(filepath.Join("..", "..", "db", "migrations", "000021_add_place.up.sql"))
	if err != nil {
		t.Fatal(err)
	}
	if original := strings.Split(strings.ReplaceAll(string(place), "\r", ""), "$$")[1]; function() != original {
		t.Errorf("the down migration left a different count_storage_bytes than migration 000021 made")
	}

	run("000023_count_storage_under_both_names.up.sql")
	expect("after the migration again", settings{"": true, "daybook.recount_storage": false, "nowment.recount_storage": false})
}
