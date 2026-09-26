package config

import "testing"

func TestLocalAccountConfig(t *testing.T) {
	values := map[string]string{
		"DATABASE_URL":   "postgres://daybook:secret@db/daybook",
		"DAYBOOK_ORIGIN": "http://127.0.0.1:4318",
		"SMTP_HOST":      "mailpit",
		"SMTP_PORT":      "1025",
		"SMTP_FROM":      "daybook@localhost",
	}
	get := func(key string) string { return values[key] }
	config, err := Load(get)
	if err != nil || config.SMTPRequireTLS || config.SMTPPort != 1025 || config.Origin != values["DAYBOOK_ORIGIN"] {
		t.Fatalf("local config = %+v, %v", config, err)
	}
	values["SMTP_HOST"] = "smtp.example.test"
	config, err = Load(get)
	if err != nil || !config.SMTPRequireTLS {
		t.Fatalf("external SMTP must require TLS: %v", err)
	}
	values["SMTP_PORT"] = "0"
	if _, err := Load(get); err == nil {
		t.Fatal("invalid SMTP port accepted")
	}
	values["SMTP_PORT"] = "1025"
	values["DAYBOOK_ORIGIN"] = "http://127.0.0.1:4318/path"
	if _, err := Load(get); err == nil {
		t.Fatal("origin with a path accepted")
	}
}
