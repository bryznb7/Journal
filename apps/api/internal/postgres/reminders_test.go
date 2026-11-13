package postgres

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"daybook/api/internal/postgres/gen"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
)

func TestReminderMigrationPairConstraint(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })

	userID := newTestUser(t, tx)
	var reminderTime, reminderZone, sentOn any
	if err := tx.QueryRow(ctx, "SELECT reminder_time, reminder_time_zone, reminder_sent_on FROM app_settings WHERE user_id = $1", userID).
		Scan(&reminderTime, &reminderZone, &sentOn); err != nil {
		t.Fatal(err)
	}
	if reminderTime != nil || reminderZone != nil || sentOn != nil {
		t.Fatalf("new user's reminder columns = %v, %v, %v, want all NULL", reminderTime, reminderZone, sentOn)
	}

	// A savepoint keeps the outer transaction usable after the expected failure.
	savepoint, err := tx.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer savepoint.Rollback(ctx)
	_, err = savepoint.Exec(ctx, "UPDATE app_settings SET reminder_time = '20:00' WHERE user_id = $1", userID)
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.ConstraintName != "app_settings_reminder_pair" {
		t.Fatalf("time without zone error = %v, want app_settings_reminder_pair violation", err)
	}
}

func TestPushSubscriptionsCascadeOnUserDelete(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })

	aliceID := newTestUser(t, tx)
	bobID := newTestUser(t, tx)
	for _, row := range []struct {
		endpoint string
		userID   int64
	}{
		{"https://push.example/alice-1", aliceID},
		{"https://push.example/alice-2", aliceID},
		{"https://push.example/bob-1", bobID},
	} {
		if _, err := tx.Exec(ctx, "INSERT INTO push_subscriptions (endpoint, user_id) VALUES ($1, $2)", row.endpoint, row.userID); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := tx.Exec(ctx, "DELETE FROM users WHERE id = $1", aliceID); err != nil {
		t.Fatal(err)
	}

	for userID, want := range map[int64]int{aliceID: 0, bobID: 1} {
		var got int
		if err := tx.QueryRow(ctx, "SELECT count(*) FROM push_subscriptions WHERE user_id = $1", userID).Scan(&got); err != nil {
			t.Fatal(err)
		}
		if got != want {
			t.Fatalf("user %d subscriptions = %d, want %d", userID, got, want)
		}
	}
}

func reminderTx(t *testing.T) (context.Context, pgx.Tx, *Store) {
	t.Helper()
	pool := testPool(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	return ctx, tx, NewStore(tx)
}

func endpoint(t *testing.T, n int) string {
	return fmt.Sprintf("https://fcm.googleapis.com/fcm/send/%s-%d", t.Name(), n)
}

func save(t *testing.T, store *Store, user int64, clock, zone, endpoint string, previous *string) Reminder {
	t.Helper()
	reminder, err := store.SaveReminder(context.Background(), user, ReminderInput{Time: clock, TimeZone: zone, Endpoint: endpoint, PreviousEndpoint: previous})
	if err != nil {
		t.Fatal(err)
	}
	return reminder
}

func get(t *testing.T, store *Store, user int64, endpoint *string) Reminder {
	t.Helper()
	reminder, err := store.GetReminder(context.Background(), user, endpoint)
	if err != nil {
		t.Fatal(err)
	}
	return reminder
}

func claim(t *testing.T, store *Store, now time.Time) []int64 {
	t.Helper()
	ids, err := store.ClaimDueReminders(context.Background(), now)
	if err != nil {
		t.Fatal(err)
	}
	return ids
}

func claimed(ids []int64, user int64) bool {
	return slices.Contains(ids, user)
}

// claimedAmong keeps the claim to the test's own users, in their order.
func claimedAmong(ids []int64, users ...int64) []int64 {
	var out []int64
	for _, user := range users {
		if claimed(ids, user) {
			out = append(out, user)
		}
	}
	return out
}

func at(zone, value string) time.Time {
	location, err := time.LoadLocation(zone)
	if err != nil {
		panic(err)
	}
	instant, err := time.ParseInLocation("2006-01-02 15:04:05", value, location)
	if err != nil {
		panic(err)
	}
	return instant
}

// rawReminder reads reminder_time, reminder_time_zone and reminder_sent_on as text.
func rawReminder(t *testing.T, db pgx.Tx, user int64) [3]string {
	t.Helper()
	var row [3]*string
	if err := db.QueryRow(context.Background(), "SELECT reminder_time::text, reminder_time_zone, reminder_sent_on::text FROM app_settings WHERE user_id = $1", user).
		Scan(&row[0], &row[1], &row[2]); err != nil {
		t.Fatal(err)
	}
	var out [3]string
	for i, value := range row {
		out[i] = "<nil>"
		if value != nil {
			out[i] = *value
		}
	}
	return out
}

func endpointOwners(t *testing.T, db pgx.Tx, endpoint string) []int64 {
	t.Helper()
	rows, err := db.Query(context.Background(), "SELECT user_id FROM push_subscriptions WHERE endpoint = $1", endpoint)
	if err != nil {
		t.Fatal(err)
	}
	owners, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		t.Fatal(err)
	}
	return owners
}

