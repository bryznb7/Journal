package auth

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/mail"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

func (s *Service) Register(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/auth/register", s.public(s.register))
	mux.HandleFunc("POST /api/auth/verify", s.public(s.verify))
	mux.HandleFunc("POST /api/auth/resend-verification", s.public(s.resendVerification))
	mux.HandleFunc("POST /api/auth/sign-in", s.public(s.signIn))
	mux.HandleFunc("POST /api/auth/forgot-password", s.public(s.forgotPassword))
	mux.HandleFunc("POST /api/auth/reset-password", s.public(s.resetPassword))
	mux.Handle("POST /api/auth/sign-out", s.Middleware(http.HandlerFunc(s.signOut)))
	mux.Handle("GET /api/auth/me", s.Middleware(http.HandlerFunc(s.me)))
	mux.Handle("GET /api/account", s.Middleware(http.HandlerFunc(s.me)))
	mux.Handle("PUT /api/account/name", s.Middleware(http.HandlerFunc(s.changeName)))
	mux.Handle("PUT /api/account/password", s.Middleware(http.HandlerFunc(s.changePassword)))
	mux.Handle("PUT /api/account/email", s.Middleware(http.HandlerFunc(s.changeEmail)))
	mux.Handle("DELETE /api/account", s.Middleware(http.HandlerFunc(s.deleteAccount)))
	mux.Handle("GET /api/account/sessions", s.Middleware(http.HandlerFunc(s.listSessions)))
	mux.Handle("DELETE /api/account/sessions/{id}", s.Middleware(http.HandlerFunc(s.revokeSession)))
	mux.Handle("POST /api/account/sessions/revoke-others", s.Middleware(http.HandlerFunc(s.revokeOtherSessions)))
	mux.Handle("GET /api/account/two-factor", s.Middleware(http.HandlerFunc(s.twoFactorStatus)))
	mux.Handle("POST /api/account/two-factor/setup", s.Middleware(http.HandlerFunc(s.twoFactorSetup)))
	mux.Handle("POST /api/account/two-factor/enable", s.Middleware(http.HandlerFunc(s.twoFactorEnable)))
	mux.Handle("POST /api/account/two-factor/disable", s.Middleware(http.HandlerFunc(s.twoFactorDisable)))
	mux.Handle("POST /api/account/two-factor/recovery-codes", s.Middleware(http.HandlerFunc(s.twoFactorRecoveryCodes)))
}

func (s *Service) public(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !s.validOrigin(r) {
			writeAuthError(w, http.StatusForbidden, "FORBIDDEN_ORIGIN", "Request origin is not allowed.")
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		next(w, r)
	}
}

func readJSON(w http.ResponseWriter, r *http.Request, value any) bool {
	if r.Header.Get("Content-Type") != "application/json" {
		writeAuthError(w, 400, "invalid_content_type", "Use application/json.")
		return false
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(value); err != nil {
		writeAuthError(w, 400, "invalid_input", "Invalid request.")
		return false
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		writeAuthError(w, 400, "invalid_input", "Invalid request.")
		return false
	}
	return true
}

// botCheckPassed answers 400 or 503 and returns false unless the bot check is off or passes.
func (s *Service) botCheckPassed(w http.ResponseWriter, r *http.Request, token string) bool {
	if s.botCheck == nil {
		return true
	}
	err := s.botCheck.Verify(r.Context(), token)
	if err == nil {
		return true
	}
	if errors.Is(err, errBotCheckFailed) {
		writeAuthError(w, 400, "bot_check_failed", "The bot check didn't pass. Try it again.")
		return false
	}
	s.logger.ErrorContext(r.Context(), "bot check", "error", err)
	writeAuthError(w, 503, "bot_check_unavailable", "The bot check isn't responding. Try again in a minute.")
	return false
}

func writeAccount(w http.ResponseWriter, status int, account Account) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(account)
}

