package migration

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"hash"
	"io"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	timestampLayout = "2006-01-02T15:04:05.000Z"
	maxSafeID       = int64(9007199254740991)
	maxTextLength   = 2 * 1024 * 1024
)

var reportTableNames = [...]string{"users", "app_settings", "daily_entries", "thought_types", "thoughts", "wishlist_items"}

type Document struct {
	FormatVersion       int    `json:"formatVersion"`
	SQLiteSchemaVersion int    `json:"sqliteSchemaVersion"`
	ExportedAt          string `json:"exportedAt"`
	Tables              Tables `json:"tables"`
}

type Tables struct {
	Users         []User         `json:"users"`
	AppSettings   []AppSettings  `json:"appSettings"`
	DailyEntries  []DailyEntry   `json:"dailyEntries"`
	ThoughtTypes  []ThoughtType  `json:"thoughtTypes"`
	Thoughts      []Thought      `json:"thoughts"`
	WishlistItems []WishlistItem `json:"wishlistItems"`
}

type User struct {
	ID          int64  `json:"id"`
	ClerkUserID string `json:"clerkUserId"`
	CreatedAt   string `json:"createdAt"`
}

type AppSettings struct {
	UserID         int64   `json:"userId"`
	AppearanceMode string  `json:"appearanceMode"`
	AccentColor    string  `json:"accentColor"`
	BirthDate      *string `json:"birthDate"`
}

type DailyEntry struct {
	UserID    int64  `json:"userId"`
	Date      string `json:"date"`
	Content   string `json:"content"`
	CreatedAt string `json:"createdAt"`
	UpdatedAt string `json:"updatedAt"`
}

type ThoughtType struct {
	ID     int64  `json:"id"`
	UserID int64  `json:"userId"`
	Name   string `json:"name"`
}

type Thought struct {
	ID        int64   `json:"id"`
	UserID    int64   `json:"userId"`
	TypeID    *int64  `json:"typeId"`
	Title     *string `json:"title"`
	Content   string  `json:"content"`
	CreatedAt string  `json:"createdAt"`
	UpdatedAt string  `json:"updatedAt"`
}

type WishlistItem struct {
	ID          int64   `json:"id"`
	UserID      int64   `json:"userId"`
	Title       string  `json:"title"`
	Notes       string  `json:"notes"`
	Timeframe   string  `json:"timeframe"`
	StartsOn    string  `json:"startsOn"`
	EndsOn      string  `json:"endsOn"`
	CompletedAt *string `json:"completedAt"`
	Category    string  `json:"category"`
	Progress    int32   `json:"progress"`
	DroppedAt   *string `json:"droppedAt"`
	CreatedAt   string  `json:"createdAt"`
	UpdatedAt   string  `json:"updatedAt"`
}

type TableDigest struct {
	Count  int    `json:"count"`
	SHA256 string `json:"sha256"`
}

type UserReport struct {
	UserID int64                  `json:"userId"`
	Tables map[string]TableDigest `json:"tables"`
}

type Report struct {
	Users []UserReport `json:"users"`
}

func Decode(reader io.Reader) (Document, error) {
	encoded, err := io.ReadAll(reader)
	if err != nil {
		return Document{}, errors.New("decode migration document: read input")
	}
	if !validJSONUnicode(encoded) {
		return Document{}, errors.New("decode migration document: invalid JSON")
	}
	if err := rejectDuplicateMembers(encoded); err != nil {
		return Document{}, errors.New("decode migration document: invalid JSON")
	}
	if !exactWireKeys(encoded) {
		return Document{}, errors.New("decode migration document: invalid shape")
	}
	if !completeWireDocument(encoded) {
		return Document{}, errors.New("decode migration document: invalid shape")
	}

	var document Document
	decoder := json.NewDecoder(bytes.NewReader(encoded))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&document); err != nil {
		return Document{}, errors.New("decode migration document: invalid shape")
	}
	if err := decoder.Decode(&struct{}{}); err != io.EOF {
		return Document{}, errors.New("migration document contains trailing JSON")
	}
	return document, nil
}

func validJSONUnicode(encoded []byte) bool {
	if !utf8.Valid(encoded) {
		return false
	}
	for index := 0; index < len(encoded); index++ {
		if encoded[index] != '"' {
			continue
		}
		for index++; index < len(encoded) && encoded[index] != '"'; index++ {
			if encoded[index] != '\\' {
				continue
			}
			index++
			if index >= len(encoded) {
				return false
			}
			if encoded[index] != 'u' {
				continue
			}
			code, ok := unicodeEscape(encoded, index+1)
			if !ok {
				return false
			}
			index += 4
			if code >= 0xdc00 && code <= 0xdfff {
				return false
			}
			if code < 0xd800 || code > 0xdbff {
				continue
			}
			if index+6 >= len(encoded) || encoded[index+1] != '\\' || encoded[index+2] != 'u' {
				return false
			}
			low, ok := unicodeEscape(encoded, index+3)
			if !ok || low < 0xdc00 || low > 0xdfff {
				return false
			}
			index += 6
		}
	}
	return true
}

