package oldnames_test

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"daybook/api/internal/auth"
	"daybook/api/internal/httpapi"
	"daybook/api/internal/oldnames"
	"daybook/api/internal/postgres"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	oldCookie = "daybook_session"
	newCookie = "nowment_session"
	origin    = "http://127.0.0.1:4318"
)

type noMail struct{}

func (noMail) Send(string, string, string) error { return nil }

type journal struct {
	t       *testing.T
	pool    *pgxpool.Pool
	handler http.Handler
	userID  int64
	origin  string
}

func open(t *testing.T, origin string) *journal {
	t.Helper()
	url := os.Getenv("NOWMENT_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("NOWMENT_TEST_DATABASE_URL not set")
	}
	pool, err := pgxpool.New(context.Background(), url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	accounts := auth.New(pool, origin, noMail{}, time.Now, logger, false, nil)
	noon := time.Date(2026, 9, 20, 12, 0, 0, 0, time.UTC)
	api := httpapi.New(httpapi.Options{
		Store: postgres.NewStore(pool), Authenticate: accounts.Middleware, RegisterAuth: accounts.Register,
		Now: func() time.Time { return noon }, Today: func() string { return "2026-09-20" }, Logger: logger,
	})
	j := &journal{t: t, pool: pool, handler: oldnames.Accept(accounts, api), origin: origin}
	email := fmt.Sprintf("old-names-%d@example.test", time.Now().UnixNano())
	if err := pool.QueryRow(t.Context(), `INSERT INTO users (created_at, email, display_name, password_hash, email_verified_at) VALUES (now(), $1, 'Test', 'unused', now()) RETURNING id`, email).Scan(&j.userID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id = $1", j.userID) })
	if _, err := pool.Exec(t.Context(), "INSERT INTO app_settings (user_id) VALUES ($1)", j.userID); err != nil {
		t.Fatal(err)
	}
	return j
}

func (j *journal) signedIn(ends time.Time) string {
	j.t.Helper()
	var raw [32]byte
	_, _ = rand.Read(raw[:])
	digest := sha256.Sum256(raw[:])
	if _, err := j.pool.Exec(j.t.Context(), `INSERT INTO sessions (token_hash, user_id, expires_at, created_at, last_seen_at) VALUES ($1, $2, $3, now(), now())`, digest[:], j.userID, ends); err != nil {
		j.t.Fatal(err)
	}
	return base64.RawURLEncoding.EncodeToString(raw[:])
}

func (j *journal) sessionEnds() (ends []time.Time) {
	j.t.Helper()
	rows, err := j.pool.Query(j.t.Context(), "SELECT expires_at FROM sessions WHERE user_id = $1 ORDER BY id", j.userID)
	if err != nil {
		j.t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var end time.Time
		if err := rows.Scan(&end); err != nil {
			j.t.Fatal(err)
		}
		ends = append(ends, end)
	}
	return ends
}

type browser struct {
	journal *journal
	cookies map[string]string
	last    []*http.Cookie
}

func (j *journal) browser(cookies map[string]string) *browser {
	return &browser{journal: j, cookies: cookies}
}

func (b *browser) send(method, path, body string, headers map[string]string) *httptest.ResponseRecorder {
	b.journal.t.Helper()
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	if body != "" {
		request.Header.Set("Content-Type", "application/json")
	}
	if method != http.MethodGet {
		request.Header.Set("Origin", b.journal.origin)
	}
	for name, value := range headers {
		request.Header.Set(name, value)
	}
	for _, name := range []string{oldCookie, newCookie} {
		if value, held := b.cookies[name]; held {
			request.AddCookie(&http.Cookie{Name: name, Value: value})
		}
	}
	response := httptest.NewRecorder()
	b.journal.handler.ServeHTTP(response, request)
	b.last = response.Result().Cookies()
	for _, cookie := range b.last {
		if cookie.MaxAge < 0 {
			delete(b.cookies, cookie.Name)
		} else {
			b.cookies[cookie.Name] = cookie.Value
		}
	}
	return response
}

func (b *browser) holds(want map[string]string) {
	b.journal.t.Helper()
	if fmt.Sprint(b.cookies) != fmt.Sprint(want) {
		b.journal.t.Fatalf("the browser holds %d cookies %v, want the names %v with their values", len(b.cookies), names(b.cookies), names(want))
	}
}

func names(cookies map[string]string) (list []string) {
	for name := range cookies {
		list = append(list, name)
	}
	return list
}

func TestAnOldCookieIsSwappedForTheNewOneWithoutMovingTheSessionsEnd(t *testing.T) {
	for _, test := range []struct {
		origin string
		secure bool
	}{{origin, false}, {"https://nowment.example", true}} {
		j := open(t, test.origin)
		ends := time.Now().Add(72 * time.Hour).Truncate(time.Second)
		token := j.signedIn(ends)
		person := j.browser(map[string]string{oldCookie: token})

		if got := person.send(http.MethodGet, "/api/auth/me", "", nil); got.Code != http.StatusOK {
			t.Fatalf("%s: me with the old cookie = %d", test.origin, got.Code)
		}
		person.holds(map[string]string{newCookie: token})
		for _, cookie := range person.last {
			if cookie.Path != "/" || !cookie.HttpOnly || cookie.SameSite != http.SameSiteLaxMode || cookie.Secure != test.secure || cookie.Domain != "" {
				t.Errorf("%s: %s attributes: path %q, HttpOnly %v, SameSite %v, Secure %v", test.origin, cookie.Name, cookie.Path, cookie.HttpOnly, cookie.SameSite, cookie.Secure)
			}
			if cookie.Name == newCookie && !cookie.Expires.Equal(ends) {
				t.Errorf("%s: the new cookie ends %v, want the session's end %v", test.origin, cookie.Expires, ends)
			}
		}
		if got := j.sessionEnds(); len(got) != 1 || !got[0].Equal(ends) {
			t.Errorf("%s: sessions end %v, want only %v", test.origin, got, ends)
		}

		if got := person.send(http.MethodGet, "/api/auth/me", "", nil); got.Code != http.StatusOK || len(person.last) != 0 {
			t.Errorf("%s: the next request = %d and set %d cookies, want 200 and none", test.origin, got.Code, len(person.last))
		}
	}
}

func TestTheNewCookieWinsWhenBothAreSent(t *testing.T) {
	j := open(t, origin)
	soon, later := time.Now().Add(time.Hour), time.Now().Add(72*time.Hour)
	current, stale := j.signedIn(later), j.signedIn(soon)

	person := j.browser(map[string]string{oldCookie: stale, newCookie: current})
	list := person.send(http.MethodGet, "/api/account/sessions", "", nil)
	if list.Code != http.StatusOK {
		t.Fatalf("sessions with both cookies = %d", list.Code)
	}
	person.holds(map[string]string{newCookie: current})
	if got := person.send(http.MethodPost, "/api/auth/sign-out", "", nil); got.Code != http.StatusNoContent {
		t.Fatalf("sign-out = %d", got.Code)
	}
	if got := j.sessionEnds(); len(got) != 1 || got[0].Sub(soon).Abs() > time.Second {
		t.Fatalf("signing out ended the wrong session: %v remain", got)
	}

	dead := j.browser(map[string]string{oldCookie: stale, newCookie: "not-a-session"})
	if got := dead.send(http.MethodGet, "/api/auth/me", "", nil); got.Code != http.StatusUnauthorized {
		t.Fatalf("a dead new cookie beside a live old one = %d, want 401", got.Code)
	}
}

func TestSigningOutClearsBothCookies(t *testing.T) {
	j := open(t, origin)
	for name, cookies := range map[string]func(string) map[string]string{
		"old only": func(token string) map[string]string { return map[string]string{oldCookie: token} },
		"new only": func(token string) map[string]string { return map[string]string{newCookie: token} },
		"both":     func(token string) map[string]string { return map[string]string{oldCookie: token, newCookie: token} },
	} {
		person := j.browser(cookies(j.signedIn(time.Now().Add(time.Hour))))
		if got := person.send(http.MethodPost, "/api/auth/sign-out", "", nil); got.Code != http.StatusNoContent {
			t.Fatalf("%s: sign-out = %d", name, got.Code)
		}
		person.holds(map[string]string{})
		if got := j.sessionEnds(); len(got) != 0 {
			t.Fatalf("%s: %d sessions outlive the sign-out", name, len(got))
		}
	}
}

func TestAnOldCookieWithoutALiveSessionIsClearedAndNotReissued(t *testing.T) {
	j := open(t, origin)
	for name, value := range map[string]string{"expired": j.signedIn(time.Now().Add(-time.Minute)), "unknown": base64.RawURLEncoding.EncodeToString(make([]byte, 32)), "malformed": "x"} {
		person := j.browser(map[string]string{oldCookie: value})
		if got := person.send(http.MethodGet, "/api/auth/me", "", nil); got.Code != http.StatusUnauthorized {
			t.Fatalf("%s: me = %d, want 401", name, got.Code)
		}
		person.holds(map[string]string{})
	}
}

func TestAnOldCookieIsKeptWhileTheDatabaseIsUnreachable(t *testing.T) {
	j := open(t, origin)
	token := j.signedIn(time.Now().Add(time.Hour))
	person := j.browser(map[string]string{oldCookie: token})
	j.pool.Close()
	if got := person.send(http.MethodGet, "/api/auth/me", "", nil); got.Code != http.StatusServiceUnavailable {
		t.Fatalf("me without a database = %d, want 503", got.Code)
	}
	person.holds(map[string]string{oldCookie: token})
}

func TestARequestWithoutOldNamesIsLeftAlone(t *testing.T) {
	j := open(t, origin)
	nobody := j.browser(map[string]string{})
	if got := nobody.send(http.MethodGet, "/api/auth/me", "", nil); got.Code != http.StatusUnauthorized || len(nobody.last) != 0 {
		t.Fatalf("me with no cookie = %d and set %d cookies, want 401 and none", got.Code, len(nobody.last))
	}
}

func TestOldHeadersKeepAnOpenTabSavingWithItsOwnToday(t *testing.T) {
	j := open(t, origin)
	person := j.browser(map[string]string{newCookie: j.signedIn(time.Now().Add(time.Hour))})
	const (
		oldContract, newContract = "X-Daybook-Contract", "X-Nowment-Contract"
		oldZone, newZone         = "X-Daybook-Time-Zone", "X-Nowment-Time-Zone"
		east, west               = "Pacific/Kiritimati", "Pacific/Pago_Pago"
	)
	for _, test := range []struct {
		name    string
		headers map[string]string
		status  int
	}{
		{"old names, tomorrow in the east", map[string]string{oldContract: "1", oldZone: east}, 200},
		{"new names, tomorrow in the east", map[string]string{newContract: "1", newZone: east}, 200},
		{"old names, still yesterday in the west", map[string]string{oldContract: "1", oldZone: west}, 400},
		{"both zones, the new one is east", map[string]string{newContract: "1", oldZone: west, newZone: east}, 200},
		{"both zones, the new one is west", map[string]string{newContract: "1", oldZone: east, newZone: west}, 400},
		{"no contract", map[string]string{newZone: east}, 426},
		{"old contract too low", map[string]string{oldContract: "0", newZone: east}, 426},
		{"both contracts, the new one is current", map[string]string{oldContract: "0", newContract: "1", newZone: east}, 200},
		{"both contracts, the new one is too low", map[string]string{oldContract: "1", newContract: "0", newZone: east}, 426},
	} {
		got := person.send(http.MethodPut, "/api/settings", `{"appearanceMode":"dark","accentColor":"blue","birthDate":"2026-09-21"}`, test.headers)
		if got.Code != test.status {
			t.Errorf("%s: saving a birth date of 21 September = %d, want %d", test.name, got.Code, test.status)
		}
	}
}
