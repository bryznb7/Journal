package config

import (
	"testing"
	"time"
)

func validEnvironment() map[string]string {
	return map[string]string{
		"DATABASE_URL":           "postgres://daybook",
		"CLERK_PUBLISHABLE_KEY":  "pk_test_daybook",
		"CLERK_SECRET_KEY":       "sk_test_daybook",
		"CLERK_FRONTEND_API_URL": "https://clerk.daybook.test/",
		"CLERK_SIGN_IN_URL":      "https://accounts.daybook.test/sign-in/",
		"CLERK_USER_PROFILE_URL": "https://accounts.daybook.test/user/",
		"DAYBOOK_ORIGIN":         "http://127.0.0.1:4318/",
	}
}

func loadEnvironment(values map[string]string) (Config, error) {
	return Load(func(name string) string { return values[name] })
}

func TestLoadRequiresEveryRequiredValue(t *testing.T) {
	for _, name := range []string{
		"DATABASE_URL",
		"CLERK_PUBLISHABLE_KEY",
		"CLERK_SECRET_KEY",
		"CLERK_FRONTEND_API_URL",
		"CLERK_SIGN_IN_URL",
		"CLERK_USER_PROFILE_URL",
		"DAYBOOK_ORIGIN",
	} {
		t.Run(name, func(t *testing.T) {
			env := validEnvironment()
			env[name] = " \t "
			if _, err := loadEnvironment(env); err == nil {
				t.Fatalf("missing %s succeeded", name)
			}
		})
	}
}

func TestLoadRejectsInsecureOrAmbiguousWebURLs(t *testing.T) {
	for _, test := range []struct {
		name, variable, value string
	}{
		{"frontend HTTP", "CLERK_FRONTEND_API_URL", "http://clerk.daybook.test"},
		{"sign-in HTTP", "CLERK_SIGN_IN_URL", "http://accounts.daybook.test/sign-in"},
		{"profile HTTP", "CLERK_USER_PROFILE_URL", "http://accounts.daybook.test/user"},
		{"origin HTTP outside loopback", "DAYBOOK_ORIGIN", "http://daybook.test"},
		{"empty hostname", "CLERK_FRONTEND_API_URL", "https://:443"},
		{"credentials", "CLERK_SIGN_IN_URL", "https://user:pass@accounts.daybook.test/sign-in"},
		{"query", "CLERK_SIGN_IN_URL", "https://accounts.daybook.test/sign-in?next=/"},
		{"fragment", "CLERK_SIGN_IN_URL", "https://accounts.daybook.test/sign-in#form"},
	} {
		t.Run(test.name, func(t *testing.T) {
			env := validEnvironment()
			env[test.variable] = test.value
			if _, err := loadEnvironment(env); err == nil {
				t.Fatalf("%s=%q succeeded", test.variable, test.value)
			}
		})
	}
}

func TestLoadNormalizesAndKeepsServerSecrets(t *testing.T) {
	env := validEnvironment()
	env["DATABASE_URL"] = " postgres://daybook "
	env["DAYBOOK_API_ADDRESS"] = " :4318 "
	env["CLERK_PUBLISHABLE_KEY"] = " pk_test_daybook "
	env["CLERK_SECRET_KEY"] = " sk_test_daybook "
	env["CLERK_FRONTEND_API_URL"] = " https://clerk.daybook.test/ "
	env["CLERK_SIGN_IN_URL"] = " https://accounts.daybook.test/sign-in/ "
	env["CLERK_USER_PROFILE_URL"] = " https://accounts.daybook.test/user/ "
	env["DAYBOOK_ORIGIN"] = " http://[::1]:4318/ "

	cfg, err := loadEnvironment(env)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Address != ":4318" || cfg.DatabaseURL != "postgres://daybook" || cfg.PublishableKey != "pk_test_daybook" || cfg.SecretKey != "sk_test_daybook" {
		t.Fatalf("unexpected server configuration: %#v", cfg)
	}
	if cfg.FrontendAPIURL != "https://clerk.daybook.test" || cfg.SignInURL != "https://accounts.daybook.test/sign-in" || cfg.UserProfileURL != "https://accounts.daybook.test/user" || cfg.Origin != "http://[::1]:4318" {
		t.Fatalf("unexpected normalized URLs: %#v", cfg)
	}
	if cfg.CompatibilityZone == nil || cfg.CompatibilityZone.String() != "Asia/Taipei" || cfg.ShutdownTimeout != 5*time.Second {
		t.Fatalf("unexpected runtime defaults: %#v", cfg)
	}
}

func TestLoadAllowsHTTPForEachLoopbackOrigin(t *testing.T) {
	for _, origin := range []string{"http://localhost:4318", "http://127.0.0.1:4318", "http://[::1]:4318"} {
		t.Run(origin, func(t *testing.T) {
			env := validEnvironment()
			env["DAYBOOK_ORIGIN"] = origin
			if _, err := loadEnvironment(env); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestLoadAllowsSameOriginLoopbackAccountPages(t *testing.T) {
	env := validEnvironment()
	env["CLERK_SIGN_IN_URL"] = "http://127.0.0.1:4318/sign-in"
	env["CLERK_USER_PROFILE_URL"] = "http://127.0.0.1:4318/account/manage"
	cfg, err := loadEnvironment(env)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.SignInURL != env["CLERK_SIGN_IN_URL"] || cfg.UserProfileURL != env["CLERK_USER_PROFILE_URL"] {
		t.Fatalf("unexpected account URLs: %q, %q", cfg.SignInURL, cfg.UserProfileURL)
	}
}

func TestLoadRejectsOtherLoopbackAccountOrigin(t *testing.T) {
	for _, name := range []string{"CLERK_SIGN_IN_URL", "CLERK_USER_PROFILE_URL"} {
		t.Run(name, func(t *testing.T) {
			env := validEnvironment()
			env[name] = "http://localhost:4318/account"
			if _, err := loadEnvironment(env); err == nil {
				t.Fatalf("%s accepted a different loopback origin", name)
			}
		})
	}
}
