package auth

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"regexp"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/argon2"
)

func legacyHash(t *testing.T, password string) string {
	t.Helper()
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		t.Fatal(err)
	}
	return passwordPrefix + base64.RawStdEncoding.EncodeToString(salt) + "$" + base64.RawStdEncoding.EncodeToString(argon2.IDKey([]byte(password), salt, 3, 64*1024, 1, 32))
}

func fakeKey(fill byte) string {
	return "e1." + base64.RawURLEncoding.EncodeToString(bytes.Repeat([]byte{fill}, 60))
}

func encryptedAccount(t *testing.T, pool *pgxpool.Pool, email, password string) int64 {
	t.Helper()
	id := verifiedAccount(t, pool, email, password)
	if _, err := pool.Exec(context.Background(), `UPDATE users SET encryption_state = 'on', key_version = 1, key_password = $2, key_recovery = $3 WHERE id = $1`, id, fakeKey(1), fakeKey(2)); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(context.Background(), `INSERT INTO daily_entries (user_id, date, content, created_at, updated_at, words, excerpt) VALUES ($1, '2026-12-01', $2, now(), now(), 3, $2)`, id, fakeKey(3)); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(context.Background(), `INSERT INTO thought_types (user_id, name) VALUES ($1, $2)`, id, fakeKey(4)); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(context.Background(), `INSERT INTO media (user_id, id, kind, entry_date, bytes, thumb_bytes, meta, created_at) VALUES ($1, '0123456789abcdef0123456789abcdef', 'audio', '2026-12-01', 500, 0, $2, now())`, id, fakeKey(5)); err != nil {
		t.Fatal(err)
	}
	return id
}

func decodeSignIn(t *testing.T, w *httptest.ResponseRecorder) signedIn {
	t.Helper()
	var reply signedIn
	if err := json.Unmarshal(w.Body.Bytes(), &reply); err != nil {
		t.Fatal(err)
	}
	return reply
}

func TestOldAccountUpgradesItsPasswordOnce(t *testing.T) {
	pool, _, _, request := accountMux(t)
	ctx := context.Background()
	email := fmt.Sprintf("auth-upgrade-%d@example.test", time.Now().UnixNano())
	var id int64
	if err := pool.QueryRow(ctx, `INSERT INTO users (created_at, email, display_name, password_hash, email_verified_at, auth_version) VALUES (now(), $1, 'Old', $2, now(), 0) RETURNING id`, email, legacyHash(t, "old raw password 123")).Scan(&id); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id = $1", id) })
	authSecret := secret("old raw password 123")
	signIn := func(body map[string]string) *httptest.ResponseRecorder {
		return request(http.MethodPost, "/api/auth/sign-in", "198.51.100.20", body, nil)
	}
	if w := signIn(map[string]string{"email": email, "password": authSecret}); w.Code != 409 || errorCode(t, w) != "password_upgrade" {
		t.Fatalf("auth secret for an old account: %d %s", w.Code, w.Body.String())
	}
	if w := signIn(map[string]string{"email": email, "password": "wrong raw password", "authSecret": authSecret}); w.Code != 401 {
		t.Fatalf("wrong raw password: %d %s", w.Code, w.Body.String())
	}
	if w := signIn(map[string]string{"email": email, "password": "old raw password 123", "authSecret": "short"}); w.Code != 400 {
		t.Fatalf("malformed auth secret: %d %s", w.Code, w.Body.String())
	}
	w := signIn(map[string]string{"email": email, "password": "old raw password 123", "authSecret": authSecret})
	if w.Code != 200 {
		t.Fatalf("upgrade: %d %s", w.Code, w.Body.String())
	}
	if reply := decodeSignIn(t, w); reply.Encryption != "none" || reply.Keys != nil {
		t.Fatalf("upgrade reply: %+v", reply)
	}
	var version int16
	var hash string
	if err := pool.QueryRow(ctx, `SELECT auth_version, password_hash FROM users WHERE id = $1`, id).Scan(&version, &hash); err != nil || version != 1 || !verifyPassword(authSecret, hash) || verifyPassword("old raw password 123", hash) {
		t.Fatalf("after upgrade: version %d, %v", version, err)
	}
	if w := signIn(map[string]string{"email": email, "password": "old raw password 123", "authSecret": authSecret}); w.Code != 401 {
		t.Fatalf("raw password after upgrade: %d %s", w.Code, w.Body.String())
	}
	if w := signIn(map[string]string{"email": email, "password": authSecret}); w.Code != 200 {
		t.Fatalf("auth secret after upgrade: %d %s", w.Code, w.Body.String())
	}
}

