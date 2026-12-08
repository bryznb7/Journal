package postgres

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"daybook/api/internal/readmodels"
	"daybook/api/internal/thoughts"
	"daybook/api/internal/wishlist"
)

func TestDashboardAggregatesTenantData(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	userID := newTestUser(t, tx)
	for date, content := range map[string]string{"2026-09-01": "one two", "2026-09-03": "three", "2026-09-04": "future", "2026-09-05": "\u00a0\u2003\ufeff"} {
		if _, err := store.SaveDailyEntry(ctx, userID, date, content, nil, false, time.Now().UTC()); err != nil {
			t.Fatal(err)
		}
	}
	stamp := time.Date(2026, 9, 1, 10, 0, 0, 0, time.UTC)
	created := make([]thoughts.Thought, 5)
	for index := range created {
		created[index], err = store.CreateThought(ctx, userID, thoughts.Input{Content: fmt.Sprintf("thought %d", index)}, stamp)
		if err != nil {
			t.Fatal(err)
		}
	}
	if _, err := store.UpdateThought(ctx, userID, created[0].ID, thoughts.Input{Content: "newest"}, stamp.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	for _, input := range []wishlist.Input{
		{Title: "Active", Category: "Work", StartsOn: "2026-09-01", EndsOn: "2026-09-30"},
		{Title: "Upcoming", Category: "Work", StartsOn: "2026-10-01", EndsOn: "2026-10-31"},
		{Title: "Overdue", Category: "Work", StartsOn: "2026-08-01", EndsOn: "2026-08-31"},
		{Title: "Complete", Category: "Work", StartsOn: "2026-09-01", EndsOn: "2026-09-30", CompletedAt: stringPointerPG("2026-09-02T12:00:00.000Z")},
		{Title: "Dropped", Category: "Work", StartsOn: "2026-09-01", EndsOn: "2026-09-30", DroppedAt: stringPointerPG("2026-09-02T12:00:00.000Z")},
	} {
		if _, err := store.CreateWishlistItem(ctx, userID, input, stamp, stamp.Format(time.DateOnly)); err != nil {
			t.Fatal(err)
		}
	}
	birthDate := "2000-01-02"
	if _, err := store.UpdateSettings(ctx, userID, SettingsUpdate{AppearanceMode: "system", AccentColor: "green", BirthDate: &birthDate, SetBirthDate: true}); err != nil {
		t.Fatal(err)
	}
	dashboard, err := store.GetDashboard(ctx, userID, "2026-09", "2026-09-03")
	if err != nil {
		t.Fatal(err)
	}
	if dashboard.Month.DaysWritten != 3 || dashboard.Month.WordsWritten != 4 || dashboard.Month.ElapsedDays != 3 || dashboard.Month.CompletionPercent != 67 {
		t.Fatalf("month = %#v", dashboard.Month)
	}
	if !reflect.DeepEqual(dashboard.Activity, []readmodels.DayActivity{{Date: "2026-09-01", Words: 2}, {Date: "2026-09-03", Words: 1}}) {
		t.Fatalf("activity = %#v", dashboard.Activity)
	}
	if len(dashboard.RecentThoughts) != 3 || dashboard.RecentThoughts[0].ID != created[0].ID || dashboard.RecentThoughts[1].ID != created[4].ID {
		t.Fatalf("recent = %#v", dashboard.RecentThoughts)
	}
	if dashboard.Wishlist != (readmodels.WishlistSummary{Active: 3, Completed: 1, Dropped: 1}) || dashboard.BirthDate == nil || *dashboard.BirthDate != birthDate {
		t.Fatalf("dashboard = %#v", dashboard)
	}
}

func TestGlobalSearchIsLiteralGroupedCappedAndTenantScoped(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	alice := newTestUser(t, tx)
	bob := newTestUser(t, tx)
	for day := 1; day <= 12; day++ {
		date := fmt.Sprintf("2026-09-%02d", day)
		stamp := time.Date(2026, 9, day, 10, 0, 0, 0, time.UTC)
		content := "Matching entry"
		if day == 1 {
			content = `Matching %_\ entry`
		}
		if _, err := store.SaveDailyEntry(ctx, alice, date, content, nil, false, stamp); err != nil {
			t.Fatal(err)
		}
		if _, err := store.CreateThought(ctx, alice, thoughts.Input{Content: "Matching thought"}, stamp); err != nil {
			t.Fatal(err)
		}
		if _, err := store.CreateWishlistItem(ctx, alice, wishlist.Input{Title: "Matching wish", Category: "Work", StartsOn: date, EndsOn: date}, stamp, stamp.Format(time.DateOnly)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := store.SaveDailyEntry(ctx, bob, "2026-09-12", "Matching private", nil, false, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	literal := searchFor(t, store, alice, "q="+url.QueryEscape(`%_\`))
	if len(literal.Journal) != 1 || literal.Journal[0].Date != "2026-09-01" {
		t.Fatalf("literal = %#v", literal)
	}
	result := searchFor(t, store, alice, "q=Matching")
	if len(result.Journal) != 10 || len(result.Thoughts) != 10 || len(result.Wishlist) != 10 || result.Journal[0].Date != "2026-09-12" {
		t.Fatalf("result sizes=%d/%d/%d first=%#v", len(result.Journal), len(result.Thoughts), len(result.Wishlist), result.Journal)
	}
	if result.More != (readmodels.More{Journal: true, Thoughts: true, Wishlist: true}) || slices.Contains(journalContents(result), "Matching private") {
		t.Fatalf("more=%#v journal=%q", result.More, journalContents(result))
	}
}

func searchFor(t *testing.T, store *Store, userID int64, rawQuery string) readmodels.SearchResult {
	t.Helper()
	values, err := url.ParseQuery(rawQuery)
	if err != nil {
		t.Fatal(err)
	}
	params, err := readmodels.ParseSearch(values, "2026-11-05")
	if err != nil {
		t.Fatalf("ParseSearch(%q) = %v", rawQuery, err)
	}
	result, err := store.SearchAll(context.Background(), userID, params)
	if err != nil || result.Journal == nil || result.Thoughts == nil || result.Wishlist == nil {
		t.Fatalf("SearchAll(%q) = %#v, %v", rawQuery, result, err)
	}
	return result
}

func journalContents(result readmodels.SearchResult) []string {
	contents := []string{}
	for _, entry := range result.Journal {
		contents = append(contents, entry.Content)
	}
	return contents
}

func TestRankedSearchFindsPrefixAndSubstringMatches(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	alice := newTestUser(t, tx)
	bob := newTestUser(t, tx)
	chinese := string([]rune{0x4eca, 0x5929, 0x53bb, 0x516c, 0x5712, 0x6563, 0x6b65})
	for index, content := range []string{"walk walk walk", "a park bench", "Walking to work", "one walk", "skatepark tricks", chinese, "see example.com", "ran 3.5 km"} {
		stamp := time.Date(2026, 10, index+1, 10, 0, 0, 0, time.UTC)
		if _, err := store.SaveDailyEntry(ctx, alice, stamp.Format(time.DateOnly), content, nil, false, stamp); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := store.CreateThought(ctx, alice, thoughts.Input{Title: stringPointerPG("Walking notes"), Content: "x"}, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveDailyEntry(ctx, bob, "2026-10-20", "walk with bob", nil, false, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	if _, err := store.CreateThought(ctx, bob, thoughts.Input{Content: "bob walk"}, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}

	walk := searchFor(t, store, alice, "q=walk")
	if got := journalContents(walk); len(got) != 3 || got[0] != "walk walk walk" || !slices.Contains(got, "Walking to work") || !slices.Contains(got, "one walk") {
		t.Fatalf("walk journal = %q", got)
	}
	if len(walk.Thoughts) != 1 || walk.Thoughts[0].Title == nil || *walk.Thoughts[0].Title != "Walking notes" {
		t.Fatalf("walk thoughts = %#v", walk.Thoughts)
	}
	if got := journalContents(searchFor(t, store, alice, "q=park")); !slices.Equal(got, []string{"a park bench", "skatepark tricks"}) {
		t.Fatalf("park = %q", got)
	}
	for query, want := range map[string]string{"q=ark": "a park bench", "q=" + url.QueryEscape(string([]rune{0x516c, 0x5712})): chinese, "q=example.com": "see example.com", "q=3.5": "ran 3.5 km"} {
		if got := journalContents(searchFor(t, store, alice, query)); !slices.Contains(got, want) {
			t.Fatalf("%s = %q, want %q", query, got, want)
		}
	}
	for _, query := range []string{string(rune(0x0301)), string(rune(0x00b2))} {
		result := searchFor(t, store, alice, "q="+url.QueryEscape(query))
		if len(result.Journal)+len(result.Thoughts)+len(result.Wishlist) != 0 {
			t.Fatalf("%q = %#v", query, result)
		}
	}
}

func TestSearchSectionLimitsAndMoreFlags(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	alice := newTestUser(t, tx)
	for day := 1; day <= 12; day++ {
		if _, err := store.SaveDailyEntry(ctx, alice, fmt.Sprintf("2026-10-%02d", day), "sectioned entry", nil, false, time.Now().UTC()); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := store.CreateThought(ctx, alice, thoughts.Input{Content: "sectioned thought"}, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	if _, err := store.CreateWishlistItem(ctx, alice, wishlist.Input{Title: "sectioned wish", Category: "Work", StartsOn: "2026-10-01", EndsOn: "2026-10-31"}, time.Now().UTC(), "2026-09-02"); err != nil {
		t.Fatal(err)
	}
	all := searchFor(t, store, alice, "q=sectioned")
	if len(all.Journal) != 10 || len(all.Thoughts) != 1 || len(all.Wishlist) != 1 || all.More != (readmodels.More{Journal: true}) {
		t.Fatalf("all sizes=%d/%d/%d more=%#v", len(all.Journal), len(all.Thoughts), len(all.Wishlist), all.More)
	}
	journal := searchFor(t, store, alice, "q=sectioned&section=journal")
	if len(journal.Journal) != 12 || len(journal.Thoughts) != 0 || len(journal.Wishlist) != 0 || journal.More != (readmodels.More{}) {
		t.Fatalf("journal sizes=%d/%d/%d more=%#v", len(journal.Journal), len(journal.Thoughts), len(journal.Wishlist), journal.More)
	}
	wishes := searchFor(t, store, alice, "q=sectioned&section=wishlist")
	if len(wishes.Journal) != 0 || len(wishes.Thoughts) != 0 || len(wishes.Wishlist) != 1 {
		t.Fatalf("wishlist section = %#v", wishes)
	}
}

func TestSearchUsesEveryWordOfALongQuery(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	alice := newTestUser(t, tx)
	words := []string{"amber", "basil", "cedar", "dune", "ember", "fjord", "grove", "heath", "inlet", "juniper", "kestrel", "lagoon"}
	reversed := slices.Clone(words)
	slices.Reverse(reversed)
	every := strings.Join(reversed, " ")
	firstEight := strings.Join(words[:8], " ")
	for date, content := range map[string]string{"2026-10-01": every, "2026-10-02": firstEight} {
		if _, err := store.SaveDailyEntry(ctx, alice, date, content, nil, false, time.Now().UTC()); err != nil {
			t.Fatal(err)
		}
		if _, err := store.CreateThought(ctx, alice, thoughts.Input{Content: content}, time.Now().UTC()); err != nil {
			t.Fatal(err)
		}
	}
	result := searchFor(t, store, alice, "q="+url.QueryEscape(strings.Join(words, " ")))
	if got := journalContents(result); !slices.Equal(got, []string{every}) {
		t.Fatalf("journal = %q, want only the entry holding all %d words", got, len(words))
	}
	if len(result.Thoughts) != 1 || result.Thoughts[0].Content != every {
		t.Fatalf("thoughts = %#v, want only the thought holding all %d words", result.Thoughts, len(words))
	}
	longest := strings.TrimSpace(strings.Repeat("x ", 100))
	if got := searchFor(t, store, alice, "q="+url.QueryEscape(longest)); len(got.Journal)+len(got.Thoughts) != 0 {
		t.Fatalf("100-token query = %#v", got)
	}
}

func TestSearchDateFiltersUseTimeZone(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	alice := newTestUser(t, tx)
	for date, content := range map[string]string{"2026-10-31": "trip before", "2026-11-03": "trip inside", "2026-11-04": "trip after"} {
		if _, err := store.SaveDailyEntry(ctx, alice, date, content, nil, false, time.Now().UTC()); err != nil {
			t.Fatal(err)
		}
	}
	for _, stamp := range []time.Time{time.Date(2026, 10, 31, 14, 0, 0, 0, time.UTC), time.Date(2026, 10, 31, 16, 0, 0, 0, time.UTC), time.Date(2026, 11, 3, 15, 0, 0, 0, time.UTC)} {
		if _, err := store.CreateThought(ctx, alice, thoughts.Input{Content: "trip thought " + stamp.Format(time.RFC3339)}, stamp); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := store.CreateWishlistItem(ctx, alice, wishlist.Input{Title: "trip wish", Category: "Travel", StartsOn: "2026-11-01", EndsOn: "2026-11-03"}, time.Now().UTC(), "2026-09-02"); err != nil {
		t.Fatal(err)
	}
	ranged := searchFor(t, store, alice, "q=trip&from=2026-11-01&to=2026-11-03&timeZone=Asia%2FTokyo")
	if got := journalContents(ranged); !slices.Equal(got, []string{"trip inside"}) {
		t.Fatalf("ranged journal = %q", got)
	}
	if len(ranged.Thoughts) != 1 || ranged.Thoughts[0].Content != "trip thought 2026-10-31T16:00:00Z" || len(ranged.Wishlist) != 0 {
		t.Fatalf("ranged thoughts=%#v wishlist=%#v", ranged.Thoughts, ranged.Wishlist)
	}
	single := searchFor(t, store, alice, "q=trip&from=2026-11-03&to=2026-11-03&timeZone=Asia%2FTokyo")
	if got := journalContents(single); !slices.Equal(got, []string{"trip inside"}) || len(single.Thoughts) != 0 {
		t.Fatalf("single journal=%q thoughts=%#v", got, single.Thoughts)
	}
}

func TestSearchLargeEntrySavesSearchesAndRoundTrips(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	alice := newTestUser(t, tx)
	var builder strings.Builder
	for index := range 196608 {
		fmt.Fprintf(&builder, "w%06x ", index)
	}
	content := builder.String()
	if _, err := store.SaveDailyEntry(ctx, alice, "2026-11-01", content, nil, false, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	for _, token := range []string{"w000000", "w02e630"} {
		if got := searchFor(t, store, alice, "q="+token); len(got.Journal) != 1 || got.Journal[0].Date != "2026-11-01" {
			t.Fatalf("%s found %d entries", token, len(got.Journal))
		}
	}
	document, err := store.ExportBackup(ctx, alice, time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	counts, err := store.RestoreBackup(ctx, newTestUser(t, tx), document)
	if err != nil || counts.DailyEntries != 1 || len(document.DailyEntries[0].Content) != len(content) {
		t.Fatalf("restore counts=%#v err=%v", counts, err)
	}
}

func TestTagSearchMatchesParseTagsFixture(t *testing.T) {
	raw, err := os.ReadFile("../readmodels/testdata/hashtags.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixture []struct {
		Text string   `json:"text"`
		Tags []string `json:"tags"`
	}
	if err := json.Unmarshal(raw, &fixture); err != nil {
		t.Fatal(err)
	}
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	alice := newTestUser(t, tx)
	bob := newTestUser(t, tx)
	save := func(userID int64, date, content string) {
		t.Helper()
		if _, err := store.SaveDailyEntry(ctx, userID, date, content, nil, false, time.Now().UTC()); err != nil {
			t.Fatal(err)
		}
		if _, err := store.CreateThought(ctx, userID, thoughts.Input{Content: content}, time.Now().UTC()); err != nil {
			t.Fatal(err)
		}
	}
	tags := []string{"work"}
	for index, row := range fixture {
		save(alice, fmt.Sprintf("2026-01-%02d", index+1), row.Text)
		for _, tag := range row.Tags {
			if !slices.Contains(tags, tag) {
				tags = append(tags, tag)
			}
		}
	}
	save(alice, "2026-02-01", "standup without a tag")
	save(bob, "2026-01-01", "#work from bob")
	if _, err := store.CreateWishlistItem(ctx, alice, wishlist.Input{Title: "#work wish", Category: "Work", StartsOn: "2026-01-01", EndsOn: "2026-01-02"}, time.Now().UTC(), "2026-09-02"); err != nil {
		t.Fatal(err)
	}
	sorted := func(result readmodels.SearchResult) ([]string, []string) {
		journal := journalContents(result)
		thoughtContents := []string{}
		for _, thought := range result.Thoughts {
			thoughtContents = append(thoughtContents, thought.Content)
		}
		slices.Sort(journal)
		slices.Sort(thoughtContents)
		return journal, thoughtContents
	}
	for _, tag := range tags {
		want := []string{}
		for _, row := range fixture {
			if slices.Contains(row.Tags, tag) {
				want = append(want, row.Text)
			}
		}
		slices.Sort(want)
		result := searchFor(t, store, alice, "tag="+url.QueryEscape(tag))
		journal, thoughtContents := sorted(result)
		if tag == "café" && (len(journal) == 0 || len(thoughtContents) == 0) {
			t.Fatalf("tag=café missed #Café: the database's LC_CTYPE must be UTF-8 aware, not C")
		}
		if !slices.Equal(journal, want) || !slices.Equal(thoughtContents, want) {
			t.Fatalf("tag=%s journal=%q thoughts=%q want %q", tag, journal, thoughtContents, want)
		}
		if len(result.Wishlist) != 0 || result.More.Wishlist {
			t.Fatalf("tag=%s wishlist=%#v", tag, result.Wishlist)
		}
	}
	work, workThoughts := sorted(searchFor(t, store, alice, "tag=work"))
	for _, excluded := range []string{"#work-around", "x.com/a#work", "é#work", "#worké", "#work from bob"} {
		if slices.Contains(work, excluded) || slices.Contains(workThoughts, excluded) {
			t.Fatalf("tag=work matched %q", excluded)
		}
	}
	standup, standupThoughts := sorted(searchFor(t, store, alice, "tag=work&q=standup"))
	if !slices.Equal(standup, []string{"#work standup"}) || !slices.Equal(standupThoughts, []string{"#work standup"}) {
		t.Fatalf("tag=work&q=standup journal=%q thoughts=%q", standup, standupThoughts)
	}
}

func TestMemoriesPaginateByTenantAndTimeZone(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	alice := newTestUser(t, tx)
	bob := newTestUser(t, tx)
	if _, err := store.SaveDailyEntry(ctx, alice, "2026-09-11", "Alice journal", nil, false, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveDailyEntry(ctx, alice, "2026-09-12", "\t\n\u00a0\u2003\ufeff", nil, false, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveDailyEntry(ctx, bob, "2026-09-12", "Bob only", nil, false, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	for index := range 21 {
		stamp := time.Date(2026, 8, index+1, 1, 0, 0, 0, time.UTC)
		if _, err := store.CreateThought(ctx, alice, thoughts.Input{Title: stringPointerPG(fmt.Sprintf("Older %d", index)), Content: "x"}, stamp); err != nil {
			t.Fatal(err)
		}
	}
	first, err := store.ListMemories(ctx, alice, "Asia/Taipei", "")
	if err != nil || len(first.Items) != 20 || first.NextCursor == nil || first.Items[0].Kind != "journal" {
		t.Fatalf("first = %#v, %v", first, err)
	}
	second, err := store.ListMemories(ctx, alice, "Asia/Taipei", *first.NextCursor)
	if err != nil || len(second.Items) != 2 || second.NextCursor != nil {
		t.Fatalf("second = %#v, %v", second, err)
	}
	if _, err := store.ListMemories(ctx, alice, "UTC", *first.NextCursor); !errors.Is(err, readmodels.ErrInvalidCursor) {
		t.Fatalf("zone-bound cursor error = %v", err)
	}
	bobPage, err := store.ListMemories(ctx, bob, "Asia/Taipei", *first.NextCursor)
	if err != nil || len(bobPage.Items) != 0 {
		t.Fatalf("Bob page = %#v, %v", bobPage, err)
	}
}

func TestMemoriesCursorKeepsSubMillisecondThoughts(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	alice := newTestUser(t, tx)
	want := map[int64]bool{}
	create := func(stamp time.Time) {
		t.Helper()
		thought, err := store.CreateThought(ctx, alice, thoughts.Input{Content: "x"}, stamp)
		if err != nil {
			t.Fatal(err)
		}
		want[thought.ID] = true
	}
	for index := range 19 {
		create(time.Date(2026, 9, 1, 10, 0, index+1, 0, time.UTC))
	}
	create(time.Date(2026, 9, 1, 10, 0, 0, 123700000, time.UTC))
	create(time.Date(2026, 9, 1, 10, 0, 0, 123400000, time.UTC))

	first, err := store.ListMemories(ctx, alice, "UTC", "")
	if err != nil || first.NextCursor == nil {
		t.Fatalf("first = %#v, %v", first, err)
	}
	second, err := store.ListMemories(ctx, alice, "UTC", *first.NextCursor)
	if err != nil {
		t.Fatal(err)
	}
	got := map[int64]bool{}
	for _, item := range append(first.Items, second.Items...) {
		if item.Kind != "thought" || item.ID == nil {
			continue
		}
		if got[*item.ID] {
			t.Fatalf("thought %d appears twice", *item.ID)
		}
		got[*item.ID] = true
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("thought ids across pages = %v, want %v", got, want)
	}
}

func TestMemoriesBeforeStartsAtTheDayBeforeInTheTimeZone(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	alice := newTestUser(t, tx)
	for _, date := range []string{"2026-11-30", "2026-12-01", "2026-12-02", "2026-12-08"} {
		if _, err := store.SaveDailyEntry(ctx, alice, date, "Page "+date, nil, false, time.Now().UTC()); err != nil {
			t.Fatal(err)
		}
	}
	for _, stamp := range []time.Time{
		time.Date(2026, 12, 1, 15, 59, 59, 999000000, time.UTC),
		time.Date(2026, 12, 1, 16, 0, 0, 0, time.UTC),
		time.Date(2026, 12, 7, 2, 0, 0, 0, time.UTC),
	} {
		if _, err := store.CreateThought(ctx, alice, thoughts.Input{Content: stamp.Format(time.RFC3339Nano)}, stamp); err != nil {
			t.Fatal(err)
		}
	}
	cursor, err := readmodels.MemoriesCursor("", "2026-12-02", "Asia/Taipei")
	if err != nil {
		t.Fatal(err)
	}
	page, err := store.ListMemories(ctx, alice, "Asia/Taipei", cursor)
	if err != nil {
		t.Fatal(err)
	}
	got := []string{}
	for _, item := range page.Items {
		got = append(got, item.Kind+" "+item.OccurredOn)
	}
	if want := []string{"journal 2026-12-01", "thought 2026-12-01", "journal 2026-11-30"}; !reflect.DeepEqual(got, want) || page.NextCursor != nil {
		t.Fatalf("memories before 2026-12-02 = %v next=%v, want %v", got, page.NextCursor, want)
	}
}

func onThisDayKeys(t *testing.T, store *Store, userID int64, date, timeZone string) []string {
	t.Helper()
	params, err := readmodels.ParseOnThisDay(date, timeZone)
	if err != nil {
		t.Fatal(err)
	}
	result, err := store.ListOnThisDay(context.Background(), userID, params)
	if err != nil || result.Items == nil {
		t.Fatalf("ListOnThisDay(%s, %s) = %#v, %v", date, timeZone, result, err)
	}
	keys := []string{}
	for _, item := range result.Items {
		keys = append(keys, item.Kind+" "+item.OccurredOn)
	}
	return keys
}

func TestOnThisDayMatchesEarlierYearsByTenant(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	alice := newTestUser(t, tx)
	bob := newTestUser(t, tx)
	for date, content := range map[string]string{"2026-11-04": "Today", "2025-11-05": "Next day", "2025-11-04": "Last year", "2024-11-04": "Two years", "2023-11-04": "\t" + string(rune(0xa0)) + string(rune(0xfeff)) + " "} {
		if _, err := store.SaveDailyEntry(ctx, alice, date, content, nil, false, time.Now().UTC()); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := store.SaveDailyEntry(ctx, bob, "2025-11-04", "Bob only", nil, false, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	if _, err := store.CreateThought(ctx, bob, thoughts.Input{Content: "Bob thought"}, time.Date(2025, 11, 4, 12, 0, 0, 0, time.UTC)); err != nil {
		t.Fatal(err)
	}
	if _, err := store.CreateThought(ctx, alice, thoughts.Input{Content: "Today thought"}, time.Date(2026, 11, 4, 1, 0, 0, 0, time.UTC)); err != nil {
		t.Fatal(err)
	}
	if got, want := onThisDayKeys(t, store, alice, "2026-11-04", "UTC"), []string{"journal 2025-11-04", "journal 2024-11-04"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("alice = %v, want %v", got, want)
	}
	if got := onThisDayKeys(t, store, newTestUser(t, tx), "2026-11-04", "UTC"); len(got) != 0 {
		t.Fatalf("empty user = %v", got)
	}
}

func TestOnThisDayFeb29Rule(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	alice := newTestUser(t, tx)
	for _, date := range []string{"2024-02-29", "2026-02-28", "2027-02-28"} {
		if _, err := store.SaveDailyEntry(ctx, alice, date, "Entry "+date, nil, false, time.Now().UTC()); err != nil {
			t.Fatal(err)
		}
	}
	for date, want := range map[string][]string{
		"2027-02-28": {"journal 2026-02-28", "journal 2024-02-29"},
		"2028-02-29": {"journal 2024-02-29"},
		"2028-02-28": {"journal 2027-02-28", "journal 2026-02-28"},
	} {
		if got := onThisDayKeys(t, store, alice, date, "UTC"); !reflect.DeepEqual(got, want) {
			t.Fatalf("%s = %v, want %v", date, got, want)
		}
	}
}

func TestOnThisDayThoughtUsesZoneDay(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	alice := newTestUser(t, tx)
	if _, err := store.CreateThought(ctx, alice, thoughts.Input{Content: "Late night"}, time.Date(2025, 11, 4, 23, 30, 0, 0, time.UTC)); err != nil {
		t.Fatal(err)
	}
	if got, want := onThisDayKeys(t, store, alice, "2026-11-05", "Asia/Tokyo"), []string{"thought 2025-11-05"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("Tokyo Nov 5 = %v, want %v", got, want)
	}
	if got, want := onThisDayKeys(t, store, alice, "2026-11-04", "UTC"), []string{"thought 2025-11-04"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("UTC Nov 4 = %v, want %v", got, want)
	}
	if got := onThisDayKeys(t, store, alice, "2026-11-04", "Asia/Tokyo"); len(got) != 0 {
		t.Fatalf("Tokyo Nov 4 = %v, want none", got)
	}
}

func TestOnThisDayCapsAtTwentyNewest(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	alice := newTestUser(t, tx)
	for year := 2001; year <= 2025; year++ {
		if _, err := store.SaveDailyEntry(ctx, alice, fmt.Sprintf("%d-11-04", year), "Entry", nil, false, time.Now().UTC()); err != nil {
			t.Fatal(err)
		}
	}
	for _, year := range []int{2025, 2020, 2005} {
		if _, err := store.CreateThought(ctx, alice, thoughts.Input{Content: "Thought"}, time.Date(year, 11, 4, 12, 0, 0, 0, time.UTC)); err != nil {
			t.Fatal(err)
		}
	}
	want := []string{"journal 2025-11-04", "thought 2025-11-04"}
	for year := 2024; year >= 2008; year-- {
		want = append(want, fmt.Sprintf("journal %d-11-04", year))
		if year == 2020 {
			want = append(want, "thought 2020-11-04")
		}
	}
	if got := onThisDayKeys(t, store, alice, "2026-11-04", "UTC"); !reflect.DeepEqual(got, want) || len(got) != 20 {
		t.Fatalf("got %d %v, want %v", len(got), got, want)
	}
}

func TestOnThisDayReachesEveryEarlierYear(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	alice := newTestUser(t, tx)
	for _, date := range []string{"0001-11-04", "1901-11-04", "1901-11-05", "2025-11-04", "2026-11-04"} {
		if _, err := store.SaveDailyEntry(ctx, alice, date, "Entry "+date, nil, false, time.Now().UTC()); err != nil {
			t.Fatal(err)
		}
	}
	for _, stamp := range []time.Time{time.Date(1970, 11, 4, 12, 0, 0, 0, time.UTC), time.Date(2025, 11, 4, 12, 0, 0, 0, time.UTC)} {
		if _, err := store.CreateThought(ctx, alice, thoughts.Input{Content: "Thought"}, stamp); err != nil {
			t.Fatal(err)
		}
	}
	for date, want := range map[string][]string{
		"2026-11-04": {"journal 2025-11-04", "thought 2025-11-04", "thought 1970-11-04", "journal 1901-11-04", "journal 0001-11-04"},
		"9999-11-04": {"journal 2026-11-04", "journal 2025-11-04", "thought 2025-11-04", "thought 1970-11-04", "journal 1901-11-04", "journal 0001-11-04"},
		"1901-11-04": {"journal 0001-11-04"},
		"0001-11-04": {},
		"2026-11-05": {"journal 1901-11-05"},
	} {
		if got := onThisDayKeys(t, store, alice, date, "UTC"); !slices.Equal(got, want) {
			t.Fatalf("%s = %v, want %v", date, got, want)
		}
	}
}

func TestOnThisDayThoughtZoneEdges(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	alice := newTestUser(t, tx)
	for _, stamp := range []time.Time{
		time.Date(2024, 12, 31, 10, 30, 0, 0, time.UTC),
		time.Date(2025, 1, 1, 10, 0, 0, 0, time.UTC),
		time.Date(2024, 2, 28, 20, 0, 0, 0, time.UTC),
		time.Date(2022, 9, 11, 4, 0, 0, 0, time.UTC),
	} {
		if _, err := store.CreateThought(ctx, alice, thoughts.Input{Content: "Thought " + stamp.Format(time.RFC3339)}, stamp); err != nil {
			t.Fatal(err)
		}
	}
	for _, test := range []struct {
		date, zone string
		want       []string
	}{
		{"2026-01-01", "Pacific/Kiritimati", []string{"thought 2025-01-01"}},
		{"2025-12-31", "Pacific/Kiritimati", []string{}},
		{"2025-12-31", "UTC", []string{"thought 2024-12-31"}},
		{"2025-12-31", "Pacific/Pago_Pago", []string{"thought 2024-12-31"}},
		{"2026-01-01", "UTC", []string{"thought 2025-01-01"}},
		{"2027-02-28", "Asia/Tokyo", []string{"thought 2024-02-29"}},
		{"2028-02-28", "Asia/Tokyo", []string{}},
		{"2027-02-28", "UTC", []string{"thought 2024-02-28"}},
		{"2023-09-11", "America/Santiago", []string{"thought 2022-09-11"}},
		{"2023-09-10", "America/Santiago", []string{}},
	} {
		if got := onThisDayKeys(t, store, alice, test.date, test.zone); !slices.Equal(got, test.want) {
			t.Fatalf("%s %s = %v, want %v", test.date, test.zone, got, test.want)
		}
	}
}

func stringPointerPG(value string) *string { return &value }

func TestYearReviewIsTenantScoped(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	alice := newTestUser(t, tx)
	bob := newTestUser(t, tx)
	for _, entry := range []struct {
		user          int64
		date, content string
	}{
		{alice, "2024-12-31", "last year"}, {alice, "2025-01-01", "one two"}, {alice, "2025-01-02", "three"}, {alice, "2025-01-04", "four five six seven"}, {alice, "2025-01-05", " "}, {alice, "2026-01-01", "next year"},
		{bob, "2025-01-01", "bob writes many many words here"}, {bob, "2025-06-01", "bob again"},
	} {
		if _, err := store.SaveDailyEntry(ctx, entry.user, entry.date, entry.content, nil, false, time.Now().UTC()); err != nil {
			t.Fatal(err)
		}
	}
	got, err := store.GetYearReview(ctx, alice, 2025)
	if err != nil {
		t.Fatal(err)
	}
	if got.Year != 2025 || got.DaysWritten != 3 || got.TotalWords != 7 {
		t.Fatalf("alice = %+v", got)
	}
	if got.LongestEntry == nil || got.LongestEntry.Date != "2025-01-04" || got.LongestEntry.Words != 4 {
		t.Fatalf("longest = %+v", got.LongestEntry)
	}
	if got.LongestStreak == nil || got.LongestStreak.Count != 2 || got.LongestStreak.StartsOn != "2025-01-01" || got.LongestStreak.EndsOn != "2025-01-02" {
		t.Fatalf("streak = %+v", got.LongestStreak)
	}
	if fmt.Sprint(got.Days) != "[{2025-01-01 2} {2025-01-02 1} {2025-01-04 4}]" {
		t.Fatalf("days = %+v", got.Days)
	}
	empty, err := store.GetYearReview(ctx, alice, 2999)
	if err != nil {
		t.Fatal(err)
	}
	if empty.Year != 2999 || empty.DaysWritten != 0 || empty.TotalWords != 0 || empty.LongestEntry != nil || empty.BusiestWeekday != nil || empty.LongestStreak != nil || empty.Days == nil || len(empty.Days) != 0 {
		t.Fatalf("empty = %+v", empty)
	}
}

func TestWrittenDaysAreTenantScopedOrderedAndSkipBlankEntries(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	store := NewStore(tx)
	alice := newTestUser(t, tx)
	bob := newTestUser(t, tx)
	empty := newTestUser(t, tx)
	for _, entry := range []struct {
		user          int64
		date, content string
	}{
		{alice, "2026-09-02", "latest"}, {alice, "1999-12-31", "before the century"}, {alice, "2026-09-01", " \n\t"}, {alice, "2026-08-31", "\u3000\ufeff"},
		{alice, "2030-01-01", "a day still ahead"}, {alice, "2026-01-05", "v"},
		{bob, "2026-09-03", "bob writes"}, {bob, "2026-09-02", "bob again"},
	} {
		if _, err := store.SaveDailyEntry(ctx, entry.user, entry.date, entry.content, nil, false, time.Now().UTC()); err != nil {
			t.Fatal(err)
		}
	}
	got, err := store.ListWrittenDays(ctx, alice)
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"1999-12-31", "2026-01-05", "2026-09-02", "2030-01-01"}; !reflect.DeepEqual(got.Dates, want) {
		t.Fatalf("alice = %v, want %v", got.Dates, want)
	}
	none, err := store.ListWrittenDays(ctx, empty)
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(none)
	if err != nil || string(encoded) != `{"dates":[]}` {
		t.Fatalf("empty account = %s, %v", encoded, err)
	}
}
