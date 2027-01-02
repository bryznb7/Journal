package postgres

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand/v2"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"nowment/api/internal/daily"
	"nowment/api/internal/envelope"
	"nowment/api/internal/thoughts"
	"nowment/api/internal/wishlist"
)

type markedRow struct {
	list string
	key  any
	row  any
}

func markedRows(document BackupDocument) []markedRow {
	rows := []markedRow{}
	for _, row := range document.DailyEntries {
		rows = append(rows, markedRow{"dailyEntries", row.Date, row})
	}
	for _, row := range document.ThoughtTypes {
		rows = append(rows, markedRow{"thoughtTypes", row.ID, row})
	}
	for _, row := range document.Thoughts {
		rows = append(rows, markedRow{"thoughts", row.ID, row})
	}
	for _, row := range document.WishlistItems {
		rows = append(rows, markedRow{"wishlistItems", row.ID, row})
	}
	return rows
}

func rowHashes(document BackupDocument) []uint32 {
	hashes := []uint32{}
	for _, row := range markedRows(document) {
		hashes = append(hashes, backupRowHash(backupRowMark(row.list, row.row)))
	}
	return hashes
}

func rowsDigest(document BackupDocument) string {
	digest := sha256.New()
	for _, row := range markedRows(document) {
		digest.Write(backupRowMark(row.list, row.row))
	}
	return base64.RawURLEncoding.EncodeToString(digest.Sum(nil))
}

func applyBackupChanges(saved BackupDocument, changes BackupChanges) BackupDocument {
	merged := changes.BackupDocument
	for index, row := range markedRows(saved) {
		if slices.Contains(changes.Removed, index) {
			continue
		}
		switch value := row.row.(type) {
		case BackupDailyEntry:
			merged.DailyEntries = append(merged.DailyEntries, value)
		case BackupThoughtType:
			merged.ThoughtTypes = append(merged.ThoughtTypes, value)
		case BackupThought:
			merged.Thoughts = append(merged.Thoughts, value)
		case BackupWishlistItem:
			merged.WishlistItems = append(merged.WishlistItems, value)
		}
	}
	slices.SortFunc(merged.DailyEntries, func(a, b BackupDailyEntry) int { return strings.Compare(a.Date, b.Date) })
	slices.SortFunc(merged.ThoughtTypes, func(a, b BackupThoughtType) int { return int(a.ID - b.ID) })
	slices.SortFunc(merged.Thoughts, func(a, b BackupThought) int { return int(a.ID - b.ID) })
	slices.SortFunc(merged.WishlistItems, func(a, b BackupWishlistItem) int { return int(a.ID - b.ID) })
	return merged
}