func unicodeEscape(encoded []byte, start int) (uint16, bool) {
	if start+4 > len(encoded) {
		return 0, false
	}
	var value uint16
	for _, character := range encoded[start : start+4] {
		value <<= 4
		switch {
		case character >= '0' && character <= '9':
			value += uint16(character - '0')
		case character >= 'a' && character <= 'f':
			value += uint16(character-'a') + 10
		case character >= 'A' && character <= 'F':
			value += uint16(character-'A') + 10
		default:
			return 0, false
		}
	}
	return value, true
}

func exactWireKeys(encoded []byte) bool {
	var root map[string]json.RawMessage
	if json.Unmarshal(encoded, &root) != nil || !exactKeys(root, "formatVersion", "sqliteSchemaVersion", "exportedAt", "tables") {
		return false
	}
	var tables map[string]json.RawMessage
	if json.Unmarshal(root["tables"], &tables) != nil || !exactKeys(tables, "users", "appSettings", "dailyEntries", "thoughtTypes", "thoughts", "wishlistItems") {
		return false
	}
	return exactRowKeys(tables["users"], "id", "clerkUserId", "createdAt") &&
		exactRowKeys(tables["appSettings"], "userId", "appearanceMode", "accentColor", "birthDate") &&
		exactRowKeys(tables["dailyEntries"], "userId", "date", "content", "createdAt", "updatedAt") &&
		exactRowKeys(tables["thoughtTypes"], "id", "userId", "name") &&
		exactRowKeys(tables["thoughts"], "id", "userId", "typeId", "title", "content", "createdAt", "updatedAt") &&
		exactRowKeys(tables["wishlistItems"], "id", "userId", "title", "notes", "timeframe", "startsOn", "endsOn", "completedAt", "category", "progress", "droppedAt", "createdAt", "updatedAt")
}

func exactRowKeys(encoded json.RawMessage, allowed ...string) bool {
	var rows []map[string]json.RawMessage
	if json.Unmarshal(encoded, &rows) != nil {
		return false
	}
	for _, row := range rows {
		if !exactKeys(row, allowed...) {
			return false
		}
	}
	return true
}

func exactKeys(object map[string]json.RawMessage, allowed ...string) bool {
	if len(object) != len(allowed) {
		return false
	}
	for _, key := range allowed {
		if _, ok := object[key]; !ok {
			return false
		}
	}
	return true
}

