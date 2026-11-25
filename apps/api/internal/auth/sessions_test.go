package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	testOrigin     = "http://127.0.0.1:4318"
	windowsChrome  = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
	androidFirefox = "Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0"
)

// sessionsFixture registers verified accounts directly and signs them in through the real route.
type sessionsFixture struct {
	t       *testing.T
	pool    *pgxpool.Pool
	mux     *http.ServeMux
	mu      sync.Mutex
	current time.Time
}

func newSessionsFixture(t *testing.T) *sessionsFixture {
	t.Helper()
	databaseURL := os.Getenv("DAYBOOK_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("DAYBOOK_TEST_DATABASE_URL not set")
	}
	pool, err := pgxpool.New(context.Background(), databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	f := &sessionsFixture{t: t, pool: pool, mux: http.NewServeMux(), current: time.Now().UTC().Truncate(time.Microsecond)}
	service := New(pool, testOrigin, &captureMail{}, f.now, slog.New(slog.NewTextHandler(io.Discard, nil)), false, nil)
	service.Register(f.mux)
	return f
}

func (f *sessionsFixture) now() time.Time {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.current
}

func (f *sessionsFixture) advance(d time.Duration) {
	f.mu.Lock()
	f.current = f.current.Add(d)
	f.mu.Unlock()
}

func (f *sessionsFixture) account(password string) (int64, string) {
	f.t.Helper()
	hash, err := hashPassword(password)
	if err != nil {
		f.t.Fatal(err)
	}
	email := fmt.Sprintf("sessions-%d@example.test", time.Now().UnixNano())
	var id int64
	if err := f.pool.QueryRow(context.Background(), `INSERT INTO users (created_at, email, display_name, password_hash, email_verified_at) VALUES (now(), $1, 'S', $2, now()) RETURNING id`, email, hash).Scan(&id); err != nil {
		f.t.Fatal(err)
	}
	f.t.Cleanup(func() { _, _ = f.pool.Exec(context.Background(), "DELETE FROM users WHERE id = $1", id) })
	return id, email
}

func (f *sessionsFixture) request(method, path string, body any, cookie *http.Cookie, userAgent string) *httptest.ResponseRecorder {
	f.t.Helper()
	var input io.Reader
	if body != nil {
		encoded, _ := json.Marshal(body)
		input = bytes.NewReader(encoded)
	}
	r := httptest.NewRequest(method, path, input)
	if body != nil {
		r.Header.Set("Content-Type", "application/json")
	}
	r.Header.Set("Origin", testOrigin)
	if userAgent != "" {
		r.Header.Set("User-Agent", userAgent)
	}
	if cookie != nil {
		r.AddCookie(cookie)
	}
	w := httptest.NewRecorder()
	f.mux.ServeHTTP(w, r)
	return w
}

func (f *sessionsFixture) signIn(email, password, userAgent string) *http.Cookie {
	f.t.Helper()
	w := f.request(http.MethodPost, "/api/auth/sign-in", map[string]string{"email": email, "password": password}, nil, userAgent)
	if w.Code != 200 {
		f.t.Fatalf("sign-in: %d %s", w.Code, w.Body.String())
	}
	for _, cookie := range w.Result().Cookies() {
		if cookie.Name == sessionCookie {
			return cookie
		}
	}
	f.t.Fatal("sign-in set no session cookie")
	return nil
}

func (f *sessionsFixture) list(cookie *http.Cookie) []DeviceSession {
	f.t.Helper()
	w := f.request(http.MethodGet, "/api/account/sessions", nil, cookie, "")
	if w.Code != 200 {
		f.t.Fatalf("list sessions: %d %s", w.Code, w.Body.String())
	}
	var body struct{ Sessions []DeviceSession }
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		f.t.Fatal(err)
	}
	return body.Sessions
}