func TestSessionOfAnOldAccountIsSignedOut(t *testing.T) {
	pool, _, _, request := accountMux(t)
	ctx := context.Background()
	email := fmt.Sprintf("auth-old-session-%d@example.test", time.Now().UnixNano())
	id := verifiedAccount(t, pool, email, secret("old session password"))
	w := request(http.MethodPost, "/api/auth/sign-in", "198.51.100.21", map[string]string{"email": email, "password": secret("old session password")}, nil)
	if w.Code != 200 {
		t.Fatalf("sign-in: %d %s", w.Code, w.Body.String())
	}
	cookie := w.Result().Cookies()[0]
	if w := request(http.MethodGet, "/api/auth/me", "198.51.100.21", nil, cookie); w.Code != 200 || decodeSignIn(t, w).Encryption != "none" {
		t.Fatalf("me: %d %s", w.Code, w.Body.String())
	}
	if _, err := pool.Exec(ctx, `UPDATE users SET auth_version = 0 WHERE id = $1`, id); err != nil {
		t.Fatal(err)
	}
	if w := request(http.MethodGet, "/api/auth/me", "198.51.100.21", nil, cookie); w.Code != 401 {
		t.Fatalf("old account session: %d", w.Code)
	}
}

func TestSignInRefusesARawPassword(t *testing.T) {
	pool, _, _, request := accountMux(t)
	email := fmt.Sprintf("auth-raw-%d@example.test", time.Now().UnixNano())
	verifiedAccount(t, pool, email, secret("raw refused password"))
	for _, body := range []map[string]string{
		{"email": email, "password": "raw refused password"},
		{"email": email, "password": secret("raw refused password"), "authSecret": secret("raw refused password")},
	} {
		if w := request(http.MethodPost, "/api/auth/sign-in", "198.51.100.22", body, nil); w.Code != 401 {
			t.Fatalf("%v: %d %s", body, w.Code, w.Body.String())
		}
	}
}

func TestSignInReturnsWrappedKeys(t *testing.T) {
	pool, _, _, request := accountMux(t)
	email := fmt.Sprintf("auth-keys-%d@example.test", time.Now().UnixNano())
	encryptedAccount(t, pool, email, secret("keys password 123"))
	w := request(http.MethodPost, "/api/auth/sign-in", "198.51.100.23", map[string]string{"email": email, "password": secret("keys password 123")}, nil)
	if w.Code != 200 {
		t.Fatalf("sign-in: %d %s", w.Code, w.Body.String())
	}
	reply := decodeSignIn(t, w)
	if reply.Encryption != "on" || reply.Keys == nil || reply.Keys.Password != fakeKey(1) || reply.Keys.Recovery != fakeKey(2) {
		t.Fatalf("reply: %+v", reply)
	}
}

func TestPasswordChangeRewrapsTheJournalKey(t *testing.T) {
	pool, _, _, request := accountMux(t)
	email := fmt.Sprintf("auth-rewrap-%d@example.test", time.Now().UnixNano())
	id := encryptedAccount(t, pool, email, secret("rewrap password 1"))
	cookie := request(http.MethodPost, "/api/auth/sign-in", "198.51.100.24", map[string]string{"email": email, "password": secret("rewrap password 1")}, nil).Result().Cookies()[0]
	change := map[string]any{"currentPassword": secret("rewrap password 1"), "newPassword": secret("rewrap password 2")}
	if w := request(http.MethodPut, "/api/account/password", "198.51.100.24", change, cookie); w.Code != 400 || errorCode(t, w) != "keys_required" {
		t.Fatalf("change without keys: %d %s", w.Code, w.Body.String())
	}
	change["keys"] = map[string]string{"password": "e1.short"}
	if w := request(http.MethodPut, "/api/account/password", "198.51.100.24", change, cookie); w.Code != 400 || errorCode(t, w) != "invalid_input" {
		t.Fatalf("change with a bad key: %d %s", w.Code, w.Body.String())
	}
	change["keys"] = map[string]string{"password": fakeKey(5)}
	if w := request(http.MethodPut, "/api/account/password", "198.51.100.24", change, cookie); w.Code != 204 {
		t.Fatalf("change: %d %s", w.Code, w.Body.String())
	}
	var password, recovery string
	if err := pool.QueryRow(context.Background(), `SELECT key_password, key_recovery FROM users WHERE id = $1`, id).Scan(&password, &recovery); err != nil || password != fakeKey(5) || recovery != fakeKey(2) {
		t.Fatalf("keys after change: %v", err)
	}
}

