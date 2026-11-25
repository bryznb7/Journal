package config

import (
	"crypto/ecdsa"
	"errors"
	"fmt"
	"net/mail"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"daybook/api/internal/push"

	_ "time/tzdata"
)

type Config struct {
	Address           string
	DatabaseURL       string
	Origin            string
	SMTPHost          string
	SMTPPort          int
	SMTPFrom          string
	SMTPFromName      string
	SMTPUsername      string
	SMTPPassword      string
	SMTPRequireTLS    bool
	TrustProxy        bool
	SignupAllowlist   []string
	TurnstileSecret   string
	TurnstileTestKeys bool
	EmailDailyLimit   int
	VAPIDPublicKey    string
	VAPIDSubject      string
	VAPIDKey          *ecdsa.PrivateKey
	CompatibilityZone *time.Location
	ShutdownTimeout   time.Duration
}

func Load(getenv func(string) string) (Config, error) {
	databaseURL, err := required(getenv, "DATABASE_URL")
	if err != nil {
		return Config{}, err
	}
	origin, err := webURL(getenv, "DAYBOOK_ORIGIN", true)
	if err != nil {
		return Config{}, err
	}
	smtpHost, err := required(getenv, "SMTP_HOST")
	if err != nil {
		return Config{}, err
	}
	portString, err := required(getenv, "SMTP_PORT")
	if err != nil {
		return Config{}, err
	}
	smtpPort, err := strconv.Atoi(portString)
	if err != nil || smtpPort < 1 || smtpPort > 65535 {
		return Config{}, errors.New("SMTP_PORT must be 1–65535")
	}
	smtpFrom, err := required(getenv, "SMTP_FROM")
	if err != nil {
		return Config{}, err
	}
	address, err := mail.ParseAddress(smtpFrom)
	if err != nil || address.Address != smtpFrom {
		return Config{}, errors.New("SMTP_FROM must be one email address")
	}
	smtpFromName := strings.TrimSpace(getenv("SMTP_FROM_NAME"))
	if utf8.RuneCountInString(smtpFromName) > 64 || strings.ContainsAny(smtpFromName, "\r\n") {
		return Config{}, errors.New("SMTP_FROM_NAME must be one line of at most 64 characters")
	}
	smtpUsername := strings.TrimSpace(getenv("SMTP_USERNAME"))
	smtpPassword := getenv("SMTP_PASSWORD")
	if (smtpUsername == "") != (smtpPassword == "") {
		return Config{}, errors.New("SMTP_USERNAME and SMTP_PASSWORD must both be set or both be empty")
	}
	vapidPublic := strings.TrimSpace(getenv("VAPID_PUBLIC_KEY"))
	vapidPrivate := strings.TrimSpace(getenv("VAPID_PRIVATE_KEY"))
	vapidSubject := strings.TrimSpace(getenv("VAPID_SUBJECT"))
	var vapidKey *ecdsa.PrivateKey
	if vapidPublic != "" || vapidPrivate != "" || vapidSubject != "" {
		if vapidPublic == "" || vapidPrivate == "" || vapidSubject == "" {
			return Config{}, errors.New("VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT must all be set or all be empty")
		}
		vapidKey, err = push.ParseKeys(vapidPublic, vapidPrivate)
		if err != nil {
			return Config{}, errors.New("VAPID_PRIVATE_KEY must match VAPID_PUBLIC_KEY (base64url P-256)")
		}
		subject, err := url.Parse(vapidSubject)
		if err != nil || !((subject.Scheme == "mailto" && subject.Opaque != "") || (subject.Scheme == "https" && subject.Host != "")) {
			return Config{}, errors.New("VAPID_SUBJECT must be a mailto: or https: URL")
		}
	}
	turnstileSite := strings.TrimSpace(getenv("TURNSTILE_SITE_KEY"))
	turnstileSecret := strings.TrimSpace(getenv("TURNSTILE_SECRET_KEY"))
	if (turnstileSite == "") != (turnstileSecret == "") {
		return Config{}, errors.New("TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY must both be set or both be empty")
	}
	emailDailyLimit := 0
	if v := strings.TrimSpace(getenv("DAYBOOK_EMAIL_DAILY_LIMIT")); v != "" {
		emailDailyLimit, err = strconv.Atoi(v)
		if err != nil || emailDailyLimit < 1 {
			return Config{}, errors.New("DAYBOOK_EMAIL_DAILY_LIMIT must be a positive whole number")
		}
	}
	compatibilityZone, err := time.LoadLocation("Asia/Taipei")
	if err != nil {
		return Config{}, fmt.Errorf("load compatibility zone: %w", err)
	}
	apiAddress := strings.TrimSpace(getenv("DAYBOOK_API_ADDRESS"))
	if apiAddress == "" {
		apiAddress = ":8080"
	}
	trustProxy := false
	if v := strings.TrimSpace(getenv("DAYBOOK_TRUST_PROXY")); v != "" {
		trustProxy, err = strconv.ParseBool(v)
		if err != nil {
			return Config{}, errors.New("DAYBOOK_TRUST_PROXY must be true or false")
		}
	}
	var signupAllowlist []string
	explicitOpen := false
	// Not trimmed first, so a whitespace-only value is an error rather than "unset".
	// "open" is the deliberate public setting: no allowlist.
	raw := getenv("DAYBOOK_SIGNUP_ALLOWLIST")
	if raw != "" && strings.EqualFold(strings.TrimSpace(raw), "open") {
		explicitOpen = true
	} else if raw != "" {
		for _, part := range strings.Split(raw, ",") {
			v := strings.ToLower(strings.TrimSpace(part))
			address, err := mail.ParseAddress(v)
			if v == "" || len(v) > 254 || strings.ContainsAny(v, "\r\n") || err != nil || address.Address != v {
				return Config{}, errors.New("DAYBOOK_SIGNUP_ALLOWLIST must be a comma-separated list of email addresses")
			}
			signupAllowlist = append(signupAllowlist, v)
		}
	}
	if explicitOpen && turnstileSecret == "" {
		return Config{}, errors.New("DAYBOOK_SIGNUP_ALLOWLIST=open needs TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY")
	}
	// Open sign-up must not ship placeholder legal text; the web app reads the same value.
	if explicitOpen && strings.TrimSpace(getenv("DAYBOOK_LEGAL_STATUS")) != "final" {
		return Config{}, errors.New("DAYBOOK_SIGNUP_ALLOWLIST=open needs DAYBOOK_LEGAL_STATUS=final")
	}
	// Mirrors apps/web/lib/legal.ts: with open sign-up, /privacy and /terms must not answer 500.
	if explicitOpen {
		for _, name := range legalValueNames {
			v := strings.TrimSpace(getenv(name))
			if v == "" || utf8.RuneCountInString(v) > 120 || strings.ContainsFunc(v, func(r rune) bool { return r < 0x20 || r == 0x7f || r == '<' || r == '>' }) {
				return Config{}, errors.New("DAYBOOK_SIGNUP_ALLOWLIST=open needs a valid " + name)
			}
		}
		if _, err := time.Parse("2006-01-02", strings.TrimSpace(getenv("DAYBOOK_LEGAL_EFFECTIVE_DATE"))); err != nil {
			return Config{}, errors.New("DAYBOOK_SIGNUP_ALLOWLIST=open needs a valid DAYBOOK_LEGAL_EFFECTIVE_DATE")
		}
	}
	return Config{
		Address:           apiAddress,
		DatabaseURL:       databaseURL,
		Origin:            origin,
		SMTPHost:          smtpHost,
		SMTPPort:          smtpPort,
		SMTPFrom:          smtpFrom,
		SMTPFromName:      smtpFromName,
		SMTPUsername:      smtpUsername,
		SMTPPassword:      smtpPassword,
		SMTPRequireTLS:    !strings.EqualFold(smtpHost, "mailpit"),
		TrustProxy:        trustProxy,
		SignupAllowlist:   signupAllowlist,
		TurnstileSecret:   turnstileSecret,
		// Cloudflare's always-pass, always-block and token-spent test secrets.
		TurnstileTestKeys: turnstileSecret == "1x0000000000000000000000000000000AA" || turnstileSecret == "2x0000000000000000000000000000000AA" || turnstileSecret == "3x0000000000000000000000000000000AA",
		EmailDailyLimit:   emailDailyLimit,
		VAPIDPublicKey:    vapidPublic,
		VAPIDSubject:      vapidSubject,
		VAPIDKey:          vapidKey,
		CompatibilityZone: compatibilityZone,
		ShutdownTimeout:   5 * time.Second,
	}, nil
}

