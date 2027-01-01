package postgres

import (
	"context"
	"errors"
	"fmt"
	"math/rand/v2"
	"reflect"
	"strings"
	"testing"
	"time"
	"unicode"

	"github.com/jackc/pgx/v5"
	"nowment/api/internal/daily"
	"nowment/api/internal/encryption"
	"nowment/api/internal/postgres/gen"
	"nowment/api/internal/thoughts"
	"nowment/api/internal/wishlist"
)

func wrappedKey(mark byte) string { return sealWith(mark, strings.Repeat(string(mark), 32)) }

func keySetup(types ...string) encryption.Setup {
	return encryption.Setup{Password: wrappedKey('p'), Recovery: wrappedKey('r'), Types: types}
}

func encryptionState(t *testing.T, db gen.DBTX, user int64) string {
	t.Helper()
	var state string
	if err := db.QueryRow(context.Background(), "SELECT encryption_state FROM users WHERE id = $1", user).Scan(&state); err != nil {
		t.Fatal(err)
	}
	return state
}

func contentRev(t *testing.T, store *Store, user int64) int64 {
	t.Helper()
	rev, err := store.ContentRev(context.Background(), user)
	if err != nil {
		t.Fatal(err)
	}
	return rev
}

func plainDay(t *testing.T, store *Store, user int64, date, text string) daily.DailyEntry {
	t.Helper()
	words, excerpt := daily.Preview(text)
	entry, err := store.SaveDailyEntry(context.Background(), user, date, daily.Sealed{Content: text, Excerpt: excerpt, Words: words}, nil, false, time.Date(2026, 1, 1, 9, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	return entry
}

func insertRow(t *testing.T, db gen.DBTX, query string, args ...any) int64 {
	t.Helper()
	var id int64
	if err := db.QueryRow(context.Background(), query, args...).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

func plainPage(t *testing.T, store *Store, user int64, kind, after string) encryption.Page {
	t.Helper()
	page, err := store.PlainPage(context.Background(), user, kind, after)
	if err != nil {
		t.Fatalf("PlainPage(%s, %q) = %v", kind, after, err)
	}
	return page
}

func TestSetupEncryptionTurnsAnEmptyJournalOn(t *testing.T) {
	ctx, tx, store := journalTx(t)
	user := newTestUser(t, tx)
	for _, name := range []string{"Idea", "Dream"} {
		if _, err := store.CreateThoughtType(ctx, user, name); err != nil {
			t.Fatal(err)
		}
	}
	if keys, ok, err := store.EncryptionKeys(ctx, user); err != nil || ok || keys != (encryption.Keys{}) {
		t.Fatalf("keys before setup = %#v, %v, %v", keys, ok, err)
	}
	types := []string{seal("Zeta"), seal("Alpha"), seal("Zeta")}
	if err := store.SetupEncryption(ctx, user, keySetup(types...)); err != nil {
		t.Fatal(err)
	}
	if state := encryptionState(t, tx, user); state != "on" {
		t.Fatalf("state = %q, want on", state)
	}
	listed, err := store.ListThoughtTypes(ctx, user)
	if err != nil || len(listed) != len(types) {
		t.Fatalf("types = %#v, %v", listed, err)
	}
	for index, item := range listed {
		if item.Name != types[index] {
			t.Fatalf("type %d = %q, want %q in the order given", index, opened(item.Name), opened(types[index]))
		}
	}
	keys, ok, err := store.EncryptionKeys(ctx, user)
	if err != nil || !ok || keys != (encryption.Keys{Version: 1, Password: wrappedKey('p'), Recovery: wrappedKey('r')}) {
		t.Fatalf("keys = %#v, %v, %v", keys, ok, err)
	}
	if counter, sum := storageCounter(t, tx, user); counter != sum {
		t.Fatalf("counter = %d, sum = %d", counter, sum)
	}
	if err := store.SetupEncryption(ctx, user, keySetup()); !errors.Is(err, encryption.ErrWrongState) {
		t.Fatalf("a second setup = %v, want ErrWrongState", err)
	}
	if again, err := store.ListThoughtTypes(ctx, user); err != nil || !reflect.DeepEqual(again, listed) {
		t.Fatalf("a refused setup changed the types: %#v, %v", again, err)
	}

	noTypes := newTestUser(t, tx)
	if _, err := store.CreateThoughtType(ctx, noTypes, "Idea"); err != nil {
		t.Fatal(err)
	}
	if err := store.SetupEncryption(ctx, noTypes, keySetup()); err != nil {
		t.Fatal(err)
	}
	if listed, err := store.ListThoughtTypes(ctx, noTypes); err != nil || len(listed) != 0 {
		t.Fatalf("setup without types left %#v, %v", listed, err)
	}
}

func TestSetupEncryptionRefusesAJournalWithWritingOrInTheWrongState(t *testing.T) {
	ctx, tx, store := journalTx(t)
	stamp := time.Date(2026, 9, 1, 9, 0, 0, 0, time.UTC)
	for name, write := range map[string]func(user int64) error{
		"a day": func(user int64) error {
			_, err := store.SaveDailyEntry(ctx, user, "2026-09-01", daily.Sealed{Content: "plain"}, nil, false, stamp)
			return err
		},
		"a thought": func(user int64) error {
			_, err := store.CreateThought(ctx, user, thoughts.Input{Content: "plain"}, stamp)
			return err
		},
		"a wish": func(user int64) error {
			_, err := store.CreateWishlistItem(ctx, user, wishlist.Input{Title: "w", Category: "c", StartsOn: "2026-09-01", EndsOn: "2026-09-02"}, stamp, "2026-09-01")
			return err
		},
	} {
		user := newTestUser(t, tx)
		kind, err := store.CreateThoughtType(ctx, user, "Idea")
		if err != nil {
			t.Fatal(err)
		}
		if err := write(user); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if err := store.SetupEncryption(ctx, user, keySetup(seal("New"))); !errors.Is(err, encryption.ErrNotEmpty) {
			t.Fatalf("%s: setup = %v, want ErrNotEmpty", name, err)
		}
		if state := encryptionState(t, tx, user); state != "none" {
			t.Fatalf("%s: state = %q, want none", name, state)
		}
		if listed, err := store.ListThoughtTypes(ctx, user); err != nil || !reflect.DeepEqual(listed, []thoughts.ThoughtType{kind}) {
			t.Fatalf("%s: types after a refused setup = %#v, %v", name, listed, err)
		}
		if _, ok, err := store.EncryptionKeys(ctx, user); err != nil || ok {
			t.Fatalf("%s: keys after a refused setup = %v, %v", name, ok, err)
		}
	}

	migrating := newTestUser(t, tx)
	if err := store.BeginEncryption(ctx, migrating, keySetup()); err != nil {
		t.Fatal(err)
	}
	if err := store.SetupEncryption(ctx, migrating, keySetup()); !errors.Is(err, encryption.ErrWrongState) {
		t.Fatalf("setup while migrating = %v, want ErrWrongState", err)
	}
	if state := encryptionState(t, tx, migrating); state != "migrating" {
		t.Fatalf("state = %q, want migrating", state)
	}
}

func TestBeginEncryptionStoresKeysAndKeepsTheJournal(t *testing.T) {
	ctx, tx, store := journalTx(t)
	user, other := newTestUser(t, tx), newTestUser(t, tx)
	plainDay(t, store, user, "2026-09-01", "plain words")
	kind, err := store.CreateThoughtType(ctx, user, "Idea")
	if err != nil {
		t.Fatal(err)
	}
	before := accountState(t, tx, user)
	if err := store.BeginEncryption(ctx, user, keySetup(seal("ignored"))); err != nil {
		t.Fatal(err)
	}
	if state := encryptionState(t, tx, user); state != "migrating" {
		t.Fatalf("state = %q, want migrating", state)
	}
	if after := accountState(t, tx, user); after != before {
		t.Fatalf("begin changed the journal:\n%s\n%s", before, after)
	}
	if listed, err := store.ListThoughtTypes(ctx, user); err != nil || !reflect.DeepEqual(listed, []thoughts.ThoughtType{kind}) {
		t.Fatalf("types = %#v, %v", listed, err)
	}
	if keys, ok, err := store.EncryptionKeys(ctx, user); err != nil || !ok || keys.Password != wrappedKey('p') || keys.Recovery != wrappedKey('r') || keys.Version != 1 {
		t.Fatalf("keys = %#v, %v, %v", keys, ok, err)
	}
	if err := store.BeginEncryption(ctx, user, keySetup()); !errors.Is(err, encryption.ErrWrongState) {
		t.Fatalf("a second begin = %v, want ErrWrongState", err)
	}
	if state := encryptionState(t, tx, other); state != "none" {
		t.Fatalf("another account's state = %q", state)
	}
	on := newTestUser(t, tx)
	if err := store.SetupEncryption(ctx, on, keySetup()); err != nil {
		t.Fatal(err)
	}
	if err := store.BeginEncryption(ctx, on, keySetup()); !errors.Is(err, encryption.ErrWrongState) {
		t.Fatalf("begin when on = %v, want ErrWrongState", err)
	}
}

func TestPlainPageListsOnlyPlainRowsInBudgetedPages(t *testing.T) {
	ctx, tx, store := journalTx(t)
	alice, bob := newTestUser(t, tx), newTestUser(t, tx)
	mib := strings.Repeat("m", 1<<20)
	for _, date := range []string{"2026-01-01", "2026-01-02", "2026-01-03"} {
		plainDay(t, store, alice, date, mib)
	}
	plainDay(t, store, alice, "2026-01-04", "small day")
	if _, err := store.SaveDailyEntry(ctx, alice, "2026-01-05", sealed("sealed day"), nil, false, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	plainDay(t, store, bob, "2026-01-01", "bob's day")
	const version = "INSERT INTO journal_versions (user_id, date, content, saved_at, created_at) VALUES ($1, $2, $3, now(), now()) RETURNING id"
	plainVersion := insertRow(t, tx, version, alice, "2026-01-04", "old small day")
	insertRow(t, tx, version, alice, "2026-01-04", seal("sealed version"))
	otherVersion := insertRow(t, tx, version, alice, "2026-01-04", "older small day")
	const thought = "INSERT INTO thoughts (user_id, title, content, created_at, updated_at) VALUES ($1, $2, $3, now(), now()) RETURNING id"
	plainThought := insertRow(t, tx, thought, alice, nil, "plain thought")
	plainTitle := insertRow(t, tx, thought, alice, "plain title", seal("sealed thought"))
	insertRow(t, tx, thought, alice, seal("sealed title"), seal("sealed thought"))
	insertRow(t, tx, thought, bob, nil, "bob's thought")
	const kind = "INSERT INTO thought_types (user_id, name) VALUES ($1, $2) RETURNING id"
	plainType := insertRow(t, tx, kind, alice, "Idea")
	insertRow(t, tx, kind, alice, seal("Sealed"))
	const wish = "INSERT INTO wishlist_items (user_id, title, notes, category, starts_on, ends_on, created_at, updated_at) VALUES ($1, $2, $3, $4, '2026-01-01', '2026-01-02', now(), now()) RETURNING id"
	plainWish := insertRow(t, tx, wish, alice, "plain wish", "", "Work")
	insertRow(t, tx, wish, alice, seal("sealed wish"), "", seal("Work"))
	plainNotes := insertRow(t, tx, wish, alice, seal("sealed wish"), "plain notes", seal("Work"))
	plainCategory := insertRow(t, tx, wish, alice, seal("sealed wish"), seal("notes"), "Work")

	if _, err := store.PlainPage(ctx, alice, encryption.Entries, ""); !errors.Is(err, encryption.ErrWrongState) {
		t.Fatalf("a page before begin = %v, want ErrWrongState", err)
	}
	if err := store.BeginEncryption(ctx, alice, keySetup()); err != nil {
		t.Fatal(err)
	}
	const wantLeft, wantTotal = 4 + 2 + 2 + 1 + 3, 5 + 3 + 3 + 2 + 4

	first := plainPage(t, store, alice, encryption.Entries, "")
	dates := func(page encryption.Page) []string {
		values := []string{}
		for _, row := range page.Rows.([]encryption.Entry) {
			values = append(values, row.Date)
		}
		return values
	}
	if got := dates(first); !reflect.DeepEqual(got, []string{"2026-01-01", "2026-01-02"}) || first.After == nil || *first.After != "2026-01-02" || first.Kind != encryption.Entries || first.Left != wantLeft || first.Total != wantTotal {
		t.Fatalf("first entries page = %v after %v left %d total %d", got, first.After, first.Left, first.Total)
	}
	if row := first.Rows.([]encryption.Entry)[0]; row.Content != mib || row.UpdatedAt.IsZero() {
		t.Fatalf("first entry = %d bytes updated %v", len(row.Content), row.UpdatedAt)
	}
	second := plainPage(t, store, alice, encryption.Entries, *first.After)
	if got := dates(second); !reflect.DeepEqual(got, []string{"2026-01-03", "2026-01-04"}) || *second.After != "2026-01-04" {
		t.Fatalf("second entries page = %v after %v", got, second.After)
	}
	if last := plainPage(t, store, alice, encryption.Entries, *second.After); len(dates(last)) != 0 || last.After != nil || last.Left != wantLeft {
		t.Fatalf("last entries page = %v after %v left %d", dates(last), last.After, last.Left)
	}

	versions := plainPage(t, store, alice, encryption.Versions, "")
	if got := versions.Rows.([]encryption.Version); len(got) != 2 || got[0] != (encryption.Version{ID: plainVersion, Date: "2026-01-04", Content: "old small day"}) || got[1].ID != otherVersion || *versions.After != fmt.Sprint(otherVersion) {
		t.Fatalf("versions = %#v after %v", got, versions.After)
	}
	if rest := plainPage(t, store, alice, encryption.Versions, fmt.Sprint(plainVersion)); len(rest.Rows.([]encryption.Version)) != 1 {
		t.Fatalf("versions after the first = %#v", rest.Rows)
	}
	thoughtRows := plainPage(t, store, alice, encryption.Thoughts, "").Rows.([]encryption.Thought)
	if len(thoughtRows) != 2 || thoughtRows[0].ID != plainThought || thoughtRows[0].Title != nil || thoughtRows[0].Content != "plain thought" || thoughtRows[1].ID != plainTitle || *thoughtRows[1].Title != "plain title" {
		t.Fatalf("thoughts = %#v", thoughtRows)
	}
	if typeRows := plainPage(t, store, alice, encryption.Types, "").Rows.([]encryption.Type); !reflect.DeepEqual(typeRows, []encryption.Type{{ID: plainType, Name: "Idea"}}) {
		t.Fatalf("types = %#v", typeRows)
	}
	wishRows := plainPage(t, store, alice, encryption.Wishlist, "").Rows.([]encryption.Wish)
	if len(wishRows) != 3 || wishRows[0].ID != plainWish || wishRows[0].Title != "plain wish" || wishRows[1].ID != plainNotes || wishRows[1].Notes != "plain notes" || wishRows[2].ID != plainCategory {
		t.Fatalf("wishlist = %#v", wishRows)
	}

	for _, bad := range []struct{ kind, after string }{
		{"journal", ""}, {encryption.Entries, "2026-13-01"}, {encryption.Entries, "yesterday"},
		{encryption.Versions, "x"}, {encryption.Thoughts, "-1"}, {encryption.Types, "1.5"},
	} {
		if _, err := store.PlainPage(ctx, alice, bad.kind, bad.after); !errors.Is(err, encryption.ErrInvalid) {
			t.Fatalf("PlainPage(%s, %q) = %v, want ErrInvalid", bad.kind, bad.after, err)
		}
	}
	if _, err := store.PlainPage(ctx, bob, encryption.Thoughts, ""); !errors.Is(err, encryption.ErrWrongState) {
		t.Fatalf("a page for an account that has not begun = %v, want ErrWrongState", err)
	}
}

func TestPlainPageStopsAtFiveHundredRows(t *testing.T) {
	ctx, tx, store := journalTx(t)
	user := newTestUser(t, tx)
	if _, err := tx.Exec(ctx, "INSERT INTO thought_types (user_id, name) SELECT $1, 'Type ' || n FROM generate_series(1, 501) AS n", user); err != nil {
		t.Fatal(err)
	}
	if err := store.BeginEncryption(ctx, user, keySetup()); err != nil {
		t.Fatal(err)
	}
	first := plainPage(t, store, user, encryption.Types, "")
	rows := first.Rows.([]encryption.Type)
	if len(rows) != encryption.MaxRows || rows[0].Name != "Type 1" || *first.After != fmt.Sprint(rows[len(rows)-1].ID) || first.Left != 501 || first.Total != 501 {
		t.Fatalf("first page = %d rows, after %v, left %d, total %d", len(rows), first.After, first.Left, first.Total)
	}
	rest := plainPage(t, store, user, encryption.Types, *first.After).Rows.([]encryption.Type)
	if len(rest) != 1 || rest[0].Name != "Type 501" {
		t.Fatalf("second page = %#v", rest)
	}
}

func TestSealRowsReplacesOnlyRowsStillPlainAndUnchanged(t *testing.T) {
	ctx, tx, store := journalTx(t)
	alice, bob := newTestUser(t, tx), newTestUser(t, tx)
	plainDay(t, store, alice, "2026-02-01", "first day")
	plainDay(t, store, alice, "2026-02-02", "second day")
	if _, err := store.SaveDailyEntry(ctx, alice, "2026-02-03", sealed("already sealed"), nil, false, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	const version = "INSERT INTO journal_versions (user_id, date, content, saved_at, created_at) VALUES ($1, $2, $3, now(), now()) RETURNING id"
	versionID := insertRow(t, tx, version, alice, "2026-02-01", "first draft")
	const thought = "INSERT INTO thoughts (user_id, title, content, created_at, updated_at) VALUES ($1, $2, $3, now(), now()) RETURNING id"
	thoughtID := insertRow(t, tx, thought, alice, "plain title", "plain thought")
	staleThought := insertRow(t, tx, thought, alice, nil, "edited thought")
	bobThought := insertRow(t, tx, thought, bob, nil, "bob's thought")
	typeID := insertRow(t, tx, "INSERT INTO thought_types (user_id, name) VALUES ($1, 'Idea') RETURNING id", alice)
	const wish = "INSERT INTO wishlist_items (user_id, title, notes, category, starts_on, ends_on, created_at, updated_at) VALUES ($1, $2, $3, $4, '2026-01-01', '2026-01-02', now(), now()) RETURNING id"
	wishID := insertRow(t, tx, wish, alice, "plain wish", "plain notes", "Work")
	staleWish := insertRow(t, tx, wish, alice, "edited wish", "", "Work")
	if err := store.BeginEncryption(ctx, alice, keySetup()); err != nil {
		t.Fatal(err)
	}

	entries := plainPage(t, store, alice, encryption.Entries, "").Rows.([]encryption.Entry)
	thoughtRows := plainPage(t, store, alice, encryption.Thoughts, "").Rows.([]encryption.Thought)
	wishRows := plainPage(t, store, alice, encryption.Wishlist, "").Rows.([]encryption.Wish)
	if len(entries) != 2 || len(thoughtRows) != 2 || len(wishRows) != 2 {
		t.Fatalf("pages = %d entries, %d thoughts, %d wishes", len(entries), len(thoughtRows), len(wishRows))
	}
	var sealedDay time.Time
	if err := tx.QueryRow(ctx, "SELECT updated_at FROM daily_entries WHERE user_id = $1 AND date = '2026-02-03'", alice).Scan(&sealedDay); err != nil {
		t.Fatal(err)
	}
	stale := entries[1].UpdatedAt.Add(-time.Second)
	bytesBefore, _ := storageCounter(t, tx, alice)
	revBefore, bobRev := contentRev(t, store, alice), contentRev(t, store, bob)
	bobState := accountState(t, tx, bob)

	title := seal("plain title")
	day, draft, thoughtText := sealed("first day"), sealed("first draft"), thoughtInput(stringPointerPG("plain title"), "plain thought")
	count, err := store.SealRows(ctx, alice, encryption.Sealed{
		Entries: []encryption.Entry{
			{Date: "2026-02-01", Content: day.Content, Excerpt: day.Excerpt, Words: day.Words, UpdatedAt: entries[0].UpdatedAt},
			{Date: "2026-02-02", Content: seal("second day"), Excerpt: sealExcerpt("second day"), Words: 2, UpdatedAt: stale},
			{Date: "2026-02-03", Content: seal("twice"), Excerpt: sealExcerpt("twice"), Words: 1, UpdatedAt: sealedDay},
		},
		Versions: []encryption.Version{{ID: versionID, Date: "2026-02-01", Content: draft.Content, Excerpt: draft.Excerpt, Words: draft.Words}},
		Thoughts: []encryption.Thought{
			{ID: thoughtID, Title: &title, Content: thoughtText.Content, Excerpt: thoughtText.Excerpt, Words: thoughtText.Words, UpdatedAt: thoughtRows[0].UpdatedAt},
			{ID: staleThought, Content: seal("edited thought"), Excerpt: sealExcerpt("edited thought"), Words: 2, UpdatedAt: thoughtRows[1].UpdatedAt.Add(time.Microsecond)},
			{ID: bobThought, Content: seal("bob's thought"), Excerpt: sealExcerpt("bob's thought"), Words: 2, UpdatedAt: thoughtRows[1].UpdatedAt},
		},
		Types: []encryption.Type{{ID: typeID, Name: seal("Idea")}},
		Wishlist: []encryption.Wish{
			{ID: wishID, Title: seal("plain wish"), Notes: seal("plain notes"), Category: seal("Work"), UpdatedAt: wishRows[0].UpdatedAt},
			{ID: staleWish, Title: seal("edited wish"), Notes: "", Category: seal("Work"), UpdatedAt: wishRows[1].UpdatedAt.Add(-time.Millisecond)},
		},
	})
	if err != nil || count != 5 {
		t.Fatalf("SealRows = %d, %v; want 5", count, err)
	}

	if entry, err := store.GetDailyEntry(ctx, alice, "2026-02-01"); err != nil || entry.Content != day.Content {
		t.Fatalf("sealed day = %q, %v", entry.Content, err)
	}
	if words, excerpt := dayPreview(t, tx, alice, "2026-02-01"); words != 2 || excerpt != "first day" {
		t.Fatalf("sealed day words = %d, excerpt = %q", words, excerpt)
	}
	if content, _, _ := dayRow(t, tx, alice, "2026-02-02"); content != "plain:second day" {
		t.Fatalf("a day changed since it was read = %q, want it left plain", content)
	}
	if content, _, _ := dayRow(t, tx, alice, "2026-02-03"); content != "already sealed" {
		t.Fatalf("an already sealed day = %q", content)
	}
	if got := versions(t, tx, alice, "2026-02-01"); !reflect.DeepEqual(got, []string{"first draft"}) {
		t.Fatalf("versions = %q", got)
	}
	var words int
	var excerpt string
	if err := tx.QueryRow(ctx, "SELECT words, excerpt FROM journal_versions WHERE id = $1", versionID).Scan(&words, &excerpt); err != nil || words != 2 || excerpt != draft.Excerpt {
		t.Fatalf("sealed version words = %d, excerpt = %q, %v", words, opened(excerpt), err)
	}
	if got, err := store.GetThought(ctx, alice, thoughtID); err != nil || got.Title == nil || *got.Title != title || got.Content != thoughtText.Content {
		t.Fatalf("sealed thought = %#v, %v", got, err)
	}
	if err := tx.QueryRow(ctx, "SELECT words, excerpt FROM thoughts WHERE id = $1", thoughtID).Scan(&words, &excerpt); err != nil || words != 4 || excerpt != thoughtText.Excerpt {
		t.Fatalf("sealed thought words = %d, excerpt = %q, %v", words, opened(excerpt), err)
	}
	if got, err := store.GetThought(ctx, alice, staleThought); err != nil || got.Content != "edited thought" {
		t.Fatalf("a thought changed since it was read = %#v, %v", got, err)
	}
	if listed, err := store.ListThoughtTypes(ctx, alice); err != nil || !reflect.DeepEqual(listed, []thoughts.ThoughtType{{ID: typeID, Name: seal("Idea")}}) {
		t.Fatalf("types = %#v, %v", listed, err)
	}
	if got, err := store.GetWishlistItem(ctx, alice, wishID, "2026-01-01"); err != nil || got.Title != seal("plain wish") || got.Notes != seal("plain notes") || got.Category != seal("Work") {
		t.Fatalf("sealed wish = %#v, %v", got, err)
	}
	if got, err := store.GetWishlistItem(ctx, alice, staleWish, "2026-01-01"); err != nil || got.Title != "edited wish" {
		t.Fatalf("a wish changed since it was read = %#v, %v", got, err)
	}
	if after := accountState(t, tx, bob); after != bobState || contentRev(t, store, bob) != bobRev {
		t.Fatalf("sealing Alice's rows changed Bob's account")
	}
	if got, err := store.GetThought(ctx, bob, bobThought); err != nil || got.Content != "bob's thought" {
		t.Fatalf("Bob's thought = %#v, %v", got, err)
	}
	bytesAfter, sum := storageCounter(t, tx, alice)
	if bytesAfter != sum || bytesAfter <= bytesBefore {
		t.Fatalf("storage = %d (sum %d), was %d; want it counted and grown", bytesAfter, sum, bytesBefore)
	}
	if rev := contentRev(t, store, alice); rev <= revBefore {
		t.Fatalf("content_rev = %d, was %d", rev, revBefore)
	}
	if page := plainPage(t, store, alice, encryption.Entries, ""); page.Left != 3 || page.Total != 9 {
		t.Fatalf("plain rows left = %d of %d, want 3 of 9: the day, thought and wish changed since they were read", page.Left, page.Total)
	}

	again, err := store.SealRows(ctx, alice, encryption.Sealed{
		Entries:  []encryption.Entry{{Date: "2026-02-01", Content: seal("again"), Excerpt: sealExcerpt("again"), Words: 1, UpdatedAt: entries[0].UpdatedAt}},
		Versions: []encryption.Version{{ID: versionID, Content: seal("again"), Excerpt: sealExcerpt("again"), Words: 1}},
		Types:    []encryption.Type{{ID: typeID, Name: seal("again")}},
	})
	if err != nil || again != 0 {
		t.Fatalf("sealing sealed rows again = %d, %v; want 0", again, err)
	}
	if entry, err := store.GetDailyEntry(ctx, alice, "2026-02-01"); err != nil || entry.Content != day.Content {
		t.Fatalf("a second seal replaced the day: %q, %v", opened(entry.Content), err)
	}

	for name, user := range map[string]int64{"none": bob, "on": newTestUser(t, tx)} {
		if name == "on" {
			if err := store.SetupEncryption(ctx, user, keySetup()); err != nil {
				t.Fatal(err)
			}
		}
		if count, err := store.SealRows(ctx, user, encryption.Sealed{Types: []encryption.Type{{ID: typeID, Name: seal("x")}}}); !errors.Is(err, encryption.ErrWrongState) || count != 0 {
			t.Fatalf("SealRows in state %s = %d, %v; want ErrWrongState", name, count, err)
		}
	}
}

func TestSealRowsCanSealEveryRowPlainPageLists(t *testing.T) {
	ctx, tx, store := journalTx(t)
	user := newTestUser(t, tx)
	look := "e1." + strings.Repeat("A", 40)
	const thought = "INSERT INTO thoughts (user_id, title, content, created_at, updated_at) VALUES ($1, $2, $3, now(), now()) RETURNING id"
	thoughtID := insertRow(t, tx, thought, user, "plain title", look)
	const wish = "INSERT INTO wishlist_items (user_id, title, notes, category, starts_on, ends_on, created_at, updated_at) VALUES ($1, $2, $3, $4, '2026-01-01', '2026-01-02', now(), now()) RETURNING id"
	wishID := insertRow(t, tx, wish, user, look, "plain notes", "Work")
	if err := store.BeginEncryption(ctx, user, keySetup()); err != nil {
		t.Fatal(err)
	}
	thoughtRows := plainPage(t, store, user, encryption.Thoughts, "").Rows.([]encryption.Thought)
	wishRows := plainPage(t, store, user, encryption.Wishlist, "").Rows.([]encryption.Wish)
	if len(thoughtRows) != 1 || thoughtRows[0].ID != thoughtID || len(wishRows) != 1 || wishRows[0].ID != wishID {
		t.Fatalf("listed thoughts %#v, wishes %#v", thoughtRows, wishRows)
	}
	title := seal("plain title")
	count, err := store.SealRows(ctx, user, encryption.Sealed{
		Thoughts: []encryption.Thought{{ID: thoughtID, Title: &title, Content: seal(look), Excerpt: sealExcerpt(look), Words: 3, UpdatedAt: thoughtRows[0].UpdatedAt}},
		Wishlist: []encryption.Wish{{ID: wishID, Title: seal(look), Notes: seal("plain notes"), Category: seal("Work"), UpdatedAt: wishRows[0].UpdatedAt}},
	})
	if err != nil || count != 2 {
		t.Errorf("SealRows of the listed rows = %d, %v; want 2", count, err)
	}
	if err := store.FinishEncryption(ctx, user); err != nil {
		t.Errorf("FinishEncryption after sealing every listed row = %v", err)
	}
}

func TestFinishEncryptionWaitsForEveryPlainRow(t *testing.T) {
	ctx, tx, store := journalTx(t)
	user := newTestUser(t, tx)
	plainDay(t, store, user, "2026-03-01", "last plain day")
	if err := store.FinishEncryption(ctx, user); !errors.Is(err, encryption.ErrWrongState) {
		t.Fatalf("finish before begin = %v, want ErrWrongState", err)
	}
	if err := store.BeginEncryption(ctx, user, keySetup()); err != nil {
		t.Fatal(err)
	}
	if err := store.FinishEncryption(ctx, user); !errors.Is(err, encryption.ErrPlainRowsLeft) {
		t.Fatalf("finish with a plain day = %v, want ErrPlainRowsLeft", err)
	}
	if state := encryptionState(t, tx, user); state != "migrating" {
		t.Fatalf("state = %q, want migrating", state)
	}
	if _, err := tx.Exec(ctx, "INSERT INTO wishlist_items (user_id, title, notes, category, starts_on, ends_on, created_at, updated_at) VALUES ($1, $2, '', $2, '2026-01-01', '2026-01-02', now(), now())", user, seal("w")); err != nil {
		t.Fatal(err)
	}
	row := plainPage(t, store, user, encryption.Entries, "").Rows.([]encryption.Entry)[0]
	day := sealed("last plain day")
	if count, err := store.SealRows(ctx, user, encryption.Sealed{Entries: []encryption.Entry{{Date: row.Date, Content: day.Content, Excerpt: day.Excerpt, Words: day.Words, UpdatedAt: row.UpdatedAt}}}); err != nil || count != 1 {
		t.Fatalf("SealRows = %d, %v", count, err)
	}
	if err := store.FinishEncryption(ctx, user); err != nil {
		t.Fatal(err)
	}
	if state := encryptionState(t, tx, user); state != "on" {
		t.Fatalf("state = %q, want on", state)
	}
	if keys, ok, err := store.EncryptionKeys(ctx, user); err != nil || !ok || keys.Version != 1 {
		t.Fatalf("keys after finish = %#v, %v, %v", keys, ok, err)
	}
	if err := store.FinishEncryption(ctx, user); !errors.Is(err, encryption.ErrWrongState) {
		t.Fatalf("a second finish = %v, want ErrWrongState", err)
	}
}

func TestContentRevMovesWithEveryContentWriteOfItsAccount(t *testing.T) {
	ctx, tx, store := journalTx(t)
	alice, bob := newTestUser(t, tx), newTestUser(t, tx)
	stamp := time.Date(2026, 9, 1, 9, 0, 0, 0, time.UTC)
	rev := contentRev(t, store, alice)
	bobRev := contentRev(t, store, bob)
	var thoughtID, wishID int64
	for _, step := range []struct {
		name  string
		write func() error
	}{
		{"save a day", func() error {
			_, err := store.SaveDailyEntry(ctx, alice, "2026-09-01", sealed("one"), nil, false, stamp)
			return err
		}},
		{"save the day again", func() error {
			_, err := store.SaveDailyEntry(ctx, alice, "2026-09-01", sealed("two"), nil, true, stamp.Add(time.Minute))
			return err
		}},
		{"create a thought", func() error {
			created, err := store.CreateThought(ctx, alice, thoughtInput(nil, "thought"), stamp)
			thoughtID = created.ID
			return err
		}},
		{"update the thought", func() error {
			_, err := store.UpdateThought(ctx, alice, thoughtID, thoughtInput(nil, "same size"), stamp.Add(time.Hour))
			return err
		}},
		{"create a type", func() error { _, err := store.CreateThoughtType(ctx, alice, seal("Idea")); return err }},
		{"create a wish", func() error {
			created, err := store.CreateWishlistItem(ctx, alice, wishlist.Input{Title: seal("w"), Category: seal("c"), StartsOn: "2026-09-01", EndsOn: "2026-09-02"}, stamp, "2026-09-01")
			wishID = created.ID
			return err
		}},
		{"delete the wish", func() error { return store.DeleteWishlistItem(ctx, alice, wishID) }},
		{"delete the versions", func() error { return store.DeleteJournalVersions(ctx, alice, "2026-09-01") }},
		{"delete the thought", func() error { return store.DeleteThought(ctx, alice, thoughtID) }},
		{"restore a backup", func() error {
			_, err := store.RestoreBackup(ctx, alice, backupDocument("restored"))
			return err
		}},
	} {
		if err := step.write(); err != nil {
			t.Fatalf("%s: %v", step.name, err)
		}
		next := contentRev(t, store, alice)
		if next <= rev {
			t.Fatalf("%s: content_rev = %d, was %d", step.name, next, rev)
		}
		rev = next
	}
	if _, err := store.GetDailyEntry(ctx, alice, "2026-09-02"); err != nil {
		t.Fatal(err)
	}
	if _, err := exportBackup(ctx, store, alice, stamp); err != nil {
		t.Fatal(err)
	}
	if _, err := store.GetDashboard(ctx, alice, "2026-09", "2026-09-02"); err != nil {
		t.Fatal(err)
	}
	if got := contentRev(t, store, alice); got != rev {
		t.Fatalf("reads moved content_rev from %d to %d", rev, got)
	}
	if got := contentRev(t, store, bob); got != bobRev {
		t.Fatalf("Alice's writes moved Bob's content_rev from %d to %d", bobRev, got)
	}
	if _, err := store.ContentRev(ctx, 1<<50); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatalf("ContentRev of a missing account = %v, want no rows", err)
	}
}

func TestContentRevMovesWithEverySettingTheBackupHolds(t *testing.T) {
	ctx, tx, store := journalTx(t)
	alice, bob := newTestUser(t, tx), newTestUser(t, tx)
	stamp := time.Date(2026, 9, 1, 9, 0, 0, 0, time.UTC)
	birth := "1990-04-02"
	rev := contentRev(t, store, alice)
	bobRev := contentRev(t, store, bob)
	for _, step := range []struct {
		name   string
		update SettingsUpdate
	}{
		{"change the appearance", SettingsUpdate{AppearanceMode: "dark", AccentColor: "green"}},
		{"change the accent", SettingsUpdate{AppearanceMode: "dark", AccentColor: "plum"}},
		{"set the birth date", SettingsUpdate{AppearanceMode: "dark", AccentColor: "plum", BirthDate: &birth, SetBirthDate: true}},
		{"clear the birth date", SettingsUpdate{AppearanceMode: "dark", AccentColor: "plum", SetBirthDate: true}},
	} {
		saved, err := store.UpdateSettings(ctx, alice, step.update)
		if err != nil {
			t.Fatalf("%s: %v", step.name, err)
		}
		document, err := exportBackup(ctx, store, alice, stamp)
		if err != nil {
			t.Fatalf("%s: %v", step.name, err)
		}
		if !reflect.DeepEqual(document.Settings, saved) {
			t.Fatalf("%s: backup settings = %+v, want %+v", step.name, document.Settings, saved)
		}
		next := contentRev(t, store, alice)
		if next <= rev {
			t.Fatalf("%s: content_rev = %d, was %d", step.name, next, rev)
		}
		rev = next
	}
	for _, step := range []struct {
		name  string
		write func() error
	}{
		{"save the same settings", func() error {
			_, err := store.UpdateSettings(ctx, alice, SettingsUpdate{AppearanceMode: "dark", AccentColor: "plum", SetBirthDate: true})
			return err
		}},
		{"keep the birth date unsent", func() error {
			_, err := store.UpdateSettings(ctx, alice, SettingsUpdate{AppearanceMode: "dark", AccentColor: "plum"})
			return err
		}},
		{"clear the reminder", func() error { return store.ClearReminder(ctx, alice) }},
	} {
		if err := step.write(); err != nil {
			t.Fatalf("%s: %v", step.name, err)
		}
		if got := contentRev(t, store, alice); got != rev {
			t.Fatalf("%s moved content_rev from %d to %d", step.name, rev, got)
		}
	}
	if got := contentRev(t, store, bob); got != bobRev {
		t.Fatalf("Alice's settings moved Bob's content_rev from %d to %d", bobRev, got)
	}
}

func TestSettingsSaveWaitsForTheAccountLockBeforeTheSettingsRow(t *testing.T) {
	ctx := context.Background()
	pool := testPool(t)
	store := NewStore(pool)
	user := newTestUser(t, pool)
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id = $1", user) })
	restore, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = restore.Rollback(context.Background()) }()
	if _, err := gen.New(restore).LockBackupUser(ctx, user); err != nil {
		t.Fatal(err)
	}
	saved := make(chan error, 1)
	go func() {
		saveCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		_, err := store.UpdateSettings(saveCtx, user, SettingsUpdate{AppearanceMode: "dark", AccentColor: "plum"})
		saved <- err
	}()
	for waiting := 0; waiting == 0; {
		if err := pool.QueryRow(ctx, "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'").Scan(&waiting); err != nil {
			t.Fatal(err)
		}
	}
	writeCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if _, err := restore.Exec(writeCtx, "UPDATE app_settings SET accent_color = 'gold' WHERE user_id = $1", user); err != nil {
		t.Fatalf("the account holder's settings write failed: %v", err)
	}
	if err := restore.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-saved; err != nil {
		t.Fatalf("a settings save beside an account lock failed: %v", err)
	}
	settings, err := store.GetSettings(ctx, user)
	if err != nil {
		t.Fatal(err)
	}
	if settings.AppearanceMode != "dark" || settings.AccentColor != "plum" {
		t.Fatalf("settings = %+v, want the later save's dark and plum", settings)
	}
}

func goWordCount(text string) int {
	return len(strings.FieldsFunc(text, daily.IsBlank))
}

func TestPlainPreviewSQLMatchesGo(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	blanks := []rune{}
	for r := rune(0); r <= unicode.MaxRune; r++ {
		if daily.IsBlank(r) {
			blanks = append(blanks, r)
		}
	}
	cases := []string{
		"", " ", "a", "two words", "  leading and trailing  ", "tab\tand\nnewline\r\nlines", "\t\n\v\f\r",
		"emoji \U0001F600 between", "\U0001F600\U0001F600", "\U0001F468\u200d\U0001F469\u200d\U0001F467 family",
		"no\u00a0break", "ideographic\u3000space", "byte\ufefforder", "next\u0085line", "zero\u200bwidth", "mongolian\u180evowel",
		"e\u0301 combining", strings.Repeat("word ", 100), strings.Repeat("a", 320), strings.Repeat("a", 321), strings.Repeat("a", 400),
		strings.Repeat("a", 318) + " " + strings.Repeat("b", 10), strings.Repeat("a", 319) + " b", strings.Repeat("a", 317) + " \u3000\t b" + strings.Repeat("c", 20),
		strings.Repeat("a", 318) + "  ", strings.Repeat("a", 318) + "   " + strings.Repeat("d", 5), strings.Repeat("a", 319) + "   ",
		strings.Repeat("\U0001F600 ", 200), strings.Repeat("\u00e9", 330), strings.Repeat(" x", 160), strings.Repeat(" x", 161),
		strings.Repeat("ab ", 106) + "c", strings.Repeat("ab ", 107),
	}
	for _, r := range blanks {
		cases = append(cases, string(r), "a"+string(r)+"b", string(r)+"a"+string(r), strings.Repeat("a", 318)+string(r)+"bc")
	}
	seed := uint64(time.Now().UnixNano())
	random := rand.New(rand.NewPCG(seed, 1))
	pieces := []string{"a", "word", "\u00e9", "\U0001F600", "\u65e5\u672c", " ", "  ", "\t", "\n", "\u00a0", "\u3000", "\ufeff", "\u0085", "\u2028", "\u200b"}
	for range 300 {
		var builder strings.Builder
		for range random.IntN(500) {
			builder.WriteString(pieces[random.IntN(len(pieces))])
		}
		cases = append(cases, builder.String())
	}
	rows, err := pool.Query(ctx, "SELECT plain_word_count(text), plain_excerpt(text) FROM unnest($1::text[]) WITH ORDINALITY AS given(text, position) ORDER BY position", cases)
	if err != nil {
		t.Fatal(err)
	}
	type preview struct {
		Words   int
		Excerpt string
	}
	got, err := pgx.CollectRows(rows, pgx.RowToStructByPos[preview])
	if err != nil || len(got) != len(cases) {
		t.Fatalf("%d rows, %v", len(got), err)
	}
	for index, text := range cases {
		words, excerpt := daily.Preview(text)
		if words != goWordCount(text) {
			t.Errorf("daily.Preview counts %d words in %q, splitting on blanks counts %d", words, text, goWordCount(text))
		}
		if got[index].Words != words {
			t.Errorf("seed %d: plain_word_count(%+q) = %d, Go counts %d", seed, text, got[index].Words, words)
		}
		if got[index].Excerpt != excerpt {
			t.Errorf("seed %d: plain_excerpt(%+q) = %+q, daily.Preview = %+q", seed, text, got[index].Excerpt, excerpt)
		}
	}
}