func TestEmailChangeCarriesTheNewSecretAndKey(t *testing.T) {
	pool, _, mail, request := accountMux(t)
	stamp := time.Now().UnixNano()
	email := fmt.Sprintf("auth-move-%d@example.test", stamp)
	newEmail := fmt.Sprintf("auth-moved-%d@example.test", stamp)
	id := encryptedAccount(t, pool, email, secret("move password 1"))
	cookie := request(http.MethodPost, "/api/auth/sign-in", "198.51.100.25", map[string]string{"email": email, "password": secret("move password 1")}, nil).Result().Cookies()[0]
	change := map[string]any{"email": newEmail, "currentPassword": secret("move password 1"), "newPassword": secret("move password 2")}
	if w := request(http.MethodPut, "/api/account/email", "198.51.100.25", change, cookie); w.Code != 400 || errorCode(t, w) != "keys_required" {
		t.Fatalf("change without keys: %d %s", w.Code, w.Body.String())
	}
	change["keys"] = map[string]string{"password": fakeKey(6)}
	if w := request(http.MethodPut, "/api/account/email", "198.51.100.25", change, cookie); w.Code != 202 {
		t.Fatalf("change: %d %s", w.Code, w.Body.String())
	}
	token := regexp.MustCompile(`#token=([A-Za-z0-9_-]+)`).FindStringSubmatch(mail.body)
	if len(token) != 2 {
		t.Fatal("email change token not mailed")
	}
	if w := request(http.MethodPost, "/api/auth/verify", "198.51.100.25", map[string]string{"token": token[1], "purpose": "email"}, nil); w.Code != 204 {
		t.Fatalf("confirm: %d %s", w.Code, w.Body.String())
	}
	var key string
	if err := pool.QueryRow(context.Background(), `SELECT key_password FROM users WHERE id = $1`, id).Scan(&key); err != nil || key != fakeKey(6) {
		t.Fatalf("key after email change: %v", err)
	}
	w := request(http.MethodPost, "/api/auth/sign-in", "198.51.100.25", map[string]string{"email": newEmail, "password": secret("move password 2")}, nil)
	if w.Code != 200 || decodeSignIn(t, w).Keys.Password != fakeKey(6) {
		t.Fatalf("sign-in at the new address: %d %s", w.Code, w.Body.String())
	}
}

func TestEmailChangeTokenFromBeforeEncryptionIsRefused(t *testing.T) {
	pool, _, mail, request := accountMux(t)
	stamp := time.Now().UnixNano()
	email := fmt.Sprintf("auth-early-%d@example.test", stamp)
	id := verifiedAccount(t, pool, email, secret("early password 1"))
	cookie := request(http.MethodPost, "/api/auth/sign-in", "198.51.100.26", map[string]string{"email": email, "password": secret("early password 1")}, nil).Result().Cookies()[0]
	change := map[string]any{"email": "new-" + email, "currentPassword": secret("early password 1"), "newPassword": secret("early password 2")}
	if w := request(http.MethodPut, "/api/account/email", "198.51.100.26", change, cookie); w.Code != 202 {
		t.Fatalf("change: %d %s", w.Code, w.Body.String())
	}
	token := regexp.MustCompile(`#token=([A-Za-z0-9_-]+)`).FindStringSubmatch(mail.body)
	if _, err := pool.Exec(context.Background(), `UPDATE users SET encryption_state = 'on', key_version = 1, key_password = $2, key_recovery = $3 WHERE id = $1`, id, fakeKey(1), fakeKey(2)); err != nil {
		t.Fatal(err)
	}
	if w := request(http.MethodPost, "/api/auth/verify", "198.51.100.26", map[string]string{"token": token[1], "purpose": "email"}, nil); w.Code != 400 {
		t.Fatalf("confirm after encryption: %d %s", w.Code, w.Body.String())
	}
}

