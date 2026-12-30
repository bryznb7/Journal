package settings

import (
	"bytes"
	"encoding/json"
	"errors"
	"time"

	"nowment/api/internal/postgres"
)

func ParseUpdate(object map[string]json.RawMessage, today string) (postgres.SettingsUpdate, error) {
	if len(object) < 2 || len(object) > 3 || object["appearanceMode"] == nil || object["accentColor"] == nil {
		return postgres.SettingsUpdate{}, errors.New("Invalid settings.")
	}
	for key := range object {
		if key != "appearanceMode" && key != "accentColor" && key != "birthDate" {
			return postgres.SettingsUpdate{}, errors.New("Invalid settings.")
		}
	}

	var update postgres.SettingsUpdate
	if json.Unmarshal(object["appearanceMode"], &update.AppearanceMode) != nil {
		return postgres.SettingsUpdate{}, errors.New("Invalid appearance mode.")
	}
	if update.AppearanceMode != "light" && update.AppearanceMode != "dark" && update.AppearanceMode != "system" {
		return postgres.SettingsUpdate{}, errors.New("Invalid appearance mode.")
	}
	if json.Unmarshal(object["accentColor"], &update.AccentColor) != nil {
		return postgres.SettingsUpdate{}, errors.New("Invalid accent color.")
	}
	switch update.AccentColor {
	case "green", "blue", "plum", "terracotta", "gold":
	default:
		return postgres.SettingsUpdate{}, errors.New("Invalid accent color.")
	}

	rawBirthDate, present := object["birthDate"]
	if !present {
		return update, nil
	}
	update.SetBirthDate = true
	if bytes.Equal(bytes.TrimSpace(rawBirthDate), []byte("null")) {
		return update, nil
	}
	var birthDate string
	if json.Unmarshal(rawBirthDate, &birthDate) != nil {
		return postgres.SettingsUpdate{}, errors.New("Invalid birth date.")
	}
	parsed, err := time.Parse(time.DateOnly, birthDate)
	if err != nil || parsed.Format(time.DateOnly) != birthDate {
		return postgres.SettingsUpdate{}, errors.New("Invalid birth date.")
	}
	if birthDate > today {
		return postgres.SettingsUpdate{}, errors.New("Birth date cannot be in the future.")
	}
	update.BirthDate = &birthDate
	return update, nil
}
