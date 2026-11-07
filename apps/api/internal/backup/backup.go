package backup

import (
	"bytes"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf16"

	"daybook/api/internal/daily"
	"daybook/api/internal/postgres"
)

const maxTextLength = 2 * 1024 * 1024

var ErrInvalidBackup = errors.New("invalid backup")

type invalidBackup struct{ message string }

func (err invalidBackup) Error() string { return err.message }
func (invalidBackup) Unwrap() error     { return ErrInvalidBackup }

func Parse(object map[string]json.RawMessage, today string) (postgres.BackupDocument, error) {
	version, ok := integer(object["schemaVersion"])
	legacy := ok && version == 1
	topKeys := []string{"schemaVersion", "exportedAt", "dailyEntries", "thoughtTypes", "thoughts", "wishlistItems"}
	if !legacy {
		topKeys = append(topKeys, "settings")
	}
	if version >= 5 {
		topKeys = append(topKeys, "moods")
	}
	if !exactKeys(object, topKeys...) || version < 1 || version > 5 {
		return postgres.BackupDocument{}, invalid("Unsupported backup schema.")
	}
	exportedAt, err := timestamp(object["exportedAt"])
	if err != nil {
		return postgres.BackupDocument{}, err
	}
	settings, err := parseSettings(object["settings"], version, today)
	if err != nil {
		return postgres.BackupDocument{}, err
	}
	dailyValues, err := array(object["dailyEntries"])
	if err != nil {
		return postgres.BackupDocument{}, err
	}
	typeValues, err := array(object["thoughtTypes"])
	if err != nil {
		return postgres.BackupDocument{}, err
	}
	thoughtValues, err := array(object["thoughts"])
	if err != nil {
		return postgres.BackupDocument{}, err
	}
	wishlistValues, err := array(object["wishlistItems"])
	if err != nil {
		return postgres.BackupDocument{}, err
	}
	document := postgres.BackupDocument{
		SchemaVersion: version, ExportedAt: exportedAt, Settings: settings,
		DailyEntries: make([]postgres.BackupDailyEntry, 0, len(dailyValues)), ThoughtTypes: make([]postgres.BackupThoughtType, 0, len(typeValues)),
		Thoughts: make([]postgres.BackupThought, 0, len(thoughtValues)), WishlistItems: make([]postgres.BackupWishlistItem, 0, len(wishlistValues)),
		Moods: make([]postgres.BackupMood, 0),
	}
	if version >= 5 {
		moodValues, err := array(object["moods"])
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		moodDates := map[string]bool{}
		for _, raw := range moodValues {
			item, err := objectValue(raw, "Backup contains an invalid mood.", "date", "mood", "updatedAt")
			if err != nil {
				return postgres.BackupDocument{}, err
			}
			date, dateErr := date(item["date"])
			mood, ok := integer(item["mood"])
			updatedAt, timeErr := timestamp(item["updatedAt"])
			if dateErr != nil || !ok || mood < 1 || mood > 5 || timeErr != nil {
				return postgres.BackupDocument{}, invalid("Backup contains an invalid mood.")
			}
			if moodDates[date] {
				return postgres.BackupDocument{}, invalid("Backup contains duplicate moods.")
			}
			moodDates[date] = true
			document.Moods = append(document.Moods, postgres.BackupMood{Date: date, Mood: mood, UpdatedAt: updatedAt})
		}
	}
	dates := map[string]bool{}
	for _, raw := range dailyValues {
		item, err := objectValue(raw, "Backup contains an invalid daily entry.", "date", "content", "createdAt", "updatedAt")
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		date, err := date(item["date"])
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		if dates[date] {
			return postgres.BackupDocument{}, invalid("Backup contains duplicate daily entries.")
		}
		dates[date] = true
		content, err := text(item["content"], maxTextLength)
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		createdAt, err := timestamp(item["createdAt"])
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		updatedAt, err := timestamp(item["updatedAt"])
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		document.DailyEntries = append(document.DailyEntries, postgres.BackupDailyEntry{Date: date, Content: content, CreatedAt: createdAt, UpdatedAt: updatedAt})
	}
	typeIDs, typeNames := map[int64]bool{}, map[string]bool{}
	for _, raw := range typeValues {
		item, err := objectValue(raw, "Backup contains an invalid thought type.", "id", "name")
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		id, err := identifier(item["id"])
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		name, err := text(item["name"], 50)
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		if name == "" || name != trim(name) || typeIDs[id] || typeNames[asciiKey(name)] {
			return postgres.BackupDocument{}, invalid("Backup contains duplicate or invalid thought types.")
		}
		typeIDs[id], typeNames[asciiKey(name)] = true, true
		document.ThoughtTypes = append(document.ThoughtTypes, postgres.BackupThoughtType{ID: id, Name: name})
	}
	thoughtIDs := map[int64]bool{}
	for _, raw := range thoughtValues {
		item, err := objectValue(raw, "Backup contains an invalid thought.", "id", "typeId", "title", "content", "createdAt", "updatedAt")
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		id, err := identifier(item["id"])
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		typeID, err := nullableID(item["typeId"])
		if err != nil || thoughtIDs[id] || (typeID != nil && !typeIDs[*typeID]) {
			return postgres.BackupDocument{}, invalid("Backup contains duplicate thoughts or missing thought types.")
		}
		title, err := nullableText(item["title"], 200)
		if err != nil {
			return postgres.BackupDocument{}, invalid("Backup contains an invalid thought title.")
		}
		content, err := text(item["content"], maxTextLength)
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		createdAt, err := timestamp(item["createdAt"])
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		updatedAt, err := timestamp(item["updatedAt"])
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		thoughtIDs[id] = true
		document.Thoughts = append(document.Thoughts, postgres.BackupThought{ID: id, TypeID: typeID, Title: title, Content: content, CreatedAt: createdAt, UpdatedAt: updatedAt})
	}
	wishlistIDs := map[int64]bool{}
	for _, raw := range wishlistValues {
		keys := []string{"id", "title", "notes", "timeframe", "category", "progress", "startsOn", "endsOn", "completedAt", "droppedAt", "createdAt", "updatedAt"}
		if legacy {
			keys = []string{"id", "title", "notes", "timeframe", "startsOn", "endsOn", "completedAt", "createdAt", "updatedAt"}
		}
		item, err := objectValue(raw, "Backup contains an invalid wishlist item.", keys...)
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		parsed, err := parseWishlist(item, legacy)
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		if wishlistIDs[parsed.ID] {
			return postgres.BackupDocument{}, invalid("Backup contains an invalid wishlist item.")
		}
		wishlistIDs[parsed.ID] = true
		document.WishlistItems = append(document.WishlistItems, parsed)
	}
	return document, nil
}