func on(clock, zone string, devices int, thisDevice bool) Reminder {
	return Reminder{Time: &clock, TimeZone: &zone, Devices: devices, ThisDevice: thisDevice}
}

func sameReminder(got, want Reminder) bool {
	same := func(a, b *string) bool { return (a == nil) == (b == nil) && (a == nil || *a == *b) }
	return same(got.Time, want.Time) && same(got.TimeZone, want.TimeZone) && got.Devices == want.Devices && got.ThisDevice == want.ThisDevice
}

func TestGetReminderNewUserIsOff(t *testing.T) {
	_, tx, store := reminderTx(t)
	user := newTestUser(t, tx)
	if got := get(t, store, user, nil); !sameReminder(got, Reminder{}) {
		t.Fatalf("new user reminder = %+v, want off", got)
	}
}

func TestSaveReminderCapsDevicesPerUser(t *testing.T) {
	ctx, tx, store := reminderTx(t)
	alice, bob := newTestUser(t, tx), newTestUser(t, tx)
	for n := 1; n <= 5; n++ {
		save(t, store, alice, "20:00", "Asia/Taipei", endpoint(t, n), nil)
	}
	_, err := store.SaveReminder(ctx, alice, ReminderInput{Time: "20:00", TimeZone: "Asia/Taipei", Endpoint: endpoint(t, 6)})
	if !errors.Is(err, ErrTooManyDevices) || err.Error() != "Too many devices. Turn reminders off, then on again on the devices you use." {
		t.Fatalf("sixth device error = %v", err)
	}
	if got := get(t, store, alice, nil); got.Devices != 5 {
		t.Fatalf("devices after rejected sixth = %d, want 5", got.Devices)
	}
	if got := save(t, store, alice, "21:00", "Asia/Taipei", endpoint(t, 3), nil); !sameReminder(got, on("21:00", "Asia/Taipei", 5, true)) {
		t.Fatalf("re-saved third = %+v", got)
	}
	if got := save(t, store, bob, "20:00", "UTC", endpoint(t, 7), nil); !sameReminder(got, on("20:00", "UTC", 1, true)) {
		t.Fatalf("bob = %+v", got)
	}
}

func TestSaveReminderMovesEndpointToLatestUser(t *testing.T) {
	_, tx, store := reminderTx(t)
	alice, bob := newTestUser(t, tx), newTestUser(t, tx)
	shared := endpoint(t, 1)
	save(t, store, alice, "20:00", "Asia/Taipei", shared, nil)
	save(t, store, bob, "08:00", "UTC", shared, nil)
	if owners := endpointOwners(t, tx, shared); !slices.Equal(owners, []int64{bob}) {
		t.Fatalf("owners = %v, want [%d]", owners, bob)
	}
	if got := get(t, store, alice, &shared); got.Devices != 0 || got.ThisDevice {
		t.Fatalf("alice = %+v", got)
	}
	if got := get(t, store, bob, &shared); got.Devices != 1 || !got.ThisDevice {
		t.Fatalf("bob = %+v", got)
	}
}

