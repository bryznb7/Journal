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

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"nowment/api/internal/postgres/gen"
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

const lease = 5 * time.Minute

func claim(t *testing.T, store *Store, now time.Time) []int64 {
	t.Helper()
	ids, err := store.ClaimDueReminders(context.Background(), now, lease)
	if err != nil {
		t.Fatal(err)
	}
	return ids
}

func deliver(t *testing.T, store *Store, now time.Time) []int64 {
	t.Helper()
	ids := claim(t, store, now)
	for _, id := range ids {
		if err := store.CompleteReminderClaim(context.Background(), id, now); err != nil {
			t.Fatal(err)
		}
	}
	return ids
}

func release(t *testing.T, store *Store, user int64, claimedAt time.Time) {
	t.Helper()
	if err := store.ReleaseReminderClaim(context.Background(), user, claimedAt); err != nil {
		t.Fatal(err)
	}
}

func claimed(ids []int64, user int64) bool {
	return slices.Contains(ids, user)
}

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

func rawReminder(t *testing.T, db pgx.Tx, user int64) [3]string {
	t.Helper()
	var row [3]*string
	if err := db.QueryRow(context.Background(), `SELECT reminder_time::text, reminder_time_zone,
		(SELECT string_agg(c.day::text || ' ' || c.reminder_time::text || ' ' || c.done::text, ',' ORDER BY c.day, c.reminder_time) FROM reminder_claims c WHERE c.user_id = s.user_id)
		FROM app_settings s WHERE s.user_id = $1`, user).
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

func claimDays(t *testing.T, db pgx.Tx, user int64) string {
	t.Helper()
	var days *string
	if err := db.QueryRow(context.Background(), "SELECT string_agg(DISTINCT day::text, ',') FROM reminder_claims WHERE user_id = $1", user).Scan(&days); err != nil {
		t.Fatal(err)
	}
	if days == nil {
		return ""
	}
	return *days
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
	if _, err := tx.Exec(ctx, "UPDATE app_settings SET reminder_time = '20:00', reminder_time_zone = 'Asia/Taipei' WHERE user_id = $1", d); err != nil {
		t.Fatal(err)
	}
	stamp := time.Date(2026, 11, 5, 1, 0, 0, 0, time.UTC)
	if _, err := store.SaveDailyEntry(ctx, b, "2026-11-05", sealed("  \n　"), nil, false, stamp); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveDailyEntry(ctx, c, "2026-11-05", sealed("Hi"), nil, false, stamp); err != nil {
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
		if days := claimDays(t, tx, user); probe.want && days != "2026-11-05" {
			t.Fatalf("%s at %s claimed days = %s, want 2026-11-05", probe.clock, probe.local, days)
		}
	}

	wrote, pending := newTestUser(t, tx), newTestUser(t, tx)
	save(t, store, wrote, "23:30", zone, endpoint(t, 10), nil)
	save(t, store, pending, "23:30", zone, endpoint(t, 11), nil)
	stamp := time.Date(2026, 11, 5, 12, 0, 0, 0, time.UTC)
	if _, err := store.SaveDailyEntry(ctx, wrote, "2026-11-05", sealed("Hi"), nil, false, stamp); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveDailyEntry(ctx, wrote, "2026-11-06", sealed("  "), nil, false, stamp); err != nil {
		t.Fatal(err)
	}
	late := at(zone, "2026-11-06 00:10:00")
	ids := claim(t, store, late)
	if claimed(ids, wrote) || !claimed(ids, pending) {
		t.Fatalf("at 00:10 claimed wrote=%v pending=%v, want false true", claimed(ids, wrote), claimed(ids, pending))
	}
	release(t, store, pending, late.AddDate(0, 0, -1))
	if claimed(claim(t, store, late.Add(time.Minute)), pending) {
		t.Fatal("release stamped a day earlier undid the after-midnight claim")
	}
	release(t, store, pending, late)
	retry := late.Add(2 * time.Minute)
	if !claimed(deliver(t, store, retry), pending) {
		t.Fatal("after-midnight claim was not released for a retry")
	}
	if claimed(claim(t, store, at(zone, "2026-11-06 00:20:00")), pending) {
		t.Fatal("second claim at 00:20 resent D's reminder")
	}
	if !claimed(claim(t, store, at(zone, "2026-11-06 23:31:00")), pending) {
		t.Fatal("2026-11-06 23:30 reminder suppressed by the cross-midnight claim")
	}
}

func TestClaimDueRemindersAcrossSpringForward(t *testing.T) {
	_, tx, store := reminderTx(t)
	halfPast, two := newTestUser(t, tx), newTestUser(t, tx)
	save(t, store, halfPast, "02:30", "America/New_York", endpoint(t, 1), nil)
	save(t, store, two, "02:00", "America/New_York", endpoint(t, 2), nil)
	ids := claim(t, store, time.Date(2027, 3, 14, 7, 0, 0, 0, time.UTC))
	if !claimed(ids, halfPast) || claimed(ids, two) {
		t.Fatalf("claimed 02:30=%v 02:00=%v, want true false", claimed(ids, halfPast), claimed(ids, two))
	}
	if days := claimDays(t, tx, halfPast); days != "2027-03-14" {
		t.Fatalf("claimed days = %s, want 2027-03-14", days)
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
	document, err := exportBackup(ctx, store, alice, time.Date(2026, 11, 5, 13, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	if document.SchemaVersion != BackupSchemaVersion || strings.Contains(string(encoded), "reminder") || strings.Contains(string(encoded), "endpoint") {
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
		if !claimed(deliver(t, store, at(zone, "2026-11-05 21:05:00")), alice) {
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
		if !claimed(deliver(t, store, at(zone, "2026-11-05 08:05:00")), alice) {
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
		if !claimed(deliver(t, store, at(zone, "2026-11-05 08:05:00")), alice) {
			t.Fatal("alice not claimed at 08:05")
		}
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
			ids, err := store.ClaimDueReminders(ctx, now, lease)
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

func TestClearReminderWaitsForConcurrentSave(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	store := NewStore(pool)
	alice := newTestUser(t, pool)
	t.Cleanup(func() { _, _ = pool.Exec(ctx, "DELETE FROM users WHERE id = $1", alice) })
	device := endpoint(t, 1)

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

func TestReminderClaimLeaseRetakesAbandonedClaim(t *testing.T) {
	const zone = "Asia/Taipei"
	_, tx, store := reminderTx(t)
	alice := newTestUser(t, tx)
	save(t, store, alice, "20:00", zone, endpoint(t, 1), nil)
	abandoned := at(zone, "2026-11-05 20:05:00")
	if !claimed(claim(t, store, abandoned), alice) {
		t.Fatal("alice not claimed at 20:05")
	}
	if claimed(claim(t, store, at(zone, "2026-11-05 20:09:59")), alice) {
		t.Fatal("claim retaken at 20:09:59 while its lease was live")
	}
	retaken := at(zone, "2026-11-05 20:10:00")
	if !claimed(claim(t, store, retaken), alice) {
		t.Fatal("claim abandoned at 20:05 was not retaken once its lease expired at 20:10")
	}
	release(t, store, alice, abandoned)
	if claimed(claim(t, store, at(zone, "2026-11-05 20:11:00")), alice) {
		t.Fatal("a late release by the abandoned claimer undid the live retaken claim")
	}
	if err := store.CompleteReminderClaim(context.Background(), alice, retaken); err != nil {
		t.Fatal(err)
	}
	release(t, store, alice, retaken)
	for _, local := range []string{"20:15:00", "20:40:00", "20:59:59"} {
		if claimed(claim(t, store, at(zone, "2026-11-05 "+local)), alice) {
			t.Fatalf("completed claim retaken at %s", local)
		}
	}
	if !claimed(claim(t, store, at(zone, "2026-11-06 20:05:00")), alice) {
		t.Fatal("the next day's reminder was suppressed by the completed claim")
	}
}

func TestReminderClaimLeaseDoesNotOutliveTheWindow(t *testing.T) {
	const zone = "Asia/Taipei"
	_, tx, store := reminderTx(t)
	alice := newTestUser(t, tx)
	save(t, store, alice, "20:00", zone, endpoint(t, 1), nil)
	if !claimed(claim(t, store, at(zone, "2026-11-05 20:58:00")), alice) {
		t.Fatal("alice not claimed at 20:58")
	}
	if claimed(claim(t, store, at(zone, "2026-11-05 21:03:00")), alice) {
		t.Fatal("abandoned claim retaken after the 60-minute window closed")
	}
}

func TestReminderTimeIsRemindedOncePerDay(t *testing.T) {
	const zone = "Asia/Taipei"
	_, tx, store := reminderTx(t)
	alice := newTestUser(t, tx)
	device := endpoint(t, 1)
	save(t, store, alice, "20:00", zone, device, nil)
	if !claimed(deliver(t, store, at(zone, "2026-11-05 20:05:00")), alice) {
		t.Fatal("alice not claimed at 20:05")
	}
	save(t, store, alice, "20:30", zone, device, nil)
	if !claimed(deliver(t, store, at(zone, "2026-11-05 20:31:00")), alice) {
		t.Fatal("moving the sent 20:00 reminder to 20:30 did not re-arm today")
	}
	save(t, store, alice, "20:00", zone, device, nil)
	if claimed(claim(t, store, at(zone, "2026-11-05 20:40:00")), alice) {
		t.Fatal("moving back to 20:00 inside its window resent it")
	}
	save(t, store, alice, "20:30", zone, device, nil)
	if claimed(claim(t, store, at(zone, "2026-11-05 20:45:00")), alice) {
		t.Fatal("moving back to 20:30 inside its window resent it")
	}
	save(t, store, alice, "20:50", zone, device, nil)
	if !claimed(deliver(t, store, at(zone, "2026-11-05 20:51:00")), alice) {
		t.Fatal("moving to a new 20:50 did not re-arm today")
	}
	save(t, store, alice, "20:00", zone, device, nil)
	if !claimed(claim(t, store, at(zone, "2026-11-06 20:05:00")), alice) {
		t.Fatal("the times sent on 2026-11-05 suppressed 2026-11-06")
	}
}

func TestReleaseReminderClaimKeepsOtherTimesOfTheDay(t *testing.T) {
	const zone = "Asia/Taipei"
	_, tx, store := reminderTx(t)
	alice := newTestUser(t, tx)
	device := endpoint(t, 1)
	save(t, store, alice, "20:00", zone, device, nil)
	if !claimed(deliver(t, store, at(zone, "2026-11-05 20:05:00")), alice) {
		t.Fatal("alice not claimed at 20:05")
	}
	save(t, store, alice, "20:30", zone, device, nil)
	failed := at(zone, "2026-11-05 20:31:00")
	if !claimed(claim(t, store, failed), alice) {
		t.Fatal("alice not claimed at 20:31")
	}
	release(t, store, alice, failed)
	if !claimed(deliver(t, store, at(zone, "2026-11-05 20:32:00")), alice) {
		t.Fatal("released 20:30 claim was not retried")
	}
	save(t, store, alice, "20:00", zone, device, nil)
	if claimed(claim(t, store, at(zone, "2026-11-05 20:33:00")), alice) {
		t.Fatal("releasing 20:30 forgot that 20:00 was sent")
	}
}

func TestReminderTimesAcrossMidnightAreKeptPerDay(t *testing.T) {
	const zone = "Europe/London"
	_, tx, store := reminderTx(t)
	alice := newTestUser(t, tx)
	device := endpoint(t, 1)
	save(t, store, alice, "23:30", zone, device, nil)
	if !claimed(deliver(t, store, at(zone, "2026-11-05 23:35:00")), alice) {
		t.Fatal("alice not claimed at 23:35")
	}
	save(t, store, alice, "00:05", zone, device, nil)
	if !claimed(deliver(t, store, at(zone, "2026-11-06 00:10:00")), alice) {
		t.Fatal("00:05 on 2026-11-06 not claimed")
	}
	save(t, store, alice, "23:30", zone, device, nil)
	if claimed(claim(t, store, at(zone, "2026-11-06 00:20:00")), alice) {
		t.Fatal("moving back to 23:30 at 00:20 resent the 2026-11-05 reminder")
	}
}

func TestReminderClaimsKeepOnlyRecentDays(t *testing.T) {
	const zone = "Asia/Taipei"
	_, tx, store := reminderTx(t)
	alice := newTestUser(t, tx)
	save(t, store, alice, "20:00", zone, endpoint(t, 1), nil)
	for _, day := range []string{"2026-11-03", "2026-11-04", "2026-11-05"} {
		if !claimed(deliver(t, store, at(zone, day+" 20:05:00")), alice) {
			t.Fatalf("alice not claimed on %s", day)
		}
	}
	if days := claimDays(t, tx, alice); days != "2026-11-04,2026-11-05" {
		t.Fatalf("claimed days kept = %s, want 2026-11-04,2026-11-05", days)
	}
}

func TestConcurrentClaimsRetakeAnAbandonedClaimOnce(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	store := NewStore(pool)
	user := newTestUser(t, pool)
	t.Cleanup(func() { _, _ = pool.Exec(ctx, "DELETE FROM users WHERE id = $1", user) })
	save(t, store, user, "20:00", "Asia/Taipei", endpoint(t, 1), nil)
	if !claimed(claim(t, store, at("Asia/Taipei", "2026-11-05 20:05:00")), user) {
		t.Fatal("user not claimed at 20:05")
	}

	nows := []time.Time{at("Asia/Taipei", "2026-11-05 20:11:00"), at("Asia/Taipei", "2026-11-05 20:11:01")}
	start := make(chan struct{})
	type result struct {
		ids []int64
		err error
	}
	results := make(chan result, len(nows))
	for _, now := range nows {
		go func() {
			<-start
			ids, err := store.ClaimDueReminders(ctx, now, lease)
			results <- result{ids, err}
		}()
	}
	close(start)
	hits := 0
	for range nows {
		got := <-results
		if got.err != nil {
			t.Fatal(got.err)
		}
		if claimed(got.ids, user) {
			hits++
		}
	}
	if hits != 1 {
		t.Fatalf("abandoned claim retaken by %d concurrent claims, want 1", hits)
	}
}
