package auth

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/mail"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestMessageHeaders(t *testing.T) {
	date := time.Date(2026, 11, 17, 8, 30, 0, 0, time.UTC)
	got := message(mail.Address{Name: "Nowment", Address: "nowment@dearo.app"}, "a@example.test", "Subj", "Body", date, "abc")
	if !strings.HasPrefix(got, "From: \"Nowment\" <nowment@dearo.app>\r\n") {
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
	if bare := message(mail.Address{Address: "nowment@dearo.app"}, "a@example.test", "Subj", "Body", date, "abc"); !strings.HasPrefix(bare, "From: <nowment@dearo.app>\r\n") {
		t.Errorf("From line without a name wrong in %q", bare)
	}
}

type countedMail struct {
	mu   sync.Mutex
	fail bool
	sent int
}

func (m *countedMail) Send(to, subject, body string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.fail {
		return errors.New("smtp down")
	}
	m.sent++
	return nil
}

func mailCountDB(t *testing.T, days ...time.Time) *pgxpool.Pool {
	t.Helper()
	databaseURL := os.Getenv("NOWMENT_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("NOWMENT_TEST_DATABASE_URL not set")
	}
	pool, err := pgxpool.New(context.Background(), databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	clear := func() {
		for _, day := range days {
			if _, err := pool.Exec(context.Background(), `DELETE FROM mail_daily_counts WHERE day = $1`, day.UTC().Format(time.DateOnly)); err != nil {
				t.Fatal(err)
			}
		}
	}
	clear()
	t.Cleanup(func() { clear(); pool.Close() })
	return pool
}

func storedMailCount(t *testing.T, pool *pgxpool.Pool, day time.Time) int {
	t.Helper()
	var sent int
	err := pool.QueryRow(context.Background(), `SELECT sent FROM mail_daily_counts WHERE day = $1`, day.UTC().Format(time.DateOnly)).Scan(&sent)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0
	}
	if err != nil {
		t.Fatal(err)
	}
	return sent
}

type mailLog struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (l *mailLog) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.Write(p)
}

func (l *mailLog) lines(level string) int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return strings.Count(l.buf.String(), `"level":"`+level+`"`)
}

func (l *mailLog) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.String()
}

func TestDailyCount(t *testing.T) {
	now := time.Date(2031, 11, 17, 23, 0, 0, 0, time.UTC)
	pool := mailCountDB(t, now, now.Add(2*time.Hour))
	logs := &mailLog{}
	inner := &countedMail{}
	count := &DailyCount{Sender: inner, DB: pool, Limit: 10, Now: func() time.Time { return now }, Logger: slog.New(slog.NewJSONHandler(logs, nil))}
	send := func(n int) {
		t.Helper()
		for i := 0; i < n; i++ {
			if err := count.Send("a@example.test", "s", "b"); err != nil {
				t.Fatal(err)
			}
		}
	}
	send(7)
	if count.NearLimit() || logs.lines("WARN") != 0 {
		t.Fatalf("after 7: near = %v, logs %s", count.NearLimit(), logs)
	}
	send(1)
	if !count.NearLimit() || logs.lines("WARN") != 1 || !strings.Contains(logs.String(), "email sending near daily limit") {
		t.Fatalf("after 8: near = %v, logs %s", count.NearLimit(), logs)
	}
	inner.fail = true
	if err := count.Send("a@example.test", "s", "b"); err == nil {
		t.Fatal("failing send returned nil")
	}
	inner.fail = false
	send(1)
	if logs.lines("ERROR") != 0 || storedMailCount(t, pool, now) != 9 {
		t.Fatalf("a failed send was counted: stored %d, logs %s", storedMailCount(t, pool, now), logs)
	}
	send(2)
	if logs.lines("ERROR") != 1 || logs.lines("WARN") != 1 || !strings.Contains(logs.String(), "email daily limit reached") {
		t.Fatalf("after 11: logs %s", logs)
	}
	now = now.Add(2 * time.Hour)
	if count.NearLimit() {
		t.Fatal("near limit on the next UTC day")
	}
	send(1)
	if storedMailCount(t, pool, now) != 1 || storedMailCount(t, pool, now.Add(-2*time.Hour)) != 11 {
		t.Fatalf("stored counts %d and %d", storedMailCount(t, pool, now.Add(-2*time.Hour)), storedMailCount(t, pool, now))
	}

	quiet := &mailLog{}
	off := &DailyCount{Sender: &countedMail{}, DB: pool, Now: func() time.Time { return now }, Logger: slog.New(slog.NewJSONHandler(quiet, nil))}
	for i := 0; i < 20; i++ {
		if err := off.Send("a@example.test", "s", "b"); err != nil || off.NearLimit() {
			t.Fatalf("limit 0, send %d: near = %v, err = %v", i, off.NearLimit(), err)
		}
	}
	if quiet.String() != "" {
		t.Fatalf("limit 0 logged: %s", quiet)
	}
}

