package auth

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

type captureMail struct{ subject, body string }

func (mail *captureMail) Send(_, subject, body string) error {
	mail.subject, mail.body = subject, body
	return nil
}

func TestLocalAccountFlow(t *testing.T) {
	databaseURL := os.Getenv("NOWMENT_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("NOWMENT_TEST_DATABASE_URL not set")
	}
	pool, err := pgxpool.New(context.Background(), databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	mail := &captureMail{}
	service := New(pool, "http://127.0.0.1:4318", mail, time.Now, slog.New(slog.NewTextHandler(os.Stderr, nil)), false, nil)
	mux := http.NewServeMux()
	service.Register(mux)
	email := fmt.Sprintf("auth-test-%d@example.test", time.Now().UnixNano())
	newEmail := "new-" + email
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE email = $1", email) })
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE email = $1", newEmail) })
	request := func(method, path string, body any, cookie *http.Cookie, origin string, remoteAddr ...string) *httptest.ResponseRecorder {
		t.Helper()
		var input io.Reader
		if body != nil {
			encoded, err := json.Marshal(body)
			if err != nil {
				t.Fatal(err)
			}
			input = bytes.NewReader(encoded)
		}
		r := httptest.NewRequest(method, path, input)
		if body != nil {
			r.Header.Set("Content-Type", "application/json")
		}
		if origin != "" {
			r.Header.Set("Origin", origin)
		}
		if cookie != nil {
			r.AddCookie(cookie)
		}
		if len(remoteAddr) > 0 {
			r.RemoteAddr = remoteAddr[0]
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	post := func(path string, body any, cookie *http.Cookie) *httptest.ResponseRecorder {
		return request(http.MethodPost, path, body, cookie, "http://127.0.0.1:4318")
	}
	postFrom := func(remoteAddr, path string, body any) *httptest.ResponseRecorder {
		return request(http.MethodPost, path, body, nil, "http://127.0.0.1:4318", remoteAddr)
	}
	if w := post("/api/auth/register", map[string]any{"email": email, "name": "Test User", "password": secret("first password 123"), "ageConfirmed": true}, nil); w.Code != 202 {
		t.Fatalf("register: %d %s", w.Code, w.Body.String())
	}
	var mode, accent string
	if err := pool.QueryRow(context.Background(), "SELECT s.appearance_mode, s.accent_color FROM app_settings s JOIN users u ON u.id = s.user_id WHERE u.email = $1", email).Scan(&mode, &accent); err != nil || mode != "system" || accent != "green" {
		t.Fatalf("register default settings: %q %q %v", mode, accent, err)
	}
	ctx := context.Background()
	var userID, otherID int64
	if err := pool.QueryRow(ctx, "SELECT id FROM users WHERE email = $1", email).Scan(&userID); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, "INSERT INTO users (created_at) VALUES (now()) RETURNING id").Scan(&otherID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id = $1", otherID) })
	if _, err := pool.Exec(ctx, "INSERT INTO app_settings (user_id) VALUES ($1)", otherID); err != nil {
		t.Fatal(err)
	}
	pushCount := func(id int64) int {
		t.Helper()
		var count int
		if err := pool.QueryRow(ctx, "SELECT count(*) FROM push_subscriptions WHERE user_id = $1", id).Scan(&count); err != nil {
			t.Fatal(err)
		}
		return count
	}
	otherRows := 0
	seedPush := func(tag string) {
		t.Helper()
		if _, err := pool.Exec(ctx, "UPDATE app_settings SET reminder_time = '20:00', reminder_time_zone = 'Europe/London' WHERE user_id = $1", userID); err != nil {
			t.Fatal(err)
		}
		for _, id := range []int64{userID, otherID} {
			endpoint := fmt.Sprintf("https://fcm.googleapis.com/fcm/send/%s-%d", tag, time.Now().UnixNano())
			if _, err := pool.Exec(ctx, "INSERT INTO push_subscriptions (endpoint, user_id) VALUES ($1, $2)", endpoint, id); err != nil {
				t.Fatal(err)
			}
		}
		otherRows++
	}
	assertPushRevoked := func(step string) {
		t.Helper()
		if got := pushCount(userID); got != 0 {
			t.Fatalf("%s left %d push subscriptions", step, got)
		}
		var reminderSet bool
		if err := pool.QueryRow(ctx, "SELECT reminder_time IS NOT NULL AND reminder_time_zone IS NOT NULL FROM app_settings WHERE user_id = $1", userID).Scan(&reminderSet); err != nil || !reminderSet {
			t.Fatalf("%s cleared the reminder time: %v", step, err)
		}
		if got := pushCount(otherID); got != otherRows {
			t.Fatalf("%s touched another user's push subscriptions: %d, want %d", step, got, otherRows)
		}
	}
	if w := post("/api/auth/sign-in", map[string]string{"email": email, "password": secret("first password 123")}, nil); w.Code != 403 {
		t.Fatalf("unverified login: %d", w.Code)
	}
	token := regexp.MustCompile(`#token=([A-Za-z0-9_-]+)`).FindStringSubmatch(mail.body)
	if len(token) != 2 {
		t.Fatal("verification token not mailed")
	}
	if w := post("/api/auth/verify", map[string]string{"token": token[1], "password": secret("first password 123")}, nil); w.Code != 200 {
		t.Fatalf("verify: %d %s", w.Code, w.Body.String())
	}
	for range loginPairMax {
		if w := postFrom("198.51.100.1:1", "/api/auth/sign-in", map[string]string{"email": email, "password": secret("wrong password 000")}); w.Code != 401 {
			t.Fatalf("bad password: %d", w.Code)
		}
	}
	if w := postFrom("198.51.100.1:1", "/api/auth/sign-in", map[string]string{"email": email, "password": secret("wrong password 000")}); w.Code != 429 {
		t.Fatalf("brute force not limited: %d", w.Code)
	}
	if w := postFrom("198.51.100.2:1", "/api/auth/sign-in", map[string]string{"email": email, "password": secret("first password 123")}); w.Code != 200 {
		t.Fatalf("owner locked out by another IP: %d %s", w.Code, w.Body.String())
	}
	w := post("/api/auth/sign-in", map[string]string{"email": email, "password": secret("first password 123")}, nil)
	if w.Code != 200 || len(w.Result().Cookies()) != 1 {
		t.Fatalf("login: %d %s", w.Code, w.Body.String())
	}
	cookie := w.Result().Cookies()[0]
	if !cookie.HttpOnly || cookie.SameSite != http.SameSiteLaxMode {
		t.Fatal("unsafe session cookie")
	}
	if w = request(http.MethodGet, "/api/auth/me", nil, cookie, ""); w.Code != 200 {
		t.Fatalf("account: %d", w.Code)
	}
	if w = request(http.MethodPut, "/api/account/name", map[string]string{"name": "New Name"}, cookie, "https://attacker.test"); w.Code != 403 {
		t.Fatalf("cross-origin change: %d", w.Code)
	}
	if w = post("/api/auth/forgot-password", map[string]string{"email": email}, nil); w.Code != 202 {
		t.Fatalf("forgot: %d", w.Code)
	}
	service.background.Wait()
	token = regexp.MustCompile(`#token=([A-Za-z0-9_-]+)`).FindStringSubmatch(mail.body)
	if len(token) != 2 {
		t.Fatal("reset token not mailed")
	}
	seedPush("reset")
	if w = post("/api/auth/reset-password", map[string]string{"token": token[1], "password": secret("second password 456")}, nil); w.Code != 204 {
		t.Fatalf("reset: %d %s", w.Code, w.Body.String())
	}
	assertPushRevoked("password reset")
	if w = request(http.MethodGet, "/api/auth/me", nil, cookie, ""); w.Code != 401 {
		t.Fatalf("old session survived reset: %d", w.Code)
	}
	if w = post("/api/auth/sign-in", map[string]string{"email": email, "password": secret("first password 123")}, nil); w.Code != 401 {
		t.Fatalf("old password worked: %d", w.Code)
	}
	if w = post("/api/auth/sign-in", map[string]string{"email": email, "password": secret("second password 456")}, nil); w.Code != 200 {
		t.Fatalf("new password failed: %d", w.Code)
	}
	cookie = w.Result().Cookies()[0]
	if w = request(http.MethodPut, "/api/account/name", map[string]string{"name": "Updated User"}, cookie, "http://127.0.0.1:4318"); w.Code != 200 {
		t.Fatalf("name change: %d %s", w.Code, w.Body.String())
	}
	seedPush("password")
	if w = request(http.MethodPut, "/api/account/password", map[string]string{"currentPassword": secret("second password 456"), "newPassword": secret("third password 789")}, cookie, "http://127.0.0.1:4318"); w.Code != 204 {
		t.Fatalf("password change: %d %s", w.Code, w.Body.String())
	}
	assertPushRevoked("password change")
	if w = request(http.MethodGet, "/api/auth/me", nil, cookie, ""); w.Code != 401 {
		t.Fatalf("session survived password change: %d", w.Code)
	}
	if w = post("/api/auth/sign-in", map[string]string{"email": email, "password": secret("third password 789")}, nil); w.Code != 200 {
		t.Fatalf("changed password login: %d %s", w.Code, w.Body.String())
	}
	cookie = w.Result().Cookies()[0]
	if w = request(http.MethodPut, "/api/account/email", map[string]string{"email": newEmail, "currentPassword": secret("third password 789"), "newPassword": secret("third password 789 new")}, cookie, "http://127.0.0.1:4318"); w.Code != 202 {
		t.Fatalf("email change: %d %s", w.Code, w.Body.String())
	}
	token = regexp.MustCompile(`#token=([A-Za-z0-9_-]+)`).FindStringSubmatch(mail.body)
	if len(token) != 2 {
		t.Fatal("email change token not mailed")
	}
	seedPush("email")
	if w = post("/api/auth/verify", map[string]string{"token": token[1], "purpose": "email"}, nil); w.Code != 204 {
		t.Fatalf("email verify: %d %s", w.Code, w.Body.String())
	}
	assertPushRevoked("email change")
	if w = request(http.MethodGet, "/api/auth/me", nil, cookie, ""); w.Code != 401 {
		t.Fatalf("old session survived email change: %d", w.Code)
	}
	if w = post("/api/auth/sign-in", map[string]string{"email": newEmail, "password": secret("third password 789")}, nil); w.Code != 401 {
		t.Fatalf("the auth secret for the old address still works: %d %s", w.Code, w.Body.String())
	}
	if w = post("/api/auth/sign-in", map[string]string{"email": newEmail, "password": secret("third password 789 new")}, nil); w.Code != 200 {
		t.Fatalf("new email login: %d %s", w.Code, w.Body.String())
	}
	cookie = w.Result().Cookies()[0]
	if w = request(http.MethodDelete, "/api/account", map[string]string{"password": secret("third password 789 new")}, cookie, "http://127.0.0.1:4318"); w.Code != 204 {
		t.Fatalf("account deletion: %d %s", w.Code, w.Body.String())
	}
	if w = request(http.MethodGet, "/api/auth/me", nil, cookie, ""); w.Code != 401 {
		t.Fatalf("session survived account deletion: %d", w.Code)
	}
}

func TestRegisterInviteGateIntegration(t *testing.T) {
	databaseURL := os.Getenv("NOWMENT_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("NOWMENT_TEST_DATABASE_URL not set")
	}
	pool, err := pgxpool.New(context.Background(), databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	cleanup := func() { _, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE email = 'ann@example.com'") }
	cleanup()
	t.Cleanup(cleanup)
	mail := &captureMail{}
	service := New(pool, "http://127.0.0.1:4318", mail, time.Now, slog.New(slog.NewTextHandler(os.Stderr, nil)), false, []string{"ann@example.com"})
	mux := http.NewServeMux()
	service.Register(mux)
	register := func(email string) int {
		t.Helper()
		body, _ := json.Marshal(map[string]any{"email": email, "name": "Invite Test", "password": secret("long enough password"), "ageConfirmed": true})
		r := httptest.NewRequest(http.MethodPost, "/api/auth/register", bytes.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", "http://127.0.0.1:4318")
		r.RemoteAddr = "203.0.113.7:1234"
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w.Code
	}
	for i := range signupClosedIPMax {
		if code := register("zed@example.com"); code != 403 {
			t.Fatalf("unlisted post %d: %d", i+1, code)
		}
	}
	if code := register("zed@example.com"); code != 429 {
		t.Fatalf("unlisted post after limit: %d", code)
	}
	if code := register("ANN@example.com"); code != 202 {
		t.Fatalf("listed register: %d", code)
	}
	var count int
	if err := pool.QueryRow(context.Background(), "SELECT count(*) FROM users WHERE email = 'ann@example.com'").Scan(&count); err != nil || count != 1 {
		t.Fatalf("ann rows = %d, %v", count, err)
	}
	if !regexp.MustCompile(`/verify-email#token=[A-Za-z0-9_-]+&email=ann%40example.com\n`).MatchString(mail.body) {
		t.Fatalf("verify link not mailed: %q", mail.body)
	}
}

func TestRegisterWithBotCheck(t *testing.T) {
	databaseURL := os.Getenv("NOWMENT_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("NOWMENT_TEST_DATABASE_URL not set")
	}
	pool, err := pgxpool.New(context.Background(), databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	mail := &captureMail{}
	service := New(pool, "http://127.0.0.1:4318", mail, time.Now, slog.New(slog.NewTextHandler(os.Stderr, nil)), false, nil)
	check := &fakeBotCheck{}
	service.RequireBotCheck(check)
	mux := http.NewServeMux()
	service.Register(mux)
	email := fmt.Sprintf("bot-check-%d@example.test", time.Now().UnixNano())
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE email = $1", email) })
	body, _ := json.Marshal(map[string]any{"email": email, "name": "Bot Check", "password": secret("long enough password"), "ageConfirmed": true, "botCheckToken": "tok"})
	r := httptest.NewRequest(http.MethodPost, "/api/auth/register", bytes.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Origin", "http://127.0.0.1:4318")
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	if w.Code != 202 || len(check.tokens) != 1 || check.tokens[0] != "tok" || mail.body == "" {
		t.Fatalf("register: %d %s, tokens %q, mail %q", w.Code, w.Body.String(), check.tokens, mail.body)
	}
}

func TestBotCheckPassSendsMail(t *testing.T) {
	databaseURL := os.Getenv("NOWMENT_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("NOWMENT_TEST_DATABASE_URL not set")
	}
	pool, err := pgxpool.New(context.Background(), databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	mail := &captureMail{}
	service := New(pool, "http://127.0.0.1:4318", mail, time.Now, slog.New(slog.NewTextHandler(os.Stderr, nil)), false, nil)
	check := &fakeBotCheck{}
	service.RequireBotCheck(check)
	mux := http.NewServeMux()
	service.Register(mux)
	stamp := time.Now().UnixNano()
	verified := fmt.Sprintf("bot-reset-%d@example.test", stamp)
	unverified := fmt.Sprintf("bot-verify-%d@example.test", stamp)
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE email = $1 OR email = $2", verified, unverified)
	})
	if _, err := pool.Exec(context.Background(), `INSERT INTO users (created_at, email, display_name, password_hash, email_verified_at) VALUES (now(),$1,'T','hash',now())`, verified); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(context.Background(), `INSERT INTO users (created_at, email, display_name, password_hash) VALUES (now(),$1,'T','hash')`, unverified); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ path, email, link string }{
		{"/api/auth/forgot-password", verified, "reset-password"},
		{"/api/auth/resend-verification", unverified, "verify-email"},
	} {
		mail.body = ""
		before := len(check.tokens)
		body, _ := json.Marshal(map[string]any{"email": tc.email, "botCheckToken": "tok"})
		r := httptest.NewRequest(http.MethodPost, tc.path, bytes.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", "http://127.0.0.1:4318")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		service.background.Wait()
		if w.Code != 202 || len(check.tokens) != before+1 || !strings.Contains(mail.body, tc.link) {
			t.Fatalf("%s: %d %s, tokens %q, mail %q", tc.path, w.Code, w.Body.String(), check.tokens, mail.body)
		}
	}
}

func TestCredentialChangeRevokesTokens(t *testing.T) {
	databaseURL := os.Getenv("NOWMENT_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("NOWMENT_TEST_DATABASE_URL not set")
	}
	pool, err := pgxpool.New(context.Background(), databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	mail := &captureMail{}
	service := New(pool, "http://127.0.0.1:4318", mail, time.Now, slog.New(slog.NewTextHandler(os.Stderr, nil)), false, nil)
	mux := http.NewServeMux()
	service.Register(mux)
	email := fmt.Sprintf("auth-revoke-%d@example.test", time.Now().UnixNano())
	var userID int64
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id = $1", userID) })
	request := func(method, path string, body any, cookie *http.Cookie) *httptest.ResponseRecorder {
		t.Helper()
		encoded, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequest(method, path, bytes.NewReader(encoded))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", "http://127.0.0.1:4318")
		if cookie != nil {
			r.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	mailed := func(what string) string {
		t.Helper()
		token := regexp.MustCompile(`#token=([A-Za-z0-9_-]+)`).FindStringSubmatch(mail.body)
		if len(token) != 2 {
			t.Fatalf("%s token not mailed", what)
		}
		mail.body = ""
		return token[1]
	}
	password := secret("first password 123")
	signIn := func() *http.Cookie {
		t.Helper()
		w := request(http.MethodPost, "/api/auth/sign-in", map[string]string{"email": email, "password": password}, nil)
		if w.Code != 200 {
			t.Fatalf("sign-in: %d %s", w.Code, w.Body.String())
		}
		return w.Result().Cookies()[0]
	}
	requestEmailChange := func(to string) string {
		t.Helper()
		if w := request(http.MethodPut, "/api/account/email", map[string]string{"email": to, "currentPassword": password, "newPassword": secret(to)}, signIn()); w.Code != 202 {
			t.Fatalf("email change: %d %s", w.Code, w.Body.String())
		}
		return mailed("email change")
	}
	requestReset := func() string {
		t.Helper()
		if w := request(http.MethodPost, "/api/auth/forgot-password", map[string]string{"email": email}, nil); w.Code != 202 {
			t.Fatalf("forgot: %d", w.Code)
		}
		service.background.Wait()
		return mailed("reset")
	}
	expectRejected := func(step, path string, body map[string]string) {
		t.Helper()
		if w := request(http.MethodPost, path, body, nil); w.Code != 400 {
			t.Fatalf("%s: stale token accepted: %d %s", step, w.Code, w.Body.String())
		}
	}
	if w := request(http.MethodPost, "/api/auth/register", map[string]any{"email": email, "name": "Revoke User", "password": password, "ageConfirmed": true}, nil); w.Code != 202 {
		t.Fatalf("register: %d %s", w.Code, w.Body.String())
	}
	if err := pool.QueryRow(context.Background(), "SELECT id FROM users WHERE email = $1", email).Scan(&userID); err != nil {
		t.Fatal(err)
	}
	if w := request(http.MethodPost, "/api/auth/verify", map[string]string{"token": mailed("verification"), "password": password}, nil); w.Code != 200 {
		t.Fatalf("verify: %d %s", w.Code, w.Body.String())
	}

	attacker := "attacker-" + email
	emailToken := requestEmailChange(attacker)
	if w := request(http.MethodPut, "/api/account/password", map[string]string{"currentPassword": password, "newPassword": secret("second password 456")}, signIn()); w.Code != 204 {
		t.Fatalf("password change: %d %s", w.Code, w.Body.String())
	}
	password = secret("second password 456")
	expectRejected("email token after password change", "/api/auth/verify", map[string]string{"token": emailToken, "purpose": "email"})
	var current string
	if err := pool.QueryRow(context.Background(), "SELECT email FROM users WHERE id = $1", userID).Scan(&current); err != nil || current != email {
		t.Fatalf("email changed after password change: %q %v", current, err)
	}

	resetToken := requestReset()
	newEmail := "new-" + email
	if w := request(http.MethodPost, "/api/auth/verify", map[string]string{"token": requestEmailChange(newEmail), "purpose": "email"}, nil); w.Code != 204 {
		t.Fatalf("email verify: %d %s", w.Code, w.Body.String())
	}
	email = newEmail
	password = secret(newEmail)
	expectRejected("reset token after email change", "/api/auth/reset-password", map[string]string{"token": resetToken, "password": secret("attacker password 000")})

	emailToken = requestEmailChange("attacker2-" + email)
	if w := request(http.MethodPost, "/api/auth/reset-password", map[string]string{"token": requestReset(), "password": secret("third password 789")}, nil); w.Code != 204 {
		t.Fatalf("reset: %d %s", w.Code, w.Body.String())
	}
	expectRejected("email token after reset", "/api/auth/verify", map[string]string{"token": emailToken, "purpose": "email"})
}

func TestVerificationNeedsSignUpPassword(t *testing.T) {
	databaseURL := os.Getenv("NOWMENT_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("NOWMENT_TEST_DATABASE_URL not set")
	}
	pool, err := pgxpool.New(context.Background(), databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	mail := &captureMail{}
	service := New(pool, "http://127.0.0.1:4318", mail, time.Now, slog.New(slog.NewTextHandler(os.Stderr, nil)), false, nil)
	mux := http.NewServeMux()
	service.Register(mux)
	email := fmt.Sprintf("auth-squat-%d@example.test", time.Now().UnixNano())
	fresh := "fresh-" + email
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE email = $1 OR email = $2", email, fresh)
	})
	request := func(method, path string, body any, cookie *http.Cookie) *httptest.ResponseRecorder {
		t.Helper()
		var input io.Reader
		if body != nil {
			encoded, err := json.Marshal(body)
			if err != nil {
				t.Fatal(err)
			}
			input = bytes.NewReader(encoded)
		}
		r := httptest.NewRequest(method, path, input)
		if body != nil {
			r.Header.Set("Content-Type", "application/json")
		}
		r.Header.Set("Origin", "http://127.0.0.1:4318")
		if cookie != nil {
			r.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	errorCode := func(w *httptest.ResponseRecorder) string {
		var got struct{ Error struct{ Code string } }
		_ = json.Unmarshal(w.Body.Bytes(), &got)
		return got.Error.Code
	}
	register := func(address, name, password string) *httptest.ResponseRecorder {
		t.Helper()
		mail.body = ""
		return request(http.MethodPost, "/api/auth/register", map[string]any{"email": address, "name": name, "password": password, "ageConfirmed": true}, nil)
	}
	mailed := func() string {
		t.Helper()
		token := regexp.MustCompile(`#token=([A-Za-z0-9_-]+)`).FindStringSubmatch(mail.body)
		if len(token) != 2 {
			t.Fatal("verification token not mailed")
		}
		return token[1]
	}
	verify := func(token, password string) *httptest.ResponseRecorder {
		t.Helper()
		return request(http.MethodPost, "/api/auth/verify", map[string]string{"token": token, "purpose": "verify", "password": password}, nil)
	}
	signIn := func(password string) int {
		t.Helper()
		return request(http.MethodPost, "/api/auth/sign-in", map[string]string{"email": email, "password": password}, nil).Code
	}
	verified := func() bool {
		t.Helper()
		var ok bool
		if err := pool.QueryRow(context.Background(), "SELECT email_verified_at IS NOT NULL FROM users WHERE email = $1", email).Scan(&ok); err != nil {
			t.Fatal(err)
		}
		return ok
	}

	if w := register(email, "Attacker", secret("attacker password 1")); w.Code != 202 {
		t.Fatalf("attacker register: %d %s", w.Code, w.Body.String())
	}
	attackerLink := mailed()
	if w := verify(attackerLink, secret("victim password 12")); w.Code != 401 || errorCode(w) != "wrong_password" {
		t.Fatalf("victim password on attacker link: %d %s", w.Code, w.Body.String())
	}
	if verified() {
		t.Fatal("wrong password verified the address")
	}
	if _, err := service.consumeToken(context.Background(), attackerLink, "verify", tokenUse{hash: "not-the-current-hash"}); !errors.Is(err, errInvalidToken) {
		t.Fatalf("stale hash consume: %v", err)
	}
	var tokenRows int
	if err := pool.QueryRow(context.Background(), "SELECT count(*) FROM account_tokens t JOIN users u ON u.id = t.user_id WHERE u.email = $1 AND t.purpose = 'verify'", email).Scan(&tokenRows); err != nil || tokenRows != 1 {
		t.Fatalf("token rows after rolled-back consume = %d, %v", tokenRows, err)
	}
	if verified() {
		t.Fatal("stale hash consume verified the address")
	}
	if w := register(email, "Victim", secret("victim password 12")); w.Code != 202 {
		t.Fatalf("victim register: %d %s", w.Code, w.Body.String())
	}
	victimLink := mailed()
	if w := verify(attackerLink, secret("attacker password 1")); w.Code != 400 || errorCode(w) != "invalid_token" {
		t.Fatalf("stale attacker link: %d %s", w.Code, w.Body.String())
	}
	w := verify(victimLink, secret("victim password 12"))
	var account Account
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &account) != nil || account.Email != email || account.Name != "Victim" {
		t.Fatalf("victim verify: %d %s", w.Code, w.Body.String())
	}
	var session *http.Cookie
	for _, c := range w.Result().Cookies() {
		if c.Name == "nowment_session" {
			session = c
		}
	}
	if session == nil {
		t.Fatal("verify set no session cookie")
	}
	if w := request(http.MethodGet, "/api/auth/me", nil, session); w.Code != 200 {
		t.Fatalf("me after verify: %d", w.Code)
	}
	if code := signIn(secret("attacker password 1")); code != 401 {
		t.Fatalf("attacker sign-in: %d", code)
	}
	if w := register(email, "Third", secret("third password 123")); w.Code != 409 || errorCode(w) != "email_in_use" {
		t.Fatalf("verified re-register: %d %s", w.Code, w.Body.String())
	}
	if code := signIn(secret("victim password 12")); code != 200 {
		t.Fatalf("victim sign-in: %d", code)
	}
	if w := register(fresh, "Fresh", secret("right password 12")); w.Code != 202 {
		t.Fatalf("fresh register: %d %s", w.Code, w.Body.String())
	}
	freshLink := mailed()
	if w := verify(freshLink, secret("wrong password 12")); w.Code != 401 {
		t.Fatalf("fresh wrong password: %d %s", w.Code, w.Body.String())
	}
	if w := verify(freshLink, secret("right password 12")); w.Code != 200 {
		t.Fatalf("fresh right password: %d %s", w.Code, w.Body.String())
	}
}

func purgeFixture(t *testing.T) (ctx context.Context, pool *pgxpool.Pool, service *Service, now time.Time, stamp int64, insert func(age time.Duration, email string, verified bool) int64, exists func(table, column string, id int64) bool) {
	t.Helper()
	databaseURL := os.Getenv("NOWMENT_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("NOWMENT_TEST_DATABASE_URL not set")
	}
	ctx = context.Background()
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	now = time.Now().UTC()
	service = New(pool, "http://127.0.0.1:4318", &captureMail{}, func() time.Time { return now }, slog.New(slog.NewTextHandler(os.Stderr, nil)), false, nil)
	stamp = time.Now().UnixNano()
	insert = func(age time.Duration, email string, verified bool) int64 {
		t.Helper()
		user, args := `INSERT INTO users (created_at) VALUES ($1) RETURNING id`, []any{now.Add(-age)}
		switch {
		case email == "":
		case verified:
			user, args = `INSERT INTO users (created_at, email, display_name, password_hash, email_verified_at) VALUES ($1,$2,'T','hash',$1) RETURNING id`, append(args, email)
		default:
			user, args = `INSERT INTO users (created_at, email, display_name, password_hash) VALUES ($1,$2,'T','hash') RETURNING id`, append(args, email)
		}
		var id int64
		if err := pool.QueryRow(ctx, `WITH u AS (`+user+`) INSERT INTO app_settings (user_id) SELECT id FROM u RETURNING user_id`, args...).Scan(&id); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _, _ = pool.Exec(ctx, "DELETE FROM users WHERE id = $1", id) })
		return id
	}
	exists = func(table, column string, id int64) bool {
		t.Helper()
		var found bool
		if err := pool.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM "+table+" WHERE "+column+" = $1)", id).Scan(&found); err != nil {
			t.Fatal(err)
		}
		return found
	}
	return ctx, pool, service, now, stamp, insert, exists
}

func TestPurgeUnverified(t *testing.T) {
	ctx, _, service, _, stamp, insert, exists := purgeFixture(t)
	day := 24 * time.Hour
	a := insert(8*day, fmt.Sprintf("purge-a-%d@example.test", stamp), false)
	b := insert(6*day, fmt.Sprintf("purge-b-%d@example.test", stamp), false)
	c := insert(30*day, fmt.Sprintf("purge-c-%d@example.test", stamp), true)
	d := insert(30*day, "", false)

	n, err := service.PurgeUnverified(ctx)
	if err != nil || n != 1 {
		t.Fatalf("PurgeUnverified = %d, %v; want 1", n, err)
	}
	if exists("users", "id", a) || exists("app_settings", "user_id", a) {
		t.Fatal("old unverified account (and its settings) should be gone")
	}
	for name, id := range map[string]int64{"young unverified": b, "verified": c, "legacy": d} {
		if !exists("users", "id", id) {
			t.Fatalf("%s account was deleted", name)
		}
	}
}

func TestRegisterLeavesKeysAndTypesToTheBrowser(t *testing.T) {
	databaseURL := os.Getenv("NOWMENT_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("NOWMENT_TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	service := New(pool, "http://127.0.0.1:4318", &captureMail{}, time.Now, slog.New(slog.NewTextHandler(io.Discard, nil)), false, nil)
	mux := http.NewServeMux()
	service.Register(mux)
	email := fmt.Sprintf("auth-types-%d@example.test", time.Now().UnixNano())
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE email = $1", email) })
	register := func(password string) {
		t.Helper()
		body, _ := json.Marshal(map[string]any{"email": email, "name": "Types", "password": password, "ageConfirmed": true})
		r := httptest.NewRequest(http.MethodPost, "/api/auth/register", bytes.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", "http://127.0.0.1:4318")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != http.StatusAccepted {
			t.Fatalf("register: %d %s", w.Code, w.Body.String())
		}
	}
	check := func(when string) {
		t.Helper()
		var types int
		var version int16
		var state string
		var keys bool
		if err := pool.QueryRow(ctx, "SELECT (SELECT count(*) FROM thought_types WHERE user_id = u.id), u.auth_version, u.encryption_state, u.key_password IS NOT NULL FROM users u WHERE u.email = $1", email).Scan(&types, &version, &state, &keys); err != nil {
			t.Fatal(err)
		}
		if types != 0 || version != 1 || state != "none" || keys {
			t.Fatalf("%s: types %d, auth version %d, state %q, keys %v", when, types, version, state, keys)
		}
	}
	register(secret("first password 123"))
	check("after sign-up")
	register(secret("second password 123"))
	check("after signing up again before verifying")
}

func TestReRegisterSharesMailBudget(t *testing.T) {
	databaseURL := os.Getenv("NOWMENT_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("NOWMENT_TEST_DATABASE_URL not set")
	}
	pool, err := pgxpool.New(context.Background(), databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	mail := &captureMail{}
	service := New(pool, "http://127.0.0.1:4318", mail, time.Now, slog.New(slog.NewTextHandler(os.Stderr, nil)), false, nil)
	mux := http.NewServeMux()
	service.Register(mux)
	email := fmt.Sprintf("auth-mailcap-%d@example.test", time.Now().UnixNano())
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE email = $1", email) })
	password := func(i int) string { return secret(fmt.Sprintf("password number %d", i)) }
	register := func(i int) int {
		t.Helper()
		mail.body = ""
		body, _ := json.Marshal(map[string]any{"email": email, "name": "Cap", "password": password(i), "ageConfirmed": true})
		r := httptest.NewRequest(http.MethodPost, "/api/auth/register", bytes.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", "http://127.0.0.1:4318")
		r.RemoteAddr = fmt.Sprintf("203.0.113.%d:1234", i+1)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w.Code
	}
	if code := register(0); code != 202 {
		t.Fatalf("first register: %d", code)
	}
	for i := 1; i <= mailEmailMax; i++ {
		if code := register(i); code != 202 {
			t.Fatalf("re-register %d: %d", i, code)
		}
	}
	if code := register(mailEmailMax + 1); code != 429 || mail.body != "" {
		t.Fatalf("re-register past budget: %d, mailed %q", code, mail.body)
	}
	var hash string
	if err := pool.QueryRow(context.Background(), "SELECT password_hash FROM users WHERE email = $1", email).Scan(&hash); err != nil {
		t.Fatal(err)
	}
	if !verifyPassword(password(mailEmailMax), hash) {
		t.Fatal("rate-limited re-register changed the pending password")
	}
}

type flakyMail struct {
	captureMail
	fail     bool
	failWith error
}

func (mail *flakyMail) Send(to, subject, body string) error {
	if mail.fail {
		if mail.failWith != nil {
			return mail.failWith
		}
		return errors.New("smtp down")
	}
	return mail.captureMail.Send(to, subject, body)
}

func TestMailFailureIsClear(t *testing.T) {
	databaseURL := os.Getenv("NOWMENT_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("NOWMENT_TEST_DATABASE_URL not set")
	}
	pool, err := pgxpool.New(context.Background(), databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	mail := &flakyMail{fail: true}
	service := New(pool, "http://127.0.0.1:4318", mail, time.Now, slog.New(slog.NewTextHandler(os.Stderr, nil)), false, nil)
	mux := http.NewServeMux()
	service.Register(mux)
	email := fmt.Sprintf("mail-fail-%d@example.test", time.Now().UnixNano())
	newEmail := "new-" + email
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE email = $1", email) })
	request := func(method, path string, body any, cookie *http.Cookie) *httptest.ResponseRecorder {
		t.Helper()
		var input io.Reader
		if body != nil {
			encoded, _ := json.Marshal(body)
			input = bytes.NewReader(encoded)
		}
		r := httptest.NewRequest(method, path, input)
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", "http://127.0.0.1:4318")
		if cookie != nil {
			r.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	assertUnavailable := func(step string, w *httptest.ResponseRecorder) {
		t.Helper()
		var got struct {
			Error struct{ Code, Message string }
		}
		_ = json.Unmarshal(w.Body.Bytes(), &got)
		if w.Code != 503 || got.Error.Code != "mail_unavailable" || got.Error.Message != "We couldn't send the email right now. Try again in a while." {
			t.Fatalf("%s: %d %s", step, w.Code, w.Body.String())
		}
	}
	signUp := map[string]any{"email": email, "name": "Mail Fail", "password": secret("mail fail password"), "ageConfirmed": true}
	assertUnavailable("register", request(http.MethodPost, "/api/auth/register", signUp, nil))
	var unverified bool
	if err := pool.QueryRow(context.Background(), "SELECT email_verified_at IS NULL FROM users WHERE email = $1", email).Scan(&unverified); err != nil || !unverified {
		t.Fatalf("account after failed send: unverified %v, %v", unverified, err)
	}
	mail.fail = false
	if w := request(http.MethodPost, "/api/auth/register", signUp, nil); w.Code != 202 {
		t.Fatalf("register again: %d %s", w.Code, w.Body.String())
	}
	token := regexp.MustCompile(`#token=([A-Za-z0-9_-]+)`).FindStringSubmatch(mail.body)
	if len(token) != 2 {
		t.Fatal("verification token not mailed")
	}
	w := request(http.MethodPost, "/api/auth/verify", map[string]string{"token": token[1], "password": secret("mail fail password")}, nil)
	if w.Code != 200 || len(w.Result().Cookies()) == 0 {
		t.Fatalf("verify: %d %s", w.Code, w.Body.String())
	}
	cookie := w.Result().Cookies()[0]
	mail.fail = true
	assertUnavailable("change email", request(http.MethodPut, "/api/account/email", map[string]string{"email": newEmail, "currentPassword": secret("mail fail password"), "newPassword": secret("mail fail new")}, cookie))
	w = request(http.MethodGet, "/api/auth/me", nil, cookie)
	var account struct{ Email string }
	_ = json.Unmarshal(w.Body.Bytes(), &account)
	if w.Code != 200 || account.Email != email {
		t.Fatalf("account after failed change: %d %s", w.Code, w.Body.String())
	}
}

func TestMailErrorsAreRedacted(t *testing.T) {
	databaseURL := os.Getenv("NOWMENT_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("NOWMENT_TEST_DATABASE_URL not set")
	}
	pool, err := pgxpool.New(context.Background(), databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	var logs bytes.Buffer
	mail := &flakyMail{fail: true, failWith: errors.New("550 5.1.1 <user@example.test>: rejected")}
	service := New(pool, "http://127.0.0.1:4318", mail, time.Now, slog.New(slog.NewJSONHandler(&logs, nil)), false, nil)
	mux := http.NewServeMux()
	service.Register(mux)
	stamp := time.Now().UnixNano()
	emailA, emailB := fmt.Sprintf("redact-a-%d@example.test", stamp), fmt.Sprintf("redact-b-%d@example.test", stamp)
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE email = ANY($1)", []string{emailA, emailB})
	})
	request := func(method, path string, body any, cookie *http.Cookie) *httptest.ResponseRecorder {
		t.Helper()
		encoded, _ := json.Marshal(body)
		r := httptest.NewRequest(method, path, bytes.NewReader(encoded))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", "http://127.0.0.1:4318")
		if cookie != nil {
			r.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	oneError := func(step string) {
		t.Helper()
		out := logs.String()
		if n := strings.Count(out, `"level":"ERROR"`); n != 1 || !strings.Contains(out, `"msg":"`+step+`"`) || !strings.Contains(out, "550") || strings.Contains(out, "user@example.test") {
			t.Fatalf("%s: want one redacted ERROR line, got %d: %s", step, n, out)
		}
		logs.Reset()
	}
	signUp := func(email string) map[string]any {
		return map[string]any{"email": email, "name": "Redact", "password": secret("redact password"), "ageConfirmed": true}
	}
	if w := request(http.MethodPost, "/api/auth/register", signUp(emailA), nil); w.Code != 503 {
		t.Fatalf("register A: %d %s", w.Code, w.Body.String())
	}
	oneError("send verification")
	if w := request(http.MethodPost, "/api/auth/resend-verification", map[string]string{"email": emailA}, nil); w.Code != 202 {
		t.Fatalf("resend A: %d %s", w.Code, w.Body.String())
	}
	service.background.Wait()
	oneError("send verification")
	mail.fail = false
	if w := request(http.MethodPost, "/api/auth/register", signUp(emailB), nil); w.Code != 202 {
		t.Fatalf("register B: %d %s", w.Code, w.Body.String())
	}
	token := regexp.MustCompile(`#token=([A-Za-z0-9_-]+)`).FindStringSubmatch(mail.body)
	if len(token) != 2 {
		t.Fatal("verification token not mailed")
	}
	w := request(http.MethodPost, "/api/auth/verify", map[string]string{"token": token[1], "password": secret("redact password")}, nil)
	if w.Code != 200 || len(w.Result().Cookies()) == 0 {
		t.Fatalf("verify B: %d %s", w.Code, w.Body.String())
	}
	cookie := w.Result().Cookies()[0]
	logs.Reset()
	mail.fail = true
	if w := request(http.MethodPost, "/api/auth/forgot-password", map[string]string{"email": emailB}, nil); w.Code != 202 {
		t.Fatalf("forgot B: %d %s", w.Code, w.Body.String())
	}
	service.background.Wait()
	oneError("send reset")
	if w := request(http.MethodPut, "/api/account/email", map[string]string{"email": "new-" + emailB, "currentPassword": secret("redact password"), "newPassword": secret("redact new")}, cookie); w.Code != 503 {
		t.Fatalf("change email B: %d %s", w.Code, w.Body.String())
	}
	oneError("send email verification")
}

func TestPurgeKeepsAccountWithLiveVerifyLink(t *testing.T) {
	ctx, pool, service, now, stamp, insert, exists := purgeFixture(t)
	token := func(userID int64, expires time.Time) {
		t.Helper()
		hash := make([]byte, 32)
		_, _ = rand.Read(hash)
		if _, err := pool.Exec(ctx, `INSERT INTO account_tokens (token_hash, user_id, purpose, expires_at) VALUES ($1,$2,'verify',$3)`, hash, userID, expires); err != nil {
			t.Fatal(err)
		}
	}
	age := 7*24*time.Hour + time.Hour
	live := insert(age, fmt.Sprintf("purge-live-%d@example.test", stamp), false)
	dead := insert(age, fmt.Sprintf("purge-dead-%d@example.test", stamp), false)
	token(live, now.Add(22*time.Hour))
	token(dead, now.Add(-time.Hour))

	if _, err := service.PurgeUnverified(ctx); err != nil {
		t.Fatal(err)
	}
	if !exists("users", "id", live) {
		t.Fatal("account with a live verify link was purged")
	}
	if exists("users", "id", dead) {
		t.Fatal("account with only an expired verify link should be gone")
	}
}

func runPurgeTicks(service *Service) (tick chan time.Time, cancel context.CancelFunc, done chan struct{}) {
	ctx, cancel := context.WithCancel(context.Background())
	tick = make(chan time.Time)
	done = make(chan struct{})
	go func() { service.RunPurge(ctx, tick); close(done) }()
	return tick, cancel, done
}

func TestPurgeExpiredSessionsAndTokens(t *testing.T) {
	ctx, pool, service, now, stamp, insert, exists := purgeFixture(t)
	row := func(table string, userID int64, expires time.Time) []byte {
		t.Helper()
		hash := make([]byte, 32)
		_, _ = rand.Read(hash)
		query := `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)`
		if table == "account_tokens" {
			query = `INSERT INTO account_tokens (token_hash, user_id, purpose, expires_at) VALUES ($1,$2,'reset',$3)`
		}
		if _, err := pool.Exec(ctx, query, hash, userID, expires); err != nil {
			t.Fatal(err)
		}
		return hash
	}
	hashExists := func(table string, hash []byte) bool {
		t.Helper()
		var found bool
		if err := pool.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM "+table+" WHERE token_hash = $1)", hash).Scan(&found); err != nil {
			t.Fatal(err)
		}
		return found
	}
	var past, future [][2]any
	for i := range 2 {
		user := insert(0, fmt.Sprintf("purge-expired-%d-%d@example.test", i, stamp), true)
		for _, table := range []string{"sessions", "account_tokens"} {
			past = append(past, [2]any{table, row(table, user, now.Add(-time.Hour))})
			future = append(future, [2]any{table, row(table, user, now.Add(time.Hour))})
		}
		defer func() {
			if !exists("users", "id", user) {
				t.Errorf("verified user %d was purged", user)
			}
		}()
	}

	tick, cancel, done := runPurgeTicks(service)
	tick <- now
	tick <- now
	cancel()
	<-done

	for _, r := range past {
		if hashExists(r[0].(string), r[1].([]byte)) {
			t.Errorf("expired %s row survived the purge", r[0])
		}
	}
	for _, r := range future {
		if !hashExists(r[0].(string), r[1].([]byte)) {
			t.Errorf("live %s row was purged", r[0])
		}
	}
}

func TestPurgeExpiredDropsOldMailCounts(t *testing.T) {
	ctx, pool, service, now, _, _, _ := purgeFixture(t)
	days := map[string]bool{}
	for back, kept := range []bool{true, true, false, false} {
		days[now.AddDate(0, 0, -back).Format(time.DateOnly)] = kept
	}
	for day := range days {
		if _, err := pool.Exec(ctx, `INSERT INTO mail_daily_counts (day, sent) VALUES ($1, 3) ON CONFLICT (day) DO NOTHING`, day); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() {
		for day := range days {
			_, _ = pool.Exec(context.Background(), `DELETE FROM mail_daily_counts WHERE day = $1`, day)
		}
	})
	if _, err := service.PurgeExpired(ctx); err != nil {
		t.Fatal(err)
	}
	for day, kept := range days {
		var found bool
		if err := pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM mail_daily_counts WHERE day = $1)`, day).Scan(&found); err != nil {
			t.Fatal(err)
		}
		if found != kept {
			t.Errorf("mail count for %s kept = %v, want %v", day, found, kept)
		}
	}
}

func TestPurgeExpiredDropsOldReminderRecords(t *testing.T) {
	ctx, pool, service, now, stamp, insert, _ := purgeFixture(t)
	off := insert(0, fmt.Sprintf("purge-reminders-off-%d@example.test", stamp), true)
	on := insert(0, fmt.Sprintf("purge-reminders-on-%d@example.test", stamp), true)
	if _, err := pool.Exec(ctx, `UPDATE app_settings SET reminder_time = '20:00', reminder_time_zone = 'Asia/Taipei' WHERE user_id = $1`, on); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE app_settings SET reminder_sent_on = '2026-11-05', reminder_sent_time = '20:00' WHERE user_id = ANY($1)`, []int64{off, on}); err != nil {
		t.Fatal(err)
	}
	for _, user := range []int64{off, on} {
		for back := -1; back <= 4; back++ {
			if _, err := pool.Exec(ctx, `INSERT INTO reminder_claims (user_id, day, reminder_time, claimed_at, done) VALUES ($1, $2, '20:00', $3, true)`, user, now.AddDate(0, 0, -back).Format(time.DateOnly), now); err != nil {
				t.Fatal(err)
			}
		}
	}
	if _, err := service.PurgeExpired(ctx); err != nil {
		t.Fatal(err)
	}
	for name, user := range map[string]int64{"off": off, "on": on} {
		for back := -1; back <= 4; back++ {
			var found bool
			if err := pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM reminder_claims WHERE user_id = $1 AND day = $2)`, user, now.AddDate(0, 0, -back).Format(time.DateOnly)).Scan(&found); err != nil {
				t.Fatal(err)
			}
			if kept := back <= 2; found != kept {
				t.Errorf("reminders %s: claim from %d days ago kept = %v, want %v", name, back, found, kept)
			}
		}
		var cleared bool
		if err := pool.QueryRow(ctx, `SELECT reminder_sent_on IS NULL AND reminder_sent_time IS NULL FROM app_settings WHERE user_id = $1`, user).Scan(&cleared); err != nil {
			t.Fatal(err)
		}
		if !cleared {
			t.Errorf("reminders %s: the old sent day and time are still stored", name)
		}
	}
	var set bool
	if err := pool.QueryRow(ctx, `SELECT reminder_time IS NOT NULL AND reminder_time_zone IS NOT NULL FROM app_settings WHERE user_id = $1`, on).Scan(&set); err != nil {
		t.Fatal(err)
	}
	if !set {
		t.Error("the purge turned a reminder off")
	}
}

func TestRunPurgeOnePurgePerTick(t *testing.T) {
	_, _, service, now, stamp, insert, exists := purgeFixture(t)
	day := 24 * time.Hour
	tick, cancel, done := runPurgeTicks(service)
	defer cancel()

	first := insert(8*day, fmt.Sprintf("purge-tick-1-%d@example.test", stamp), false)
	tick <- now
	second := insert(8*day, fmt.Sprintf("purge-tick-2-%d@example.test", stamp), false)
	tick <- now
	tick <- now
	if exists("users", "id", first) || exists("users", "id", second) {
		t.Fatal("each tick should purge the accounts that are due")
	}

	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("RunPurge did not return within 1s of cancel")
	}
	late := insert(8*day, fmt.Sprintf("purge-tick-3-%d@example.test", stamp), false)
	if !exists("users", "id", late) {
		t.Fatal("RunPurge purged after cancel")
	}
}

func verifiedAccount(t *testing.T, pool *pgxpool.Pool, email, password string) int64 {
	t.Helper()
	hash, err := hashPassword(password)
	if err != nil {
		t.Fatal(err)
	}
	var id int64
	if err := pool.QueryRow(context.Background(), `INSERT INTO users (created_at, email, display_name, password_hash, email_verified_at) VALUES (now(), $1, 'Test', $2, now()) RETURNING id`, email, hash).Scan(&id); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id = $1", id) })
	return id
}

func accountMux(t *testing.T) (*pgxpool.Pool, *Service, *captureMail, func(method, path, ip string, body any, cookie *http.Cookie) *httptest.ResponseRecorder) {
	t.Helper()
	databaseURL := os.Getenv("NOWMENT_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("NOWMENT_TEST_DATABASE_URL not set")
	}
	pool, err := pgxpool.New(context.Background(), databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	mail := &captureMail{}
	service := New(pool, "http://127.0.0.1:4318", mail, time.Now, slog.New(slog.NewTextHandler(io.Discard, nil)), true, nil)
	mux := http.NewServeMux()
	service.Register(mux)
	request := func(method, path, ip string, body any, cookie *http.Cookie) *httptest.ResponseRecorder {
		t.Helper()
		encoded, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequest(method, path, bytes.NewReader(encoded))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", "http://127.0.0.1:4318")
		r.Header.Set("X-Real-IP", ip)
		if cookie != nil {
			r.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	return pool, service, mail, request
}

func TestSignInPastEmailCapWithBotCheck(t *testing.T) {
	pool, service, _, request := accountMux(t)
	check := &fakeBotCheck{}
	service.RequireBotCheck(check)
	email := fmt.Sprintf("auth-cap-%d@example.test", time.Now().UnixNano())
	password := secret("owner password 123")
	verifiedAccount(t, pool, email, password)
	for i := range loginEmailMax {
		service.signInLimits(email, fmt.Sprintf("192.0.2.%d", i+10))
	}
	signIn := func(password, token string) *httptest.ResponseRecorder {
		body := map[string]string{"email": email, "password": password}
		if token != "" {
			body["botCheckToken"] = token
		}
		return request(http.MethodPost, "/api/auth/sign-in", "198.51.100.8", body, nil)
	}
	if w := signIn(password, ""); w.Code != 429 || !strings.Contains(w.Body.String(), "bot_check_required") {
		t.Fatalf("owner without a token: %d %s", w.Code, w.Body.String())
	}
	if w := signIn(secret("wrong password 000"), "tok"); w.Code != 401 {
		t.Fatalf("wrong password with a token: %d %s", w.Code, w.Body.String())
	}
	if w := signIn(password, "tok"); w.Code != 200 {
		t.Fatalf("owner with a token: %d %s", w.Code, w.Body.String())
	}
	if len(check.tokens) != 2 {
		t.Fatalf("bot check calls = %d, want 2", len(check.tokens))
	}
}

func TestEmailChangeMailBudget(t *testing.T) {
	pool, service, mail, request := accountMux(t)
	stamp := time.Now().UnixNano()
	password := secret("owner password 123")
	signIn := func(email string) *http.Cookie {
		t.Helper()
		w := request(http.MethodPost, "/api/auth/sign-in", "198.51.100.9", map[string]string{"email": email, "password": password}, nil)
		if w.Code != 200 {
			t.Fatalf("sign-in %s: %d %s", email, w.Code, w.Body.String())
		}
		return w.Result().Cookies()[0]
	}
	change := func(cookie *http.Cookie, to string) int {
		t.Helper()
		mail.body = ""
		w := request(http.MethodPut, "/api/account/email", "198.51.100.9", map[string]string{"email": to, "currentPassword": password, "newPassword": secret(to)}, cookie)
		if (w.Code == 202) != (mail.body != "") {
			t.Fatalf("change to %s: %d, mailed %v", to, w.Code, mail.body != "")
		}
		return w.Code
	}
	accounts := make([]*http.Cookie, 3)
	for i := range accounts {
		email := fmt.Sprintf("auth-change-%d-%d@example.test", i, stamp)
		verifiedAccount(t, pool, email, password)
		accounts[i] = signIn(email)
	}

	for i := range emailChangeMax {
		if code := change(accounts[0], fmt.Sprintf("auth-target-%d-%d@example.test", i, stamp)); code != 202 {
			t.Fatalf("change %d: %d", i, code)
		}
	}
	if code := change(accounts[0], fmt.Sprintf("auth-target-extra-%d@example.test", stamp)); code != 429 {
		t.Fatalf("change past the account budget: %d", code)
	}

	target := fmt.Sprintf("auth-shared-target-%d@example.test", stamp)
	for i := range emailChangeMax {
		if code := change(accounts[1+i%2], target); code != 202 {
			t.Fatalf("shared target %d: %d", i, code)
		}
	}
	if code := change(accounts[2], target); code != 429 {
		t.Fatalf("change past the address budget: %d", code)
	}
	if code := change(accounts[2], fmt.Sprintf("auth-other-target-%d@example.test", stamp)); code != 202 {
		t.Fatalf("address cap spent the account budget: %d", code)
	}
	service.mu.Lock()
	defer service.mu.Unlock()
	for key := range service.attempts {
		if strings.HasPrefix(key, "email-change") && strings.Contains(key, "@") {
			t.Errorf("the 24-hour email-change budget keeps an address in memory: %q", key)
		}
	}
}

func TestSessionNotStoredAfterConcurrentPasswordChange(t *testing.T) {
	pool, service, _, _ := accountMux(t)
	email := fmt.Sprintf("auth-race-%d@example.test", time.Now().UnixNano())
	id := verifiedAccount(t, pool, email, secret("old password 1234"))
	var checked string
	if err := pool.QueryRow(context.Background(), `SELECT password_hash FROM users WHERE id = $1`, id).Scan(&checked); err != nil {
		t.Fatal(err)
	}
	newHash, err := hashPassword(secret("new password 5678"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(context.Background(), `UPDATE users SET password_hash = $2 WHERE id = $1`, id, newHash); err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	service.startSession(w, httptest.NewRequest(http.MethodPost, "/api/auth/sign-in", nil), login{id: id, email: email, name: "Test", hash: checked, encryption: "none"}, "")
	if w.Code != 401 || len(w.Result().Cookies()) != 0 {
		t.Fatalf("stale sign-in: %d %s", w.Code, w.Body.String())
	}
	var sessions int
	if err := pool.QueryRow(context.Background(), `SELECT count(*) FROM sessions WHERE user_id = $1`, id).Scan(&sessions); err != nil || sessions != 0 {
		t.Fatalf("sessions = %d, %v", sessions, err)
	}
	if _, err := pool.Exec(context.Background(), `UPDATE users SET email = $2 WHERE id = $1`, id, "moved-"+email); err != nil {
		t.Fatal(err)
	}
	w = httptest.NewRecorder()
	service.startSession(w, httptest.NewRequest(http.MethodPost, "/api/auth/sign-in", nil), login{id: id, email: email, name: "Test", hash: newHash, encryption: "none"}, "")
	if w.Code != 401 {
		t.Fatalf("sign-in by the old email: %d %s", w.Code, w.Body.String())
	}
}

func TestSessionWaitsForUncommittedPasswordChange(t *testing.T) {
	pool, service, _, _ := accountMux(t)
	ctx := context.Background()
	email := fmt.Sprintf("auth-race-open-%d@example.test", time.Now().UnixNano())
	id := verifiedAccount(t, pool, email, secret("old password 1234"))
	var checked string
	if err := pool.QueryRow(ctx, `SELECT password_hash FROM users WHERE id = $1`, id).Scan(&checked); err != nil {
		t.Fatal(err)
	}
	newHash, err := hashPassword(secret("new password 5678"))
	if err != nil {
		t.Fatal(err)
	}
	reset, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = reset.Rollback(ctx) }()
	if _, err := reset.Exec(ctx, `UPDATE users SET password_hash = $2 WHERE id = $1`, id, newHash); err != nil {
		t.Fatal(err)
	}
	if _, err := reset.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1`, id); err != nil {
		t.Fatal(err)
	}
	done := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		w := httptest.NewRecorder()
		service.startSession(w, httptest.NewRequest(http.MethodPost, "/api/auth/sign-in", nil), login{id: id, email: email, name: "Test", hash: checked, encryption: "none"}, "")
		done <- w
	}()
	for deadline := time.Now().Add(10 * time.Second); len(done) == 0 && time.Now().Before(deadline); time.Sleep(10 * time.Millisecond) {
		var waiting bool
		if err := pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE 'INSERT INTO sessions%')`).Scan(&waiting); err != nil {
			t.Fatal(err)
		}
		if waiting {
			break
		}
	}
	if err := reset.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	w := <-done
	if w.Code != 401 || len(w.Result().Cookies()) != 0 {
		t.Fatalf("sign-in during an open reset: %d %s", w.Code, w.Body.String())
	}
	var sessions int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM sessions WHERE user_id = $1`, id).Scan(&sessions); err != nil || sessions != 0 {
		t.Fatalf("sessions after the reset = %d, %v", sessions, err)
	}
}

func TestSessionNotStoredAfterConcurrentTwoFactorEnable(t *testing.T) {
	pool, service, _, _ := accountMux(t)
	ctx := context.Background()
	email := fmt.Sprintf("auth-race-2fa-%d@example.test", time.Now().UnixNano())
	id := verifiedAccount(t, pool, email, secret("old password 1234"))
	var checked string
	if err := pool.QueryRow(ctx, `SELECT password_hash FROM users WHERE id = $1`, id).Scan(&checked); err != nil {
		t.Fatal(err)
	}
	secret, err := newTOTPSecret()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE users SET totp_secret = $2, totp_enabled_at = now() WHERE id = $1`, id, secret); err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	service.startSession(w, httptest.NewRequest(http.MethodPost, "/api/auth/sign-in", nil), login{id: id, email: email, name: "Test", hash: checked, encryption: "none"}, "")
	if w.Code != 401 || len(w.Result().Cookies()) != 0 {
		t.Fatalf("sign-in that skipped the second factor: %d %s", w.Code, w.Body.String())
	}
	var sessions int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM sessions WHERE user_id = $1`, id).Scan(&sessions); err != nil || sessions != 0 {
		t.Fatalf("sessions = %d, %v", sessions, err)
	}
}

type blockingMail struct{ release chan struct{} }

func (mail blockingMail) Send(_, _, _ string) error {
	<-mail.release
	return nil
}

func TestLinkMailDoesNotDelayTheAnswer(t *testing.T) {
	pool, _, _, _ := accountMux(t)
	ctx := context.Background()
	mail := blockingMail{release: make(chan struct{})}
	service := New(pool, "http://127.0.0.1:4318", mail, time.Now, slog.New(slog.NewTextHandler(io.Discard, nil)), false, nil)
	mux := http.NewServeMux()
	service.Register(mux)
	stamp := time.Now().UnixNano()
	verified := fmt.Sprintf("auth-async-reset-%d@example.test", stamp)
	verifiedAccount(t, pool, verified, secret("async password 123"))
	unverified := fmt.Sprintf("auth-async-verify-%d@example.test", stamp)
	if _, err := pool.Exec(ctx, `INSERT INTO users (created_at, email, display_name, password_hash) VALUES (now(),$1,'T','hash')`, unverified); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE email = $1", unverified) })
	t.Cleanup(func() {
		close(mail.release)
		service.background.Wait()
	})
	for path, email := range map[string]string{"/api/auth/forgot-password": verified, "/api/auth/resend-verification": unverified} {
		body, _ := json.Marshal(map[string]string{"email": email})
		r := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", "http://127.0.0.1:4318")
		done := make(chan int, 1)
		go func() {
			w := httptest.NewRecorder()
			mux.ServeHTTP(w, r)
			done <- w.Code
		}()
		select {
		case code := <-done:
			if code != 202 {
				t.Fatalf("%s: %d", path, code)
			}
		case <-time.After(5 * time.Second):
			t.Fatalf("%s waited for the mail to be sent", path)
		}
	}
}

func TestCredentialChangeLiftsSignInLockout(t *testing.T) {
	pool, service, mail, request := accountMux(t)
	email := fmt.Sprintf("auth-lockout-%d@example.test", time.Now().UnixNano())
	verifiedAccount(t, pool, email, secret("forgotten password 1"))
	const ip = "198.51.100.40"
	lockOut := func() {
		t.Helper()
		for range loginPairMax + 1 {
			request(http.MethodPost, "/api/auth/sign-in", ip, map[string]string{"email": email, "password": secret("wrong password 000")}, nil)
		}
	}
	signIn := func(password string) *httptest.ResponseRecorder {
		return request(http.MethodPost, "/api/auth/sign-in", ip, map[string]string{"email": email, "password": password}, nil)
	}
	lockOut()
	if w := request(http.MethodPost, "/api/auth/forgot-password", ip, map[string]string{"email": email}, nil); w.Code != 202 {
		t.Fatalf("forgot: %d", w.Code)
	}
	service.background.Wait()
	token := regexp.MustCompile(`#token=([A-Za-z0-9_-]+)`).FindStringSubmatch(mail.body)
	if len(token) != 2 {
		t.Fatal("reset token not mailed")
	}
	if w := request(http.MethodPost, "/api/auth/reset-password", ip, map[string]string{"token": token[1], "password": secret("reset password 222")}, nil); w.Code != 204 {
		t.Fatalf("reset: %d %s", w.Code, w.Body.String())
	}
	w := signIn(secret("reset password 222"))
	if w.Code != 200 {
		t.Fatalf("sign-in after reset: %d %s", w.Code, w.Body.String())
	}
	cookie := w.Result().Cookies()[0]
	lockOut()
	if w := request(http.MethodPut, "/api/account/password", ip, map[string]string{"currentPassword": secret("reset password 222"), "newPassword": secret("changed password 333")}, cookie); w.Code != 204 {
		t.Fatalf("password change: %d %s", w.Code, w.Body.String())
	}
	if w := signIn(secret("changed password 333")); w.Code != 200 {
		t.Fatalf("sign-in after password change: %d %s", w.Code, w.Body.String())
	}
}