func parseSettings(raw json.RawMessage, version int, today string) (postgres.Settings, error) {
	if version == 1 {
		return postgres.Settings{AppearanceMode: "system", AccentColor: "green"}, nil
	}
	keys := []string{"appearanceMode", "accentColor"}
	if version >= 3 {
		keys = append(keys, "birthDate")
	}
	object, err := objectValue(raw, "Backup contains invalid settings.", keys...)
	if err != nil {
		return postgres.Settings{}, err
	}
	appearance, ok := stringValue(object["appearanceMode"])
	if !ok || (appearance != "light" && appearance != "dark" && appearance != "system") {
		return postgres.Settings{}, invalid("Backup contains invalid settings.")
	}
	accent, ok := stringValue(object["accentColor"])
	if !ok || (accent != "green" && accent != "blue" && accent != "plum" && accent != "terracotta" && accent != "gold") {
		return postgres.Settings{}, invalid("Backup contains invalid settings.")
	}
	settings := postgres.Settings{AppearanceMode: appearance, AccentColor: accent}
	if version < 3 || bytes.Equal(bytes.TrimSpace(object["birthDate"]), []byte("null")) {
		return settings, nil
	}
	birthDate, ok := stringValue(object["birthDate"])
	if !ok {
		return postgres.Settings{}, invalid("Invalid birth date.")
	}
	if _, err := daily.Date(birthDate); err != nil {
		return postgres.Settings{}, invalid("Invalid birth date.")
	}
	if birthDate > today {
		return postgres.Settings{}, invalid("Birth date cannot be in the future.")
	}
	settings.BirthDate = &birthDate
	return settings, nil
}

func parseWishlist(item map[string]json.RawMessage, legacy bool) (postgres.BackupWishlistItem, error) {
	id, err := identifier(item["id"])
	if err != nil {
		return postgres.BackupWishlistItem{}, err
	}
	title, err := text(item["title"], 200)
	if err != nil {
		return postgres.BackupWishlistItem{}, err
	}
	notes, err := text(item["notes"], maxTextLength)
	if err != nil {
		return postgres.BackupWishlistItem{}, err
	}
	timeframe, ok := stringValue(item["timeframe"])
	if !ok || (timeframe != "day" && timeframe != "week" && timeframe != "year" && timeframe != "custom") {
		return postgres.BackupWishlistItem{}, invalid("Backup contains an invalid wishlist item.")
	}
	startsOn, err := date(item["startsOn"])
	if err != nil {
		return postgres.BackupWishlistItem{}, err
	}
	endsOn, err := date(item["endsOn"])
	if err != nil {
		return postgres.BackupWishlistItem{}, err
	}
	if endsOn < startsOn || (timeframe != "custom" && endsOn != presetEnd(timeframe, startsOn)) {
		return postgres.BackupWishlistItem{}, invalid("Backup contains an invalid wishlist item.")
	}
	completedAt, err := nullableTimestamp(item["completedAt"])
	if err != nil {
		return postgres.BackupWishlistItem{}, err
	}
	category, progress := "Uncategorized", int32(0)
	var droppedAt *string
	if legacy {
		if completedAt != nil {
			progress = 100
		}
	} else {
		category, err = text(item["category"], 50)
		if err != nil {
			return postgres.BackupWishlistItem{}, err
		}
		category = trim(category)
		if category == "" || json.Unmarshal(item["progress"], &progress) != nil || progress < 0 || progress > 100 {
			return postgres.BackupWishlistItem{}, invalid("Backup contains an invalid wishlist item.")
		}
		droppedAt, err = nullableTimestamp(item["droppedAt"])
		if err != nil || (completedAt != nil && droppedAt != nil) {
			return postgres.BackupWishlistItem{}, invalid("Backup contains an invalid wishlist item.")
		}
	}
	createdAt, err := timestamp(item["createdAt"])
	if err != nil {
		return postgres.BackupWishlistItem{}, err
	}
	updatedAt, err := timestamp(item["updatedAt"])
	if err != nil {
		return postgres.BackupWishlistItem{}, err
	}
	if trim(title) == "" {
		return postgres.BackupWishlistItem{}, invalid("Backup contains an invalid wishlist item.")
	}
	return postgres.BackupWishlistItem{ID: id, Title: title, Notes: notes, Timeframe: "custom", Category: category, Progress: progress, StartsOn: startsOn, EndsOn: endsOn, CompletedAt: completedAt, DroppedAt: droppedAt, CreatedAt: createdAt, UpdatedAt: updatedAt}, nil
}