func TestSaveReminderRejectsUnknownZoneWithoutChanges(t *testing.T) {
	ctx, tx, store := reminderTx(t)
	alice := newTestUser(t, tx)
	first, second := endpoint(t, 1), endpoint(t, 2)
	save(t, store, alice, "20:00", "Asia/Taipei", first, nil)
	_, err := store.SaveReminder(ctx, alice, ReminderInput{Time: "09:00", TimeZone: "Nowhere/Zone", Endpoint: second})
	if !errors.Is(err, ErrInvalidTimeZone) || err.Error() != "Invalid time zone." {
		t.Fatalf("unknown zone error = %v", err)
	}
	if got := get(t, store, alice, &first); !sameReminder(got, on("20:00", "Asia/Taipei", 1, true)) {
		t.Fatalf("after rejected zone = %+v", got)
	}
	if owners := endpointOwners(t, tx, second); len(owners) != 0 {
		t.Fatalf("rejected endpoint owners = %v", owners)
	}
}

func TestClearReminderIsTenantScoped(t *testing.T) {
	ctx, tx, store := reminderTx(t)
	alice, bob := newTestUser(t, tx), newTestUser(t, tx)
	aliceDevice, bobDevice := endpoint(t, 1), endpoint(t, 2)
	save(t, store, alice, "20:00", "Asia/Taipei", aliceDevice, nil)
	save(t, store, bob, "08:00", "UTC", bobDevice, nil)
	if err := store.ClearReminder(ctx, alice); err != nil {
		t.Fatal(err)
	}
	if got := get(t, store, alice, &aliceDevice); !sameReminder(got, Reminder{}) {
		t.Fatalf("cleared alice = %+v", got)
	}
	if got := get(t, store, bob, &bobDevice); !sameReminder(got, on("08:00", "UTC", 1, true)) {
		t.Fatalf("bob after alice cleared = %+v", got)
	}
	save(t, store, alice, "20:00", "Asia/Taipei", aliceDevice, nil)
	if err := store.DeletePushSubscription(ctx, bob, aliceDevice); err != nil {
		t.Fatal(err)
	}
	if owners := endpointOwners(t, tx, aliceDevice); !slices.Equal(owners, []int64{alice}) {
		t.Fatalf("bob deleted alice's endpoint: owners = %v", owners)
	}
}

func TestClaimDueRemindersSkipsWrittenDaysAndRepeats(t *testing.T) {
	ctx, tx, store := reminderTx(t)
	a, b, c, d, e := newTestUser(t, tx), newTestUser(t, tx), newTestUser(t, tx), newTestUser(t, tx), newTestUser(t, tx)
	for n, user := range []int64{a, b, c} {
		save(t, store, user, "20:00", "Asia/Taipei", endpoint(t, n), nil)
	}
	save(t, store, e, "21:00", "Asia/Taipei", endpoint(t, 4), nil)
	// D is on but has no subscription.
	if _, err := tx.Exec(ctx, "UPDATE app_settings SET reminder_time = '20:00', reminder_time_zone = 'Asia/Taipei' WHERE user_id = $1", d); err != nil {
		t.Fatal(err)
	}
	stamp := time.Date(2026, 11, 5, 1, 0, 0, 0, time.UTC)
	if _, err := store.SaveDailyEntry(ctx, b, "2026-11-05", "  \n　", nil, false, stamp); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveDailyEntry(ctx, c, "2026-11-05", "Hi", nil, false, stamp); err != nil {
		t.Fatal(err)
	}
	first := time.Date(2026, 11, 5, 12, 5, 0, 0, time.UTC)
	for _, probe := range []struct {
		now  time.Time
		want []int64
	}{
		{first, []int64{a, b}},
		{first, nil},
		{first.AddDate(0, 0, 1), []int64{a, b, c}},
	} {
		if got := claimedAmong(claim(t, store, probe.now), a, b, c, d, e); !slices.Equal(got, probe.want) {
			t.Fatalf("claim at %s = %v, want %v (a=%d b=%d c=%d d=%d e=%d)", probe.now, got, probe.want, a, b, c, d, e)
		}
	}
}

