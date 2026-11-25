package auth

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"
)

type twoFactorClient struct {
	f        *sessionsFixture
	email    string
	password string
	secret   []byte
}

func (c *twoFactorClient) code() string {
	return totpCode(c.secret, totpStep(c.f.now()))
}

func (c *twoFactorClient) signIn(code string) (int, string, *http.Cookie) {
	c.f.t.Helper()
	body := map[string]string{"email": c.email, "password": c.password}
	if code != "" {
		body["code"] = code
	}
	w := c.f.request(http.MethodPost, "/api/auth/sign-in", body, nil, windowsChrome)
	var cookie *http.Cookie
	for _, k := range w.Result().Cookies() {
		if k.Name == sessionCookie {
			cookie = k
		}
	}
	var failure struct{ Error struct{ Code string } }
	_ = json.Unmarshal(w.Body.Bytes(), &failure)
	return w.Code, failure.Error.Code, cookie
}

func decode[T any](t *testing.T, body []byte) T {
	t.Helper()
	var value T
	if err := json.Unmarshal(body, &value); err != nil {
		t.Fatalf("decode %s: %v", body, err)
	}
	return value
}

func (c *twoFactorClient) status(cookie *http.Cookie) (bool, int) {
	c.f.t.Helper()
	w := c.f.request(http.MethodGet, "/api/account/two-factor", nil, cookie, "")
	if w.Code != 200 {
		c.f.t.Fatalf("status: %d %s", w.Code, w.Body.String())
	}
	body := decode[struct {
		Enabled           bool
		RecoveryCodesLeft int
	}](c.f.t, w.Body.Bytes())
	return body.Enabled, body.RecoveryCodesLeft
}

// turnOn runs setup and enable for cookie's account and returns the recovery codes.
func (c *twoFactorClient) turnOn(cookie *http.Cookie) []string {
	c.f.t.Helper()
	w := c.f.request(http.MethodPost, "/api/account/two-factor/setup", map[string]string{"password": c.password}, cookie, "")
	if w.Code != 200 {
		c.f.t.Fatalf("setup: %d %s", w.Code, w.Body.String())
	}
	setup := decode[struct{ Secret, URI string }](c.f.t, w.Body.Bytes())
	secret, err := totpEncoding.DecodeString(setup.Secret)
	if err != nil || len(secret) != totpSecretSize {
		c.f.t.Fatalf("setup secret %q: %v", setup.Secret, err)
	}
	if uri, _ := url.Parse(setup.URI); uri == nil || uri.Query().Get("secret") != setup.Secret || !strings.Contains(uri.Path, c.email) {
		c.f.t.Fatalf("setup uri %q", setup.URI)
	}
	c.secret = secret
	w = c.f.request(http.MethodPost, "/api/account/two-factor/enable", map[string]string{"code": c.code()}, cookie, "")
	if w.Code != 200 {
		c.f.t.Fatalf("enable: %d %s", w.Code, w.Body.String())
	}
	return decode[struct{ RecoveryCodes []string }](c.f.t, w.Body.Bytes()).RecoveryCodes
}

