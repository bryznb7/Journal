package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

func TestPasswordAndToken(t *testing.T) {
	hash, err := hashPassword(secret("correct horse battery staple"))
	if err != nil || !verifyPassword(secret("correct horse battery staple"), hash) || verifyPassword("wrong password", hash) {
		t.Fatalf("password hash did not verify safely: %v", err)
	}
	if _, err := hashPassword("short"); err == nil {
		t.Fatal("short password accepted")
	}
	a, digestA, err := randomToken()
	if err != nil {
		t.Fatal(err)
	}
	b, digestB, err := randomToken()
	if err != nil || a == b || bytes.Equal(digestA[:], digestB[:]) {
		t.Fatal("tokens repeated")
	}
	parsed, ok := tokenDigest(a)
	if !ok || !bytes.Equal(parsed, digestA[:]) {
		t.Fatal("token digest mismatch")
	}
}

func TestMutationOriginAndLimit(t *testing.T) {
	now := time.Date(2026, 9, 26, 0, 0, 0, 0, time.UTC)
	service := New(nil, "http://127.0.0.1:4318", nil, func() time.Time { return now }, slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil)), false, nil)
	request := httptest.NewRequest(http.MethodPost, "/api/auth/sign-in", nil)
	if service.validOrigin(request) {
		t.Fatal("missing mutation origin accepted")
	}
	request.Header.Set("Origin", "http://127.0.0.1:4318")
	if !service.validOrigin(request) {
		t.Fatal("same origin rejected")
	}
	for range 10 {
		if service.limited("login:test", loginPairMax) {
			t.Fatal("limited too soon")
		}
	}
	if !service.limited("login:test", loginPairMax) {
		t.Fatal("limit not enforced")
	}
	now = now.Add(16 * time.Minute)
	if service.limited("login:test", loginPairMax) {
		t.Fatal("limit did not expire")
	}
}

func TestSendLinkStatesLifetime(t *testing.T) {
	mail := &captureMail{}
	svc := New(nil, "http://127.0.0.1:4318", mail, time.Now, slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil)), false, nil)
	for purpose, want := range map[string]string{"verify": "expires in 24 hours", "email": "expires in 24 hours", "reset": "expires in 1 hour."} {
		if err := svc.sendLink("a@example.test", purpose, "tok"); err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(mail.body, want) || strings.Contains(mail.body, "soon") {
			t.Fatalf("%s body = %q, want %q", purpose, mail.body, want)
		}
	}
	if tokenLifetime("reset") != time.Hour || tokenLifetime("verify") != 24*time.Hour || tokenLifetime("email") != 24*time.Hour {
		t.Fatal("unexpected token lifetimes")
	}
}

func TestSendLinkSubjects(t *testing.T) {
	mail := &captureMail{}
	svc := New(nil, "http://127.0.0.1:4318", mail, time.Now, slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil)), false, nil)
	for purpose, want := range map[string]string{"verify": "Verify your Nowment email", "reset": "Reset your Nowment password", "email": "Confirm your new Nowment email"} {
		if err := svc.sendLink("a@example.test", purpose, "tok"); err != nil {
			t.Fatal(err)
		}
		if mail.subject != want || !strings.Contains(mail.body, "Nowment") || strings.Contains(mail.body, "Daybook") {
			t.Fatalf("%s subject %q body %q", purpose, mail.subject, mail.body)
		}
	}
}

func brokenDatabaseService(t *testing.T) *Service {
	t.Helper()
	pool, err := pgxpool.New(context.Background(), "postgres://daybook@127.0.0.1:1/daybook?sslmode=disable")
	if err != nil {
		t.Fatal(err)
	}
	pool.Close()
	return New(pool, "http://127.0.0.1:4318", nil, time.Now, slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil)), false, nil)
}

func newSessionCookie(t *testing.T) *http.Cookie {
	t.Helper()
	raw, _, err := randomToken()
	if err != nil {
		t.Fatal(err)
	}
	return &http.Cookie{Name: sessionCookie, Value: raw}
}

func TestSessionLookupFailureIsNotUnauthenticated(t *testing.T) {
	mux := http.NewServeMux()
	brokenDatabaseService(t).Register(mux)
	me := func(cookie *http.Cookie) (int, string) {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, "/api/auth/me", nil)
		if cookie != nil {
			r.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		var got struct{ Error struct{ Code string } }
		_ = json.Unmarshal(w.Body.Bytes(), &got)
		return w.Code, got.Error.Code
	}
	if status, code := me(newSessionCookie(t)); status != 503 || code != "session_unavailable" {
		t.Fatalf("lookup failure: %d %q", status, code)
	}
	if status, code := me(nil); status != 401 || code != "UNAUTHENTICATED" {
		t.Fatalf("no cookie: %d %q", status, code)
	}
}