func validEmail(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	if len(value) > 254 || strings.ContainsAny(value, "\r\n") {
		return ""
	}
	parsed, err := mail.ParseAddress(value)
	if err != nil || parsed.Address != value {
		return ""
	}
	return value
}

func validName(value string) string {
	value = strings.TrimSpace(value)
	if utf8.RuneCountInString(value) < 1 || utf8.RuneCountInString(value) > 80 || strings.ContainsAny(value, "\r\n") {
		return ""
	}
	return value
}

func tokenDigest(raw string) ([]byte, bool) {
	decoded, err := base64.RawURLEncoding.DecodeString(raw)
	if err != nil || len(decoded) != 32 {
		return nil, false
	}
	hash := sha256.Sum256(decoded)
	return hash[:], true
}

func duplicate(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}

// tokenLifetime is how long an emailed link stays valid.
func tokenLifetime(purpose string) time.Duration {
	if purpose == "reset" {
		return time.Hour
	}
	return 24 * time.Hour
}

func (s *Service) sendLink(to, purpose, raw string) error {
	path, subject, body := "/verify-email", "Verify your Dearo email", "Open this link to verify your Dearo email:\n"
	if purpose == "reset" {
		path, subject, body = "/reset-password", "Reset your Dearo password", "Open this link to reset your Dearo password:\n"
	}
	if purpose == "email" {
		subject, body = "Confirm your new Dearo email", "Open this link to confirm your new Dearo email:\n"
	}
	link := s.origin + path + "#token=" + url.QueryEscape(raw)
	if purpose == "email" {
		link += "&purpose=email"
	}
	life := "1 hour"
	if h := int(tokenLifetime(purpose).Hours()); h != 1 {
		life = fmt.Sprintf("%d hours", h)
	}
	return s.mail.Send(to, subject, body+link+"\n\nThis link expires in "+life+". If you did not request it, you can ignore this message.")
}

func (s *Service) issueToken(ctx context.Context, userID int64, purpose, pendingEmail string) (string, error) {
	raw, hash, err := randomToken()
	if err != nil {
		return "", err
	}
	expiry := s.now().Add(tokenLifetime(purpose))
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, `DELETE FROM account_tokens WHERE user_id = $1 AND purpose = $2`, userID, purpose); err != nil {
		return "", err
	}
	if _, err = tx.Exec(ctx, `INSERT INTO account_tokens (token_hash, user_id, purpose, pending_email, expires_at) VALUES ($1,$2,$3,NULLIF($4,''),$5)`, hash[:], userID, purpose, pendingEmail, expiry); err != nil {
		return "", err
	}
	if err = tx.Commit(ctx); err != nil {
		return "", err
	}
	return raw, nil
}