func TestBackupChangesRebuildAFreshBackup(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	for seed := uint64(1); seed <= 3; seed++ {
		random := rand.New(rand.NewPCG(seed, seed))
		userID, other := newTestUser(t, pool), newTestUser(t, pool)
		t.Cleanup(func() {
			_, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id = ANY($1)", []int64{userID, other})
		})
		store := NewStore(pool)
		clock := time.Date(2026, 9, 1, 8, 0, 0, 0, time.UTC)
		text := func() string {
			raw := make([]byte, envelopeHeader+random.IntN(90))
			for index := range raw {
				raw[index] = byte(random.UintN(256))
			}
			return envelope.Prefix + base64.RawURLEncoding.EncodeToString(raw)
		}
		maybe := func() *string {
			if random.IntN(3) == 0 {
				return nil
			}
			value := text()
			return &value
		}
		day := func() string { return fmt.Sprintf("2026-08-%02d", 1+random.IntN(28)) }
		export := func() BackupDocument {
			document, err := store.ExportBackup(ctx, userID, clock)
			if err != nil {
				t.Fatal(err)
			}
			return document
		}
		typeID := func() *int64 {
			if types := export().ThoughtTypes; len(types) > 0 && random.IntN(4) > 0 {
				return &types[random.IntN(len(types))].ID
			}
			return nil
		}
		thought := func() thoughts.Input {
			return thoughts.Input{TypeID: typeID(), Title: maybe(), Content: text(), Excerpt: text(), Words: random.IntN(50)}
		}
		wish := func() wishlist.Input {
			return wishlist.Input{Title: text(), Notes: []string{"", text()}[random.IntN(2)], Category: text(), Progress: int32(random.IntN(99)), StartsOn: "2026-08-01", EndsOn: day()}
		}
		pick := func(count int, run func(int) error) error {
			if count == 0 {
				return nil
			}
			return run(random.IntN(count))
		}
		operations := map[string]func(BackupDocument) error{
			"save day": func(BackupDocument) error {
				_, err := store.SaveDailyEntry(ctx, userID, day(), daily.Sealed{Content: text(), Excerpt: text(), Words: random.IntN(50)}, nil, true, clock)
				return err
			},
			"day place": func(BackupDocument) error { return store.SetDayPlace(ctx, userID, day(), maybe(), clock) },
			"add thought": func(BackupDocument) error {
				_, err := store.CreateThought(ctx, userID, thought(), clock)
				return err
			},
			"edit thought": func(now BackupDocument) error {
				return pick(len(now.Thoughts), func(index int) error {
					_, err := store.UpdateThought(ctx, userID, now.Thoughts[index].ID, thought(), clock)
					return err
				})
			},
			"thought place": func(now BackupDocument) error {
				return pick(len(now.Thoughts), func(index int) error { return store.SetThoughtPlace(ctx, userID, now.Thoughts[index].ID, maybe()) })
			},
			"delete thought": func(now BackupDocument) error {
				return pick(len(now.Thoughts), func(index int) error { return store.DeleteThought(ctx, userID, now.Thoughts[index].ID) })
			},
			"add type": func(BackupDocument) error {
				_, err := store.CreateThoughtType(ctx, userID, text())
				return err
			},
			"rename type": func(now BackupDocument) error {
				return pick(len(now.ThoughtTypes), func(index int) error {
					_, err := store.RenameThoughtType(ctx, userID, now.ThoughtTypes[index].ID, text())
					return err
				})
			},
			"delete type": func(now BackupDocument) error {
				return pick(len(now.ThoughtTypes), func(index int) error { return store.DeleteThoughtType(ctx, userID, now.ThoughtTypes[index].ID) })
			},
			"add goal": func(BackupDocument) error {
				_, err := store.CreateWishlistItem(ctx, userID, wish(), clock, "2026-09-01")
				return err
			},
			"edit goal": func(now BackupDocument) error {
				return pick(len(now.WishlistItems), func(index int) error {
					_, err := store.UpdateWishlistItem(ctx, userID, now.WishlistItems[index].ID, wish(), clock, "2026-09-01")
					return err
				})
			},
			"delete goal": func(now BackupDocument) error {
				return pick(len(now.WishlistItems), func(index int) error { return store.DeleteWishlistItem(ctx, userID, now.WishlistItems[index].ID) })
			},
			"settings": func(BackupDocument) error {
				birth := day()
				_, err := store.UpdateSettings(ctx, userID, SettingsUpdate{AppearanceMode: []string{"light", "dark"}[random.IntN(2)], AccentColor: "green", BirthDate: &birth, SetBirthDate: true})
				return err
			},
			"plain day": func(BackupDocument) error {
				_, err := pool.Exec(ctx, "UPDATE daily_entries SET content = $3, excerpt = $3 WHERE user_id = $1 AND date = $2", userID, day(), fmt.Sprintf("A plain day from before, ünsealed %d", random.IntN(9)))
				return err
			},
			"restore": func(now BackupDocument) error {
				if random.IntN(6) > 0 {
					return nil
				}
				_, err := store.RestoreBackup(ctx, userID, now)
				return err
			},
			"another account": func(BackupDocument) error {
				_, err := store.CreateThought(ctx, other, thoughts.Input{Content: text(), Excerpt: text()}, clock)
				return err
			},
		}
		names := []string{}
		for name := range operations {
			names = append(names, name)
		}
		slices.Sort(names)
		saved, savedVersion := export(), ""
		for step := range 150 {
			clock = clock.Add(time.Minute)
			ran := []string{}
			for range random.IntN(4) {
				name := names[random.IntN(len(names))]
				ran = append(ran, name)
				if err := operations[name](export()); err != nil {
					t.Fatalf("seed %d step %d %s: %v", seed, step, name, err)
				}
			}
			if _, err := pool.Exec(ctx, "UPDATE users SET content_rev = 7 WHERE id = $1", userID); err != nil {
				t.Fatal(err)
			}
			changes, version, err := store.BackupChanges(ctx, userID, rowHashes(saved), clock)
			if err != nil {
				t.Fatal(err)
			}
			fresh := export()
			merged := applyBackupChanges(saved, changes)
			if !reflect.DeepEqual(merged, fresh) || changes.Digest != rowsDigest(fresh) {
				t.Fatalf("seed %d step %d after %v: the rebuilt copy is not the fresh backup", seed, step, ran)
			}
			if want, err := store.BackupVersion(ctx, userID); err != nil || version != want {
				t.Fatalf("version = %s, want %s, %v", version, want, err)
			}
			saved.ExportedAt = fresh.ExportedAt
			if version == savedVersion && !reflect.DeepEqual(saved, fresh) {
				t.Fatalf("seed %d step %d after %v: another journal at the same revision has the version %s", seed, step, ran, version)
			}
			if len(ran) == 0 && step > 0 && version != savedVersion {
				t.Fatalf("seed %d step %d: an unchanged journal has another version", seed, step)
			}
			if len(ran) == 0 && len(changes.DailyEntries)+len(changes.ThoughtTypes)+len(changes.Thoughts)+len(changes.WishlistItems)+len(changes.Removed) > 0 {
				t.Fatalf("seed %d step %d: an unchanged journal sent rows", seed, step)
			}
			saved, savedVersion = merged, version
		}
	}
}