func TestClientGoneNeedsTheRequestCancelledAndACancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	gone := httptest.NewRequest(http.MethodGet, "/", nil).WithContext(ctx)
	live := httptest.NewRequest(http.MethodGet, "/", nil)
	wrapped := fmt.Errorf("query: %w", context.Canceled)
	if !ClientGone(gone, wrapped) || ClientGone(live, wrapped) || ClientGone(gone, errors.New("disk full")) || ClientGone(gone, nil) {
		t.Fatal("ClientGone must hold only for a cancellation of a request the client left")
	}
}

func TestCancelledRequestsAreNotLoggedAsErrors(t *testing.T) {
	var logs bytes.Buffer
	pool, err := pgxpool.New(context.Background(), "postgres://daybook@127.0.0.1:1/daybook?sslmode=disable&connect_timeout=2")
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	service := New(pool, "http://127.0.0.1:4318", nil, time.Now, slog.New(slog.NewJSONHandler(&logs, nil)), false, nil)
	logs.Reset()
	protected := service.Middleware(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { t.Fatal("handler reached") }))
	cookie := newSessionCookie(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	gone := httptest.NewRequest(http.MethodGet, "/api/settings", nil).WithContext(ctx)
	gone.AddCookie(cookie)

	w := httptest.NewRecorder()
	protected.ServeHTTP(w, gone)
	if w.Code != 499 || logs.Len() != 0 {
		t.Fatalf("session lookup of a cancelled request = %d, log %q", w.Code, logs.String())
	}
	w = httptest.NewRecorder()
	service.internalError(w, gone, "create session", fmt.Errorf("begin: %w", context.Canceled))
	if w.Code != 499 || logs.Len() != 0 {
		t.Fatalf("internal error of a cancelled request = %d, log %q", w.Code, logs.String())
	}
	service.RequireBotCheck(&fakeBotCheck{err: fmt.Errorf("Post siteverify: %w", context.Canceled)})
	w = httptest.NewRecorder()
	if service.botCheckPassed(w, gone, "token") || w.Code != 499 || logs.Len() != 0 {
		t.Fatalf("bot check of a cancelled request = %d, log %q", w.Code, logs.String())
	}

	live := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
	live.AddCookie(cookie)
	w = httptest.NewRecorder()
	protected.ServeHTTP(w, live)
	if w.Code != 503 || strings.Count(logs.String(), `"level":"ERROR"`) != 1 || !strings.Contains(logs.String(), `"msg":"session lookup"`) {
		t.Fatalf("a real lookup failure = %d, log %q", w.Code, logs.String())
	}
	logs.Reset()
	w = httptest.NewRecorder()
	service.internalError(w, live, "create session", fmt.Errorf("begin: %w", context.Canceled))
	if w.Code != 500 || strings.Count(logs.String(), `"level":"ERROR"`) != 1 {
		t.Fatalf("a cancellation the client did not cause = %d, log %q", w.Code, logs.String())
	}
}

func TestSignOutReportsDeleteFailure(t *testing.T) {
	r := httptest.NewRequest(http.MethodPost, "/api/auth/sign-out", nil)
	r.AddCookie(newSessionCookie(t))
	w := httptest.NewRecorder()
	brokenDatabaseService(t).signOut(w, r)
	if w.Code != 500 || len(w.Result().Cookies()) != 0 {
		t.Fatalf("sign-out whose delete failed: %d %s, cookies %v", w.Code, w.Body.String(), w.Result().Cookies())
	}
}

func testService(now *time.Time, trustProxy bool) *Service {
	return New(nil, "http://127.0.0.1:4318", nil, func() time.Time { return *now }, slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil)), trustProxy, nil)
}

