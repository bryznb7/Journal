package auth

import (
	"bytes"
	"errors"
	"log/slog"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// Behaviour under test: redactEmails (new redact.go) and Service.internalError in routes.go. No redact test file exists yet.
// User instruction: "you can start the docker by yourself" (plan Task 1, redactEmails at the four auth log sites).
func TestRedactEmails(t *testing.T) {
	for _, c := range []struct{ in, want string }{
		{"550 5.1.1 <user@example.test>: rejected", "550 5.1.1 <<email>>: rejected"},
		{"a.b+c@x.io and d@e.example.test", "<email> and <email>"},
		{"to user@例え.テスト failed", "to <email> failed"},
		{"user@localhost down", "<email> down"},
		{"no address here", "no address here"},
	} {
		if got := redactEmails(c.in); got != c.want {
			t.Errorf("redactEmails(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

func TestInternalErrorRedacts(t *testing.T) {
	var logs bytes.Buffer
	s := New(nil, "http://127.0.0.1:4318", nil, time.Now, slog.New(slog.NewJSONHandler(&logs, nil)), false, nil)
	s.internalError(httptest.NewRecorder(), httptest.NewRequest("POST", "/", nil), "create account", errors.New("dup user@example.test"))
	if out := logs.String(); !strings.Contains(out, "<email>") || strings.Contains(out, "user@example.test") {
		t.Fatalf("log not redacted: %s", out)
	}
}
