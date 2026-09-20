package config

import (
	"testing"
	"time"
)

func TestLoadRequiresDatabaseURL(t *testing.T) {
	_, err := Load(func(string) string { return "" })
	if err == nil {
		t.Fatal("expected missing DATABASE_URL to fail")
	}
}

func TestLoadUsesDefaultsAndTrimsValues(t *testing.T) {
	cfg, err := Load(func(name string) string {
		if name == "DATABASE_URL" {
			return " postgres://daybook "
		}
		return ""
	})
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Address != ":8080" || cfg.DatabaseURL != "postgres://daybook" || cfg.ShutdownTimeout != 5*time.Second {
		t.Fatalf("unexpected config: %#v", cfg)
	}
}
