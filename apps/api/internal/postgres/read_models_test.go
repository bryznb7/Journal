package postgres

import (
	"context"
	"errors"
	"fmt"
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
	userID, err := store.ResolveUser(ctx, testClerkID(t), time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	for date, content := range map[string]string{"2026-09-01": "one two", "2026-09-03": "three", "2026-09-04": "future", "2026-09-05": "\u00a0\u2003\ufeff"} {
		if _, err := store.SaveDailyEntry(ctx, userID, date, content, time.Now().UTC()); err != nil {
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
		if _, err := store.CreateWishlistItem(ctx, userID, input, stamp); err != nil {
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
	alice, err := store.ResolveUser(ctx, testClerkID(t), time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	bob, err := store.ResolveUser(ctx, testClerkID(t), time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	for day := 1; day <= 12; day++ {
		date := fmt.Sprintf("2026-09-%02d", day)
		stamp := time.Date(2026, 9, day, 10, 0, 0, 0, time.UTC)
		content := "Matching entry"
		if day == 1 {
			content = `Matching %_\ entry`
		}
		if _, err := store.SaveDailyEntry(ctx, alice, date, content, stamp); err != nil {
			t.Fatal(err)
		}
		if _, err := store.CreateThought(ctx, alice, thoughts.Input{Content: "Matching thought"}, stamp); err != nil {
			t.Fatal(err)
		}
		if _, err := store.CreateWishlistItem(ctx, alice, wishlist.Input{Title: "Matching wish", Category: "Work", StartsOn: date, EndsOn: date}, stamp); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := store.SaveDailyEntry(ctx, bob, "2026-09-12", "Matching private", time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	literal, err := store.SearchAll(ctx, alice, `%_\`, "2026-09-07")
	if err != nil || len(literal.Journal) != 1 || literal.Journal[0].Date != "2026-09-01" {
		t.Fatalf("literal = %#v, %v", literal, err)
	}
	result, err := store.SearchAll(ctx, alice, "Matching", "2026-09-07")
	if err != nil || len(result.Journal) != 10 || len(result.Thoughts) != 10 || len(result.Wishlist) != 10 || result.Journal[0].Date != "2026-09-12" {
		t.Fatalf("result sizes=%d/%d/%d first=%#v err=%v", len(result.Journal), len(result.Thoughts), len(result.Wishlist), result.Journal, err)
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
	alice, err := store.ResolveUser(ctx, testClerkID(t), time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	bob, err := store.ResolveUser(ctx, testClerkID(t), time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveDailyEntry(ctx, alice, "2026-09-11", "Alice journal", time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveDailyEntry(ctx, alice, "2026-09-12", "\t\n\u00a0\u2003\ufeff", time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveDailyEntry(ctx, bob, "2026-09-12", "Bob only", time.Now().UTC()); err != nil {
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

func stringPointerPG(value string) *string { return &value }