func TestReleaseReminderClaimAllowsRetryOnlyForThatUserAndDay(t *testing.T) {
	ctx, tx, store := reminderTx(t)
	a, b := newTestUser(t, tx), newTestUser(t, tx)
	save(t, store, a, "20:00", "Asia/Taipei", endpoint(t, 1), nil)
	save(t, store, b, "20:00", "Asia/Taipei", endpoint(t, 2), nil)
	first := time.Date(2026, 11, 5, 12, 5, 0, 0, time.UTC)
	if got := claimedAmong(claim(t, store, first), a, b); !slices.Equal(got, []int64{a, b}) {
		t.Fatalf("first claim = %v, want both", got)
	}
	// A release stamped with another local day must not undo today's claim.
	if err := store.ReleaseReminderClaim(ctx, a, first.AddDate(0, 0, -1)); err != nil {
		t.Fatal(err)
	}
	if err := store.ReleaseReminderClaim(ctx, b, first); err != nil {
		t.Fatal(err)
	}
	if got := claimedAmong(claim(t, store, first.Add(time.Minute)), a, b); !slices.Equal(got, []int64{b}) {
		t.Fatalf("claim after release = %v, want only b=%d (a=%d)", got, b, a)
	}
}

func TestClaimDueRemindersWindow(t *testing.T) {
	_, tx, store := reminderTx(t)
	for n, probe := range []struct {
		clock, zone, local string
		want               bool
	}{
		{"20:00", "Asia/Taipei", "2026-11-05 19:59:59", false},
		{"20:00", "Asia/Taipei", "2026-11-05 20:59:59", true},
		{"20:00", "Asia/Taipei", "2026-11-05 21:00:00", false},
		{"23:30", "Europe/London", "2026-11-05 23:59:00", true},
		{"23:30", "Europe/London", "2026-11-06 00:10:00", true},
	} {
		user := newTestUser(t, tx)
		save(t, store, user, probe.clock, probe.zone, endpoint(t, n), nil)
		if got := claimed(claim(t, store, at(probe.zone, probe.local)), user); got != probe.want {
			t.Fatalf("%s %s at %s claimed = %v, want %v", probe.clock, probe.zone, probe.local, got, probe.want)
		}
	}
}

// A late-evening reminder keeps its full hour past local midnight and stays tied to its own day D.
func TestClaimDueRemindersCrossesMidnight(t *testing.T) {
	ctx, tx, store := reminderTx(t)
	const zone = "Europe/London"
	for n, probe := range []struct {
		clock, local string
		want         bool
	}{
		{"23:59", "2026-11-06 00:30:00", true},
		{"23:30", "2026-11-06 00:29:59", true},
		{"23:30", "2026-11-06 00:30:00", false},
	} {
		user := newTestUser(t, tx)
		save(t, store, user, probe.clock, zone, endpoint(t, n), nil)
		if got := claimed(claim(t, store, at(zone, probe.local)), user); got != probe.want {
			t.Fatalf("%s at %s claimed = %v, want %v", probe.clock, probe.local, got, probe.want)
		}
		if sentOn := rawReminder(t, tx, user)[2]; probe.want && sentOn != "2026-11-05" {
			t.Fatalf("%s at %s reminder_sent_on = %s, want 2026-11-05", probe.clock, probe.local, sentOn)
		}
	}

	// D is 2026-11-05, so that day's entry counts and the new day's blank one does not.
	wrote, pending := newTestUser(t, tx), newTestUser(t, tx)
	save(t, store, wrote, "23:30", zone, endpoint(t, 10), nil)
	save(t, store, pending, "23:30", zone, endpoint(t, 11), nil)
	stamp := time.Date(2026, 11, 5, 12, 0, 0, 0, time.UTC)
	if _, err := store.SaveDailyEntry(ctx, wrote, "2026-11-05", "Hi", nil, false, stamp); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveDailyEntry(ctx, wrote, "2026-11-06", "  ", nil, false, stamp); err != nil {
		t.Fatal(err)
	}
	late := at(zone, "2026-11-06 00:10:00")
	ids := claim(t, store, late)
	if claimed(ids, wrote) || !claimed(ids, pending) {
		t.Fatalf("at 00:10 claimed wrote=%v pending=%v, want false true", claimed(ids, wrote), claimed(ids, pending))
	}
	// The claim is deduped against D and its time.
	if claimed(claim(t, store, at(zone, "2026-11-06 00:20:00")), pending) {
		t.Fatal("second claim at 00:20 resent D's reminder")
	}
	// A release stamped a day earlier keeps the claim; one with the claim's own now hands it back.
	if err := store.ReleaseReminderClaim(ctx, pending, late.AddDate(0, 0, -1)); err != nil {
		t.Fatal(err)
	}
	if claimed(claim(t, store, late.Add(time.Minute)), pending) {
		t.Fatal("release stamped a day earlier undid the after-midnight claim")
	}
	if err := store.ReleaseReminderClaim(ctx, pending, late); err != nil {
		t.Fatal(err)
	}
	if !claimed(claim(t, store, late.Add(2*time.Minute)), pending) {
		t.Fatal("after-midnight claim was not released for a retry")
	}
	// D's claim leaves 2026-11-06's own reminder due.
	if !claimed(claim(t, store, at(zone, "2026-11-06 23:31:00")), pending) {
		t.Fatal("2026-11-06 23:30 reminder suppressed by the cross-midnight claim")
	}
}