func (s *Service) register(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Email, Name, Password string
		AgeConfirmed          bool   `json:"ageConfirmed"`
		BotCheckToken         string `json:"botCheckToken"`
	}
	if !readJSON(w, r, &input) {
		return
	}
	email, name := validEmail(input.Email), validName(input.Name)
	if email == "" || name == "" || !validPassword(input.Password) {
		writeAuthError(w, 400, "invalid_input", "Enter a valid email, name, and password of at least 12 characters.")
		return
	}
	if !input.AgeConfirmed {
		writeAuthError(w, 400, "age_required", "Confirm you are 13 or older to create an account.")
		return
	}
	if s.allowlist != nil {
		if _, ok := s.allowlist[email]; !ok {
			if s.limited("signup-closed:"+s.clientIP(r), signupClosedIPMax) {
				writeAuthError(w, 429, "rate_limited", "Try again later.")
				return
			}
			writeAuthError(w, 403, "signup_closed", "Dearo is invite-only right now. Ask the person who runs it to add your email, then try again.")
			return
		}
	}
	if s.limited("register:"+s.clientIP(r), registerIPMax) {
		writeAuthError(w, 429, "rate_limited", "Try again later.")
		return
	}
	if !s.botCheckPassed(w, r, input.BotCheckToken) {
		return
	}
	hash, err := hashPassword(input.Password)
	if err != nil {
		s.internalError(w, r, "hash password", err)
		return
	}
	tx, err := s.db.Begin(r.Context())
	if err != nil {
		s.internalError(w, r, "start registration", err)
		return
	}
	defer tx.Rollback(r.Context())
	var id int64
	// Signing up again for a still-unverified address replaces its pending name and password and kills older links.
	err = tx.QueryRow(r.Context(), `UPDATE users SET display_name = $2, password_hash = $3, created_at = $4 WHERE lower(email) = $1 AND email_verified_at IS NULL AND password_hash IS NOT NULL RETURNING id`, email, name, hash, s.now().UTC()).Scan(&id)
	switch {
	case err == nil:
		// Shares resend-verification's per-email mail budget; returning rolls back the password swap too.
		if s.limited("verify:"+email, mailEmailMax) {
			writeAuthError(w, 429, "rate_limited", "Try again later.")
			return
		}
		if _, err = tx.Exec(r.Context(), `DELETE FROM account_tokens WHERE user_id = $1`, id); err != nil {
			s.internalError(w, r, "replace pending account", err)
			return
		}
	case errors.Is(err, pgx.ErrNoRows):
		err = tx.QueryRow(r.Context(), `INSERT INTO users (created_at, email, display_name, password_hash) VALUES ($1,$2,$3,$4) RETURNING id`, s.now().UTC(), email, name, hash).Scan(&id)
		if duplicate(err) {
			writeAuthError(w, 409, "email_in_use", "This email already has an account.")
			return
		}
		if err != nil {
			s.internalError(w, r, "create account", err)
			return
		}
		if _, err = tx.Exec(r.Context(), `INSERT INTO app_settings (user_id) VALUES ($1)`, id); err != nil {
			s.internalError(w, r, "create settings", err)
			return
		}
	default:
		s.internalError(w, r, "find pending account", err)
		return
	}
	if err = tx.Commit(r.Context()); err != nil {
		s.internalError(w, r, "commit registration", err)
		return
	}
	raw, err := s.issueToken(r.Context(), id, "verify", "")
	if err != nil {
		s.internalError(w, r, "create verification", err)
		return
	}
	if err = s.sendLink(email, "verify", raw); err != nil {
		s.mailUnavailable(w, r, "send verification", err)
		return
	}
	w.WriteHeader(http.StatusAccepted)
}

