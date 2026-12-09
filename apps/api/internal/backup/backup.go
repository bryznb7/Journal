package backup

import (
	"bytes"
	"encoding/json"
	"errors"
	"strconv"

	"daybook/api/internal/daily"
	"daybook/api/internal/envelope"
	"daybook/api/internal/postgres"
)

var ErrInvalidBackup = errors.New("invalid backup")

type invalidBackup struct{ message string }

func (err invalidBackup) Error() string { return err.message }
func (invalidBackup) Unwrap() error     { return ErrInvalidBackup }

func Parse(object map[string]json.RawMessage, today string) (postgres.BackupDocument, error) {
	version, _ := integer(object["schemaVersion"])
	topKeys := []string{"schemaVersion", "exportedAt", "dailyEntries", "thoughtTypes", "thoughts", "wishlistItems", "settings"}
	if !exactKeys(object, topKeys...) || version != postgres.BackupSchemaVersion {
		return postgres.BackupDocument{}, invalid("Unsupported backup schema.")
	}
	exportedAt, err := timestamp(object["exportedAt"])
	if err != nil {
		return postgres.BackupDocument{}, err
	}
	settings, err := parseSettings(object["settings"], today)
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
	}
	dates := map[string]bool{}
	for _, raw := range dailyValues {
		item, err := objectValue(raw, "Backup contains an invalid daily entry.", "date", "content", "words", "excerpt", "place", "createdAt", "updatedAt")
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
		content, excerpt, words, err := sealedText(item)
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		place, err := nullableSealed(item["place"], envelope.MaxPlaceBytes)
		if err != nil {
			return postgres.BackupDocument{}, invalid("Backup contains an invalid place.")
		}
		createdAt, err := timestamp(item["createdAt"])
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		updatedAt, err := timestamp(item["updatedAt"])
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		document.DailyEntries = append(document.DailyEntries, postgres.BackupDailyEntry{Date: date, Content: content, Words: words, Excerpt: excerpt, Place: place, CreatedAt: createdAt, UpdatedAt: updatedAt})
	}
	typeIDs := map[int64]bool{}
	for _, raw := range typeValues {
		item, err := objectValue(raw, "Backup contains an invalid thought type.", "id", "name")
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		id, err := identifier(item["id"])
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		name, err := sealed(item["name"], envelope.MaxNameBytes)
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		if typeIDs[id] {
			return postgres.BackupDocument{}, invalid("Backup contains duplicate or invalid thought types.")
		}
		typeIDs[id] = true
		document.ThoughtTypes = append(document.ThoughtTypes, postgres.BackupThoughtType{ID: id, Name: name})
	}
	thoughtIDs := map[int64]bool{}
	for _, raw := range thoughtValues {
		item, err := objectValue(raw, "Backup contains an invalid thought.", "id", "typeId", "title", "content", "words", "excerpt", "place", "createdAt", "updatedAt")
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
		title, err := nullableSealed(item["title"], envelope.MaxTitleBytes)
		if err != nil {
			return postgres.BackupDocument{}, invalid("Backup contains an invalid thought title.")
		}
		content, excerpt, words, err := sealedText(item)
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		place, err := nullableSealed(item["place"], envelope.MaxPlaceBytes)
		if err != nil {
			return postgres.BackupDocument{}, invalid("Backup contains an invalid place.")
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
		document.Thoughts = append(document.Thoughts, postgres.BackupThought{ID: id, TypeID: typeID, Title: title, Content: content, Words: words, Excerpt: excerpt, Place: place, CreatedAt: createdAt, UpdatedAt: updatedAt})
	}
	wishlistIDs := map[int64]bool{}
	for _, raw := range wishlistValues {
		keys := []string{"id", "title", "notes", "timeframe", "category", "progress", "startsOn", "endsOn", "completedAt", "droppedAt", "createdAt", "updatedAt"}
		item, err := objectValue(raw, "Backup contains an invalid wishlist item.", keys...)
		if err != nil {
			return postgres.BackupDocument{}, err
		}
		parsed, err := parseWishlist(item)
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

func parseSettings(raw json.RawMessage, today string) (postgres.Settings, error) {
	object, err := objectValue(raw, "Backup contains invalid settings.", "appearanceMode", "accentColor", "birthDate")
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
	if bytes.Equal(bytes.TrimSpace(object["birthDate"]), []byte("null")) {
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

func parseWishlist(item map[string]json.RawMessage) (postgres.BackupWishlistItem, error) {
	id, err := identifier(item["id"])
	if err != nil {
		return postgres.BackupWishlistItem{}, err
	}
	title, err := sealed(item["title"], envelope.MaxTitleBytes)
	if err != nil {
		return postgres.BackupWishlistItem{}, err
	}
	notes, ok := stringValue(item["notes"])
	if !ok || notes != "" && !envelope.Valid(notes, envelope.MaxDayBytes) {
		return postgres.BackupWishlistItem{}, invalid("Backup contains invalid text.")
	}
	timeframe, ok := stringValue(item["timeframe"])
	if !ok || timeframe != "custom" {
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
	if endsOn < startsOn {
		return postgres.BackupWishlistItem{}, invalid("Backup contains an invalid wishlist item.")
	}
	completedAt, err := nullableTimestamp(item["completedAt"])
	if err != nil {
		return postgres.BackupWishlistItem{}, err
	}
	progress := int32(0)
	category, err := sealed(item["category"], envelope.MaxNameBytes)
	if err != nil {
		return postgres.BackupWishlistItem{}, err
	}
	if json.Unmarshal(item["progress"], &progress) != nil || progress < 0 || progress > 100 {
		return postgres.BackupWishlistItem{}, invalid("Backup contains an invalid wishlist item.")
	}
	droppedAt, err := nullableTimestamp(item["droppedAt"])
	if err != nil || (completedAt != nil && droppedAt != nil) {
		return postgres.BackupWishlistItem{}, invalid("Backup contains an invalid wishlist item.")
	}
	createdAt, err := timestamp(item["createdAt"])
	if err != nil {
		return postgres.BackupWishlistItem{}, err
	}
	updatedAt, err := timestamp(item["updatedAt"])
	if err != nil {
		return postgres.BackupWishlistItem{}, err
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

func sealed(raw json.RawMessage, limit int) (string, error) {
	value, ok := stringValue(raw)
	if !ok || !envelope.Valid(value, limit) {
		return "", invalid("Backup contains invalid text.")
	}
	return value, nil
}

func nullableSealed(raw json.RawMessage, limit int) (*string, error) {
	if bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return nil, nil
	}
	value, err := sealed(raw, limit)
	return &value, err
}

func sealedText(item map[string]json.RawMessage) (string, string, int, error) {
	content, err := sealed(item["content"], envelope.MaxDayBytes)
	if err != nil {
		return "", "", 0, err
	}
	excerpt, err := sealed(item["excerpt"], envelope.MaxExcerptBytes)
	if err != nil {
		return "", "", 0, err
	}
	words, ok := envelope.Words(item, "words")
	if !ok {
		return "", "", 0, invalid("Backup contains invalid text.")
	}
	return content, excerpt, words, nil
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
	if _, ok := daily.Timestamp(value); !ok {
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

func invalid(message string) error { return invalidBackup{message: message} }
