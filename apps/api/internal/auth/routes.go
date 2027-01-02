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
	mux.HandleFunc("POST /api/auth/reset-password/key", s.public(s.resetKey))
	mux.Handle("POST /api/auth/sign-out", s.Middleware(http.HandlerFunc(s.signOut)))
	mux.Handle("GET /api/auth/me", s.Middleware(http.HandlerFunc(s.me)))
	mux.Handle("PUT /api/account/name", s.Middleware(http.HandlerFunc(s.changeName)))
	mux.Handle("PUT /api/account/password", s.Middleware(http.HandlerFunc(s.changePassword)))
	mux.Handle("PUT /api/account/email", s.Middleware(http.HandlerFunc(s.changeEmail)))
	mux.Handle("PUT /api/encryption/recovery", s.Middleware(http.HandlerFunc(s.changeRecoveryKey)))
	mux.Handle("DELETE /api/account", s.Middleware(http.HandlerFunc(s.deleteAccount)))
	mux.Handle("GET /api/account/sessions", s.Middleware(http.HandlerFunc(s.listSessions)))
	mux.Handle("DELETE /api/account/sessions/{id}", s.Middleware(http.HandlerFunc(s.revokeSession)))
	mux.Handle("POST /api/account/sessions/revoke-others", s.Middleware(http.HandlerFunc(s.revokeOtherSessions)))
	mux.Handle("GET /api/account/two-factor", s.Middleware(http.HandlerFunc(s.twoFactorStatus)))
	mux.Handle("POST /api/account/two-factor/setup", s.Middleware(http.HandlerFunc(s.twoFactorSetup)))
	mux.Handle("POST /api/account/two-factor/enable", s.Middleware(http.HandlerFunc(s.twoFactorEnable)))
	mux.Handle("POST /api/account/two-factor/disable", s.Middleware(http.HandlerFunc(s.twoFactorDisable)))
	mux.Handle("POST /api/account/two-factor/recovery-codes", s.Middleware(http.HandlerFunc(s.twoFactorRecoveryCodes)))
	mux.HandleFunc("POST /api/auth/passkey/begin", s.public(s.passkeySignInBegin))
	mux.HandleFunc("POST /api/auth/passkey/finish", s.public(s.passkeySignInFinish))
	mux.Handle("GET /api/account/passkeys", s.Middleware(http.HandlerFunc(s.listPasskeys)))
	mux.Handle("POST /api/account/passkeys/begin", s.Middleware(http.HandlerFunc(s.passkeyRegisterBegin)))
	mux.Handle("POST /api/account/passkeys/finish", s.Middleware(http.HandlerFunc(s.passkeyRegisterFinish)))
	mux.Handle("PUT /api/account/passkeys/{id}", s.Middleware(http.HandlerFunc(s.renamePasskey)))
	mux.Handle("DELETE /api/account/passkeys/{id}", s.Middleware(http.HandlerFunc(s.removePasskey)))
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
	return readJSONLimit(w, r, value, authBodyMax)
}

func readJSONLimit(w http.ResponseWriter, r *http.Request, value any, limit int64) bool {
	if r.Header.Get("Content-Type") != "application/json" {
		writeAuthError(w, 400, "invalid_content_type", "Use application/json.")
		return false
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit))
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
	if ClientGone(r, err) {
		writeClientGone(w)
		return false
	}
	s.logger.ErrorContext(r.Context(), "bot check", "error", err)
	writeAuthError(w, 503, "bot_check_unavailable", "The bot check isn't responding. Try again in a minute.")
	return false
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

func tokenLifetime(purpose string) time.Duration {
	if purpose == "reset" {
		return time.Hour
	}
	return 24 * time.Hour
}

