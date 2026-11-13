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
	"regexp"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

type captureMail struct{ body string }

func (mail *captureMail) Send(_, _, body string) error { mail.body = body; return nil }

func TestLocalAccountFlow(t *testing.T) {
	databaseURL := os.Getenv("DAYBOOK_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("DAYBOOK_TEST_DATABASE_URL not set")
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
	if w := post("/api/auth/register", map[string]string{"email": email, "name": "Test User", "password": "first password 123"}, nil); w.Code != 202 {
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
	if w := post("/api/auth/sign-in", map[string]string{"email": email, "password": "first password 123"}, nil); w.Code != 403 {
		t.Fatalf("unverified login: %d", w.Code)
	}
	token := regexp.MustCompile(`#token=([A-Za-z0-9_-]+)`).FindStringSubmatch(mail.body)
	if len(token) != 2 {
		t.Fatal("verification token not mailed")
	}
	if w := post("/api/auth/verify", map[string]string{"token": token[1]}, nil); w.Code != 204 {
		t.Fatalf("verify: %d %s", w.Code, w.Body.String())
	}
	// Not the default 192.0.2.1: the attacker's email|IP pair stays locked for the rest of the flow.
	for range loginPairMax {
		if w := postFrom("198.51.100.1:1", "/api/auth/sign-in", map[string]string{"email": email, "password": "wrong password 000"}); w.Code != 401 {
			t.Fatalf("bad password: %d", w.Code)
		}
	}
	if w := postFrom("198.51.100.1:1", "/api/auth/sign-in", map[string]string{"email": email, "password": "wrong password 000"}); w.Code != 429 {
		t.Fatalf("brute force not limited: %d", w.Code)
	}
	if w := postFrom("198.51.100.2:1", "/api/auth/sign-in", map[string]string{"email": email, "password": "first password 123"}); w.Code != 200 {
		t.Fatalf("owner locked out by another IP: %d %s", w.Code, w.Body.String())
	}
	w := post("/api/auth/sign-in", map[string]string{"email": email, "password": "first password 123"}, nil)
	if w.Code != 200 || len(w.Result().Cookies()) != 1 {
		t.Fatalf("login: %d %s", w.Code, w.Body.String())
	}
	cookie := w.Result().Cookies()[0]
	if !cookie.HttpOnly || cookie.SameSite != http.SameSiteLaxMode {
		t.Fatal("unsafe session cookie")
	}
	if w = request(http.MethodGet, "/api/account", nil, cookie, ""); w.Code != 200 {
		t.Fatalf("account: %d", w.Code)
	}
	if w = request(http.MethodPut, "/api/account/name", map[string]string{"name": "New Name"}, cookie, "https://attacker.test"); w.Code != 403 {
		t.Fatalf("cross-origin change: %d", w.Code)
	}
	if w = post("/api/auth/forgot-password", map[string]string{"email": email}, nil); w.Code != 202 {
		t.Fatalf("forgot: %d", w.Code)
	}
	token = regexp.MustCompile(`#token=([A-Za-z0-9_-]+)`).FindStringSubmatch(mail.body)
	if len(token) != 2 {
		t.Fatal("reset token not mailed")
	}
	seedPush("reset")
	if w = post("/api/auth/reset-password", map[string]string{"token": token[1], "password": "second password 456"}, nil); w.Code != 204 {
		t.Fatalf("reset: %d %s", w.Code, w.Body.String())
	}
	assertPushRevoked("password reset")
	if w = request(http.MethodGet, "/api/account", nil, cookie, ""); w.Code != 401 {
		t.Fatalf("old session survived reset: %d", w.Code)
	}
	if w = post("/api/auth/sign-in", map[string]string{"email": email, "password": "first password 123"}, nil); w.Code != 401 {
		t.Fatalf("old password worked: %d", w.Code)
	}
	if w = post("/api/auth/sign-in", map[string]string{"email": email, "password": "second password 456"}, nil); w.Code != 200 {
		t.Fatalf("new password failed: %d", w.Code)
	}
	cookie = w.Result().Cookies()[0]
	if w = request(http.MethodPut, "/api/account/name", map[string]string{"name": "Updated User"}, cookie, "http://127.0.0.1:4318"); w.Code != 200 {
		t.Fatalf("name change: %d %s", w.Code, w.Body.String())
	}
	seedPush("password")
	if w = request(http.MethodPut, "/api/account/password", map[string]string{"currentPassword": "second password 456", "newPassword": "third password 789"}, cookie, "http://127.0.0.1:4318"); w.Code != 204 {
		t.Fatalf("password change: %d %s", w.Code, w.Body.String())
	}
	assertPushRevoked("password change")
	if w = request(http.MethodGet, "/api/account", nil, cookie, ""); w.Code != 401 {
		t.Fatalf("session survived password change: %d", w.Code)
	}
	if w = post("/api/auth/sign-in", map[string]string{"email": email, "password": "third password 789"}, nil); w.Code != 200 {
		t.Fatalf("changed password login: %d %s", w.Code, w.Body.String())
	}
	cookie = w.Result().Cookies()[0]
	if w = request(http.MethodPut, "/api/account/email", map[string]string{"email": newEmail, "currentPassword": "third password 789"}, cookie, "http://127.0.0.1:4318"); w.Code != 202 {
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
	if w = request(http.MethodGet, "/api/account", nil, cookie, ""); w.Code != 401 {
		t.Fatalf("old session survived email change: %d", w.Code)
	}
	if w = post("/api/auth/sign-in", map[string]string{"email": newEmail, "password": "third password 789"}, nil); w.Code != 200 {
		t.Fatalf("new email login: %d %s", w.Code, w.Body.String())
	}
	cookie = w.Result().Cookies()[0]
	if w = request(http.MethodDelete, "/api/account", map[string]string{"password": "third password 789"}, cookie, "http://127.0.0.1:4318"); w.Code != 204 {
		t.Fatalf("account deletion: %d %s", w.Code, w.Body.String())
	}
	if w = request(http.MethodGet, "/api/account", nil, cookie, ""); w.Code != 401 {
		t.Fatalf("session survived account deletion: %d", w.Code)
	}
}

func TestRegisterInviteGateIntegration(t *testing.T) {
	databaseURL := os.Getenv("DAYBOOK_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("DAYBOOK_TEST_DATABASE_URL not set")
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
		body, _ := json.Marshal(map[string]string{"email": email, "name": "Invite Test", "password": "long enough password"})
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
	if !regexp.MustCompile(`/verify-email#token=[A-Za-z0-9_-]+`).MatchString(mail.body) {
		t.Fatalf("verify link not mailed: %q", mail.body)
	}
}

func TestCredentialChangeRevokesTokens(t *testing.T) {
	databaseURL := os.Getenv("DAYBOOK_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("DAYBOOK_TEST_DATABASE_URL not set")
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
	password := "first password 123"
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
		if w := request(http.MethodPut, "/api/account/email", map[string]string{"email": to, "currentPassword": password}, signIn()); w.Code != 202 {
			t.Fatalf("email change: %d %s", w.Code, w.Body.String())
		}
		return mailed("email change")
	}
	requestReset := func() string {
		t.Helper()
		if w := request(http.MethodPost, "/api/auth/forgot-password", map[string]string{"email": email}, nil); w.Code != 202 {
			t.Fatalf("forgot: %d", w.Code)
		}
		return mailed("reset")
	}
	expectRejected := func(step, path string, body map[string]string) {
		t.Helper()
		if w := request(http.MethodPost, path, body, nil); w.Code != 400 {
			t.Fatalf("%s: stale token accepted: %d %s", step, w.Code, w.Body.String())
		}
	}
	if w := request(http.MethodPost, "/api/auth/register", map[string]string{"email": email, "name": "Revoke User", "password": password}, nil); w.Code != 202 {
		t.Fatalf("register: %d %s", w.Code, w.Body.String())
	}
	if err := pool.QueryRow(context.Background(), "SELECT id FROM users WHERE email = $1", email).Scan(&userID); err != nil {
		t.Fatal(err)
	}
	if w := request(http.MethodPost, "/api/auth/verify", map[string]string{"token": mailed("verification")}, nil); w.Code != 204 {
		t.Fatalf("verify: %d %s", w.Code, w.Body.String())
	}

	// 1) A password change must revoke a pending email-change token.
	attacker := "attacker-" + email
	emailToken := requestEmailChange(attacker)
	if w := request(http.MethodPut, "/api/account/password", map[string]string{"currentPassword": password, "newPassword": "second password 456"}, signIn()); w.Code != 204 {
		t.Fatalf("password change: %d %s", w.Code, w.Body.String())
	}
	password = "second password 456"
	expectRejected("email token after password change", "/api/auth/verify", map[string]string{"token": emailToken, "purpose": "email"})
	var current string
	if err := pool.QueryRow(context.Background(), "SELECT email FROM users WHERE id = $1", userID).Scan(&current); err != nil || current != email {
		t.Fatalf("email changed after password change: %q %v", current, err)
	}

	// 2) A confirmed email change must revoke a reset token mailed to the old address.
	resetToken := requestReset()
	newEmail := "new-" + email
	if w := request(http.MethodPost, "/api/auth/verify", map[string]string{"token": requestEmailChange(newEmail), "purpose": "email"}, nil); w.Code != 204 {
		t.Fatalf("email verify: %d %s", w.Code, w.Body.String())
	}
	email = newEmail
	expectRejected("reset token after email change", "/api/auth/reset-password", map[string]string{"token": resetToken, "password": "attacker password 000"})

	// 3) A password reset must revoke a pending email-change token.
	emailToken = requestEmailChange("attacker2-" + email)
	if w := request(http.MethodPost, "/api/auth/reset-password", map[string]string{"token": requestReset(), "password": "third password 789"}, nil); w.Code != 204 {
		t.Fatalf("reset: %d %s", w.Code, w.Body.String())
	}
	expectRejected("email token after reset", "/api/auth/verify", map[string]string{"token": emailToken, "purpose": "email"})
}
