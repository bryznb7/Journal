package auth

import (
	"context"
	"errors"
	"net/http"
	"strconv"

	"github.com/jackc/pgx/v5"
)

func (s *Service) changeName(w http.ResponseWriter, r *http.Request) {
	var input struct{ Name string }
	if !readJSON(w, r, &input) {
		return
	}
	name := validName(input.Name)
	if name == "" {
		writeAuthError(w, 400, "invalid_input", "Enter a name of 1–80 characters.")
		return
	}
	id, _ := UserID(r.Context())
	account := Account{ID: strconv.FormatInt(id, 10), Name: name}
	if err := s.db.QueryRow(r.Context(), `UPDATE users SET display_name = $2 WHERE id = $1 RETURNING email, encryption_state`, id, name).Scan(&account.Email, &account.Encryption); err != nil {
		s.internalError(w, r, "change name", err)
		return
	}
	writeAuthJSON(w, 200, account)
}

func (s *Service) checkCurrentPassword(ctx context.Context, id int64, password string) (bool, error) {
	var hash string
	if err := s.db.QueryRow(ctx, `SELECT password_hash FROM users WHERE id = $1`, id).Scan(&hash); err != nil {
		return false, err
	}
	return s.verifyQueued(ctx, userHashKey(id), password, hash)
}

func (s *Service) changePassword(w http.ResponseWriter, r *http.Request) {
	var input struct {
		CurrentPassword, NewPassword string
		Keys                         *keyInput
	}
	if !readJSON(w, r, &input) {
		return
	}
	if !validSecret(input.NewPassword) || !validKeys(input.Keys) {
		writeAuthError(w, 400, "invalid_input", "New password must be at least 12 characters.")
		return
	}
	id, _ := UserID(r.Context())
	if !s.manageAllowed(w, r, id, &input.CurrentPassword, currentPasswordWrong) {
		return
	}
	hash, err := s.hashQueued(r.Context(), userHashKey(id), input.NewPassword)
	if err != nil {
		s.internalError(w, r, "hash new password", err)
		return
	}
	tx, err := s.db.Begin(r.Context())
	if err != nil {
		s.internalError(w, r, "change password", err)
		return
	}
	defer tx.Rollback(r.Context())
	var email string
	err = tx.QueryRow(r.Context(), `UPDATE users SET password_hash = $2, key_password = CASE WHEN encryption_state = 'none' THEN NULL ELSE $3 END WHERE id = $1 AND (encryption_state = 'none' OR $3 <> '') RETURNING lower(email)`, id, hash, wrappedPassword(input.Keys)).Scan(&email)
	if errors.Is(err, pgx.ErrNoRows) {
		keysRequired(w)
		return
	}
	if err != nil {
		s.internalError(w, r, "change password", err)
		return
	}
	if err = removePasskeys(r.Context(), tx, id); err != nil {
		s.internalError(w, r, "remove passkeys", err)
		return
	}
	if _, err = tx.Exec(r.Context(), `DELETE FROM sessions WHERE user_id = $1`, id); err != nil {
		s.internalError(w, r, "revoke sessions", err)
		return
	}
	if _, err = tx.Exec(r.Context(), `DELETE FROM push_subscriptions WHERE user_id = $1`, id); err != nil {
		s.internalError(w, r, "revoke push subscriptions", err)
		return
	}
	if _, err = tx.Exec(r.Context(), revokeAccountTokens, id); err != nil {
		s.internalError(w, r, "revoke account tokens", err)
		return
	}
	if err = tx.Commit(r.Context()); err != nil {
		s.internalError(w, r, "commit password change", err)
		return
	}
	s.clearLimit("manage:" + strconv.FormatInt(id, 10))
	s.clearLimit("login:" + email + "|" + s.clientIP(r))
	s.clearCookie(w)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Service) changeEmail(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Email, CurrentPassword, NewPassword string
		Keys                                *keyInput
	}
	if !readJSON(w, r, &input) {
		return
	}
	email := validEmail(input.Email)
	if email == "" || !validSecret(input.NewPassword) || !validKeys(input.Keys) {
		writeAuthError(w, 400, "invalid_input", "Enter a valid email.")
		return
	}
	if Encryption(r.Context()) != "none" && input.Keys == nil {
		keysRequired(w)
		return
	}
	id, _ := UserID(r.Context())
	if !s.manageAllowed(w, r, id, &input.CurrentPassword, currentPasswordWrong) {
		return
	}
	var exists bool
	if err := s.db.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM users WHERE lower(email) = $1)`, email).Scan(&exists); err != nil {
		s.internalError(w, r, "check email", err)
		return
	}
	if exists {
		writeAuthError(w, 409, "email_in_use", "This email already has an account.")
		return
	}
	if s.limitedFor("email-change:"+strconv.FormatInt(id, 10), emailChangeMax, emailChangeWindow) || s.limitedFor("email-change-to:"+s.addressDigest(email), emailChangeMax, emailChangeWindow) {
		writeAuthError(w, 429, "rate_limited", "Try again later.")
		return
	}
	pendingHash, err := s.hashQueued(r.Context(), userHashKey(id), input.NewPassword)
	if err != nil {
		s.internalError(w, r, "hash new password", err)
		return
	}
	raw, err := s.issueToken(r.Context(), id, "email", email, pendingHash, wrappedPassword(input.Keys))
	if err != nil {
		s.internalError(w, r, "create email verification", err)
		return
	}
	if err = s.sendLink(email, "email", raw); err != nil {
		s.mailUnavailable(w, r, "send email verification", err)
		return
	}
	s.clearLimit("manage:" + strconv.FormatInt(id, 10))
	w.WriteHeader(http.StatusAccepted)
}

func (s *Service) deleteAccount(w http.ResponseWriter, r *http.Request) {
	var input struct{ Password string }
	if !readJSON(w, r, &input) {
		return
	}
	id, _ := UserID(r.Context())
	if !s.manageAllowed(w, r, id, &input.Password, "Password is incorrect.") {
		return
	}
	if _, err := s.db.Exec(r.Context(), `DELETE FROM users WHERE id = $1`, id); err != nil {
		s.internalError(w, r, "delete account", err)
		return
	}
	s.clearCookie(w)
	w.WriteHeader(http.StatusNoContent)
}
