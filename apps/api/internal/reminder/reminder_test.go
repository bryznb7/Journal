package reminder

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func b64(n int) string { return base64.RawURLEncoding.EncodeToString(make([]byte, n)) }

func build(t *testing.T, edit func(body, sub, keys map[string]any)) map[string]json.RawMessage {
	t.Helper()
	keys := map[string]any{"p256dh": b64(65), "auth": b64(16)}
	sub := map[string]any{"endpoint": "https://fcm.googleapis.com/fcm/send/abc", "keys": keys}
	body := map[string]any{"time": "20:00", "timeZone": "Europe/London", "subscription": sub,
		"previousEndpoint": "https://fcm.googleapis.com/fcm/send/old"}
	if edit != nil {
		edit(body, sub, keys)
	}
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	var object map[string]json.RawMessage
	if err := json.Unmarshal(raw, &object); err != nil {
		t.Fatal(err)
	}
	return object
}

func TestParseAcceptsSpecExamples(t *testing.T) {
	old := "https://fcm.googleapis.com/fcm/send/old"
	cases := []struct {
		name     string
		edit     func(body, sub, keys map[string]any)
		endpoint string
		previous *string
	}{
		{"put example", nil, "https://fcm.googleapis.com/fcm/send/abc", &old},
		{"no previousEndpoint", func(b, _, _ map[string]any) { delete(b, "previousEndpoint") }, "https://fcm.googleapis.com/fcm/send/abc", nil},
		{"apple", func(b, s, _ map[string]any) {
			delete(b, "previousEndpoint")
			s["endpoint"] = "https://web.push.apple.com/x"
		}, "https://web.push.apple.com/x", nil},
		{"windows", func(b, s, _ map[string]any) {
			delete(b, "previousEndpoint")
			s["endpoint"] = "https://wns2-par02p.notify.windows.com/w/?token=x"
		}, "https://wns2-par02p.notify.windows.com/w/?token=x", nil},
	}
	for _, c := range cases {
		got, err := Parse(build(t, c.edit))
		if err != nil {
			t.Fatalf("%s: %v", c.name, err)
		}
		if got.Time != "20:00" || got.TimeZone != "Europe/London" || got.Endpoint != c.endpoint {
			t.Fatalf("%s: got %#v", c.name, got)
		}
		if (got.PreviousEndpoint == nil) != (c.previous == nil) || c.previous != nil && *got.PreviousEndpoint != *c.previous {
			t.Fatalf("%s: previous = %v", c.name, got.PreviousEndpoint)
		}
	}
}

func TestParseRejects(t *testing.T) {
	endpoint := func(v string) func(_, s, _ map[string]any) {
		return func(_, s, _ map[string]any) { s["endpoint"] = v }
	}
	cases := []struct {
		name string
		edit func(body, sub, keys map[string]any)
		want error
		text string
	}{
		{"extra key", func(b, _, _ map[string]any) { b["extra"] = 1 }, ErrInvalidReminder, "Invalid reminder."},
		{"expirationTime", func(_, s, _ map[string]any) { s["expirationTime"] = nil }, ErrInvalidReminder, "Invalid reminder."},
		{"missing auth", func(_, _, k map[string]any) { delete(k, "auth") }, ErrInvalidReminder, "Invalid reminder."},
		{"previousEndpoint 5", func(b, _, _ map[string]any) { b["previousEndpoint"] = 5 }, ErrInvalidReminder, "Invalid reminder."},
		{"previousEndpoint 1025", func(b, _, _ map[string]any) { b["previousEndpoint"] = strings.Repeat("a", 1025) }, ErrInvalidReminder, "Invalid reminder."},
		{"previousEndpoint NUL", func(b, _, _ map[string]any) { b["previousEndpoint"] = "a\x00b" }, ErrInvalidReminder, "Invalid reminder."},
		{"time 8:00", func(b, _, _ map[string]any) { b["time"] = "8:00" }, ErrInvalidReminder, "Invalid reminder."},
		{"time 24:00", func(b, _, _ map[string]any) { b["time"] = "24:00" }, ErrInvalidReminder, "Invalid reminder."},
		{"time 20:00:00", func(b, _, _ map[string]any) { b["time"] = "20:00:00" }, ErrInvalidReminder, "Invalid reminder."},
		{"p256dh 64 bytes", func(_, _, k map[string]any) { k["p256dh"] = b64(64) }, ErrInvalidReminder, "Invalid reminder."},
		{"auth 15 bytes", func(_, _, k map[string]any) { k["auth"] = b64(15) }, ErrInvalidReminder, "Invalid reminder."},
		{"empty endpoint", endpoint(""), ErrInvalidReminder, "Invalid reminder."},
		{"zone empty", func(b, _, _ map[string]any) { b["timeZone"] = "" }, ErrInvalidTimeZone, "Invalid time zone."},
		{"zone CET", func(b, _, _ map[string]any) { b["timeZone"] = "CET" }, ErrInvalidTimeZone, "Invalid time zone."},
		{"zone Local", func(b, _, _ map[string]any) { b["timeZone"] = "Local" }, ErrInvalidTimeZone, "Invalid time zone."},
		{"zone Nowhere", func(b, _, _ map[string]any) { b["timeZone"] = "Nowhere/Zone" }, ErrInvalidTimeZone, "Invalid time zone."},
		{"http", endpoint("http://fcm.googleapis.com/x"), ErrUnsupportedPushService, "This push service is not supported."},
		{"userinfo", endpoint("https://u@fcm.googleapis.com/x"), ErrUnsupportedPushService, "This push service is not supported."},
		{"port", endpoint("https://fcm.googleapis.com:8443/x"), ErrUnsupportedPushService, "This push service is not supported."},
		{"lookalike host", endpoint("https://push.apple.com.evil.example/x"), ErrUnsupportedPushService, "This push service is not supported."},
	}
	for _, c := range cases {
		_, err := Parse(build(t, c.edit))
		if !errors.Is(err, c.want) || err.Error() != c.text {
			t.Fatalf("%s: error = %v, want %q", c.name, err, c.text)
		}
	}
}

func TestParseDevice(t *testing.T) {
	good := map[string]json.RawMessage{"endpoint": json.RawMessage(`"https://example.test/stale"`)}
	if got, err := ParseDevice(good); err != nil || got != "https://example.test/stale" {
		t.Fatalf("ParseDevice = %q, %v", got, err)
	}
	for _, raw := range []string{`{}`, `{"endpoint":""}`, `{"endpoint":5}`, `{"endpoint":"a","x":1}`, `{"endpoint":"a\u0000b"}`, `{"endpoint":"` + strings.Repeat("a", 1025) + `"}`} {
		var object map[string]json.RawMessage
		_ = json.Unmarshal([]byte(raw), &object)
		if _, err := ParseDevice(object); !errors.Is(err, ErrInvalidReminder) {
			t.Fatalf("ParseDevice(%s) error = %v", raw, err)
		}
	}
}