func TestClaimDueRemindersAcrossSpringForward(t *testing.T) {
	_, tx, store := reminderTx(t)
	halfPast, two := newTestUser(t, tx), newTestUser(t, tx)
	save(t, store, halfPast, "02:30", "America/New_York", endpoint(t, 1), nil)
	save(t, store, two, "02:00", "America/New_York", endpoint(t, 2), nil)
	// 07:00Z is 03:00 EDT, the first instant after the skipped 02:00-03:00 hour.
	ids := claim(t, store, time.Date(2027, 3, 14, 7, 0, 0, 0, time.UTC))
	if !claimed(ids, halfPast) || claimed(ids, two) {
		t.Fatalf("claimed 02:30=%v 02:00=%v, want true false", claimed(ids, halfPast), claimed(ids, two))
	}
	if sentOn := rawReminder(t, tx, halfPast)[2]; sentOn != "2027-03-14" {
		t.Fatalf("reminder_sent_on = %s, want 2027-03-14", sentOn)
	}
}

func TestBackupLeavesReminderAlone(t *testing.T) {
	ctx, tx, store := reminderTx(t)
	alice := newTestUser(t, tx)
	save(t, store, alice, "20:00", "Asia/Taipei", endpoint(t, 1), nil)
	save(t, store, alice, "20:00", "Asia/Taipei", endpoint(t, 2), nil)
	if !claimed(claim(t, store, at("Asia/Taipei", "2026-11-05 20:05:00")), alice) {
		t.Fatal("alice not claimed")
	}
	before := rawReminder(t, tx, alice)
	document, err := store.ExportBackup(ctx, alice, time.Date(2026, 11, 5, 13, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	if document.SchemaVersion != 4 || strings.Contains(string(encoded), "reminder") || strings.Contains(string(encoded), "endpoint") {
		t.Fatalf("export = %s", encoded)
	}
	if _, err := store.RestoreBackup(ctx, alice, document); err != nil {
		t.Fatal(err)
	}
	if after := rawReminder(t, tx, alice); after != before {
		t.Fatalf("columns after restore = %v, before %v", after, before)
	}
	if got := get(t, store, alice, nil); got.Devices != 2 {
		t.Fatalf("devices after restore = %d, want 2", got.Devices)
	}
}

func TestSaveReminderReplacesPreviousEndpoint(t *testing.T) {
	ctx, tx, store := reminderTx(t)
	alice, bob := newTestUser(t, tx), newTestUser(t, tx)
	for n := 1; n <= 5; n++ {
		save(t, store, alice, "20:00", "Asia/Taipei", endpoint(t, n), nil)
	}
	previous, next := endpoint(t, 1), endpoint(t, 6)
	if got := save(t, store, alice, "20:00", "Asia/Taipei", next, &previous); got.Devices != 5 || !got.ThisDevice {
		t.Fatalf("after replacing previous = %+v", got)
	}
	endpoints, err := store.ListPushEndpoints(ctx, alice)
	if err != nil {
		t.Fatal(err)
	}
	if len(endpoints) != 5 || slices.Contains(endpoints, previous) || !slices.Contains(endpoints, next) {
		t.Fatalf("alice endpoints = %v", endpoints)
	}
	aliceDevice := endpoint(t, 2)
	save(t, store, bob, "08:00", "UTC", endpoint(t, 7), &aliceDevice)
	if owners := endpointOwners(t, tx, aliceDevice); !slices.Equal(owners, []int64{alice}) {
		t.Fatalf("bob's previousEndpoint removed alice's row: owners = %v", owners)
	}
}

// A sent reminder must not swallow the next one: changing the time re-arms
// today; saving the same time again, turning reminders off and on at the same
// time, or saving the same time from a device in another zone does not.
func TestReminderRearmAfterChange(t *testing.T) {
	const zone = "Asia/Taipei"
	t.Run("moved to a later time", func(t *testing.T) {
		_, tx, store := reminderTx(t)
		alice := newTestUser(t, tx)
		device := endpoint(t, 1)
		save(t, store, alice, "08:00", zone, device, nil)
		if !claimed(claim(t, store, at(zone, "2026-11-05 08:05:00")), alice) {
			t.Fatal("alice not claimed at 08:05")
		}
		save(t, store, alice, "21:00", zone, device, nil)
		if !claimed(claim(t, store, at(zone, "2026-11-05 21:05:00")), alice) {
			t.Fatal("not claimed at 21:05 after moving the sent 08:00 reminder to 21:00")
		}
	})
	t.Run("turned off and on", func(t *testing.T) {
		ctx, tx, store := reminderTx(t)
		alice := newTestUser(t, tx)
		device := endpoint(t, 1)
		save(t, store, alice, "08:00", zone, device, nil)
		if !claimed(claim(t, store, at(zone, "2026-11-05 08:05:00")), alice) {
			t.Fatal("alice not claimed at 08:05")
		}
		if err := store.ClearReminder(ctx, alice); err != nil {
			t.Fatal(err)
		}
		save(t, store, alice, "21:00", zone, device, nil)
		if !claimed(claim(t, store, at(zone, "2026-11-05 21:05:00")), alice) {
			t.Fatal("not claimed at 21:05 after turning off and on with 21:00")
		}
	})
	t.Run("same time saved again", func(t *testing.T) {
		_, tx, store := reminderTx(t)
		alice := newTestUser(t, tx)
		save(t, store, alice, "21:00", zone, endpoint(t, 1), nil)
		if !claimed(claim(t, store, at(zone, "2026-11-05 21:05:00")), alice) {
			t.Fatal("alice not claimed at 21:05")
		}
		save(t, store, alice, "21:00", zone, endpoint(t, 2), nil)
		if claimed(claim(t, store, at(zone, "2026-11-05 21:10:00")), alice) {
			t.Fatal("claimed again after saving the same time on a second device")
		}
	})
	t.Run("off and on at the same time does not resend", func(t *testing.T) {
		ctx, tx, store := reminderTx(t)
		alice := newTestUser(t, tx)
		device := endpoint(t, 1)
		save(t, store, alice, "08:00", zone, device, nil)
		if !claimed(claim(t, store, at(zone, "2026-11-05 08:05:00")), alice) {
			t.Fatal("alice not claimed at 08:05")
		}
		if err := store.ClearReminder(ctx, alice); err != nil {
			t.Fatal(err)
		}
		save(t, store, alice, "08:00", zone, device, nil)
		if claimed(claim(t, store, at(zone, "2026-11-05 08:10:00")), alice) {
			t.Fatal("claimed again at 08:10 after turning off and on with the same 08:00")
		}
	})
	t.Run("zone-only change from another device does not duplicate", func(t *testing.T) {
		_, tx, store := reminderTx(t)
		alice := newTestUser(t, tx)
		save(t, store, alice, "08:00", zone, endpoint(t, 1), nil)
		if !claimed(claim(t, store, at(zone, "2026-11-05 08:05:00")), alice) {
			t.Fatal("alice not claimed at 08:05")
		}
		// Asia/Shanghai shares Taipei's +08 offset, so the local day and window match.
		save(t, store, alice, "08:00", "Asia/Shanghai", endpoint(t, 2), nil)
		if claimed(claim(t, store, at("Asia/Shanghai", "2026-11-05 08:10:00")), alice) {
			t.Fatal("claimed again after a second device saved the same 08:00 in Asia/Shanghai")
		}
	})
}

func TestReminderDeviceIsTenantScoped(t *testing.T) {
	ctx, tx, store := reminderTx(t)
	alice, bob := newTestUser(t, tx), newTestUser(t, tx)
	device := endpoint(t, 1)
	save(t, store, alice, "20:00", "Asia/Taipei", device, nil)
	if got := get(t, store, alice, &device); !got.ThisDevice {
		t.Fatalf("alice = %+v", got)
	}
	if got := get(t, store, bob, &device); got.ThisDevice || got.Devices != 0 {
		t.Fatalf("bob = %+v", got)
	}
	if owners := endpointOwners(t, tx, device); !slices.Equal(owners, []int64{alice}) {
		t.Fatalf("owners after bob's read = %v", owners)
	}
	if err := store.DeletePushSubscription(ctx, alice, device); err != nil {
		t.Fatal(err)
	}
	if got := get(t, store, alice, &device); !sameReminder(got, on("20:00", "Asia/Taipei", 0, false)) {
		t.Fatalf("alice after device delete = %+v", got)
	}
}

// Commits on purpose: two pool connections must race for the same row.
func TestConcurrentClaimsClaimOnce(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	store := NewStore(pool)
	user := newTestUser(t, pool)
	t.Cleanup(func() { _, _ = pool.Exec(ctx, "DELETE FROM users WHERE id = $1", user) })
	save(t, store, user, "20:00", "Asia/Taipei", endpoint(t, 1), nil)

	now := at("Asia/Taipei", "2026-11-05 20:05:00")
	start := make(chan struct{})
	type result struct {
		ids []int64
		err error
	}
	results := make(chan result, 2)
	for range 2 {
		go func() {
			<-start
			ids, err := store.ClaimDueReminders(ctx, now)
			results <- result{ids, err}
		}()
	}
	close(start)
	hits := 0
	for range 2 {
		got := <-results
		if got.err != nil {
			t.Fatal(got.err)
		}
		if claimed(got.ids, user) {
			hits++
		}
	}
	if hits != 1 {
		t.Fatalf("user claimed by %d concurrent claims, want 1", hits)
	}
}

// Commits on purpose: ClearReminder must wait for a SaveReminder still in flight on another connection.
func TestClearReminderWaitsForConcurrentSave(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	store := NewStore(pool)
	alice := newTestUser(t, pool)
	t.Cleanup(func() { _, _ = pool.Exec(ctx, "DELETE FROM users WHERE id = $1", alice) })
	device := endpoint(t, 1)

	// Tx A is SaveReminder stopped just before commit.
	txA, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = txA.Rollback(ctx) }()
	var pidA int32
	if err := txA.QueryRow(ctx, "SELECT pg_backend_pid()").Scan(&pidA); err != nil {
		t.Fatal(err)
	}
	queries := gen.New(txA)
	if _, err := queries.LockBackupUser(ctx, alice); err != nil {
		t.Fatal(err)
	}
	if err := queries.UpsertPushSubscription(ctx, gen.UpsertPushSubscriptionParams{UserID: alice, Endpoint: device}); err != nil {
		t.Fatal(err)
	}
	if _, err := queries.SetReminder(ctx, gen.SetReminderParams{UserID: alice, ReminderTime: pgtype.Time{Microseconds: 21 * 3600 * 1_000_000, Valid: true}, ReminderTimeZone: "UTC"}); err != nil {
		t.Fatal(err)
	}

	done := make(chan error, 1)
	go func() { done <- store.ClearReminder(ctx, alice) }()
	deadline := time.Now().Add(10 * time.Second)
	for {
		var blocked int
		if err := pool.QueryRow(ctx, "SELECT count(*) FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))", pidA).Scan(&blocked); err != nil {
			t.Fatal(err)
		}
		if blocked > 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("ClearReminder never waited on the in-flight save")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if err := txA.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}

	endpoints, err := store.ListPushEndpoints(ctx, alice)
	if err != nil {
		t.Fatal(err)
	}
	if len(endpoints) != 0 {
		t.Fatalf("endpoints after clear = %v, want none", endpoints)
	}
	if got := get(t, store, alice, &device); !sameReminder(got, Reminder{}) {
		t.Fatalf("reminder after clear = %+v, want off with no devices", got)
	}
}
