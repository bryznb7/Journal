package config

import (
	"crypto/rand"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"daybook/api/internal/push"
)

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

func TestTrustProxyConfig(t *testing.T) {
	values := map[string]string{
		"DATABASE_URL":   "postgres://daybook:secret@db/daybook",
		"DAYBOOK_ORIGIN": "http://127.0.0.1:4318",
		"SMTP_HOST":      "mailpit",
		"SMTP_PORT":      "1025",
		"SMTP_FROM":      "daybook@localhost",
	}
	get := func(key string) string { return values[key] }
	for _, c := range []struct {
		value string
		want  bool
	}{{"", false}, {"true", true}, {"false", false}} {
		values["DAYBOOK_TRUST_PROXY"] = c.value
		config, err := Load(get)
		if err != nil || config.TrustProxy != c.want {
			t.Fatalf("DAYBOOK_TRUST_PROXY=%q gave %v, %v", c.value, config.TrustProxy, err)
		}
	}
	values["DAYBOOK_TRUST_PROXY"] = "yes"
	if _, err := Load(get); err == nil {
		t.Fatal("invalid DAYBOOK_TRUST_PROXY accepted")
	}
}

func TestVAPIDConfig(t *testing.T) {
	public, private, err := push.GenerateVAPIDKeys(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	otherPublic, _, err := push.GenerateVAPIDKeys(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	values := map[string]string{
		"DATABASE_URL":   "postgres://daybook:secret@db/daybook",
		"DAYBOOK_ORIGIN": "http://127.0.0.1:4318",
		"SMTP_HOST":      "mailpit",
		"SMTP_PORT":      "1025",
		"SMTP_FROM":      "daybook@localhost",
	}
	get := func(key string) string { return values[key] }
	set := func(pub, priv, subject string) {
		values["VAPID_PUBLIC_KEY"], values["VAPID_PRIVATE_KEY"], values["VAPID_SUBJECT"] = pub, priv, subject
	}

	set("", "", "")
	if config, err := Load(get); err != nil || config.VAPIDKey != nil {
		t.Fatalf("empty VAPID config = %+v, %v", config, err)
	}
	for _, subject := range []string{"mailto:ops@example.test", "https://daybook.example"} {
		set(" "+public+" ", private, subject)
		config, err := Load(get)
		if err != nil || config.VAPIDKey == nil || config.VAPIDPublicKey != public || config.VAPIDSubject != subject {
			t.Fatalf("VAPID config for %q = %+v, %v", subject, config, err)
		}
	}
	subject := "mailto:ops@example.test"
	for name, args := range map[string][3]string{
		"public only":   {public, "", ""},
		"private only":  {"", private, ""},
		"subject only":  {"", "", subject},
		"no subject":    {public, private, ""},
		"no private":    {public, "", subject},
		"no public":     {"", private, subject},
		"other public":  {otherPublic, private, subject},
		"bare address":  {public, private, "admin@example.com"},
		"mailto no one": {public, private, "mailto:"},
		"https no host": {public, private, "https:///path"},
	} {
		set(args[0], args[1], args[2])
		if _, err := Load(get); err == nil {
			t.Errorf("%s accepted", name)
		}
	}
}

func TestSignupAllowlistConfig(t *testing.T) {
	values := map[string]string{
		"DATABASE_URL":   "postgres://daybook:secret@db/daybook",
		"DAYBOOK_ORIGIN": "http://127.0.0.1:4318",
		"SMTP_HOST":      "mailpit",
		"SMTP_PORT":      "1025",
		"SMTP_FROM":      "daybook@localhost",
	}
	get := func(key string) string { return values[key] }
	config, err := Load(get)
	if err != nil || config.SignupAllowlist != nil {
		t.Fatalf("unset allowlist gave %v, %v", config.SignupAllowlist, err)
	}
	values["DAYBOOK_SIGNUP_ALLOWLIST"] = ""
	config, err = Load(get)
	if err != nil || config.SignupAllowlist != nil {
		t.Fatalf("empty allowlist gave %v, %v", config.SignupAllowlist, err)
	}
	values["DAYBOOK_SIGNUP_ALLOWLIST"] = " Ann@Example.com , bob@example.com "
	config, err = Load(get)
	if err != nil || !slices.Equal(config.SignupAllowlist, []string{"ann@example.com", "bob@example.com"}) {
		t.Fatalf("allowlist = %v, %v", config.SignupAllowlist, err)
	}
	values["TURNSTILE_SITE_KEY"], values["TURNSTILE_SECRET_KEY"], values["DAYBOOK_LEGAL_STATUS"] = "site", "secret", "final"
	setLegal(values)
	for _, open := range []string{"open", " OPEN ", "Open"} {
		values["DAYBOOK_SIGNUP_ALLOWLIST"] = open
		if config, err = Load(get); err != nil || config.SignupAllowlist != nil {
			t.Fatalf("allowlist %q gave %v, %v", open, config.SignupAllowlist, err)
		}
	}
	const want = "DAYBOOK_SIGNUP_ALLOWLIST must be a comma-separated list of email addresses"
	for _, bad := range []string{"ann@example.com,", "Ann <ann@example.com>", "nope", "  ", "open,ann@example.com", strings.Repeat("a", 243) + "@example.com"} {
		values["DAYBOOK_SIGNUP_ALLOWLIST"] = bad
		if _, err := Load(get); err == nil || err.Error() != want {
			t.Fatalf("allowlist %q gave error %v", bad, err)
		}
	}
}

func TestOriginIsNormalizedToBrowserForm(t *testing.T) {
	values := map[string]string{
		"DATABASE_URL": "postgres://daybook:secret@db/daybook",
		"SMTP_HOST":    "mailpit",
		"SMTP_PORT":    "1025",
		"SMTP_FROM":    "daybook@localhost",
	}
	get := func(key string) string { return values[key] }
	for _, c := range []struct{ value, want string }{
		{"https://Daybook.Example.com:443", "https://daybook.example.com"},
		{"http://localhost:80", "http://localhost"},
		{"https://x.com:8443", "https://x.com:8443"},
	} {
		values["DAYBOOK_ORIGIN"] = c.value
		config, err := Load(get)
		if err != nil || config.Origin != c.want {
			t.Fatalf("DAYBOOK_ORIGIN=%q gave %q, %v; want %q", c.value, config.Origin, err, c.want)
		}
	}
	for _, value := range []string{"https://x.com:", "https://x.com:0443", "https://x.com:00", "https://x.com:65536"} {
		values["DAYBOOK_ORIGIN"] = value
		if config, err := Load(get); err == nil {
			t.Errorf("DAYBOOK_ORIGIN=%q accepted as %q", value, config.Origin)
		}
	}
}

func setLegal(values map[string]string) {
	for _, name := range legalValueNames {
		values[name] = "x"
	}
	values["DAYBOOK_LEGAL_EFFECTIVE_DATE"] = "2026-12-01"
}

func TestOpenSignupNeedsLegalValues(t *testing.T) {
	values := map[string]string{
		"DATABASE_URL": "postgres://daybook:secret@db/daybook", "DAYBOOK_ORIGIN": "http://127.0.0.1:4318",
		"SMTP_HOST": "mailpit", "SMTP_PORT": "1025", "SMTP_FROM": "daybook@localhost",
		"TURNSTILE_SITE_KEY": "site", "TURNSTILE_SECRET_KEY": "secret", "DAYBOOK_SIGNUP_ALLOWLIST": "open", "DAYBOOK_LEGAL_STATUS": "final",
	}
	get := func(key string) string { return values[key] }
	setLegal(values)
	if _, err := Load(get); err != nil {
		t.Fatal(err)
	}
	for _, name := range legalValueNames {
		for _, bad := range []string{"", "  ", "a<b", "a>b", "a\x01b", strings.Repeat("x", 121)} {
			setLegal(values)
			values[name] = bad
			if _, err := Load(get); err == nil || err.Error() != "DAYBOOK_SIGNUP_ALLOWLIST=open needs a valid "+name {
				t.Fatalf("%s %q: err = %v", name, bad, err)
			}
		}
	}
	for _, bad := range []string{"2026/12/01", "2026-02-30", "2026-1-1"} {
		setLegal(values)
		values["DAYBOOK_LEGAL_EFFECTIVE_DATE"] = bad
		if _, err := Load(get); err == nil {
			t.Fatalf("date %q accepted", bad)
		}
	}
	values["DAYBOOK_SIGNUP_ALLOWLIST"] = "a@example.com"
	if _, err := Load(get); err != nil {
		t.Fatalf("allowlist does not need legal values: %v", err)
	}
}

func TestLegalValuesMatchTheWebFixture(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("testdata", "legal-values.json"))
	if err != nil {
		t.Fatal(err)
	}
	type legalCase struct {
		Value        string
		Valid, Final bool
	}
	var fixture struct{ Values, Dates, Statuses []legalCase }
	if err := json.Unmarshal(raw, &fixture); err != nil {
		t.Fatal(err)
	}
	if len(fixture.Values) == 0 || len(fixture.Dates) == 0 || len(fixture.Statuses) == 0 {
		t.Fatal("legal-values.json has an empty list")
	}
	opens := func(name, value string) bool {
		values := map[string]string{
			"DATABASE_URL": "postgres://daybook:secret@db/daybook", "DAYBOOK_ORIGIN": "http://127.0.0.1:4318",
			"SMTP_HOST": "mailpit", "SMTP_PORT": "1025", "SMTP_FROM": "daybook@localhost",
			"TURNSTILE_SITE_KEY": "site", "TURNSTILE_SECRET_KEY": "secret", "DAYBOOK_SIGNUP_ALLOWLIST": "open", "DAYBOOK_LEGAL_STATUS": "final",
		}
		setLegal(values)
		values[name] = value
		_, err := Load(func(key string) string { return values[key] })
		return err == nil
	}
	for _, c := range fixture.Values {
		for _, name := range legalValueNames {
			if name != "DAYBOOK_LEGAL_EFFECTIVE_DATE" && opens(name, c.Value) != c.Valid {
				t.Errorf("%s %q: open sign-up allowed = %v, want %v", name, c.Value, !c.Valid, c.Valid)
			}
		}
	}
	for _, c := range fixture.Dates {
		if opens("DAYBOOK_LEGAL_EFFECTIVE_DATE", c.Value) != c.Valid {
			t.Errorf("date %q: open sign-up allowed = %v, want %v", c.Value, !c.Valid, c.Valid)
		}
	}
	for _, c := range fixture.Statuses {
		if opens("DAYBOOK_LEGAL_STATUS", c.Value) != c.Final {
			t.Errorf("status %q: open sign-up allowed = %v, want %v", c.Value, !c.Final, c.Final)
		}
	}
}

func TestTurnstileConfig(t *testing.T) {
	values := map[string]string{
		"DATABASE_URL":   "postgres://daybook:secret@db/daybook",
		"DAYBOOK_ORIGIN": "http://127.0.0.1:4318",
		"SMTP_HOST":      "mailpit",
		"SMTP_PORT":      "1025",
		"SMTP_FROM":      "daybook@localhost",
	}
	get := func(key string) string { return values[key] }
	values["DAYBOOK_LEGAL_STATUS"] = "final"
	setLegal(values)
	set := func(site, secret, allowlist string) {
		values["TURNSTILE_SITE_KEY"], values["TURNSTILE_SECRET_KEY"], values["DAYBOOK_SIGNUP_ALLOWLIST"] = site, secret, allowlist
	}

	set("", "", "")
	if config, err := Load(get); err != nil || config.TurnstileSecret != "" || config.TurnstileTestKeys {
		t.Fatalf("empty Turnstile config = %+v, %v", config, err)
	}
	set(" site ", " secret ", "")
	if config, err := Load(get); err != nil || config.TurnstileSecret != "secret" || config.TurnstileTestKeys {
		t.Fatalf("Turnstile config = %+v, %v", config, err)
	}
	for _, secret := range []string{"1x0000000000000000000000000000000AA", "2x0000000000000000000000000000000AA", "3x0000000000000000000000000000000AA"} {
		set("1x00000000000000000000AA", secret, "open")
		if config, err := Load(get); err != nil || config.TurnstileSecret != secret || !config.TurnstileTestKeys {
			t.Fatalf("test secret %q = %+v, %v", secret, config, err)
		}
	}
	for name, args := range map[string][2]string{"site only": {"site", ""}, "secret only": {"", "secret"}, "blank site": {"  ", "secret"}} {
		set(args[0], args[1], "")
		if _, err := Load(get); err == nil || err.Error() != "TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY must both be set or both be empty" {
			t.Fatalf("%s: err = %v", name, err)
		}
	}
	set("", "", "open")
	if _, err := Load(get); err == nil || err.Error() != "DAYBOOK_SIGNUP_ALLOWLIST=open needs TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY" {
		t.Fatalf("open without keys: err = %v", err)
	}
	set("site", "secret", " OPEN ")
	if _, err := Load(get); err != nil {
		t.Fatalf("open with keys: %v", err)
	}
	set("", "", "a@example.com,b@example.com")
	if _, err := Load(get); err != nil {
		t.Fatalf("address list without keys: %v", err)
	}
}

func TestLegalStatusSignupGate(t *testing.T) {
	values := map[string]string{
		"DATABASE_URL":         "postgres://daybook:secret@db/daybook",
		"DAYBOOK_ORIGIN":       "http://127.0.0.1:4318",
		"SMTP_HOST":            "mailpit",
		"SMTP_PORT":            "1025",
		"SMTP_FROM":            "daybook@localhost",
		"TURNSTILE_SITE_KEY":   "site",
		"TURNSTILE_SECRET_KEY": "secret",
	}
	get := func(key string) string { return values[key] }
	const want = "DAYBOOK_SIGNUP_ALLOWLIST=open needs DAYBOOK_LEGAL_STATUS=final"
	setLegal(values)
	values["DAYBOOK_SIGNUP_ALLOWLIST"] = "open"
	for _, status := range []string{"", "draft", "Final"} {
		values["DAYBOOK_LEGAL_STATUS"] = status
		if _, err := Load(get); err == nil || err.Error() != want {
			t.Fatalf("status %q: err = %v", status, err)
		}
	}
	for _, status := range []string{"final", " final "} {
		values["DAYBOOK_LEGAL_STATUS"] = status
		if _, err := Load(get); err != nil {
			t.Fatalf("status %q: %v", status, err)
		}
	}
	delete(values, "DAYBOOK_LEGAL_STATUS")
	values["DAYBOOK_SIGNUP_ALLOWLIST"] = "a@example.com"
	if _, err := Load(get); err != nil {
		t.Fatalf("allowlist with draft status: %v", err)
	}
	values["DAYBOOK_SIGNUP_ALLOWLIST"] = ""
	if _, err := Load(get); err != nil {
		t.Fatalf("no allowlist with draft status: %v", err)
	}
}

func TestSMTPFromNameConfig(t *testing.T) {
	values := map[string]string{
		"DATABASE_URL":   "postgres://daybook:secret@db/daybook",
		"DAYBOOK_ORIGIN": "http://127.0.0.1:4318",
		"SMTP_HOST":      "mailpit",
		"SMTP_PORT":      "1025",
		"SMTP_FROM":      "daybook@localhost",
	}
	get := func(key string) string { return values[key] }
	for value, want := range map[string]string{"": "", " Dearo ": "Dearo", strings.Repeat("日", 64): strings.Repeat("日", 64)} {
		values["SMTP_FROM_NAME"] = value
		if config, err := Load(get); err != nil || config.SMTPFromName != want {
			t.Fatalf("SMTP_FROM_NAME %q = %q, %v", value, config.SMTPFromName, err)
		}
	}
	for name, value := range map[string]string{"too long": strings.Repeat("a", 65), "too long, multibyte": strings.Repeat("é", 65), "newline": "Dear\no", "return": "Dear\ro"} {
		values["SMTP_FROM_NAME"] = value
		if _, err := Load(get); err == nil || err.Error() != "SMTP_FROM_NAME must be one line of at most 64 characters" {
			t.Errorf("%s: err = %v", name, err)
		}
	}
}

func TestEmailDailyLimitConfig(t *testing.T) {
	values := map[string]string{
		"DATABASE_URL":   "postgres://daybook:secret@db/daybook",
		"DAYBOOK_ORIGIN": "http://127.0.0.1:4318",
		"SMTP_HOST":      "mailpit",
		"SMTP_PORT":      "1025",
		"SMTP_FROM":      "daybook@localhost",
	}
	get := func(key string) string { return values[key] }
	for value, want := range map[string]int{"": 0, "100": 100} {
		values["DAYBOOK_EMAIL_DAILY_LIMIT"] = value
		if config, err := Load(get); err != nil || config.EmailDailyLimit != want {
			t.Fatalf("DAYBOOK_EMAIL_DAILY_LIMIT %q = %d, %v", value, config.EmailDailyLimit, err)
		}
	}
	for _, value := range []string{"0", "-5", "abc"} {
		values["DAYBOOK_EMAIL_DAILY_LIMIT"] = value
		if _, err := Load(get); err == nil || err.Error() != "DAYBOOK_EMAIL_DAILY_LIMIT must be a positive whole number" {
			t.Errorf("%q: err = %v", value, err)
		}
	}
}

func TestMediaDirConfig(t *testing.T) {
	values := map[string]string{
		"DATABASE_URL":   "postgres://daybook:secret@db/daybook",
		"DAYBOOK_ORIGIN": "http://127.0.0.1:4318",
		"SMTP_HOST":      "mailpit",
		"SMTP_PORT":      "1025",
		"SMTP_FROM":      "daybook@localhost",
	}
	get := func(key string) string { return values[key] }
	if config, err := Load(get); err != nil || config.MediaDir != "" {
		t.Fatalf("unset media dir = %q, %v", config.MediaDir, err)
	}
	values["DAYBOOK_MEDIA_DIR"] = " /data/media "
	if config, err := Load(get); err != nil || config.MediaDir != "/data/media" {
		t.Fatalf("media dir = %q, %v", config.MediaDir, err)
	}
	values["DAYBOOK_MEDIA_DIR"] = "data/media"
	if _, err := Load(get); err == nil || !strings.Contains(err.Error(), "DAYBOOK_MEDIA_DIR") {
		t.Fatalf("relative media dir accepted: %v", err)
	}
}
