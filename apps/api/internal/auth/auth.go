package auth

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/go-webauthn/webauthn/webauthn"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const sessionCookie = "nowment_session"

const (
	sessionLifetime = 30 * 24 * time.Hour
	authBodyMax     = 8 << 10
)

const (
	limitWindow        = 15 * time.Minute
	limitPruneInterval = 30 * time.Second
)

const (
	registerIPMax     = 10
	loginIPMax        = 50
	loginPairMax      = 10
	loginEmailMax     = 50
	mailIPMax         = 20
	mailEmailMax      = 10
	tokenIPMax        = 20
	manageMax         = 10
	signupClosedIPMax = 30
)

const (
	emailChangeMax    = 5
	emailChangeWindow = 24 * time.Hour
)

type userIDKey struct{}

type sessionKey struct{}

type requestSession struct {
	account Account
	digest  [32]byte
}

type Account struct {
	ID         string `json:"id"`
	Email      string `json:"email"`
	Name       string `json:"name"`
	Encryption string `json:"encryption"`
}

type Sender interface {
	Send(to, subject, body string) error
}

type Service struct {
	db         *pgxpool.Pool
	origin     string
	mail       Sender
	now        func() time.Time
	logger     *slog.Logger
	trustProxy bool
	allowlist  map[string]struct{}
	botCheck   BotCheck
	passkeys   *webauthn.WebAuthn
	mu         sync.Mutex
	attempts   map[string]attempt
	addressKey [32]byte
	background sync.WaitGroup
}

type attempt struct {
	count int
	until time.Time
}

func New(db *pgxpool.Pool, origin string, mail Sender, now func() time.Time, logger *slog.Logger, trustProxy bool, allowlist []string) *Service {
	service := &Service{db: db, origin: origin, mail: mail, now: now, logger: logger, trustProxy: trustProxy, attempts: make(map[string]attempt)}
	rand.Read(service.addressKey[:])
	switch passkeys, err := relyingParty(origin); {
	case err != nil:
		logger.Error("passkeys off", "error", err)
	case passkeys == nil:
		logger.Info("passkeys off: the origin's host is an IP address, and passkeys need a domain name such as localhost")
	default:
		service.passkeys = passkeys
	}
	if len(allowlist) > 0 {
		service.allowlist = make(map[string]struct{}, len(allowlist))
		for _, email := range allowlist {
			service.allowlist[email] = struct{}{}
		}
	}
	return service
}

func (s *Service) RequireBotCheck(check BotCheck) {
	s.botCheck = check
}

const unverifiedLifetime = 7 * 24 * time.Hour

func (s *Service) PurgeUnverified(ctx context.Context) (int64, error) {
	now := s.now()
	tag, err := s.db.Exec(ctx, `DELETE FROM users WHERE email_verified_at IS NULL AND password_hash IS NOT NULL AND created_at < $1 AND NOT EXISTS (SELECT 1 FROM account_tokens t WHERE t.user_id = users.id AND t.purpose = 'verify' AND t.expires_at > $2)`, now.Add(-unverifiedLifetime), now)
	return tag.RowsAffected(), err
}

const reminderClaimDays = 2

func (s *Service) PurgeExpired(ctx context.Context) (int64, error) {
	now := s.now()
	day := func(back int) string { return now.UTC().AddDate(0, 0, -back).Format(time.DateOnly) }
	var purged int64
	for _, step := range []struct {
		query string
		args  []any
	}{
		{`DELETE FROM sessions WHERE expires_at < $1`, []any{now}},
		{`DELETE FROM account_tokens WHERE expires_at < $1`, []any{now}},
		{`DELETE FROM passkey_ceremonies WHERE expires_at < $1`, []any{now}},
		{`DELETE FROM reminder_claims WHERE day < $1`, []any{day(reminderClaimDays)}},
		{`UPDATE app_settings SET reminder_sent_on = NULL, reminder_sent_time = NULL WHERE reminder_sent_on IS NOT NULL OR reminder_sent_time IS NOT NULL`, nil},
		{`DELETE FROM mail_daily_counts WHERE day < $1`, []any{day(1)}},
	} {
		tag, err := s.db.Exec(ctx, step.query, step.args...)
		if err != nil {
			return purged, err
		}
		purged += tag.RowsAffected()
	}
	return purged, nil
}