func exactKeys(object map[string]json.RawMessage, keys ...string) bool {
	if len(object) != len(keys) {
		return false
	}
	for _, key := range keys {
		if _, ok := object[key]; !ok {
			return false
		}
	}
	return true
}

func objectValue(raw json.RawMessage, message string, keys ...string) (map[string]json.RawMessage, error) {
	var object map[string]json.RawMessage
	if json.Unmarshal(raw, &object) != nil || object == nil || !exactKeys(object, keys...) {
		return nil, invalid(message)
	}
	return object, nil
}

func array(raw json.RawMessage) ([]json.RawMessage, error) {
	if len(bytes.TrimSpace(raw)) == 0 || bytes.TrimSpace(raw)[0] != '[' {
		return nil, invalid("Backup contains invalid data arrays.")
	}
	var values []json.RawMessage
	if json.Unmarshal(raw, &values) != nil {
		return nil, invalid("Backup contains invalid data arrays.")
	}
	return values, nil
}

func integer(raw json.RawMessage) (int, bool) {
	var value int
	return value, json.Unmarshal(raw, &value) == nil
}

func identifier(raw json.RawMessage) (int64, error) {
	value, err := strconv.ParseInt(string(raw), 10, 64)
	if err != nil || value < 1 || value > 9007199254740991 {
		return 0, invalid("Backup contains an invalid identifier.")
	}
	return value, nil
}

func nullableID(raw json.RawMessage) (*int64, error) {
	if bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return nil, nil
	}
	value, err := identifier(raw)
	return &value, err
}

func stringValue(raw json.RawMessage) (string, bool) {
	var value string
	return value, json.Unmarshal(raw, &value) == nil
}

func text(raw json.RawMessage, limit int) (string, error) {
	value, ok := stringValue(raw)
	if !ok || utf16Length(value) > limit {
		return "", invalid("Backup contains invalid text.")
	}
	return value, nil
}

func nullableText(raw json.RawMessage, limit int) (*string, error) {
	if bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return nil, nil
	}
	value, err := text(raw, limit)
	return &value, err
}

func date(raw json.RawMessage) (string, error) {
	value, ok := stringValue(raw)
	if !ok {
		return "", invalid("Backup contains an invalid date.")
	}
	if _, err := daily.Date(value); err != nil {
		return "", invalid("Backup contains an invalid date.")
	}
	return value, nil
}

func timestamp(raw json.RawMessage) (string, error) {
	value, ok := stringValue(raw)
	if !ok {
		return "", invalid("Backup contains an invalid timestamp.")
	}
	parsed, err := time.Parse("2006-01-02T15:04:05.000Z", value)
	if err != nil || parsed.UTC().Format("2006-01-02T15:04:05.000Z") != value {
		return "", invalid("Backup contains an invalid timestamp.")
	}
	return value, nil
}

func nullableTimestamp(raw json.RawMessage) (*string, error) {
	if bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return nil, nil
	}
	value, err := timestamp(raw)
	return &value, err
}

func presetEnd(timeframe, startsOn string) string {
	start, _ := time.Parse(time.DateOnly, startsOn)
	switch timeframe {
	case "day":
		return startsOn
	case "week":
		return start.AddDate(0, 0, 6).Format(time.DateOnly)
	case "year":
		return start.AddDate(1, 0, -1).Format(time.DateOnly)
	default:
		return ""
	}
}

func utf16Length(value string) int {
	length := 0
	for _, character := range value {
		length += utf16.RuneLen(character)
	}
	return length
}

func trim(value string) string {
	return strings.TrimFunc(value, func(r rune) bool { return unicode.IsSpace(r) || r == '\ufeff' })
}

func asciiKey(value string) string {
	return strings.Map(func(r rune) rune {
		if r >= 'A' && r <= 'Z' {
			return r + ('a' - 'A')
		}
		return r
	}, value)
}

func invalid(message string) error { return invalidBackup{message: message} }