func TestDailyCountSurvivesRestart(t *testing.T) {
	now := time.Date(2031, 11, 18, 12, 0, 0, 0, time.UTC)
	pool := mailCountDB(t, now)
	before := &mailLog{}
	first := &DailyCount{Sender: &countedMail{}, DB: pool, Limit: 10, Now: func() time.Time { return now }, Logger: slog.New(slog.NewJSONHandler(before, nil))}
	for range 8 {
		if err := first.Send("a@example.test", "s", "b"); err != nil {
			t.Fatal(err)
		}
	}
	if before.lines("WARN") != 1 {
		t.Fatalf("before the restart: %s", before)
	}
	after := &mailLog{}
	restarted := &DailyCount{Sender: &countedMail{}, DB: pool, Limit: 10, Now: func() time.Time { return now }, Logger: slog.New(slog.NewJSONHandler(after, nil))}
	if !restarted.NearLimit() {
		t.Fatal("a restarted api forgot the mail sent today")
	}
	for range 2 {
		if err := restarted.Send("a@example.test", "s", "b"); err != nil {
			t.Fatal(err)
		}
	}
	if after.lines("WARN") != 0 || after.lines("ERROR") != 1 || !strings.Contains(after.String(), `"msg":"email daily limit reached","sent":10,"limit":10`) {
		t.Fatalf("after the restart: %s", after)
	}
}

