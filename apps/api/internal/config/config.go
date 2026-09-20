package config

import (
	"errors"
	"strings"
	"time"
)

type Config struct {
	Address         string
	DatabaseURL     string
	ShutdownTimeout time.Duration
}

func Load(getenv func(string) string) (Config, error) {
	databaseURL := strings.TrimSpace(getenv("DATABASE_URL"))
	if databaseURL == "" {
		return Config{}, errors.New("DATABASE_URL is required")
	}
	address := strings.TrimSpace(getenv("DAYBOOK_API_ADDRESS"))
	if address == "" {
		address = ":8080"
	}
	return Config{Address: address, DatabaseURL: databaseURL, ShutdownTimeout: 5 * time.Second}, nil
}