func TestResetKeepsOrErasesTheJournal(t *testing.T) {
	pool, service, mail, request := accountMux(t)
	ctx := context.Background()
	stamp := time.Now().UnixNano()
	resetToken := func(email string) string {
		t.Helper()
		if w := request(http.MethodPost, "/api/auth/forgot-password", "198.51.100.27", map[string]string{"email": email}, nil); w.Code != 202 {
			t.Fatalf("forgot: %d", w.Code)
		}
		service.background.Wait()
		token := regexp.MustCompile(`#token=([A-Za-z0-9_-]+)`).FindStringSubmatch(mail.body)
		if len(token) != 2 {
			t.Fatal("reset not mailed")
		}
		return token[1]
	}
	count := func(id int64) (entries, types int, state string, keys bool) {
		t.Helper()
		if err := pool.QueryRow(ctx, `SELECT (SELECT count(*) FROM daily_entries WHERE user_id = $1), (SELECT count(*) FROM thought_types WHERE user_id = $1), encryption_state, key_password IS NOT NULL FROM users WHERE id = $1`, id).Scan(&entries, &types, &state, &keys); err != nil {
			t.Fatal(err)
		}
		return
	}

	kept := fmt.Sprintf("auth-reset-keep-%d@example.test", stamp)
	keptID := encryptedAccount(t, pool, kept, secret("keep password 1"))
	token := resetToken(kept)
	if w := request(http.MethodPost, "/api/auth/reset-password/key", "198.51.100.27", map[string]string{"token": token}, nil); w.Code != 200 || w.Body.String() != `{"email":"`+kept+`","recovery":"`+fakeKey(2)+`"}`+"\n" {
		t.Fatalf("recovery key: %d %s", w.Code, w.Body.String())
	}
	if w := request(http.MethodPost, "/api/auth/reset-password", "198.51.100.27", map[string]any{"token": token, "password": secret("keep password 2")}, nil); w.Code != 409 || errorCode(t, w) != "reset_choice" {
		t.Fatalf("reset with no choice: %d %s", w.Code, w.Body.String())
	}
	if w := request(http.MethodPost, "/api/auth/reset-password", "198.51.100.27", map[string]any{"token": token, "password": secret("keep password 2"), "keys": map[string]string{"password": fakeKey(7)}, "erase": true}, nil); w.Code != 400 {
		t.Fatalf("reset with both choices: %d %s", w.Code, w.Body.String())
	}
	if w := request(http.MethodPost, "/api/auth/reset-password", "198.51.100.27", map[string]any{"token": token, "password": secret("keep password 2"), "keys": map[string]string{"password": fakeKey(7)}}, nil); w.Code != 204 {
		t.Fatalf("reset with the recovery key: %d %s", w.Code, w.Body.String())
	}
	if entries, types, state, keys := count(keptID); entries != 1 || types != 1 || state != "on" || !keys {
		t.Fatalf("kept journal: %d entries, %d types, %q, keys %v", entries, types, state, keys)
	}
	var key string
	if err := pool.QueryRow(ctx, `SELECT key_password FROM users WHERE id = $1`, keptID).Scan(&key); err != nil || key != fakeKey(7) {
		t.Fatalf("key after reset: %v", err)
	}
	if w := request(http.MethodPost, "/api/auth/reset-password/key", "198.51.100.27", map[string]string{"token": token}, nil); w.Code != 400 {
		t.Fatalf("used token: %d %s", w.Code, w.Body.String())
	}

	erased := fmt.Sprintf("auth-reset-erase-%d@example.test", stamp)
	erasedID := encryptedAccount(t, pool, erased, secret("erase password 1"))
	if w := request(http.MethodPost, "/api/auth/reset-password", "198.51.100.27", map[string]any{"token": resetToken(erased), "password": secret("erase password 2"), "erase": true}, nil); w.Code != 204 {
		t.Fatalf("reset with erase: %d %s", w.Code, w.Body.String())
	}
	if entries, types, state, keys := count(erasedID); entries != 0 || types != 0 || state != "none" || keys {
		t.Fatalf("erased journal: %d entries, %d types, %q, keys %v", entries, types, state, keys)
	}
	var mediaRows, mediaBytes int64
	if err := pool.QueryRow(context.Background(), `SELECT (SELECT count(*) FROM media WHERE user_id = $1), media_bytes FROM users WHERE id = $1`, erasedID).Scan(&mediaRows, &mediaBytes); err != nil || mediaRows != 0 || mediaBytes != 0 {
		t.Fatalf("erased media: %d rows, %d bytes, %v", mediaRows, mediaBytes, err)
	}

	plain := fmt.Sprintf("auth-reset-plain-%d@example.test", stamp)
	plainID := verifiedAccount(t, pool, plain, secret("plain password 1"))
	token = resetToken(plain)
	if w := request(http.MethodPost, "/api/auth/reset-password/key", "198.51.100.27", map[string]string{"token": token}, nil); w.Code != 200 || w.Body.String() != `{"email":"`+plain+`","recovery":null}`+"\n" {
		t.Fatalf("plain recovery key: %d %s", w.Code, w.Body.String())
	}
	if w := request(http.MethodPost, "/api/auth/reset-password", "198.51.100.27", map[string]any{"token": token, "password": secret("plain password 2"), "erase": true}, nil); w.Code != 409 {
		t.Fatalf("plain reset with erase: %d %s", w.Code, w.Body.String())
	}
	if w := request(http.MethodPost, "/api/auth/reset-password", "198.51.100.27", map[string]any{"token": token, "password": secret("plain password 2")}, nil); w.Code != 204 {
		t.Fatalf("plain reset: %d %s", w.Code, w.Body.String())
	}
	if _, _, state, _ := count(plainID); state != "none" {
		t.Fatalf("plain state: %q", state)
	}
}