func TestSignedInDevices(t *testing.T) {
	f := newSessionsFixture(t)
	const password = "devices password 123"
	_, email := f.account(password)
	_, otherEmail := f.account(password)

	laptop := f.signIn(email, password, windowsChrome)
	f.advance(time.Minute)
	phone := f.signIn(email, password, androidFirefox)
	f.advance(time.Minute)
	tablet := f.signIn(email, password, "")
	stranger := f.signIn(otherEmail, password, windowsChrome)

	sessions := f.list(phone)
	if len(sessions) != 3 {
		t.Fatalf("list: got %d sessions, want 3: %+v", len(sessions), sessions)
	}
	if !sessions[0].Current || sessions[0].Label != "Firefox on Android" {
		t.Fatalf("list: first row is not this device: %+v", sessions[0])
	}
	labels := map[string]bool{}
	for _, s := range sessions[1:] {
		if s.Current {
			t.Fatalf("list: two current rows: %+v", sessions)
		}
		labels[s.Label] = true
	}
	if !labels["Chrome on Windows"] || !labels[""] {
		t.Fatalf("list: labels %v, want the laptop and the unlabelled tablet", labels)
	}
	if sessions[1].LastSeenAt.Before(sessions[2].LastSeenAt) {
		t.Fatalf("list: other devices not newest first: %+v", sessions[1:])
	}

	// Another account's session id is not this user's to see or end.
	strangerID := f.list(stranger)[0].ID
	if w := f.request(http.MethodDelete, "/api/account/sessions/"+strangerID, nil, phone, ""); w.Code != 404 {
		t.Fatalf("revoke another user's session: %d %s", w.Code, w.Body.String())
	}
	if w := f.request(http.MethodGet, "/api/auth/me", nil, stranger, ""); w.Code != 200 {
		t.Fatalf("stranger signed out by someone else: %d", w.Code)
	}
	for _, bad := range []string{"0", "-1", "abc", "99999999999999999999"} {
		if w := f.request(http.MethodDelete, "/api/account/sessions/"+bad, nil, phone, ""); w.Code != 404 {
			t.Fatalf("revoke id %q: %d", bad, w.Code)
		}
	}

	// Ending the laptop's session from the phone signs the laptop out and leaves the phone in.
	var laptopID string
	for _, s := range sessions {
		if s.Label == "Chrome on Windows" {
			laptopID = s.ID
		}
	}
	if w := f.request(http.MethodDelete, "/api/account/sessions/"+laptopID, nil, phone, ""); w.Code != 204 || len(w.Result().Cookies()) != 0 {
		t.Fatalf("revoke laptop: %d cookies=%v", w.Code, w.Result().Cookies())
	}
	if w := f.request(http.MethodGet, "/api/auth/me", nil, laptop, ""); w.Code != 401 {
		t.Fatalf("laptop still signed in: %d", w.Code)
	}
	if w := f.request(http.MethodDelete, "/api/account/sessions/"+laptopID, nil, phone, ""); w.Code != 404 {
		t.Fatalf("revoke laptop twice: %d", w.Code)
	}

	// Sign out of all other devices keeps only the phone.
	w := f.request(http.MethodPost, "/api/account/sessions/revoke-others", nil, phone, "")
	if w.Code != 200 || w.Body.String() != "{\"revoked\":1}\n" {
		t.Fatalf("revoke others: %d %s", w.Code, w.Body.String())
	}
	if w := f.request(http.MethodGet, "/api/auth/me", nil, tablet, ""); w.Code != 401 {
		t.Fatalf("tablet still signed in: %d", w.Code)
	}
	if left := f.list(phone); len(left) != 1 || !left[0].Current {
		t.Fatalf("after revoke others: %+v", left)
	}
	if w := f.request(http.MethodGet, "/api/auth/me", nil, stranger, ""); w.Code != 200 {
		t.Fatalf("revoke others reached another account: %d", w.Code)
	}

	// Writes need the exact Origin like every other account route.
	r := httptest.NewRequest(http.MethodPost, "/api/account/sessions/revoke-others", nil)
	r.AddCookie(phone)
	rec := httptest.NewRecorder()
	f.mux.ServeHTTP(rec, r)
	if rec.Code != 403 {
		t.Fatalf("revoke others without Origin: %d", rec.Code)
	}

	// Ending this device's own session clears its cookie.
	own := f.list(phone)[0].ID
	if w := f.request(http.MethodDelete, "/api/account/sessions/"+own, nil, phone, ""); w.Code != 204 || len(w.Result().Cookies()) != 1 || w.Result().Cookies()[0].MaxAge >= 0 {
		t.Fatalf("revoke own session: %d cookies=%v", w.Code, w.Result().Cookies())
	}
	if w := f.request(http.MethodGet, "/api/account/sessions", nil, phone, ""); w.Code != 401 {
		t.Fatalf("list after own revoke: %d", w.Code)
	}
}

func TestSessionLastSeenIsWrittenAtMostHourly(t *testing.T) {
	f := newSessionsFixture(t)
	const password = "last seen password 123"
	_, email := f.account(password)
	cookie := f.signIn(email, password, windowsChrome)
	started := f.now()
	lastSeen := func() time.Time {
		t.Helper()
		return f.list(cookie)[0].LastSeenAt
	}
	f.advance(59 * time.Minute)
	if got := lastSeen(); !got.Equal(started) {
		t.Fatalf("last seen moved within the hour: %v, want %v", got, started)
	}
	f.advance(time.Minute)
	if w := f.request(http.MethodGet, "/api/auth/me", nil, cookie, ""); w.Code != 200 {
		t.Fatalf("me: %d", w.Code)
	}
	if got, want := lastSeen(), started.Add(time.Hour); !got.Equal(want) {
		t.Fatalf("last seen after an hour: %v, want %v", got, want)
	}
	created := f.list(cookie)[0].CreatedAt
	if !created.Equal(started) {
		t.Fatalf("created at moved: %v, want %v", created, started)
	}
	if id, err := strconv.ParseInt(f.list(cookie)[0].ID, 10, 64); err != nil || id < 1 {
		t.Fatalf("session id %q is not a positive integer", f.list(cookie)[0].ID)
	}
}