func TestClientIP(t *testing.T) {
	now := time.Now()
	for _, tc := range []struct {
		name, remote, realIP, forwarded, want string
		trust                                 bool
	}{
		{"untrusted ignores spoofed headers", "203.0.113.5:1234", "1.2.3.4", "1.2.3.4", "203.0.113.5", false},
		{"trusted X-Real-IP", "172.18.0.2:1234", "198.51.100.7", "", "198.51.100.7", true},
		{"trusted junk X-Real-IP", "172.18.0.2:1234", "junk", "", "172.18.0.2", true},
		{"trusted no header", "172.18.0.2:1234", "", "", "172.18.0.2", true},
		{"trusted ignores X-Forwarded-For", "172.18.0.2:1234", "", "1.2.3.4", "172.18.0.2", true},
		{"IPv6 grouped by /64", "172.18.0.2:1234", "2001:db8:1:2:3:4:5:6", "", "2001:db8:1:2::", true},
		{"RemoteAddr without port", "unix-socket", "", "", "unix-socket", false},
	} {
		r := httptest.NewRequest(http.MethodPost, "/api/auth/sign-in", nil)
		r.RemoteAddr = tc.remote
		if tc.realIP != "" {
			r.Header.Set("X-Real-IP", tc.realIP)
		}
		if tc.forwarded != "" {
			r.Header.Set("X-Forwarded-For", tc.forwarded)
		}
		if got := testService(&now, tc.trust).clientIP(r); got != tc.want {
			t.Errorf("%s: clientIP = %q, want %q", tc.name, got, tc.want)
		}
	}
}

func TestLimiterPrunesWithoutRequests(t *testing.T) {
	now := time.Date(2026, 9, 26, 0, 0, 0, 0, time.UTC)
	service := testService(&now, false)
	for i := range 100 {
		service.limited(fmt.Sprintf("login:%d@example.test|203.0.113.9", i), loginPairMax)
	}
	now = now.Add(10 * time.Minute)
	service.limited("fresh", loginPairMax)
	ctx, cancel := context.WithCancel(context.Background())
	tick := make(chan time.Time)
	done := make(chan struct{})
	go func() { service.pruneOnTicks(ctx, tick); close(done) }()
	left := func(at time.Time) int {
		t.Helper()
		tick <- at
		tick <- at
		service.mu.Lock()
		defer service.mu.Unlock()
		return len(service.attempts)
	}
	if n := left(now.Add(4 * time.Minute)); n != 101 {
		t.Fatalf("pruned before the window ended: %d entries left", n)
	}
	if n := left(now.Add(6 * time.Minute)); n != 1 {
		t.Fatalf("after the window and no request: %d entries left", n)
	}
	if _, ok := service.attempts["fresh"]; !ok {
		t.Fatal("the live entry was pruned")
	}
	if n := left(now.Add(72 * time.Hour)); n != 0 {
		t.Fatalf("after 72 hours and no request: %d entries left", n)
	}
	cancel()
	<-done
}

func TestAddressDigestIsKeyedPerProcess(t *testing.T) {
	now := time.Now()
	first, restarted := testService(&now, false), testService(&now, false)
	digest := first.addressDigest("someone@example.test")
	if digest != first.addressDigest("someone@example.test") {
		t.Fatal("one address gave two digests in one process")
	}
	if digest == first.addressDigest("other@example.test") {
		t.Fatal("two addresses gave one digest")
	}
	if digest == restarted.addressDigest("someone@example.test") {
		t.Fatal("two processes share the digest key")
	}
	if strings.Contains(digest, "someone") || strings.Contains(digest, "example") {
		t.Fatalf("digest %q holds the address", digest)
	}
}

func TestSignInLimitKeys(t *testing.T) {
	now := time.Date(2026, 9, 26, 0, 0, 0, 0, time.UTC)
	service := testService(&now, false)
	signInLimited := func(email, ip string) bool {
		refused, emailCapped := service.signInLimits(email, ip)
		return refused || emailCapped
	}
	for range loginPairMax {
		if signInLimited("victim@example.test", "203.0.113.9") {
			t.Fatal("pair limited too soon")
		}
	}
	if !signInLimited("victim@example.test", "203.0.113.9") {
		t.Fatal("pair limit not enforced")
	}
	if signInLimited("victim@example.test", "198.51.100.1") {
		t.Fatal("stranger locked the owner out")
	}
	for i := range loginIPMax {
		if signInLimited(fmt.Sprintf("spray-%d@example.test", i), "203.0.113.10") {
			t.Fatal("IP limited too soon")
		}
	}
	if !signInLimited("spray-last@example.test", "203.0.113.10") {
		t.Fatal("per-IP limit not enforced")
	}
	for i := range loginEmailMax {
		if signInLimited("target@example.test", fmt.Sprintf("192.0.2.%d", i+10)) {
			t.Fatal("email limited too soon")
		}
	}
	if refused, emailCapped := service.signInLimits("target@example.test", "192.0.2.200"); refused || !emailCapped {
		t.Fatalf("per-email cap: refused %v, emailCapped %v; want false, true", refused, emailCapped)
	}
	for range loginIPMax {
		signInLimited("owner@example.test", "203.0.113.20")
	}
	if signInLimited("owner@example.test", "198.51.100.50") {
		t.Fatal("single attacker IP locked the owner out via the per-email bucket")
	}
	service.clearLimit("login:victim@example.test|203.0.113.9")
	if signInLimited("victim@example.test", "203.0.113.9") {
		t.Fatal("clearLimit did not reset the pair")
	}
}

