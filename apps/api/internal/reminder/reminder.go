package reminder

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/url"
	"strings"
	"time"

	"daybook/api/internal/postgres"
	"daybook/api/internal/readmodels"
)

var (
	ErrInvalidReminder        = errors.New("Invalid reminder.")
	ErrInvalidTimeZone        = readmodels.ErrInvalidTimeZone
	ErrUnsupportedPushService = errors.New("This push service is not supported.")
)

const maxEndpoint = 1024

// Parse checks in order: shape, time, keys, zone, endpoint.
func Parse(object map[string]json.RawMessage) (postgres.ReminderInput, error) {
	var in postgres.ReminderInput
	var endpoint, p256dh, auth string
	subscription, keys := map[string]json.RawMessage{}, map[string]json.RawMessage{}
	if !keysAre(object, "time", "timeZone", "subscription") && !keysAre(object, "time", "timeZone", "subscription", "previousEndpoint") ||
		json.Unmarshal(object["time"], &in.Time) != nil ||
		json.Unmarshal(object["timeZone"], &in.TimeZone) != nil ||
		json.Unmarshal(object["subscription"], &subscription) != nil || !keysAre(subscription, "endpoint", "keys") ||
		json.Unmarshal(subscription["endpoint"], &endpoint) != nil ||
		json.Unmarshal(subscription["keys"], &keys) != nil || !keysAre(keys, "p256dh", "auth") ||
		json.Unmarshal(keys["p256dh"], &p256dh) != nil || json.Unmarshal(keys["auth"], &auth) != nil {
		return in, ErrInvalidReminder
	}
	if raw, ok := object["previousEndpoint"]; ok {
		var previous string
		if json.Unmarshal(raw, &previous) != nil || !validEndpoint(previous) {
			return in, ErrInvalidReminder
		}
		in.PreviousEndpoint = &previous
	}
	if t, err := time.Parse("15:04", in.Time); err != nil || t.Format("15:04") != in.Time {
		return in, ErrInvalidReminder
	}
	if !keyLen(p256dh, 65) || !keyLen(auth, 16) {
		return in, ErrInvalidReminder
	}
	if _, err := readmodels.TimeZone(in.TimeZone); err != nil {
		return in, err
	}
	if !validEndpoint(endpoint) {
		return in, ErrInvalidReminder
	}
	if err := pushEndpoint(endpoint); err != nil {
		return in, err
	}
	in.Endpoint = endpoint
	return in, nil
}

// ParseDevice has no host check, because sign-out may send a stale endpoint.
func ParseDevice(object map[string]json.RawMessage) (string, error) {
	var endpoint string
	if !keysAre(object, "endpoint") || json.Unmarshal(object["endpoint"], &endpoint) != nil || !validEndpoint(endpoint) {
		return "", ErrInvalidReminder
	}
	return endpoint, nil
}

func keysAre(object map[string]json.RawMessage, keys ...string) bool {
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

func validEndpoint(value string) bool { return len(value) >= 1 && len(value) <= maxEndpoint }

func keyLen(value string, want int) bool {
	raw, err := base64.RawURLEncoding.DecodeString(value)
	return err == nil && len(raw) == want
}

func pushEndpoint(raw string) error {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Port() != "" {
		return ErrUnsupportedPushService
	}
	host := u.Hostname()
	switch {
	case host == "fcm.googleapis.com", host == "updates.push.services.mozilla.com", host == "web.push.apple.com",
		strings.HasSuffix(host, ".push.apple.com"), strings.HasSuffix(host, ".notify.windows.com"):
		return nil
	}
	return ErrUnsupportedPushService
}