func (s *Service) verify(w http.ResponseWriter, r *http.Request) {
	var input struct{ Token, Purpose, Password string }
	if !readJSON(w, r, &input) {
		return
	}
	if input.Purpose == "" {
		input.Purpose = "verify"
	}
	if input.Purpose != "verify" && input.Purpose != "email" {
		writeAuthError(w, 400, "invalid_input", "Invalid verification link.")
		return
	}
	if s.limited("token:"+s.clientIP(r), tokenIPMax) {
		writeAuthError(w, 429, "rate_limited", "Try again later.")
		return
	}
	if input.Purpose == "email" {
		if _, err := s.consumeToken(r.Context(), input.Token, "email", ""); err != nil {
			s.tokenError(w, r, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	// The link alone must not activate an account: only the person who chose the pending password can.
	digest, ok := tokenDigest(input.Token)
	if !ok {
		s.tokenError(w, r, errInvalidToken)
		return
	}
	var id int64
	var hash, email, name string
	err := s.db.QueryRow(r.Context(), `SELECT t.user_id, u.password_hash, u.email, u.display_name FROM account_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = $1 AND t.purpose = 'verify' AND t.expires_at > $2`, digest, s.now()).Scan(&id, &hash, &email, &name)
	if errors.Is(err, pgx.ErrNoRows) {
		s.tokenError(w, r, errInvalidToken)
		return
	}
	if err != nil {
		s.internalError(w, r, "find verification", err)
		return
	}
	if !verifyPassword(input.Password, hash) {
		writeAuthError(w, 401, "wrong_password", "That password doesn't match the one chosen at sign-up.")
		return
	}
	if _, err := s.consumeToken(r.Context(), input.Token, "verify", hash); err != nil {
		s.tokenError(w, r, err)
		return
	}
	s.startSession(w, r, id, email, name, hash)
}

func (s *Service) resendVerification(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Email         string
		BotCheckToken string `json:"botCheckToken"`
	}
	if !readJSON(w, r, &input) {
		return
	}
	email := validEmail(input.Email)
	if email == "" {
		writeAuthError(w, 400, "invalid_input", "Enter a valid email.")
		return
	}
	if s.limited("mail:"+s.clientIP(r), mailIPMax) {
		w.WriteHeader(http.StatusAccepted)
		return
	}
	// Checked before the per-email limiter so a failed check never spends the address's budget.
	if !s.botCheckPassed(w, r, input.BotCheckToken) {
		return
	}
	if !s.limited("verify:"+email, mailEmailMax) {
		var id int64
		if err := s.db.QueryRow(r.Context(), `SELECT id FROM users WHERE lower(email) = $1 AND email_verified_at IS NULL`, email).Scan(&id); err == nil {
			if raw, err := s.issueToken(r.Context(), id, "verify", ""); err == nil {
				if err := s.sendLink(email, "verify", raw); err != nil {
					s.logger.ErrorContext(r.Context(), "send verification", "error", redactEmails(err.Error()))
				}
			}
		}
	}
	w.WriteHeader(http.StatusAccepted)
}

func (s *Service) signIn(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Email, Password string
		BotCheckToken   string `json:"botCheckToken"`
		Code            string `json:"code"`
	}
	if !readJSON(w, r, &input) {
		return
	}
	email := validEmail(input.Email)
	if email == "" || input.Password == "" {
		writeAuthError(w, 401, "invalid_credentials", "Invalid email or password.")
		return
	}
	ip := s.clientIP(r)
	refused, emailCapped := s.signInLimits(email, ip)
	if refused || (emailCapped && s.botCheck == nil) {
		writeAuthError(w, 429, "rate_limited", "Try again later.")
		return
	}
	// Past the per-email cap, ask for the bot check instead of refusing, so failures from strangers' addresses cannot lock the owner out.
	if emailCapped {
		if input.BotCheckToken == "" {
			writeAuthError(w, 429, "bot_check_required", "Too many sign-in attempts for this email. Complete the bot check, then sign in again.")
			return
		}
		if !s.botCheckPassed(w, r, input.BotCheckToken) {
			return
		}
	}
	var id int64
	var name, hash string
	var verified *time.Time
	var totpSecret []byte
	var totpLastStep *int64
	err := s.db.QueryRow(r.Context(), `SELECT id, display_name, password_hash, email_verified_at, totp_secret, totp_last_step FROM users WHERE lower(email) = $1 AND password_hash IS NOT NULL`, email).Scan(&id, &name, &hash, &verified, &totpSecret, &totpLastStep)
	if errors.Is(err, pgx.ErrNoRows) {
		dummyPasswordCheck(input.Password)
		writeAuthError(w, 401, "invalid_credentials", "Invalid email or password.")
		return
	}
	if err != nil {
		s.internalError(w, r, "find account", err)
		return
	}
	if !verifyPassword(input.Password, hash) {
		writeAuthError(w, 401, "invalid_credentials", "Invalid email or password.")
		return
	}
	if verified == nil {
		writeAuthError(w, 403, "email_unverified", "Verify your email before signing in.")
		return
	}
	// With two-factor sign-in on, the password alone answers two_factor_required and creates no session.
	if totpSecret != nil && !s.secondFactorPassed(w, r, id, totpSecret, totpLastStep, input.Code, 401) {
		return
	}
	s.clearLimit("login:" + email + "|" + ip)
	s.startSession(w, r, id, email, name, hash)
}

// startSession stores a new session, sets its cookie and answers 200 with the account.
// The insert happens only while the account still has the email and password hash the caller checked,
// so a password reset, password change or email change that commits during the check cannot be outlived by this session.
// FOR SHARE waits for an uncommitted credential change on the row and then rechecks it; a plain SELECT would read the
// old hash, insert, and miss that change's DELETE FROM sessions.
func (s *Service) startSession(w http.ResponseWriter, r *http.Request, id int64, email, name, checkedHash string) {
	raw, digest, err := randomToken()
	if err != nil {
		s.internalError(w, r, "new session", err)
		return
	}
	now := s.now()
	expires := now.Add(30 * 24 * time.Hour)
	tag, err := s.db.Exec(r.Context(), `INSERT INTO sessions (token_hash, user_id, expires_at, created_at, last_seen_at, device_label) SELECT $1, id, $3, $6, $6, $7 FROM users WHERE id = $2 AND password_hash = $4 AND lower(email) = lower($5) FOR SHARE`, digest[:], id, expires, checkedHash, email, now, deviceLabel(r.UserAgent()))
	if err != nil {
		s.internalError(w, r, "store session", err)
		return
	}
	if tag.RowsAffected() == 0 {
		writeAuthError(w, 401, "invalid_credentials", "Invalid email or password.")
		return
	}
	s.setCookie(w, raw, expires)
	writeAccount(w, 200, Account{ID: strconv.FormatInt(id, 10), Email: email, Name: name})
}

func (s *Service) forgotPassword(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Email         string
		BotCheckToken string `json:"botCheckToken"`
	}
	if !readJSON(w, r, &input) {
		return
	}
	email := validEmail(input.Email)
	if email == "" {
		writeAuthError(w, 400, "invalid_input", "Enter a valid email.")
		return
	}
	if s.limited("mail:"+s.clientIP(r), mailIPMax) {
		w.WriteHeader(http.StatusAccepted)
		return
	}
	// Checked before the per-email limiter so a failed check never spends the address's budget.
	if !s.botCheckPassed(w, r, input.BotCheckToken) {
		return
	}
	if !s.limited("reset:"+email, mailEmailMax) {
		var id int64
		if err := s.db.QueryRow(r.Context(), `SELECT id FROM users WHERE lower(email) = $1 AND email_verified_at IS NOT NULL`, email).Scan(&id); err == nil {
			if raw, err := s.issueToken(r.Context(), id, "reset", ""); err == nil {
				if err := s.sendLink(email, "reset", raw); err != nil {
					s.logger.ErrorContext(r.Context(), "send reset", "error", redactEmails(err.Error()))
				}
			}
		}
	}
	w.WriteHeader(http.StatusAccepted)
}