var legalValueNames = []string{"DAYBOOK_LEGAL_OPERATOR", "DAYBOOK_LEGAL_REGION", "DAYBOOK_LEGAL_HOST", "DAYBOOK_LEGAL_BACKUP_PROVIDER", "DAYBOOK_LEGAL_EMAIL_PROVIDER", "DAYBOOK_LEGAL_GOVERNING_LAW", "DAYBOOK_LEGAL_EFFECTIVE_DATE"}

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
	if err != nil || parsed.Scheme == "" || parsed.Host == "" || parsed.Hostname() == "" || parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" || (parsed.EscapedPath() != "" && parsed.EscapedPath() != "/") {
		return "", fmt.Errorf("%s must be a valid web URL without credentials, query, or fragment", name)
	}
	// A browser never sends an empty or zero-padded port, so such an origin could never match the Origin header.
	if strings.HasSuffix(parsed.Host, ":") {
		return "", fmt.Errorf("%s has an empty port", name)
	}
	if port := parsed.Port(); port != "" {
		if number, err := strconv.Atoi(port); err != nil || number < 1 || number > 65535 || strconv.Itoa(number) != port {
			return "", fmt.Errorf("%s must use a port from 1 to 65535 without leading zeros", name)
		}
	}
	host := strings.ToLower(parsed.Host)
	hostname := strings.ToLower(parsed.Hostname())
	loopback := hostname == "localhost" || hostname == "127.0.0.1" || hostname == "::1"
	if parsed.Scheme != "https" && !(localHTTP && parsed.Scheme == "http" && loopback) {
		return "", fmt.Errorf("%s must use HTTPS, except for local loopback development", name)
	}
	// Browsers serialize Origin with a lowercase host and no default port.
	if (parsed.Scheme == "https" && parsed.Port() == "443") || (parsed.Scheme == "http" && parsed.Port() == "80") {
		host = strings.TrimSuffix(host, ":"+parsed.Port())
	}
	return parsed.Scheme + "://" + host, nil
}
