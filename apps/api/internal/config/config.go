package config

import (
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"

	_ "time/tzdata"
)

type Config struct {
	Address            string
	DatabaseURL        string
	PublishableKey     string
	SecretKey          string
	FrontendAPIURL     string
	SignInURL          string
	UserProfileURL     string
	Origin             string
	CompatibilityZone *time.Location
	ShutdownTimeout    time.Duration
}

func Load(getenv func(string) string) (Config, error) {
	databaseURL, err := required(getenv, "DATABASE_URL")
	if err != nil {
		return Config{}, err
	}
	publishableKey, err := required(getenv, "CLERK_PUBLISHABLE_KEY")
	if err != nil {
		return Config{}, err
	}
	secretKey, err := required(getenv, "CLERK_SECRET_KEY")
	if err != nil {
		return Config{}, err
	}
	frontendAPIURL, err := webURL(getenv, "CLERK_FRONTEND_API_URL", false)
	if err != nil {
		return Config{}, err
	}
	signInURL, err := webURL(getenv, "CLERK_SIGN_IN_URL", true)
	if err != nil {
		return Config{}, err
	}
	userProfileURL, err := webURL(getenv, "CLERK_USER_PROFILE_URL", true)
	if err != nil {
		return Config{}, err
	}
	origin, err := webURL(getenv, "DAYBOOK_ORIGIN", true)
	if err != nil {
		return Config{}, err
	}
	for _, accountURL := range []struct{ name, value string }{
		{"CLERK_SIGN_IN_URL", signInURL}, {"CLERK_USER_PROFILE_URL", userProfileURL},
	} {
		if strings.HasPrefix(accountURL.value, "http://") && !strings.HasPrefix(accountURL.value, origin+"/") {
			return Config{}, fmt.Errorf("%s must use the Daybook origin for local HTTP", accountURL.name)
		}
	}
	compatibilityZone, err := time.LoadLocation("Asia/Taipei")
	if err != nil {
		return Config{}, fmt.Errorf("load compatibility zone: %w", err)
	}
	address := strings.TrimSpace(getenv("DAYBOOK_API_ADDRESS"))
	if address == "" {
		address = ":8080"
	}
	return Config{
		Address:            address,
		DatabaseURL:        databaseURL,
		PublishableKey:     publishableKey,
		SecretKey:          secretKey,
		FrontendAPIURL:     frontendAPIURL,
		SignInURL:          signInURL,
		UserProfileURL:     userProfileURL,
		Origin:             origin,
		CompatibilityZone: compatibilityZone,
		ShutdownTimeout:    5 * time.Second,
	}, nil
}

func required(getenv func(string) string, name string) (string, error) {
	value := strings.TrimSpace(getenv(name))
	if value == "" {
		return "", errors.New(name + " is required")
	}
	return value, nil
}

func webURL(getenv func(string) string, name string, localHTTP bool) (string, error) {
	value, err := required(getenv, name)
	if err != nil {
		return "", err
	}
	parsed, err := url.Parse(value)
	if err != nil || parsed.Scheme == "" || parsed.Host == "" || parsed.Hostname() == "" || parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
		return "", fmt.Errorf("%s must be a valid web URL without credentials, query, or fragment", name)
	}
	loopback := parsed.Hostname() == "localhost" || parsed.Hostname() == "127.0.0.1" || parsed.Hostname() == "::1"
	if parsed.Scheme != "https" && !(localHTTP && parsed.Scheme == "http" && loopback) {
		return "", fmt.Errorf("%s must use HTTPS, except for local loopback development", name)
	}
	path := parsed.EscapedPath()
	if path == "/" {
		path = ""
	} else {
		path = strings.TrimSuffix(path, "/")
	}
	return parsed.Scheme + "://" + parsed.Host + path, nil
}
