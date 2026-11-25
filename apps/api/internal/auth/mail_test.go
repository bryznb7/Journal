package auth

import (
	"bufio"
	"bytes"
	"errors"
	"log/slog"
	"net"
	"net/mail"
	"strings"
	"testing"
	"time"
)

// Behaviour under test: message() in apps/api/internal/auth/mail.go. No mail test file exists yet.
// User instruction: "did we miss anything else? if no, start daybook-feature" (plan Task 5 part 1, TestMessageHeaders).
func TestMessageHeaders(t *testing.T) {
	date := time.Date(2026, 11, 17, 8, 30, 0, 0, time.UTC)
	got := message(mail.Address{Name: "Dearo", Address: "daybook@dearo.app"}, "a@example.test", "Subj", "Body", date, "abc")
	if !strings.HasPrefix(got, "From: \"Dearo\" <daybook@dearo.app>\r\n") {
		t.Fatalf("From line wrong in %q", got)
	}
	for _, want := range []string{"\r\nDate: Tue, 17 Nov 2026 08:30:00 +0000\r\n", "\r\nMessage-ID: <abc@dearo.app>\r\n", "\r\nMIME-Version: 1.0\r\n"} {
		if !strings.Contains(got, want) {
			t.Errorf("message lacks %q: %q", want, got)
		}
	}
	if !strings.HasSuffix(got, "\r\n\r\nBody\r\n") {
		t.Errorf("message does not end with the body: %q", got)
	}
	if strings.Contains(strings.ReplaceAll(got, "\r\n", ""), "\n") {
		t.Errorf("bare LF in %q", got)
	}
	if bare := message(mail.Address{Address: "daybook@dearo.app"}, "a@example.test", "Subj", "Body", date, "abc"); !strings.HasPrefix(bare, "From: <daybook@dearo.app>\r\n") {
		t.Errorf("From line without a name wrong in %q", bare)
	}
}

type countedMail struct{ fail bool }

func (m *countedMail) Send(to, subject, body string) error {
	if m.fail {
		return errors.New("smtp down")
	}
	return nil
}

func TestDailyCount(t *testing.T) {
	var logs bytes.Buffer
	now := time.Date(2026, 11, 17, 23, 0, 0, 0, time.UTC)
	inner := &countedMail{}
	count := &DailyCount{Sender: inner, Limit: 10, Now: func() time.Time { return now }, Logger: slog.New(slog.NewJSONHandler(&logs, nil))}
	lines := func(level string) int { return strings.Count(logs.String(), `"level":"`+level+`"`) }
	send := func(n int) {
		t.Helper()
		for i := 0; i < n; i++ {
			if err := count.Send("a@example.test", "s", "b"); err != nil {
				t.Fatal(err)
			}
		}
	}
	send(7)
	if count.NearLimit() || lines("WARN") != 0 {
		t.Fatalf("after 7: near = %v, logs %s", count.NearLimit(), logs.String())
	}
	send(1)
	if !count.NearLimit() || lines("WARN") != 1 || !strings.Contains(logs.String(), "email sending near daily limit") {
		t.Fatalf("after 8: near = %v, logs %s", count.NearLimit(), logs.String())
	}
	inner.fail = true
	if err := count.Send("a@example.test", "s", "b"); err == nil {
		t.Fatal("failing send returned nil")
	}
	inner.fail = false
	send(1)
	if lines("ERROR") != 0 {
		t.Fatalf("a failed send was counted: %s", logs.String())
	}
	send(2)
	if lines("ERROR") != 1 || lines("WARN") != 1 || !strings.Contains(logs.String(), "email daily limit reached") {
		t.Fatalf("after 11: logs %s", logs.String())
	}
	now = now.Add(2 * time.Hour)
	if count.NearLimit() {
		t.Fatal("near limit on the next UTC day")
	}
	send(1)
	if count.sent != 1 {
		t.Fatalf("next day count = %d", count.sent)
	}

	logs.Reset()
	off := &DailyCount{Sender: &countedMail{}, Now: func() time.Time { return now }, Logger: slog.New(slog.NewJSONHandler(&logs, nil))}
	for i := 0; i < 20; i++ {
		if err := off.Send("a@example.test", "s", "b"); err != nil || off.NearLimit() {
			t.Fatalf("limit 0, send %d: near = %v, err = %v", i, off.NearLimit(), err)
		}
	}
	if logs.Len() != 0 {
		t.Fatalf("limit 0 logged: %s", logs.String())
	}
}

// The message is delivered once the server accepts DATA; a failing QUIT afterwards must not report it as unsent.
func TestSendIgnoresQuitFailureAfterDelivery(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	delivered := make(chan bool, 1)
	go func() {
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		reader := bufio.NewReader(conn)
		write := func(line string) { _, _ = conn.Write([]byte(line + "\r\n")) }
		write("220 test")
		inData := false
		for {
			line, err := reader.ReadString('\n')
			if err != nil {
				return
			}
			line = strings.TrimRight(line, "\r\n")
			switch {
			case inData && line == ".":
				inData = false
				delivered <- true
				write("250 queued")
			case inData:
			case strings.HasPrefix(line, "EHLO"):
				write("250 test")
			case strings.HasPrefix(line, "DATA"):
				inData = true
				write("354 go on")
			case strings.HasPrefix(line, "QUIT"):
				write("554 broken goodbye")
				return
			default:
				write("250 ok")
			}
		}
	}()
	port := listener.Addr().(*net.TCPAddr).Port
	err = SMTP{Host: "127.0.0.1", Port: port, From: "daybook@example.test"}.Send("a@example.test", "Subj", "Body")
	if err != nil {
		t.Fatalf("Send = %v after the server accepted the message", err)
	}
	if !<-delivered {
		t.Fatal("message not delivered")
	}
}
