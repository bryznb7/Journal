package auth

import (
	"context"
	"net/http"
	"strconv"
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
	var email string
	if err := s.db.QueryRow(r.Context(), `UPDATE users SET display_name = $2 WHERE id = $1 RETURNING email`, id, name).Scan(&email); err != nil {
		s.internalError(w, r, "change name", err)
		return
	}
	writeAccount(w, 200, Account{ID: strconv.FormatInt(id, 10), Email: email, Name: name})
}

func (s *Service) checkCurrentPassword(ctx context.Context, id int64, password string) (bool, error) {
	var hash string
	if err := s.db.QueryRow(ctx, `SELECT password_hash FROM users WHERE id = $1`, id).Scan(&hash); err != nil {
		return false, err
	}
	return verifyPassword(password, hash), nil
}

func (s *Service) changePassword(w http.ResponseWriter, r *http.Request) {
	var input struct{ CurrentPassword, NewPassword string }
	if !readJSON(w, r, &input) {
		return
	}
	if !validPassword(input.NewPassword) {
		writeAuthError(w, 400, "invalid_input", "New password must be at least 12 characters.")
		return
	}
	id, _ := UserID(r.Context())
	if s.limited("manage:"+strconv.FormatInt(id, 10), manageMax) {
		writeAuthError(w, 429, "rate_limited", "Try again later.")
		return
	}
	ok, err := s.checkCurrentPassword(r.Context(), id, input.CurrentPassword)
	if err != nil {
		s.internalError(w, r, "check password", err)
		return
	}
	if !ok {
		writeAuthError(w, 401, "invalid_credentials", "Current password is incorrect.")
		return
	}
	hash, err := hashPassword(input.NewPassword)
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
	if err = tx.QueryRow(r.Context(), `UPDATE users SET password_hash = $2 WHERE id = $1 RETURNING lower(email)`, id, hash).Scan(&email); err != nil {
		s.internalError(w, r, "change password", err)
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
	// Knowing the current password proves ownership, so the sign-in lockout for this address from this IP is lifted.
	s.clearLimit("login:" + email + "|" + s.clientIP(r))
	s.clearCookie(w)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Service) changeEmail(w http.ResponseWriter, r *http.Request) {
	var input struct{ Email, CurrentPassword string }
	if !readJSON(w, r, &input) {
		return
	}
	email := validEmail(input.Email)
	if email == "" {
		writeAuthError(w, 400, "invalid_input", "Enter a valid email.")
		return
	}
	id, _ := UserID(r.Context())
	if s.limited("manage:"+strconv.FormatInt(id, 10), manageMax) {
		writeAuthError(w, 429, "rate_limited", "Try again later.")
		return
	}
	ok, err := s.checkCurrentPassword(r.Context(), id, input.CurrentPassword)
	if err != nil {
		s.internalError(w, r, "check password", err)
		return
	}
	if !ok {
		writeAuthError(w, 401, "invalid_credentials", "Current password is incorrect.")
		return
	}
	var exists bool
	if err = s.db.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM users WHERE lower(email) = $1)`, email).Scan(&exists); err != nil {
		s.internalError(w, r, "check email", err)
		return
	}
	if exists {
		writeAuthError(w, 409, "email_in_use", "This email already has an account.")
		return
	}
	// The manage limiter is cleared on success, so the mail itself needs its own per-account and per-address budget.
	if s.limitedFor("email-change:"+strconv.FormatInt(id, 10), emailChangeMax, emailChangeWindow) || s.limitedFor("email-change-to:"+email, emailChangeMax, emailChangeWindow) {
		writeAuthError(w, 429, "rate_limited", "Try again later.")
		return
	}
	raw, err := s.issueToken(r.Context(), id, "email", email)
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
	if s.limited("manage:"+strconv.FormatInt(id, 10), manageMax) {
		writeAuthError(w, 429, "rate_limited", "Try again later.")
		return
	}
	ok, err := s.checkCurrentPassword(r.Context(), id, input.Password)
	if err != nil {
		s.internalError(w, r, "check password", err)
		return
	}
	if !ok {
		writeAuthError(w, 401, "invalid_credentials", "Password is incorrect.")
		return
	}
	if _, err = s.db.Exec(r.Context(), `DELETE FROM users WHERE id = $1`, id); err != nil {
		s.internalError(w, r, "delete account", err)
		return
	}
	s.clearCookie(w)
	w.WriteHeader(http.StatusNoContent)
}