func (s *Service) RunPurge(ctx context.Context, tick <-chan time.Time) {
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick:
			n, err := s.PurgeUnverified(ctx)
			if err != nil {
				s.logger.ErrorContext(ctx, "purge unverified accounts", "error", err)
			} else if n > 0 {
				s.logger.InfoContext(ctx, "purged unverified accounts", "count", n)
			}
			if _, err := s.PurgeExpired(ctx); err != nil {
				s.logger.ErrorContext(ctx, "purge expired rows", "error", err)
			}
		}
	}
}

func UserID(ctx context.Context) (int64, bool) {
	id, ok := ctx.Value(userIDKey{}).(int64)
	return id, ok
}

func WithUserID(ctx context.Context, id int64) context.Context {
	return context.WithValue(ctx, userIDKey{}, id)
}

func (s *Service) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !s.validOrigin(r) {
			writeAuthError(w, http.StatusForbidden, "FORBIDDEN_ORIGIN", "Request origin is not allowed.")
			return
		}
		account, id, digest, err := s.session(r)
		if errors.Is(err, pgx.ErrNoRows) {
			writeAuthError(w, http.StatusUnauthorized, "UNAUTHENTICATED", "Sign in required.")
			return
		}
		if ClientGone(r, err) {
			writeClientGone(w)
			return
		}
		if err != nil {
			s.logger.ErrorContext(r.Context(), "session lookup", "error", err)
			writeAuthError(w, http.StatusServiceUnavailable, "session_unavailable", "We couldn't check your sign-in right now. Try again in a minute.")
			return
		}
		ctx := context.WithValue(WithUserID(r.Context(), id), sessionKey{}, requestSession{account: account, digest: digest})
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

const StatusClientClosedRequest = 499

func ClientGone(r *http.Request, err error) bool {
	return errors.Is(err, context.Canceled) && errors.Is(r.Context().Err(), context.Canceled)
}

func writeClientGone(w http.ResponseWriter) {
	writeAuthError(w, StatusClientClosedRequest, "client_closed_request", "The request was cancelled.")
}

func currentSession(ctx context.Context) requestSession {
	session, _ := ctx.Value(sessionKey{}).(requestSession)
	return session
}

func cookieDigest(r *http.Request) ([32]byte, bool) {
	cookie, err := r.Cookie(sessionCookie)
	if err != nil {
		return [32]byte{}, false
	}
	token, err := base64.RawURLEncoding.DecodeString(cookie.Value)
	if err != nil || len(token) != 32 {
		return [32]byte{}, false
	}
	return sha256.Sum256(token), true
}

func SessionDigest(r *http.Request) [32]byte {
	digest, _ := cookieDigest(r)
	return digest
}

func (s *Service) session(r *http.Request) (Account, int64, [32]byte, error) {
	hash, ok := cookieDigest(r)
	if !ok {
		return Account{}, 0, hash, pgx.ErrNoRows
	}
	var id int64
	var account Account
	var lastSeen time.Time
	now := s.now()
	err := s.db.QueryRow(r.Context(), `SELECT u.id, u.email, u.display_name, u.encryption_state, sess.last_seen_at FROM sessions AS sess JOIN users AS u ON u.id = sess.user_id WHERE sess.token_hash = $1 AND sess.expires_at > $2 AND u.email_verified_at IS NOT NULL AND u.auth_version = 1`, hash[:], now).Scan(&id, &account.Email, &account.Name, &account.Encryption, &lastSeen)
	account.ID = strconv.FormatInt(id, 10)
	if err == nil && now.Sub(lastSeen) >= sessionTouchInterval {
		if _, touchErr := s.db.Exec(r.Context(), `UPDATE sessions SET last_seen_at = $2 WHERE token_hash = $1 AND last_seen_at <= $3`, hash[:], now, now.Add(-sessionTouchInterval)); touchErr != nil && !ClientGone(r, touchErr) {
			s.logger.ErrorContext(r.Context(), "touch session", "error", touchErr)
		}
	}
	return account, id, hash, err
}