func postJSON(service *Service, path, body string) *httptest.ResponseRecorder {
	mux := http.NewServeMux()
	service.Register(mux)
	r := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	r.Header.Set("Origin", "http://127.0.0.1:4318")
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	return w
}

func TestTokenRoutesRateLimited(t *testing.T) {
	now := time.Date(2026, 9, 26, 0, 0, 0, 0, time.UTC)
	service := testService(&now, false)
	for range tokenIPMax {
		service.limited("token:192.0.2.1", tokenIPMax)
	}
	for path, body := range map[string]string{
		"/api/auth/verify":         `{"token":"x"}`,
		"/api/auth/reset-password": `{"token":"x","password":"` + secret("long enough password") + `"}`,
	} {
		w := postJSON(service, path, body)
		var got struct{ Error struct{ Code string } }
		if err := json.NewDecoder(w.Body).Decode(&got); err != nil || w.Code != 429 || got.Error.Code != "rate_limited" {
			t.Fatalf("%s: %d %q %v", path, w.Code, got.Error.Code, err)
		}
	}
}

func TestForgotAndResendLimitedPerIP(t *testing.T) {
	now := time.Date(2026, 9, 26, 0, 0, 0, 0, time.UTC)
	service := testService(&now, false)
	for range mailIPMax {
		service.limited("mail:192.0.2.1", mailIPMax)
	}
	for _, path := range []string{"/api/auth/forgot-password", "/api/auth/resend-verification"} {
		if w := postJSON(service, path, `{"email":"someone@example.test"}`); w.Code != 202 {
			t.Fatalf("%s: %d %s", path, w.Code, w.Body.String())
		}
	}
}

const signupClosedMessage = "Nowment is invite-only right now. Ask the person who runs it to add your email, then try again."

func inviteService(now time.Time) *Service {
	return New(nil, "http://127.0.0.1:4318", nil, func() time.Time { return now }, slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil)), true, []string{"ann@example.com"})
}

func postRegisterFrom(service *Service, ip, password string) (*httptest.ResponseRecorder, string, string) {
	mux := http.NewServeMux()
	service.Register(mux)
	r := httptest.NewRequest(http.MethodPost, "/api/auth/register", strings.NewReader(`{"email":"zed@example.com","name":"Zed","password":"`+password+`","ageConfirmed":true}`))
	r.Header.Set("Origin", "http://127.0.0.1:4318")
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("X-Real-IP", ip)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	var got struct {
		Error struct{ Code, Message string }
	}
	_ = json.Unmarshal(w.Body.Bytes(), &got)
	return w, got.Error.Code, got.Error.Message
}

func TestRegisterInviteGate(t *testing.T) {
	service := inviteService(time.Date(2026, 11, 6, 0, 0, 0, 0, time.UTC))
	for i := range signupClosedIPMax {
		w, code, message := postRegisterFrom(service, "198.51.100.1", secret("long enough password"))
		if w.Code != 403 || code != "signup_closed" || message != signupClosedMessage || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("post %d: %d %q %q %q", i+1, w.Code, code, message, w.Header().Get("Cache-Control"))
		}
	}
	if w, code, _ := postRegisterFrom(service, "198.51.100.1", secret("long enough password")); w.Code != 429 || code != "rate_limited" {
		t.Fatalf("post 31: %d %q", w.Code, code)
	}
	if w, code, _ := postRegisterFrom(service, "198.51.100.2", secret("long enough password")); w.Code != 403 || code != "signup_closed" {
		t.Fatalf("other IP: %d %q", w.Code, code)
	}
	if w, code, _ := postRegisterFrom(service, "198.51.100.3", secret("long enough password")+`","botCheckToken":"x`); w.Code != 403 || code != "signup_closed" {
		t.Fatalf("token with no check: %d %q", w.Code, code)
	}
}