func Validate(document Document) error {
	if document.FormatVersion != 1 || document.SQLiteSchemaVersion != 5 || !canonicalTimestamp(document.ExportedAt) {
		return invalid("header")
	}

	users := make(map[int64]bool, len(document.Tables.Users))
	clerkIDs := make(map[string]bool, len(document.Tables.Users))
	for index, user := range document.Tables.Users {
		if !identifier(user.ID) || strings.Trim(user.ClerkUserID, " ") == "" || clerkIDs[user.ClerkUserID] || !canonicalTimestamp(user.CreatedAt) {
			return invalid("users")
		}
		if index > 0 && document.Tables.Users[index-1].ID >= user.ID {
			return invalid("users order")
		}
		users[user.ID], clerkIDs[user.ClerkUserID] = true, true
	}

	settingsUsers := make(map[int64]bool, len(document.Tables.AppSettings))
	for index, settings := range document.Tables.AppSettings {
		if !users[settings.UserID] || settingsUsers[settings.UserID] || !oneOf(settings.AppearanceMode, "light", "dark", "system") || !oneOf(settings.AccentColor, "green", "blue", "plum", "terracotta", "gold") || (settings.BirthDate != nil && !canonicalDate(*settings.BirthDate)) {
			return invalid("app_settings")
		}
		if index > 0 && document.Tables.AppSettings[index-1].UserID >= settings.UserID {
			return invalid("app_settings order")
		}
		settingsUsers[settings.UserID] = true
	}
	if len(settingsUsers) != len(users) {
		return invalid("app_settings")
	}

	dailyKeys := map[ownerDate]bool{}
	for index, entry := range document.Tables.DailyEntries {
		key := ownerDate{entry.UserID, entry.Date}
		if !users[entry.UserID] || dailyKeys[key] || !canonicalDate(entry.Date) || !text(entry.Content, maxTextLength) || !canonicalTimestamp(entry.CreatedAt) || !canonicalTimestamp(entry.UpdatedAt) {
			return invalid("daily_entries")
		}
		if index > 0 && !pairBefore(document.Tables.DailyEntries[index-1].UserID, document.Tables.DailyEntries[index-1].Date, entry.UserID, entry.Date) {
			return invalid("daily_entries order")
		}
		dailyKeys[key] = true
	}

	typeOwners := make(map[int64]int64, len(document.Tables.ThoughtTypes))
	typeNames := map[ownerName]bool{}
	for index, thoughtType := range document.Tables.ThoughtTypes {
		nameKey := ownerName{thoughtType.UserID, asciiFold(thoughtType.Name)}
		if !identifier(thoughtType.ID) || !users[thoughtType.UserID] || typeOwners[thoughtType.ID] != 0 || typeNames[nameKey] || strings.Trim(thoughtType.Name, " ") == "" || !text(thoughtType.Name, 50) {
			return invalid("thought_types")
		}
		if index > 0 && !idPairBefore(document.Tables.ThoughtTypes[index-1].UserID, document.Tables.ThoughtTypes[index-1].ID, thoughtType.UserID, thoughtType.ID) {
			return invalid("thought_types order")
		}
		typeOwners[thoughtType.ID], typeNames[nameKey] = thoughtType.UserID, true
	}

	thoughtIDs := map[int64]bool{}
	for index, thought := range document.Tables.Thoughts {
		if !identifier(thought.ID) || !users[thought.UserID] || thoughtIDs[thought.ID] || (thought.TypeID != nil && typeOwners[*thought.TypeID] != thought.UserID) || (thought.Title != nil && !text(*thought.Title, 200)) || !text(thought.Content, maxTextLength) || !canonicalTimestamp(thought.CreatedAt) || !canonicalTimestamp(thought.UpdatedAt) {
			return invalid("thoughts")
		}
		if index > 0 && !idPairBefore(document.Tables.Thoughts[index-1].UserID, document.Tables.Thoughts[index-1].ID, thought.UserID, thought.ID) {
			return invalid("thoughts order")
		}
		thoughtIDs[thought.ID] = true
	}

	wishlistIDs := map[int64]bool{}
	for index, item := range document.Tables.WishlistItems {
		if !identifier(item.ID) || !users[item.UserID] || wishlistIDs[item.ID] || strings.Trim(item.Title, " ") == "" || !text(item.Title, 200) || !text(item.Notes, maxTextLength) || item.Timeframe != "custom" || !canonicalDate(item.StartsOn) || !canonicalDate(item.EndsOn) || item.EndsOn < item.StartsOn || strings.Trim(item.Category, " ") == "" || !text(item.Category, 50) || item.Progress < 0 || item.Progress > 100 || !nullableTimestamp(item.CompletedAt) || !nullableTimestamp(item.DroppedAt) || (item.CompletedAt != nil && item.DroppedAt != nil) || !canonicalTimestamp(item.CreatedAt) || !canonicalTimestamp(item.UpdatedAt) {
			return invalid("wishlist_items")
		}
		if index > 0 && !idPairBefore(document.Tables.WishlistItems[index-1].UserID, document.Tables.WishlistItems[index-1].ID, item.UserID, item.ID) {
			return invalid("wishlist_items order")
		}
		wishlistIDs[item.ID] = true
	}
	return nil
}

func BuildReport(document Document) (Report, error) {
	if err := Validate(document); err != nil {
		return Report{}, err
	}
	builders := make(map[int64]map[string]*digestBuilder, len(document.Tables.Users))
	for _, user := range document.Tables.Users {
		builders[user.ID] = map[string]*digestBuilder{}
		for _, name := range reportTableNames {
			builders[user.ID][name] = &digestBuilder{hash: sha256.New()}
		}
	}
	for _, row := range document.Tables.Users {
		if err := builders[row.ID]["users"].write(row); err != nil {
			return Report{}, err
		}
	}
	for _, row := range document.Tables.AppSettings {
		if err := builders[row.UserID]["app_settings"].write(row); err != nil {
			return Report{}, err
		}
	}
	for _, row := range document.Tables.DailyEntries {
		if err := builders[row.UserID]["daily_entries"].write(row); err != nil {
			return Report{}, err
		}
	}
	for _, row := range document.Tables.ThoughtTypes {
		if err := builders[row.UserID]["thought_types"].write(row); err != nil {
			return Report{}, err
		}
	}
	for _, row := range document.Tables.Thoughts {
		if err := builders[row.UserID]["thoughts"].write(row); err != nil {
			return Report{}, err
		}
	}
	for _, row := range document.Tables.WishlistItems {
		if err := builders[row.UserID]["wishlist_items"].write(row); err != nil {
			return Report{}, err
		}
	}

	report := Report{Users: make([]UserReport, 0, len(document.Tables.Users))}
	for _, user := range document.Tables.Users {
		tables := make(map[string]TableDigest, len(reportTableNames))
		for _, name := range reportTableNames {
			builder := builders[user.ID][name]
			tables[name] = TableDigest{Count: builder.count, SHA256: hex.EncodeToString(builder.hash.Sum(nil))}
		}
		report.Users = append(report.Users, UserReport{UserID: user.ID, Tables: tables})
	}
	return report, nil
}