const sessionTouchInterval = time.Hour

func (s *Service) validOrigin(r *http.Request) bool {
	switch r.Method {
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		return r.Header.Get("Origin") == s.origin
	default:
		return true
	}
}

func randomToken() (string, [32]byte, error) {
	var raw [32]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", [32]byte{}, err
	}
	return base64.RawURLEncoding.EncodeToString(raw[:]), sha256.Sum256(raw[:]), nil
}

func (s *Service) setCookie(w http.ResponseWriter, token string, expires time.Time) {
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: token, Path: "/", HttpOnly: true, Secure: strings.HasPrefix(s.origin, "https://"), SameSite: http.SameSiteLaxMode, Expires: expires, MaxAge: int(expires.Sub(s.now()).Seconds())})
}

func (s *Service) ReissueCookie(w http.ResponseWriter, r *http.Request) error {
	hash, ok := cookieDigest(r)
	if !ok {
		return nil
	}
	var expires time.Time
	err := s.db.QueryRow(r.Context(), `SELECT expires_at FROM sessions WHERE token_hash = $1 AND expires_at > $2`, hash[:], s.now()).Scan(&expires)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	cookie, err := r.Cookie(sessionCookie)
	if err != nil {
		return err
	}
	s.setCookie(w, cookie.Value, expires)
	return nil
}

func (s *Service) clearCookie(w http.ResponseWriter) {
	s.ClearCookie(w, sessionCookie)
}

func (s *Service) ClearCookie(w http.ResponseWriter, name string) {
	http.SetCookie(w, &http.Cookie{Name: name, Path: "/", HttpOnly: true, Secure: strings.HasPrefix(s.origin, "https://"), SameSite: http.SameSiteLaxMode, MaxAge: -1})
}

func (s *Service) clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	if real := strings.TrimSpace(r.Header.Get("X-Real-IP")); s.trustProxy && net.ParseIP(real) != nil {
		host = real
	}
	ip := net.ParseIP(host)
	if ip == nil {
		return host
	}
	if ip.To4() != nil {
		return ip.String()
	}
	return ip.Mask(net.CIDRMask(64, 128)).String()
}

func (s *Service) limited(key string, max int) bool {
	return s.limitedFor(key, max, limitWindow)
}

func (s *Service) limitedFor(key string, max int, window time.Duration) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	value := s.attempts[key]
	if now.After(value.until) {
		value = attempt{until: now.Add(window)}
	}
	value.count++
	s.attempts[key] = value
	return value.count > max
}

func (s *Service) RunPrune(ctx context.Context) {
	ticker := time.NewTicker(limitPruneInterval)
	defer ticker.Stop()
	s.pruneOnTicks(ctx, ticker.C)
}

func (s *Service) pruneOnTicks(ctx context.Context, tick <-chan time.Time) {
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-tick:
			s.pruneAttempts(now)
		}
	}
}

func (s *Service) pruneAttempts(now time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for key, value := range s.attempts {
		if now.After(value.until) {
			delete(s.attempts, key)
		}
	}
}

func (s *Service) addressDigest(email string) string {
	mac := hmac.New(sha256.New, s.addressKey[:])
	mac.Write([]byte(email))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (s *Service) signInLimits(email, ip string) (refused, emailCapped bool) {
	if s.limited("login-ip:"+ip, loginIPMax) || s.limited("login:"+email+"|"+ip, loginPairMax) {
		return true, false
	}
	return false, s.limited("login-email:"+email, loginEmailMax)
}

func (s *Service) clearLimit(key string) {
	s.mu.Lock()
	delete(s.attempts, key)
	s.mu.Unlock()
}

func writeAuthError(w http.ResponseWriter, status int, code, message string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"error": map[string]string{"code": code, "message": message}})
}