func (s *Service) resetPassword(w http.ResponseWriter, r *http.Request) {
	var input struct{ Token, Password string }
	if !readJSON(w, r, &input) {
		return
	}
	if !validPassword(input.Password) {
		writeAuthError(w, 400, "invalid_input", "Password must be at least 12 characters.")
		return
	}
	if s.limited("token:"+s.clientIP(r), tokenIPMax) {
		writeAuthError(w, 429, "rate_limited", "Try again later.")
		return
	}
	hash, err := hashPassword(input.Password)
	if err != nil {
		s.internalError(w, r, "hash password", err)
		return
	}
	email, err := s.consumeToken(r.Context(), input.Token, "reset", hash)
	if err != nil {
		s.tokenError(w, r, err)
		return
	}
	// The reset proves ownership, so the sign-in lockout for this address from this IP is lifted.
	s.clearLimit("login:" + email + "|" + s.clientIP(r))
	w.WriteHeader(http.StatusNoContent)
}

func (s *Service) signOut(w http.ResponseWriter, r *http.Request) {
	_, _, digest, err := s.session(r)
	if err == nil {
		_, _ = s.db.Exec(r.Context(), `DELETE FROM sessions WHERE token_hash = $1`, digest[:])
	}
	s.clearCookie(w)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Service) me(w http.ResponseWriter, r *http.Request) {
	account, _, _, err := s.session(r)
	if err != nil {
		writeAuthError(w, 401, "UNAUTHENTICATED", "Sign in required.")
		return
	}
	writeAccount(w, 200, account)
}