type ownerDate struct {
	owner int64
	date  string
}

type ownerName struct {
	owner int64
	name  string
}

type digestBuilder struct {
	hash  hash.Hash
	count int
}

type wireDocument struct {
	FormatVersion       *int        `json:"formatVersion"`
	SQLiteSchemaVersion *int        `json:"sqliteSchemaVersion"`
	ExportedAt          *string     `json:"exportedAt"`
	Tables              *wireTables `json:"tables"`
}

type wireTables struct {
	Users         *[]wireUser         `json:"users"`
	AppSettings   *[]wireAppSettings  `json:"appSettings"`
	DailyEntries  *[]wireDailyEntry   `json:"dailyEntries"`
	ThoughtTypes  *[]wireThoughtType  `json:"thoughtTypes"`
	Thoughts      *[]wireThought      `json:"thoughts"`
	WishlistItems *[]wireWishlistItem `json:"wishlistItems"`
}

type wireUser struct {
	ID          *int64  `json:"id"`
	ClerkUserID *string `json:"clerkUserId"`
	CreatedAt   *string `json:"createdAt"`
}

type wireAppSettings struct {
	UserID         *int64          `json:"userId"`
	AppearanceMode *string         `json:"appearanceMode"`
	AccentColor    *string         `json:"accentColor"`
	BirthDate      json.RawMessage `json:"birthDate"`
}

type wireDailyEntry struct {
	UserID    *int64  `json:"userId"`
	Date      *string `json:"date"`
	Content   *string `json:"content"`
	CreatedAt *string `json:"createdAt"`
	UpdatedAt *string `json:"updatedAt"`
}

type wireThoughtType struct {
	ID     *int64  `json:"id"`
	UserID *int64  `json:"userId"`
	Name   *string `json:"name"`
}

type wireThought struct {
	ID        *int64          `json:"id"`
	UserID    *int64          `json:"userId"`
	TypeID    json.RawMessage `json:"typeId"`
	Title     json.RawMessage `json:"title"`
	Content   *string         `json:"content"`
	CreatedAt *string         `json:"createdAt"`
	UpdatedAt *string         `json:"updatedAt"`
}

type wireWishlistItem struct {
	ID          *int64          `json:"id"`
	UserID      *int64          `json:"userId"`
	Title       *string         `json:"title"`
	Notes       *string         `json:"notes"`
	Timeframe   *string         `json:"timeframe"`
	StartsOn    *string         `json:"startsOn"`
	EndsOn      *string         `json:"endsOn"`
	CompletedAt json.RawMessage `json:"completedAt"`
	Category    *string         `json:"category"`
	Progress    *int32          `json:"progress"`
	DroppedAt   json.RawMessage `json:"droppedAt"`
	CreatedAt   *string         `json:"createdAt"`
	UpdatedAt   *string         `json:"updatedAt"`
}

func (builder *digestBuilder) write(row any) error {
	encoded, err := json.Marshal(row)
	if err != nil {
		return errors.New("build migration report: encode row")
	}
	builder.hash.Write(encoded)
	builder.hash.Write([]byte{'\n'})
	builder.count++
	return nil
}

func rejectDuplicateMembers(encoded []byte) error {
	decoder := json.NewDecoder(bytes.NewReader(encoded))
	decoder.UseNumber()
	if err := readUniqueJSONValue(decoder); err != nil {
		return err
	}
	if _, err := decoder.Token(); err != io.EOF {
		return errors.New("invalid trailing JSON")
	}
	return nil
}