func TestBackupRowMarkSeesAChangeInEveryField(t *testing.T) {
	for _, row := range []any{BackupDailyEntry{}, BackupThoughtType{}, BackupThought{}, BackupWishlistItem{}} {
		shape := reflect.TypeOf(row)
		for index := range shape.NumField() {
			seen := map[string]string{}
			note := func(name string, set func(reflect.Value)) {
				value := reflect.New(shape).Elem()
				set(value.Field(index))
				mark := string(backupRowMark("list", value.Interface()))
				if earlier, ok := seen[mark]; ok {
					t.Errorf("%s.%s: %s and %s look the same", shape.Name(), shape.Field(index).Name, earlier, name)
				}
				seen[mark] = name
			}
			kind, pointer := shape.Field(index).Type, false
			if kind.Kind() == reflect.Pointer {
				kind, pointer = kind.Elem(), true
				note("nil", func(reflect.Value) {})
			}
			variants := []any{"", "plain", "plain with another end", sealWith('a', "one"), sealWith('b', "one")}
			switch kind.Kind() {
			case reflect.String:
			case reflect.Int, reflect.Int32, reflect.Int64:
				variants = []any{0, 1, -1}
			default:
				t.Fatalf("%s.%s is a %s: check that rowMark in the web app writes it as Go does", shape.Name(), shape.Field(index).Name, kind)
			}
			for _, variant := range variants {
				note(fmt.Sprintf("%#v", variant), func(field reflect.Value) {
					if pointer {
						field.Set(reflect.New(kind))
						field = field.Elem()
					}
					field.Set(reflect.ValueOf(variant).Convert(kind))
				})
			}
		}
	}
}

func TestBackupRowHashesMatchTheSharedSample(t *testing.T) {
	data, err := os.ReadFile("testdata/backup-changes.json")
	if err != nil {
		t.Fatal(err)
	}
	var sample struct {
		Document BackupDocument
		Hashes   []uint32
		Digest   string
	}
	if err := json.Unmarshal(data, &sample); err != nil {
		t.Fatal(err)
	}
	filled := map[string]bool{}
	for _, row := range markedRows(sample.Document) {
		value := reflect.ValueOf(row.row)
		for index := range value.NumField() {
			name := row.list + "." + value.Type().Field(index).Name
			filled[name] = filled[name] || !value.Field(index).IsZero()
		}
	}
	for name, ok := range filled {
		if !ok {
			t.Errorf("the sample has no value for %s, so the web app is not checked on it", name)
		}
	}
	if hashes, digest := rowHashes(sample.Document), rowsDigest(sample.Document); !slices.Equal(hashes, sample.Hashes) || digest != sample.Digest {
		t.Fatalf("hashes = %v, digest = %s", hashes, digest)
	}
}

func TestBackupChangesRefuseMoreThanTheirLimit(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	userID := newTestUser(t, pool)
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id = $1", userID) })
	store := NewStore(pool)
	if _, err := pool.Exec(ctx, `INSERT INTO daily_entries (user_id, date, content, created_at, updated_at)
		SELECT $1, date '2026-01-01' + day, 'e1.' || repeat(md5(day::text), 65000), now(), now() FROM generate_series(1, 5) AS day`, userID); err != nil {
		t.Fatal(err)
	}
	if _, _, err := store.BackupChanges(ctx, userID, nil, time.Now()); !errors.Is(err, ErrTooManyBackupChanges) {
		t.Fatalf("five large days = %v", err)
	}
	saved, err := store.ExportBackup(ctx, userID, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if changes, _, err := store.BackupChanges(ctx, userID, rowHashes(saved)[1:], time.Now()); err != nil || len(changes.DailyEntries) != 1 {
		t.Fatalf("one large day = %d days, %v", len(changes.DailyEntries), err)
	}
}