func (s *Service) sendLink(to, purpose, raw string) error {
	path, subject, body := "/verify-email", "Verify your Nowment email", "Open this link to verify your Nowment email:\n"
	if purpose == "reset" {
		path, subject, body = "/reset-password", "Reset your Nowment password", "Open this link to reset your Nowment password:\n"
	}
	if purpose == "email" {
		subject, body = "Confirm your new Nowment email", "Open this link to confirm your new Nowment email:\n"
	}
	link := s.origin + path + "#token=" + url.QueryEscape(raw)
	if purpose == "email" {
		link += "&purpose=email"
	}
	if purpose == "verify" {
		link += "&email=" + url.QueryEscape(to)
	}
	life := "1 hour"
	if h := int(tokenLifetime(purpose).Hours()); h != 1 {
		life = fmt.Sprintf("%d hours", h)
	}
	return s.mail.Send(to, subject, body+link+"\n\nThis link expires in "+life+". If you did not request it, you can ignore this message.")
}

func (s *Service) issueToken(ctx context.Context, userID int64, purpose, pendingEmail, pendingHash, pendingKey string) (string, error) {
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
	if _, err = tx.Exec(ctx, `INSERT INTO account_tokens (token_hash, user_id, purpose, pending_email, expires_at, pending_password_hash, pending_key_password) VALUES ($1,$2,$3,NULLIF($4,''),$5,NULLIF($6,''),NULLIF($7,''))`, hash[:], userID, purpose, pendingEmail, expiry, pendingHash, pendingKey); err != nil {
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
	if email == "" || name == "" || !validSecret(input.Password) {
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
			writeAuthError(w, 403, "signup_closed", "Nowment is invite-only right now. Ask the person who runs it to add your email, then try again.")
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
	hash, err := s.hashQueued(r.Context(), s.addressHashKey(r), input.Password)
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
	err = tx.QueryRow(r.Context(), `UPDATE users SET display_name = $2, password_hash = $3, created_at = $4, auth_version = 1 WHERE lower(email) = $1 AND email_verified_at IS NULL AND password_hash IS NOT NULL RETURNING id`, email, name, hash, s.now().UTC()).Scan(&id)
	switch {
	case err == nil:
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
	raw, err := s.issueToken(r.Context(), id, "verify", "", "", "")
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
	var input struct {
		Token, Purpose, Password string
		AuthSecret               string `json:"authSecret"`
	}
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
		if _, err := s.consumeToken(r.Context(), input.Token, "email", tokenUse{}); err != nil {
			s.tokenError(w, r, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	digest, ok := tokenDigest(input.Token)
	if !ok {
		s.tokenError(w, r, errInvalidToken)
		return
	}
	account, err := s.findLogin(r.Context(), `JOIN account_tokens t ON t.user_id = u.id WHERE t.token_hash = $1 AND t.purpose = 'verify' AND t.expires_at > $2`, digest, s.now())
	if errors.Is(err, pgx.ErrNoRows) {
		s.tokenError(w, r, errInvalidToken)
		return
	}
	if err != nil {
		s.internalError(w, r, "find verification", err)
		return
	}
	upgrade, ok := s.checkLogin(w, r, account, input.Password, input.AuthSecret)
	if !ok {
		if upgrade == "" {
			writeAuthError(w, 401, "wrong_password", "That password doesn't match the one chosen at sign-up.")
		}
		return
	}
	if _, err := s.consumeToken(r.Context(), input.Token, "verify", tokenUse{hash: account.hash}); err != nil {
		s.tokenError(w, r, err)
		return
	}
	s.startSession(w, r, account, upgrade)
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
	if !s.botCheckPassed(w, r, input.BotCheckToken) {
		return
	}
	if !s.limited("verify:"+email, mailEmailMax) {
		s.mailLinkLater(r, `SELECT id FROM users WHERE lower(email) = $1 AND email_verified_at IS NULL`, email, "verify", "send verification")
	}
	w.WriteHeader(http.StatusAccepted)
}

func (s *Service) mailLinkLater(r *http.Request, find, email, purpose, step string) {
	ctx := context.WithoutCancel(r.Context())
	s.background.Go(func() {
		var id int64
		if err := s.db.QueryRow(ctx, find, email).Scan(&id); err != nil {
			return
		}
		raw, err := s.issueToken(ctx, id, purpose, "", "", "")
		if err != nil {
			return
		}
		if err := s.sendLink(email, purpose, raw); err != nil {
			s.logger.ErrorContext(ctx, step, "error", redactEmails(err.Error()))
		}
	})
}

func (s *Service) signIn(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Email, Password string
		AuthSecret      string `json:"authSecret"`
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
	if emailCapped {
		if input.BotCheckToken == "" {
			writeAuthError(w, 429, "bot_check_required", "Too many sign-in attempts for this email. Complete the bot check, then sign in again.")
			return
		}
		if !s.botCheckPassed(w, r, input.BotCheckToken) {
			return
		}
	}
	account, err := s.findLogin(r.Context(), `WHERE lower(u.email) = $1 AND u.password_hash IS NOT NULL`, email)
	if errors.Is(err, pgx.ErrNoRows) {
		if err := s.dummyQueued(r.Context(), s.addressHashKey(r), input.Password); err != nil {
			s.internalError(w, r, "check password", err)
			return
		}
		writeAuthError(w, 401, "invalid_credentials", "Invalid email or password.")
		return
	}
	if err != nil {
		s.internalError(w, r, "find account", err)
		return
	}
	upgrade, ok := s.checkLogin(w, r, account, input.Password, input.AuthSecret)
	if !ok {
		if upgrade == "" {
			writeAuthError(w, 401, "invalid_credentials", "Invalid email or password.")
		}
		return
	}
	if account.verified == nil {
		writeAuthError(w, 403, "email_unverified", "Verify your email before signing in.")
		return
	}
	if account.totp != nil && !s.secondFactorPassed(w, r, account.id, account.totp, account.totpLastStep, input.Code, 401) {
		return
	}
	s.clearLimit("login:" + email + "|" + ip)
	s.startSession(w, r, account, upgrade)
}

type login struct {
	id           int64
	email, name  string
	hash         string
	verified     *time.Time
	totp         []byte
	totpLastStep *int64
	version      int16
	encryption   string
	keyPassword  *string
	keyRecovery  *string
}

func (s *Service) findLogin(ctx context.Context, where string, args ...any) (login, error) {
	var account login
	err := s.db.QueryRow(ctx, `SELECT u.id, u.email, u.display_name, u.password_hash, u.email_verified_at, u.totp_secret, u.totp_last_step, u.auth_version, u.encryption_state, u.key_password, u.key_recovery FROM users AS u `+where, args...).Scan(
		&account.id, &account.email, &account.name, &account.hash, &account.verified, &account.totp, &account.totpLastStep, &account.version, &account.encryption, &account.keyPassword, &account.keyRecovery)
	return account, err
}

const upgradeRefused = "refused"

func (s *Service) checkLogin(w http.ResponseWriter, r *http.Request, account login, password, authSecret string) (string, bool) {
	if account.version == 1 {
		if authSecret != "" || !validSecret(password) {
			if err := s.dummyQueued(r.Context(), s.addressHashKey(r), password); err != nil {
				s.internalError(w, r, "check password", err)
				return upgradeRefused, false
			}
			return "", false
		}
		ok, err := s.verifyQueued(r.Context(), s.addressHashKey(r), password, account.hash)
		if err != nil {
			s.internalError(w, r, "check password", err)
			return upgradeRefused, false
		}
		return "", ok
	}
	if authSecret == "" {
		passwordUpgrade(w)
		return upgradeRefused, false
	}
	if !validSecret(authSecret) {
		writeAuthError(w, 400, "invalid_input", "Enter a valid password.")
		return upgradeRefused, false
	}
	ok, err := s.verifyQueued(r.Context(), s.addressHashKey(r), password, account.hash)
	if err != nil {
		s.internalError(w, r, "check password", err)
		return upgradeRefused, false
	}
	if !ok {
		return "", false
	}
	hash, err := s.hashQueued(r.Context(), s.addressHashKey(r), authSecret)
	if err != nil {
		s.internalError(w, r, "hash password", err)
		return upgradeRefused, false
	}
	return hash, true
}

type sessionRow struct {
	digest  []byte
	expires time.Time
	now     time.Time
	label   string
}

func (s *Service) openSession(w http.ResponseWriter, r *http.Request, reply signedIn, store func(context.Context, sessionRow) (bool, error), refuse func(http.ResponseWriter)) {
	raw, digest, err := randomToken()
	if err != nil {
		s.internalError(w, r, "new session", err)
		return
	}
	now := s.now()
	row := sessionRow{digest: digest[:], expires: now.Add(sessionLifetime), now: now, label: deviceLabel(r.UserAgent())}
	stored, err := store(r.Context(), row)
	if err != nil {
		s.internalError(w, r, "store session", err)
		return
	}
	if !stored {
		refuse(w)
		return
	}
	s.setCookie(w, raw, row.expires)
	writeAuthJSON(w, 200, reply)
}

func (s *Service) startSession(w http.ResponseWriter, r *http.Request, account login, upgrade string) {
	reply := signedIn{Account: Account{ID: strconv.FormatInt(account.id, 10), Email: account.email, Name: account.name, Encryption: account.encryption}, Keys: wrapped(account.keyPassword, account.keyRecovery)}
	s.openSession(w, r, reply, func(ctx context.Context, row sessionRow) (bool, error) {
		tx, err := s.db.Begin(ctx)
		if err != nil {
			return false, err
		}
		defer tx.Rollback(ctx)
		hash := account.hash
		if upgrade != "" {
			tag, err := tx.Exec(ctx, `UPDATE users SET password_hash = $3, auth_version = 1 WHERE id = $1 AND password_hash = $2 AND auth_version = 0`, account.id, account.hash, upgrade)
			if err != nil || tag.RowsAffected() != 1 {
				return false, err
			}
			hash = upgrade
		}
		tag, err := tx.Exec(ctx, `INSERT INTO sessions (token_hash, user_id, expires_at, created_at, last_seen_at, device_label) SELECT $1, id, $3, $6, $6, $7 FROM users WHERE id = $2 AND password_hash = $4 AND lower(email) = lower($5) AND totp_secret IS NOT DISTINCT FROM $8 AND auth_version = 1 AND encryption_state = $9 FOR SHARE`, row.digest, account.id, row.expires, hash, account.email, row.now, row.label, account.totp, account.encryption)
		if err != nil || tag.RowsAffected() != 1 {
			return false, err
		}
		return true, tx.Commit(ctx)
	}, func(w http.ResponseWriter) {
		writeAuthError(w, 401, "invalid_credentials", "Invalid email or password.")
	})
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
	if !s.botCheckPassed(w, r, input.BotCheckToken) {
		return
	}
	if !s.limited("reset:"+email, mailEmailMax) {
		s.mailLinkLater(r, `SELECT id FROM users WHERE lower(email) = $1 AND email_verified_at IS NOT NULL`, email, "reset", "send reset")
	}
	w.WriteHeader(http.StatusAccepted)
}

func (s *Service) resetPassword(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Token, Password string
		Keys            *keyInput
		Erase           bool
	}
	if !readJSON(w, r, &input) {
		return
	}
	if !validSecret(input.Password) || !validKeys(input.Keys) || (input.Keys != nil && input.Erase) {
		writeAuthError(w, 400, "invalid_input", "Password must be at least 12 characters.")
		return
	}
	if s.limited("token:"+s.clientIP(r), tokenIPMax) {
		writeAuthError(w, 429, "rate_limited", "Try again later.")
		return
	}
	hash, err := s.hashQueued(r.Context(), s.addressHashKey(r), input.Password)
	if err != nil {
		s.internalError(w, r, "hash password", err)
		return
	}
	email, err := s.consumeToken(r.Context(), input.Token, "reset", tokenUse{hash: hash, keyPassword: wrappedPassword(input.Keys), erase: input.Erase})
	if errors.Is(err, errResetChoice) {
		writeAuthError(w, 409, "reset_choice", "Use your recovery key to keep your journal, or confirm that it will be erased.")
		return
	}
	if err != nil {
		s.tokenError(w, r, err)
		return
	}
	s.clearLimit("login:" + email + "|" + s.clientIP(r))
	w.WriteHeader(http.StatusNoContent)
}

func (s *Service) signOut(w http.ResponseWriter, r *http.Request) {
	if digest, ok := cookieDigest(r); ok {
		if _, err := s.db.Exec(r.Context(), `DELETE FROM sessions WHERE token_hash = $1`, digest[:]); err != nil {
			s.internalError(w, r, "sign out", err)
			return
		}
	}
	s.clearCookie(w)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Service) me(w http.ResponseWriter, r *http.Request) {
	writeAuthJSON(w, 200, currentSession(r.Context()).account)
}

var errInvalidToken = errors.New("invalid or expired token")

const revokeAccountTokens = `DELETE FROM account_tokens WHERE user_id = $1 AND purpose <> 'verify'`

type tokenUse struct {
	hash        string
	keyPassword string
	erase       bool
}

func (s *Service) consumeToken(ctx context.Context, raw, purpose string, use tokenUse) (string, error) {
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
	var pending, pendingHash, pendingKey *string
	var email, state string
	err = tx.QueryRow(ctx, `DELETE FROM account_tokens WHERE token_hash = $1 AND purpose = $2 AND expires_at > $3 RETURNING user_id, pending_email, pending_password_hash, pending_key_password`, digest, purpose, s.now()).Scan(&id, &pending, &pendingHash, &pendingKey)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", errInvalidToken
	}
	if err != nil {
		return "", err
	}
	if err = tx.QueryRow(ctx, `SELECT encryption_state FROM users WHERE id = $1 FOR UPDATE`, id).Scan(&state); err != nil {
		return "", err
	}
	switch purpose {
	case "verify":
		var tag pgconn.CommandTag
		tag, err = tx.Exec(ctx, `UPDATE users SET email_verified_at = $2 WHERE id = $1 AND password_hash = $3`, id, s.now(), use.hash)
		if err == nil && tag.RowsAffected() == 0 {
			return "", errInvalidToken
		}
	case "reset":
		if (state == "none") != (use.keyPassword == "" && !use.erase) {
			return "", errResetChoice
		}
		if use.erase {
			if err = eraseJournal(ctx, tx, id); err != nil {
				return "", err
			}
			err = tx.QueryRow(ctx, `UPDATE users SET password_hash = $2, auth_version = 1, encryption_state = 'none', key_version = NULL, key_password = NULL, key_recovery = NULL WHERE id = $1 RETURNING lower(email)`, id, use.hash).Scan(&email)
		} else {
			err = tx.QueryRow(ctx, `UPDATE users SET password_hash = $2, auth_version = 1, key_password = COALESCE(NULLIF($3, ''), key_password) WHERE id = $1 RETURNING lower(email)`, id, use.hash, use.keyPassword).Scan(&email)
		}
		if err == nil {
			err = removePasskeys(ctx, tx, id)
		}
	case "email":
		if pending == nil || pendingHash == nil || (state != "none" && pendingKey == nil) {
			return "", errInvalidToken
		}
		_, err = tx.Exec(ctx, `UPDATE users SET email = $2, email_verified_at = $3, password_hash = $4, auth_version = 1, key_password = CASE WHEN encryption_state = 'none' THEN NULL ELSE $5 END WHERE id = $1`, id, *pending, s.now(), *pendingHash, pendingKey)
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
	if ClientGone(r, err) {
		writeClientGone(w)
		return
	}
	if errors.Is(err, ErrBusy) {
		writeAuthError(w, 503, "busy", err.Error())
		return
	}
	s.logger.ErrorContext(r.Context(), step, "error", redactEmails(err.Error()))
	writeAuthError(w, 500, "storage_error", "Unable to complete the request.")
}