func readUniqueJSONValue(decoder *json.Decoder) error {
	token, err := decoder.Token()
	if err != nil {
		return err
	}
	delimiter, ok := token.(json.Delim)
	if !ok {
		return nil
	}
	switch delimiter {
	case '{':
		seen := map[string]bool{}
		for decoder.More() {
			keyToken, err := decoder.Token()
			if err != nil {
				return err
			}
			key, ok := keyToken.(string)
			if !ok || seen[key] {
				return errors.New("duplicate JSON member")
			}
			seen[key] = true
			if err := readUniqueJSONValue(decoder); err != nil {
				return err
			}
		}
		closing, err := decoder.Token()
		if err != nil || closing != json.Delim('}') {
			return errors.New("invalid JSON object")
		}
	case '[':
		for decoder.More() {
			if err := readUniqueJSONValue(decoder); err != nil {
				return err
			}
		}
		closing, err := decoder.Token()
		if err != nil || closing != json.Delim(']') {
			return errors.New("invalid JSON array")
		}
	default:
		return errors.New("invalid JSON delimiter")
	}
	return nil
}

func completeWireDocument(encoded []byte) bool {
	var document wireDocument
	decoder := json.NewDecoder(bytes.NewReader(encoded))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&document) != nil || document.FormatVersion == nil || document.SQLiteSchemaVersion == nil || document.ExportedAt == nil || document.Tables == nil {
		return false
	}
	tables := document.Tables
	if tables.Users == nil || tables.AppSettings == nil || tables.DailyEntries == nil || tables.ThoughtTypes == nil || tables.Thoughts == nil || tables.WishlistItems == nil {
		return false
	}
	for _, row := range *tables.Users {
		if row.ID == nil || row.ClerkUserID == nil || row.CreatedAt == nil {
			return false
		}
	}
	for _, row := range *tables.AppSettings {
		if row.UserID == nil || row.AppearanceMode == nil || row.AccentColor == nil || !nullableString(row.BirthDate) {
			return false
		}
	}
	for _, row := range *tables.DailyEntries {
		if row.UserID == nil || row.Date == nil || row.Content == nil || row.CreatedAt == nil || row.UpdatedAt == nil {
			return false
		}
	}
	for _, row := range *tables.ThoughtTypes {
		if row.ID == nil || row.UserID == nil || row.Name == nil {
			return false
		}
	}
	for _, row := range *tables.Thoughts {
		if row.ID == nil || row.UserID == nil || !nullableInt64(row.TypeID) || !nullableString(row.Title) || row.Content == nil || row.CreatedAt == nil || row.UpdatedAt == nil {
			return false
		}
	}
	for _, row := range *tables.WishlistItems {
		if row.ID == nil || row.UserID == nil || row.Title == nil || row.Notes == nil || row.Timeframe == nil || row.StartsOn == nil || row.EndsOn == nil || !nullableString(row.CompletedAt) || row.Category == nil || row.Progress == nil || !nullableString(row.DroppedAt) || row.CreatedAt == nil || row.UpdatedAt == nil {
			return false
		}
	}
	return true
}

func nullableString(raw json.RawMessage) bool {
	if bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return true
	}
	var value string
	return len(raw) > 0 && json.Unmarshal(raw, &value) == nil
}

func nullableInt64(raw json.RawMessage) bool {
	if bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return true
	}
	var value int64
	return len(raw) > 0 && json.Unmarshal(raw, &value) == nil
}

func identifier(value int64) bool { return value > 0 && value <= maxSafeID }

func text(value string, limit int) bool { return utf8.RuneCountInString(value) <= limit }

func canonicalDate(value string) bool {
	parsed, err := time.Parse(time.DateOnly, value)
	return err == nil && parsed.Format(time.DateOnly) == value
}

func canonicalTimestamp(value string) bool {
	parsed, err := time.Parse(timestampLayout, value)
	return err == nil && parsed.UTC().Format(timestampLayout) == value
}

func nullableTimestamp(value *string) bool { return value == nil || canonicalTimestamp(*value) }

func pairBefore(leftOwner int64, leftValue string, rightOwner int64, rightValue string) bool {
	return leftOwner < rightOwner || leftOwner == rightOwner && leftValue < rightValue
}

func idPairBefore(leftOwner, leftID, rightOwner, rightID int64) bool {
	return leftOwner < rightOwner || leftOwner == rightOwner && leftID < rightID
}

func asciiFold(value string) string {
	return strings.Map(func(character rune) rune {
		if character >= 'A' && character <= 'Z' {
			return character + ('a' - 'A')
		}
		return character
	}, value)
}

func oneOf(value string, allowed ...string) bool {
	for _, candidate := range allowed {
		if value == candidate {
			return true
		}
	}
	return false
}

func invalid(section string) error {
	return fmt.Errorf("validate migration document: invalid %s", section)
}