func TestRegisterValidatesBeforeInviteGate(t *testing.T) {
	service := inviteService(time.Date(2026, 11, 6, 0, 0, 0, 0, time.UTC))
	if w, code, _ := postRegisterFrom(service, "198.51.100.1", "short"); w.Code != 400 || code != "invalid_input" {
		t.Fatalf("short password: %d %q", w.Code, code)
	}
}

func TestRegisterRequiresAgeConfirmation(t *testing.T) {
	service := inviteService(time.Date(2026, 11, 6, 0, 0, 0, 0, time.UTC))
	mux := http.NewServeMux()
	service.Register(mux)
	for _, extra := range []string{``, `,"ageConfirmed":false`} {
		r := httptest.NewRequest(http.MethodPost, "/api/auth/register", strings.NewReader(`{"email":"ann@example.com","name":"Ann","password":"`+secret("long enough password")+`"`+extra+`}`))
		r.Header.Set("Origin", "http://127.0.0.1:4318")
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		var got struct {
			Error struct{ Code, Message string }
		}
		_ = json.Unmarshal(w.Body.Bytes(), &got)
		if w.Code != 400 || got.Error.Code != "age_required" || got.Error.Message != "Confirm you are 13 or older to create an account." {
			t.Fatalf("%q: %d %s", extra, w.Code, w.Body.String())
		}
	}
}

type fakeBotCheck struct {
	err    error
	tokens []string
}

func (f *fakeBotCheck) Verify(_ context.Context, token string) error {
	f.tokens = append(f.tokens, token)
	return f.err
}

func postFrom(service *Service, path, ip, body string) (*httptest.ResponseRecorder, string, string) {
	mux := http.NewServeMux()
	service.Register(mux)
	r := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	r.Header.Set("Origin", "http://127.0.0.1:4318")
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("X-Real-IP", ip)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	var got struct {
		Error struct{ Code, Message string }
	}
	_ = json.Unmarshal(w.Body.Bytes(), &got)
	return w, got.Error.Code, got.Error.Message
}

func TestBotCheckRejects(t *testing.T) {
	now := time.Date(2026, 11, 17, 0, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		err     error
		status  int
		code    string
		message string
	}{
		{errBotCheckFailed, 400, "bot_check_failed", "The bot check didn't pass. Try it again."},
		{errors.New("down"), 503, "bot_check_unavailable", "The bot check isn't responding. Try again in a minute."},
	} {
		for path, body := range map[string]string{
			"/api/auth/register":            `{"email":"ann@example.com","name":"Ann","password":"` + secret("long enough password") + `","ageConfirmed":true,"botCheckToken":"tok"}`,
			"/api/auth/forgot-password":     `{"email":"ann@example.com","botCheckToken":"tok"}`,
			"/api/auth/resend-verification": `{"email":"ann@example.com","botCheckToken":"tok"}`,
		} {
			service := testService(&now, true)
			if path == "/api/auth/register" {
				service = inviteService(now)
			}
			check := &fakeBotCheck{err: tc.err}
			service.RequireBotCheck(check)
			w, code, message := postFrom(service, path, "198.51.100.1", body)
			if w.Code != tc.status || code != tc.code || message != tc.message || len(check.tokens) != 1 || check.tokens[0] != "tok" {
				t.Fatalf("%s %v: %d %q %q %q", path, tc.err, w.Code, code, message, check.tokens)
			}
		}
	}
}

func TestBotCheckSparesVictimBudget(t *testing.T) {
	now := time.Date(2026, 11, 17, 0, 0, 0, 0, time.UTC)
	for path, key := range map[string]string{"/api/auth/forgot-password": "reset:", "/api/auth/resend-verification": "verify:"} {
		service := testService(&now, true)
		service.RequireBotCheck(&fakeBotCheck{err: errBotCheckFailed})
		for i := range mailEmailMax + 1 {
			if w, code, _ := postFrom(service, path, fmt.Sprintf("198.51.100.%d", i+1), `{"email":"victim@example.test"}`); w.Code != 400 || code != "bot_check_failed" {
				t.Fatalf("%s post %d: %d %q", path, i+1, w.Code, code)
			}
		}
		if service.limited(key+"victim@example.test", mailEmailMax) {
			t.Fatalf("%s: failed bot checks spent the victim's budget", path)
		}
	}
}