func TestDailyCountConcurrentSends(t *testing.T) {
	now := time.Date(2031, 11, 19, 12, 0, 0, 0, time.UTC)
	pool := mailCountDB(t, now)
	logs := &mailLog{}
	counts := []*DailyCount{
		{Sender: &countedMail{}, DB: pool, Limit: 30, Now: func() time.Time { return now }, Logger: slog.New(slog.NewJSONHandler(logs, nil))},
		{Sender: &countedMail{}, DB: pool, Limit: 30, Now: func() time.Time { return now }, Logger: slog.New(slog.NewJSONHandler(logs, nil))},
	}
	var wg sync.WaitGroup
	for i := range 40 {
		wg.Go(func() {
			if err := counts[i%2].Send("a@example.test", "s", "b"); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if stored := storedMailCount(t, pool, now); stored != 40 {
		t.Fatalf("stored %d after 40 concurrent sends", stored)
	}
	if logs.lines("WARN") != 1 || logs.lines("ERROR") != 1 {
		t.Fatalf("each crossing must log once: %s", logs)
	}
	fresh := &DailyCount{Sender: &countedMail{}, DB: pool, Limit: 30, Now: func() time.Time { return now }, Logger: slog.New(slog.NewJSONHandler(logs, nil))}
	if !fresh.NearLimit() {
		t.Fatal("near limit not reported after 40 of 30")
	}
}

func TestDailyCountDayIsUTC(t *testing.T) {
	tokyo := time.FixedZone("UTC+9", 9*60*60)
	now := time.Date(2031, 11, 20, 23, 59, 0, 0, time.UTC).In(tokyo)
	pool := mailCountDB(t, now, now.Add(2*time.Minute))
	count := &DailyCount{Sender: &countedMail{}, DB: pool, Limit: 5, Now: func() time.Time { return now }, Logger: slog.New(slog.NewJSONHandler(io.Discard, nil))}
	for range 4 {
		if err := count.Send("a@example.test", "s", "b"); err != nil {
			t.Fatal(err)
		}
	}
	if !count.NearLimit() || storedMailCount(t, pool, time.Date(2031, 11, 20, 0, 0, 0, 0, time.UTC)) != 4 {
		t.Fatal("sends before UTC midnight are not counted on that UTC day")
	}
	now = now.Add(2 * time.Minute)
	if count.NearLimit() {
		t.Fatal("near limit after UTC midnight")
	}
	if err := count.Send("a@example.test", "s", "b"); err != nil {
		t.Fatal(err)
	}
	if storedMailCount(t, pool, time.Date(2031, 11, 21, 0, 0, 0, 0, time.UTC)) != 1 {
		t.Fatal("a send after UTC midnight is not counted on the new UTC day")
	}
}

func TestDailyCountKeepsCountingWhenTheTableFails(t *testing.T) {
	pool, err := pgxpool.New(context.Background(), "postgres://nowment@127.0.0.1:1/none")
	if err != nil {
		t.Fatal(err)
	}
	pool.Close()
	now := time.Date(2031, 11, 22, 12, 0, 0, 0, time.UTC)
	logs := &mailLog{}
	count := &DailyCount{Sender: &countedMail{}, DB: pool, Limit: 5, Now: func() time.Time { return now }, Logger: slog.New(slog.NewJSONHandler(logs, nil))}
	if count.NearLimit() || !strings.Contains(logs.String(), `"msg":"read mail count"`) {
		t.Fatalf("a failed read: near = %v, logs %s", count.NearLimit(), logs)
	}
	for range 4 {
		if err := count.Send("a@example.test", "s", "b"); err != nil {
			t.Fatalf("a mail that left was reported as failed: %v", err)
		}
	}
	if !count.NearLimit() || strings.Count(logs.String(), `"msg":"count sent mail"`) != 4 || logs.lines("WARN") != 1 {
		t.Fatalf("the in-memory fallback: near = %v, logs %s", count.NearLimit(), logs)
	}
}

func fakeMailServer(t *testing.T, replies map[string]string) (int, <-chan string) {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	steps := make(chan string, 20)
	go func() {
		defer close(steps)
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		reader := bufio.NewReader(conn)
		answer := func(step, usual string) {
			if reply, ok := replies[step]; ok {
				usual = reply
			}
			steps <- step
			if usual != "" {
				_, _ = conn.Write([]byte(usual + "\r\n"))
			}
		}
		answer("connect", "220 test")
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
				answer("message", "250 queued")
			case inData:
			case strings.HasPrefix(line, "EHLO"):
				answer("EHLO", "250 test")
			case line == "DATA":
				inData = true
				answer("DATA", "354 go on")
			case line == "QUIT":
				answer("QUIT", "221 bye")
			case line == "STARTTLS":
				answer("STARTTLS", "220 go on")
				_, _ = io.Copy(io.Discard, conn)
				return
			default:
				answer("other", "250 ok")
			}
		}
	}()
	return listener.Addr().(*net.TCPAddr).Port, steps
}

func TestSendIgnoresQuitFailureAfterDelivery(t *testing.T) {
	port, steps := fakeMailServer(t, map[string]string{"QUIT": "554 broken goodbye"})
	err := SMTP{Host: "127.0.0.1", Port: port, From: "nowment@example.test"}.Send("a@example.test", "Subj", "Body")
	if err != nil {
		t.Fatalf("Send = %v after the server accepted the message", err)
	}
	seen := map[string]bool{}
	for step := range steps {
		seen[step] = true
	}
	if !seen["message"] || !seen["QUIT"] {
		t.Fatalf("message not delivered: %v", seen)
	}
}

func TestSendGivesUpOnASilentServer(t *testing.T) {
	const limit = 300 * time.Millisecond
	for _, test := range []struct {
		name       string
		replies    map[string]string
		requireTLS bool
		last       string
		sent       bool
	}{
		{name: "no greeting", replies: map[string]string{"connect": ""}, last: "connect"},
		{name: "no answer to DATA", replies: map[string]string{"DATA": ""}, last: "DATA"},
		{name: "no answer to the message", replies: map[string]string{"message": ""}, last: "message"},
		{name: "no TLS handshake", replies: map[string]string{"EHLO": "250-test\r\n250 STARTTLS"}, requireTLS: true, last: "STARTTLS"},
		{name: "no answer to QUIT", replies: map[string]string{"QUIT": ""}, last: "QUIT", sent: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			port, steps := fakeMailServer(t, test.replies)
			sender := SMTP{Host: "127.0.0.1", Port: port, From: "nowment@example.test", RequireTLS: test.requireTLS, limit: limit}
			result := make(chan error, 1)
			start := time.Now()
			go func() { result <- sender.Send("a@example.test", "Subj", "Body") }()
			var err error
			select {
			case err = <-result:
			case <-time.After(10 * time.Second):
				t.Fatal("Send still waits for a silent server")
			}
			if took := time.Since(start); took < limit {
				t.Errorf("Send gave up after %v, before its limit of %v", took, limit)
			}
			if test.sent && err != nil {
				t.Errorf("Send = %v after the server accepted the message", err)
			}
			if !test.sent && !errors.Is(err, os.ErrDeadlineExceeded) {
				t.Errorf("Send = %v, want a timeout", err)
			}
			if err != nil && strings.Contains(err.Error(), "@") {
				t.Errorf("the error holds an address: %v", err)
			}
			last := ""
			closed := time.After(10 * time.Second)
			for open := true; open; {
				select {
				case step, ok := <-steps:
					if open = ok; ok {
						last = step
					}
				case <-closed:
					t.Fatal("Send left the connection open")
				}
			}
			if last != test.last {
				t.Errorf("the server went silent at %q, want %q", last, test.last)
			}
		})
	}
}