var errInvalidToken = errors.New("invalid or expired token")

// revokeAccountTokens drops pending reset and email-change tokens after a credential change, so one issued earlier cannot be used.
const revokeAccountTokens = `DELETE FROM account_tokens WHERE user_id = $1 AND purpose <> 'verify'`

// consumeToken applies a one-time account link. For "reset" it returns the account's lower-cased email.
func (s *Service) consumeToken(ctx context.Context, raw, purpose, passwordHash string) (string, error) {
	digest, ok := tokenDigest(raw)
	if !ok {
		return "", errInvalidToken
	}
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx)
	var id int64
	var pending *string
	var email string
	err = tx.QueryRow(ctx, `DELETE FROM account_tokens WHERE token_hash = $1 AND purpose = $2 AND expires_at > $3 RETURNING user_id, pending_email`, digest, purpose, s.now()).Scan(&id, &pending)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", errInvalidToken
	}
	if err != nil {
		return "", err
	}
	switch purpose {
	case "verify":
		// The hash the caller checked must still be current; a re-registration in between rolls this back.
		var tag pgconn.CommandTag
		tag, err = tx.Exec(ctx, `UPDATE users SET email_verified_at = $2 WHERE id = $1 AND password_hash = $3`, id, s.now(), passwordHash)
		if err == nil && tag.RowsAffected() == 0 {
			return "", errInvalidToken
		}
	case "reset":
		err = tx.QueryRow(ctx, `UPDATE users SET password_hash = $2 WHERE id = $1 RETURNING lower(email)`, id, passwordHash).Scan(&email)
	case "email":
		if pending == nil {
			return "", errInvalidToken
		}
		_, err = tx.Exec(ctx, `UPDATE users SET email = $2, email_verified_at = $3 WHERE id = $1`, id, *pending, s.now())
	}
	if err != nil {
		return "", err
	}
	if purpose != "verify" {
		if _, err = tx.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1`, id); err != nil {
			return "", err
		}
		if _, err = tx.Exec(ctx, `DELETE FROM push_subscriptions WHERE user_id = $1`, id); err != nil {
			return "", err
		}
		if _, err = tx.Exec(ctx, revokeAccountTokens, id); err != nil {
			return "", err
		}
	}
	if err = tx.Commit(ctx); err != nil {
		return "", err
	}
	return email, nil
}

func (s *Service) tokenError(w http.ResponseWriter, r *http.Request, err error) {
	if errors.Is(err, errInvalidToken) {
		writeAuthError(w, 400, "invalid_token", "This link is invalid or expired.")
		return
	}
	if duplicate(err) {
		writeAuthError(w, 409, "email_in_use", "This email already has an account.")
		return
	}
	s.internalError(w, r, "consume account token", err)
}

func (s *Service) mailUnavailable(w http.ResponseWriter, r *http.Request, step string, err error) {
	s.logger.ErrorContext(r.Context(), step, "error", redactEmails(err.Error()))
	writeAuthError(w, 503, "mail_unavailable", "We couldn't send the email right now. Try again in a while.")
}

func (s *Service) internalError(w http.ResponseWriter, r *http.Request, step string, err error) {
	s.logger.ErrorContext(r.Context(), step, "error", redactEmails(err.Error()))
	writeAuthError(w, 500, "storage_error", "Unable to complete the request.")
}