func TestBotCheckAfterIPLimit(t *testing.T) {
	now := time.Date(2026, 11, 17, 0, 0, 0, 0, time.UTC)
	service := testService(&now, false)
	check := &fakeBotCheck{err: errBotCheckFailed}
	service.RequireBotCheck(check)
	for range mailIPMax {
		service.limited("mail:192.0.2.1", mailIPMax)
	}
	for _, path := range []string{"/api/auth/forgot-password", "/api/auth/resend-verification"} {
		if w := postJSON(service, path, `{"email":"someone@example.test","botCheckToken":"tok"}`); w.Code != 202 || len(check.tokens) != 0 {
			t.Fatalf("%s: %d %q", path, w.Code, check.tokens)
		}
	}
	invited := inviteService(now)
	invited.RequireBotCheck(check)
	for range registerIPMax {
		invited.limited("register:198.51.100.1", registerIPMax)
	}
	body := `{"email":"ann@example.com","name":"Ann","password":"` + secret("long enough password") + `","ageConfirmed":true,"botCheckToken":"tok"}`
	if w, code, _ := postFrom(invited, "/api/auth/register", "198.51.100.1", body); w.Code != 429 || code != "rate_limited" || len(check.tokens) != 0 {
		t.Fatalf("register: %d %q %q", w.Code, code, check.tokens)
	}
}

func TestRegisterBodyFitsLongestInputs(t *testing.T) {
	email := strings.Repeat("a", 64) + "@" + strings.Repeat("b", 63) + "." + strings.Repeat("c", 63) + "." + strings.Repeat("d", 61)
	if len(email) != 254 || validEmail(email) != email {
		t.Fatalf("test address is not a valid 254-character address: %d", len(email))
	}
	now := time.Date(2026, 11, 17, 0, 0, 0, 0, time.UTC)
	service := New(nil, "http://127.0.0.1:4318", nil, func() time.Time { return now }, slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil)), true, []string{email})
	service.RequireBotCheck(&fakeBotCheck{err: errBotCheckFailed})
	body, err := json.Marshal(map[string]any{
		"email":         email,
		"name":          strings.Repeat("\U0001F600", 80),
		"password":      strings.Repeat("A", 43),
		"ageConfirmed":  true,
		"botCheckToken": strings.Repeat("t", 2048),
	})
	if err != nil {
		t.Fatal(err)
	}
	if w, code, _ := postFrom(service, "/api/auth/register", "198.51.100.1", string(body)); w.Code != 400 || code != "bot_check_failed" {
		t.Fatalf("%d bytes: %d %q", len(body), w.Code, code)
	}
}

func TestSignInPastEmailCapAsksForBotCheck(t *testing.T) {
	now := time.Date(2026, 11, 25, 0, 0, 0, 0, time.UTC)
	fill := func(service *Service) {
		for i := range loginEmailMax {
			service.signInLimits("owner@example.test", fmt.Sprintf("192.0.2.%d", i+10))
		}
	}
	body := `{"email":"owner@example.test","password":"` + secret("long enough password") + `"}`
	plain := testService(&now, true)
	fill(plain)
	if w, code, _ := postFrom(plain, "/api/auth/sign-in", "198.51.100.7", body); w.Code != 429 || code != "rate_limited" {
		t.Fatalf("capped without a bot check: %d %s", w.Code, w.Body.String())
	}
	service := testService(&now, true)
	check := &fakeBotCheck{err: errBotCheckFailed}
	service.RequireBotCheck(check)
	fill(service)
	w, code, message := postFrom(service, "/api/auth/sign-in", "198.51.100.7", body)
	if w.Code != 429 || code != "bot_check_required" || message != "Too many sign-in attempts for this email. Complete the bot check, then sign in again." || len(check.tokens) != 0 {
		t.Fatalf("capped without a token: %d %s, tokens %v", w.Code, w.Body.String(), check.tokens)
	}
	w, code, _ = postFrom(service, "/api/auth/sign-in", "198.51.100.7", `{"email":"owner@example.test","password":"`+secret("long enough password")+`","botCheckToken":"tok"}`)
	if w.Code != 400 || code != "bot_check_failed" || len(check.tokens) != 1 || check.tokens[0] != "tok" {
		t.Fatalf("capped with a failing token: %d %s, tokens %v", w.Code, w.Body.String(), check.tokens)
	}
}
