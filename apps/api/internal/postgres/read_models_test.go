package postgres

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"nowment/api/internal/postgres/gen"
	"nowment/api/internal/readmodels"
	"nowment/api/internal/thoughts"
	"nowment/api/internal/wishlist"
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
		if _, err := store.SaveDailyEntry(ctx, userID, date, sealed(content), nil, false, time.Now().UTC()); err != nil {
			t.Fatal(err)
		}
	}
	stamp := time.Date(2026, 9, 1, 10, 0, 0, 0, time.UTC)
	created := make([]thoughts.Thought, 5)
	for index := range created {
		created[index], err = store.CreateThought(ctx, userID, thoughtInput(nil, fmt.Sprintf("thought %d", index)), stamp)
		if err != nil {
			t.Fatal(err)
		}
	}
	if _, err := store.UpdateThought(ctx, userID, created[0].ID, thoughtInput(nil, "newest"), stamp.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	for _, input := range []wishlist.Input{
		{Title: seal("Active"), Category: seal("Work"), StartsOn: "2026-09-01", EndsOn: "2026-09-30"},
		{Title: seal("Upcoming"), Category: seal("Work"), StartsOn: "2026-10-01", EndsOn: "2026-10-31"},
		{Title: seal("Overdue"), Category: seal("Work"), StartsOn: "2026-08-01", EndsOn: "2026-08-31"},
		{Title: seal("Complete"), Category: seal("Work"), StartsOn: "2026-09-01", EndsOn: "2026-09-30", CompletedAt: stringPointerPG("2026-09-02T12:00:00.000Z")},
		{Title: seal("Dropped"), Category: seal("Work"), StartsOn: "2026-09-01", EndsOn: "2026-09-30", DroppedAt: stringPointerPG("2026-09-02T12:00:00.000Z")},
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

func TestLargeEntrySavesAndRoundTripsThroughBackup(t *testing.T) {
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
	content := sealed(builder.String())
	if _, err := store.SaveDailyEntry(ctx, alice, "2026-11-01", content, nil, false, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	document, err := store.ExportBackup(ctx, alice, time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	target := newTestUser(t, tx)
	counts, err := store.RestoreBackup(ctx, target, document)
	if err != nil || counts.DailyEntries != 1 || document.DailyEntries[0].Content != content.Content || document.DailyEntries[0].Words != 196608 {
		t.Fatalf("restore counts=%#v err=%v", counts, err)
	}
	restored, err := store.GetDailyEntry(ctx, target, "2026-11-01")
	if err != nil || restored.Content != content.Content {
		t.Fatalf("restored entry of %d bytes, %v; want %d", len(restored.Content), err, len(content.Content))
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
	if _, err := store.SaveDailyEntry(ctx, alice, "2026-09-11", sealed("Alice journal"), nil, false, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveDailyEntry(ctx, alice, "2026-09-12", sealed("\t\n\u00a0\u2003\ufeff"), nil, false, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveDailyEntry(ctx, bob, "2026-09-12", sealed("Bob only"), nil, false, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	for index := range 21 {
		stamp := time.Date(2026, 8, index+1, 1, 0, 0, 0, time.UTC)
		if _, err := store.CreateThought(ctx, alice, thoughtInput(stringPointerPG(fmt.Sprintf("Older %d", index)), "x"), stamp); err != nil {
			t.Fatal(err)
		}
	}
	first, err := store.ListMemories(ctx, alice, "Asia/Taipei", "")
	if err != nil || len(first.Items) != 20 || first.NextCursor == nil || first.Items[0].Kind != "journal" {
		t.Fatalf("first = %#v, %v", first, err)
	}
	if item := first.Items[0]; item.Excerpt != sealExcerpt("Alice journal") || item.WordCount == nil || *item.WordCount != 2 {
		t.Fatalf("journal memory = %#v", item)
	}
	if item := first.Items[1]; item.Kind != "thought" || item.Excerpt != sealExcerpt("x") || item.Title == nil || *item.Title == nil || **item.Title != seal("Older 20") || item.TypeName == nil || *item.TypeName != "Uncategorized" {
		t.Fatalf("thought memory = %#v", item)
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
		thought, err := store.CreateThought(ctx, alice, thoughtInput(nil, "x"), stamp)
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
		if _, err := store.SaveDailyEntry(ctx, alice, date, sealed("Page "+date), nil, false, time.Now().UTC()); err != nil {
			t.Fatal(err)
		}
	}
	for _, stamp := range []time.Time{
		time.Date(2026, 12, 1, 15, 59, 59, 999000000, time.UTC),
		time.Date(2026, 12, 1, 16, 0, 0, 0, time.UTC),
		time.Date(2026, 12, 7, 2, 0, 0, 0, time.UTC),
	} {
		if _, err := store.CreateThought(ctx, alice, thoughtInput(nil, stamp.Format(time.RFC3339Nano)), stamp); err != nil {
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
		if _, err := store.SaveDailyEntry(ctx, alice, date, sealed(content), nil, false, time.Now().UTC()); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := store.SaveDailyEntry(ctx, bob, "2025-11-04", sealed("Bob only"), nil, false, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	if _, err := store.CreateThought(ctx, bob, thoughtInput(nil, "Bob thought"), time.Date(2025, 11, 4, 12, 0, 0, 0, time.UTC)); err != nil {
		t.Fatal(err)
	}
	if _, err := store.CreateThought(ctx, alice, thoughtInput(nil, "Today thought"), time.Date(2026, 11, 4, 1, 0, 0, 0, time.UTC)); err != nil {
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
		if _, err := store.SaveDailyEntry(ctx, alice, date, sealed("Entry "+date), nil, false, time.Now().UTC()); err != nil {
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
	if _, err := store.CreateThought(ctx, alice, thoughtInput(nil, "Late night"), time.Date(2025, 11, 4, 23, 30, 0, 0, time.UTC)); err != nil {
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
		if _, err := store.SaveDailyEntry(ctx, alice, fmt.Sprintf("%d-11-04", year), sealed("Entry"), nil, false, time.Now().UTC()); err != nil {
			t.Fatal(err)
		}
	}
	for _, year := range []int{2025, 2020, 2005} {
		if _, err := store.CreateThought(ctx, alice, thoughtInput(nil, "Thought"), time.Date(year, 11, 4, 12, 0, 0, 0, time.UTC)); err != nil {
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
		if _, err := store.SaveDailyEntry(ctx, alice, date, sealed("Entry "+date), nil, false, time.Now().UTC()); err != nil {
			t.Fatal(err)
		}
	}
	for _, stamp := range []time.Time{time.Date(1970, 11, 4, 12, 0, 0, 0, time.UTC), time.Date(2025, 11, 4, 12, 0, 0, 0, time.UTC)} {
		if _, err := store.CreateThought(ctx, alice, thoughtInput(nil, "Thought"), stamp); err != nil {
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
		if _, err := store.CreateThought(ctx, alice, thoughtInput(nil, "Thought "+stamp.Format(time.RFC3339)), stamp); err != nil {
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
		if _, err := store.SaveDailyEntry(ctx, entry.user, entry.date, sealed(entry.content), nil, false, time.Now().UTC()); err != nil {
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
		if _, err := store.SaveDailyEntry(ctx, entry.user, entry.date, sealed(entry.content), nil, false, time.Now().UTC()); err != nil {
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

func TestHomeQueriesReadOnlyTheRowsTheyShow(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	user := newTestUser(t, pool)
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id = $1", user) })
	for _, statement := range []string{
		`INSERT INTO thoughts (user_id, content, words, excerpt, created_at, updated_at)
		 SELECT $1, repeat('x', 1900), 5, 'x', '2026-01-01Z'::timestamptz + n * interval '1 minute', '2026-01-01Z'::timestamptz + n * interval '1 minute'
		 FROM generate_series(1, 400) AS n`,
		`INSERT INTO daily_entries (user_id, date, content, words, excerpt, created_at, updated_at)
		 SELECT $1, '2026-09-02'::date - n, repeat('x', 1900), 5, 'x', now(), now()
		 FROM generate_series(1, 400) AS n`,
	} {
		if _, err := pool.Exec(ctx, statement, user); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := pool.Exec(ctx, "VACUUM ANALYZE thoughts, daily_entries"); err != nil {
		t.Fatal(err)
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	rowsRead := func(table string) (rows int64) {
		t.Helper()
		if err := tx.QueryRow(ctx, "SELECT seq_tup_read + idx_tup_fetch FROM pg_stat_xact_user_tables WHERE relname = $1", table).Scan(&rows); err != nil {
			t.Fatal(err)
		}
		return rows
	}
	thoughtsBefore, daysBefore := rowsRead("thoughts"), rowsRead("daily_entries")
	queries := gen.New(tx)
	recent, err := queries.ListRecentThoughts(ctx, user)
	if err != nil {
		t.Fatal(err)
	}
	today := time.Date(2026, 9, 2, 0, 0, 0, 0, time.UTC)
	year, err := queries.ListDashboardEntries(ctx, gen.ListDashboardEntriesParams{
		UserID: user, Date: pgtype.Date{Time: today.AddDate(0, 0, -370), Valid: true}, Date_2: pgtype.Date{Time: today.AddDate(0, 0, 1), Valid: true},
	})
	if err != nil {
		t.Fatal(err)
	}
	streak, err := NewStore(tx).GetStreak(ctx, user, "2026-09-02")
	if err != nil {
		t.Fatal(err)
	}
	if len(recent) != 3 || len(year) != 370 || streak.Count != 400 {
		t.Fatalf("%d thoughts, %d days of activity, a streak of %d; want 3, 370 and 400", len(recent), len(year), streak.Count)
	}
	if got := rowsRead("thoughts") - thoughtsBefore; got != 3 {
		t.Errorf("the recent thoughts query read %d thoughts to show 3", got)
	}
	if got := rowsRead("daily_entries") - daysBefore; got > 40 {
		t.Errorf("the day queries read %d rows for dates and word counts that the index holds", got)
	}
}

func TestHomeIndexMigrationCanRunAgainAfterACutRun(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	for _, step := range []struct {
		file string
		want int
	}{{"up", 2}, {"down", 0}, {"down", 0}, {"up", 2}} {
		body, err := os.ReadFile(filepath.Join("..", "..", "db", "migrations", "000024_index_home."+step.file+".sql"))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec(ctx, string(body)); err != nil {
			t.Fatalf("%s on a schema it already reached: %v", step.file, err)
		}
		var got int
		if err := tx.QueryRow(ctx, "SELECT count(*) FROM pg_indexes WHERE indexname IN ('thoughts_user_updated', 'daily_entries_user_date_words')").Scan(&got); err != nil || got != step.want {
			t.Fatalf("after %s: %d indexes, %v; want %d", step.file, got, err, step.want)
		}
	}
}