func TestTwoFactorSignIn(t *testing.T) {
	f := newSessionsFixture(t)
	c := &twoFactorClient{f: f, password: "two factor password 123"}
	_, c.email = f.account(c.password)
	laptop := f.signIn(c.email, c.password, windowsChrome)
	phone := f.signIn(c.email, c.password, androidFirefox)
	if enabled, left := c.status(laptop); enabled || left != 0 {
		t.Fatalf("new account: enabled=%v left=%d", enabled, left)
	}

	// Setup needs the current password, and only a code from the pending secret turns it on.
	if w := f.request(http.MethodPost, "/api/account/two-factor/setup", map[string]string{"password": "wrong password 123"}, laptop, ""); w.Code != 401 {
		t.Fatalf("setup with a wrong password: %d", w.Code)
	}
	if w := f.request(http.MethodPost, "/api/account/two-factor/enable", map[string]string{"code": "123456"}, laptop, ""); w.Code != 400 || !strings.Contains(w.Body.String(), "setup_expired") {
		t.Fatalf("enable before setup: %d %s", w.Code, w.Body.String())
	}
	w := f.request(http.MethodPost, "/api/account/two-factor/setup", map[string]string{"password": c.password}, laptop, "")
	setup := decode[struct{ Secret string }](t, w.Body.Bytes())
	pending, _ := totpEncoding.DecodeString(setup.Secret)
	wrong := totpCode(pending, totpStep(f.now())+5)
	if w := f.request(http.MethodPost, "/api/account/two-factor/enable", map[string]string{"code": wrong}, laptop, ""); w.Code != 400 || !strings.Contains(w.Body.String(), "invalid_code") {
		t.Fatalf("enable with a wrong code: %d %s", w.Code, w.Body.String())
	}
	codes := c.turnOn(laptop)
	if len(codes) != recoveryCodeCount {
		t.Fatalf("enable returned %d recovery codes", len(codes))
	}
	if enabled, left := c.status(laptop); !enabled || left != recoveryCodeCount {
		t.Fatalf("after enable: enabled=%v left=%d", enabled, left)
	}
	// Turning it on signs the other device out; this one stays.
	if w := f.request(http.MethodGet, "/api/auth/me", nil, phone, ""); w.Code != 401 {
		t.Fatalf("other device kept its session: %d", w.Code)
	}
	if w := f.request(http.MethodPost, "/api/account/two-factor/setup", map[string]string{"password": c.password}, laptop, ""); w.Code != 409 {
		t.Fatalf("setup while on: %d", w.Code)
	}

	// The password alone creates no session.
	if status, code, cookie := c.signIn(""); status != 401 || code != "two_factor_required" || cookie != nil {
		t.Fatalf("sign-in without a code: %d %s cookie=%v", status, code, cookie)
	}
	// The code that confirmed setup cannot sign in again in the same step.
	if status, code, _ := c.signIn(c.code()); status != 401 || code != "invalid_code" {
		t.Fatalf("replayed setup code: %d %s", status, code)
	}
	f.advance(totpPeriod * time.Second)
	used := c.code()
	if status, _, cookie := c.signIn(used); status != 200 || cookie == nil {
		t.Fatalf("sign-in with a fresh code: %d", status)
	}
	if status, code, _ := c.signIn(used); status != 401 || code != "invalid_code" {
		t.Fatalf("same code twice: %d %s", status, code)
	}

	// Each recovery code signs in once, typed in any case with spaces.
	typed := strings.ToUpper(strings.ReplaceAll(codes[0], "-", " "))
	if status, _, cookie := c.signIn(typed); status != 200 || cookie == nil {
		t.Fatalf("recovery code: %d", status)
	}
	if status, code, _ := c.signIn(codes[0]); status != 401 || code != "invalid_code" {
		t.Fatalf("recovery code twice: %d %s", status, code)
	}
	if _, left := c.status(laptop); left != recoveryCodeCount-1 {
		t.Fatalf("recovery codes left %d, want %d", left, recoveryCodeCount-1)
	}

	// A new set replaces every old code.
	w = f.request(http.MethodPost, "/api/account/two-factor/recovery-codes", map[string]string{"password": c.password}, laptop, "")
	if w.Code != 200 {
		t.Fatalf("new recovery codes: %d %s", w.Code, w.Body.String())
	}
	fresh := decode[struct{ RecoveryCodes []string }](t, w.Body.Bytes()).RecoveryCodes
	if status, _, _ := c.signIn(codes[1]); status != 401 {
		t.Fatalf("old recovery code after a new set: %d", status)
	}
	if _, left := c.status(laptop); left != recoveryCodeCount {
		t.Fatalf("after a new set: %d left", left)
	}

	// Turning it off needs the password and a code, and a recovery code counts.
	if w := f.request(http.MethodPost, "/api/account/two-factor/disable", map[string]string{"password": c.password}, laptop, ""); w.Code != 400 {
		t.Fatalf("disable without a code: %d", w.Code)
	}
	if w := f.request(http.MethodPost, "/api/account/two-factor/disable", map[string]string{"password": "wrong password 123", "code": fresh[0]}, laptop, ""); w.Code != 401 {
		t.Fatalf("disable with a wrong password: %d", w.Code)
	}
	if w := f.request(http.MethodPost, "/api/account/two-factor/disable", map[string]string{"password": c.password, "code": "000000"}, laptop, ""); w.Code != 400 || !strings.Contains(w.Body.String(), "invalid_code") {
		t.Fatalf("disable with a wrong code: %d %s", w.Code, w.Body.String())
	}
	if w := f.request(http.MethodPost, "/api/account/two-factor/disable", map[string]string{"password": c.password, "code": fresh[0]}, laptop, ""); w.Code != 204 {
		t.Fatalf("disable: %d %s", w.Code, w.Body.String())
	}
	if enabled, left := c.status(laptop); enabled || left != 0 {
		t.Fatalf("after disable: enabled=%v left=%d", enabled, left)
	}
	if status, _, cookie := c.signIn(""); status != 200 || cookie == nil {
		t.Fatalf("password-only sign-in after disable: %d", status)
	}
}

func TestTwoFactorCodeGuessesAreLimited(t *testing.T) {
	f := newSessionsFixture(t)
	c := &twoFactorClient{f: f, password: "guess limit password 123"}
	_, c.email = f.account(c.password)
	c.turnOn(f.signIn(c.email, c.password, windowsChrome))
	f.advance(totpPeriod * time.Second)
	for i := 0; i < totpAttemptsMax; i++ {
		if status, code, _ := c.signIn("000000"); status != 401 || code != "invalid_code" {
			t.Fatalf("guess %d: %d %s", i+1, status, code)
		}
	}
	// Past the limit even the right code is refused until the window ends.
	if status, code, _ := c.signIn(c.code()); status != 429 || code != "rate_limited" {
		t.Fatalf("right code past the limit: %d %s", status, code)
	}
	f.advance(limitWindow + time.Second)
	if status, _, cookie := c.signIn(c.code()); status != 200 || cookie == nil {
		t.Fatalf("right code after the window: %d", status)
	}
}

func TestPasswordResetKeepsTwoFactor(t *testing.T) {
	f := newSessionsFixture(t)
	c := &twoFactorClient{f: f, password: "reset keeps password 123"}
	id, email := f.account(c.password)
	c.email = email
	c.turnOn(f.signIn(c.email, c.password, windowsChrome))
	raw, hash, err := randomToken()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO account_tokens (token_hash, user_id, purpose, expires_at) VALUES ($1, $2, 'reset', $3)`, hash[:], id, f.now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	c.password = "a brand new password 456"
	if w := f.request(http.MethodPost, "/api/auth/reset-password", map[string]string{"token": raw, "password": c.password}, nil, ""); w.Code != 204 {
		t.Fatalf("reset: %d %s", w.Code, w.Body.String())
	}
	if status, code, _ := c.signIn(""); status != 401 || code != "two_factor_required" {
		t.Fatalf("after reset the new password alone: %d %s", status, code)
	}
}
