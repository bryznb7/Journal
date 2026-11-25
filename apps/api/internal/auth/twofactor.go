package auth

import (
	"context"
	"errors"
	"net/http"
	"strconv"

	"github.com/jackc/pgx/v5"
)

// spendSecondFactor accepts a TOTP code (moving totp_last_step) or an unused recovery code (marking it used).
// Each is one conditional update, so two requests racing with the same code cannot both succeed.
func (s *Service) spendSecondFactor(ctx context.Context, userID int64, secret []byte, lastStep *int64, code string) (bool, error) {
	code = normalizeCode(code)
	if isTOTPCode(code) {
		var last int64
		if lastStep != nil {
			last = *lastStep
		}
		step := totpMatch(secret, code, s.now(), last)
		if step == 0 {
			return false, nil
		}
		tag, err := s.db.Exec(ctx, `UPDATE users SET totp_last_step = $2 WHERE id = $1 AND totp_secret = $3 AND (totp_last_step IS NULL OR totp_last_step < $2)`, userID, step, secret)
		return err == nil && tag.RowsAffected() == 1, err
	}
	if len(code) != recoveryCodeLength {
		return false, nil
	}
	tag, err := s.db.Exec(ctx, `UPDATE recovery_codes SET used_at = $3 WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL`, userID, recoveryHash(code), s.now())
	return err == nil && tag.RowsAffected() == 1, err
}

// secondFactorPassed answers and returns false unless code is a good second factor for userID. invalidStatus is
// 401 at sign-in and 400 on account routes, where the web app treats 401 as a lost session.
func (s *Service) secondFactorPassed(w http.ResponseWriter, r *http.Request, userID int64, secret []byte, lastStep *int64, code string, invalidStatus int) bool {
	if normalizeCode(code) == "" {
		writeAuthError(w, 401, "two_factor_required", "Enter the 6-digit code from your authenticator app.")
		return false
	}
	key := "totp:" + strconv.FormatInt(userID, 10)
	if s.limited(key, totpAttemptsMax) {
		writeAuthError(w, 429, "rate_limited", "Try again later.")
		return false
	}
	ok, err := s.spendSecondFactor(r.Context(), userID, secret, lastStep, code)
	if err != nil {
		s.internalError(w, r, "check two-factor code", err)
		return false
	}
	if !ok {
		writeAuthError(w, invalidStatus, "invalid_code", "That code didn't work. Check your authenticator app and try again.")
		return false
	}
	s.clearLimit(key)
	return true
}

type twoFactorState struct {
	secret, pending []byte
	lastStep        *int64
	email           string
}

func (s *Service) loadTwoFactor(ctx context.Context, userID int64) (twoFactorState, error) {
	var state twoFactorState
	err := s.db.QueryRow(ctx, `SELECT totp_secret, totp_pending_secret, totp_last_step, email FROM users WHERE id = $1`, userID).Scan(&state.secret, &state.pending, &state.lastStep, &state.email)
	return state, err
}

// manageAllowed applies the per-user account-change limiter and, when password is not nil, checks the current password.
func (s *Service) manageAllowed(w http.ResponseWriter, r *http.Request, userID int64, password *string) bool {
	if s.limited("manage:"+strconv.FormatInt(userID, 10), manageMax) {
		writeAuthError(w, 429, "rate_limited", "Try again later.")
		return false
	}
	if password == nil {
		return true
	}
	ok, err := s.checkCurrentPassword(r.Context(), userID, *password)
	if err != nil {
		s.internalError(w, r, "check password", err)
		return false
	}
	if !ok {
		writeAuthError(w, 401, "invalid_credentials", "Current password is incorrect.")
		return false
	}
	return true
}

func (s *Service) twoFactorStatus(w http.ResponseWriter, r *http.Request) {
	id, _ := UserID(r.Context())
	var enabled bool
	var left int
	if err := s.db.QueryRow(r.Context(), `SELECT totp_enabled_at IS NOT NULL, (SELECT count(*) FROM recovery_codes WHERE user_id = $1 AND used_at IS NULL) FROM users WHERE id = $1`, id).Scan(&enabled, &left); err != nil {
		s.internalError(w, r, "read two-factor state", err)
		return
	}
	writeAuthJSON(w, 200, map[string]any{"enabled": enabled, "recoveryCodesLeft": left})
}

func (s *Service) twoFactorSetup(w http.ResponseWriter, r *http.Request) {
	var input struct{ Password string }
	if !readJSON(w, r, &input) {
		return
	}
	id, _ := UserID(r.Context())
	if !s.manageAllowed(w, r, id, &input.Password) {
		return
	}
	secret, err := newTOTPSecret()
	if err != nil {
		s.internalError(w, r, "new two-factor secret", err)
		return
	}
	var email string
	err = s.db.QueryRow(r.Context(), `UPDATE users SET totp_pending_secret = $2 WHERE id = $1 AND totp_secret IS NULL RETURNING email`, id, secret).Scan(&email)
	if errors.Is(err, pgx.ErrNoRows) {
		writeAuthError(w, 409, "two_factor_on", "Two-factor sign-in is already on.")
		return
	}
	if err != nil {
		s.internalError(w, r, "store two-factor setup", err)
		return
	}
	s.clearLimit("manage:" + strconv.FormatInt(id, 10))
	writeAuthJSON(w, 200, map[string]string{"secret": totpKey(secret), "uri": totpURI(secret, email)})
}

// storeRecoveryCodes replaces the user's recovery codes inside tx and returns the new display codes.
func storeRecoveryCodes(ctx context.Context, tx pgx.Tx, userID int64) ([]string, error) {
	codes, hashes, err := newRecoveryCodes()
	if err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, `DELETE FROM recovery_codes WHERE user_id = $1`, userID); err != nil {
		return nil, err
	}
	for _, hash := range hashes {
		if _, err = tx.Exec(ctx, `INSERT INTO recovery_codes (user_id, code_hash) VALUES ($1, $2)`, userID, hash); err != nil {
			return nil, err
		}
	}
	return codes, nil
}

func (s *Service) twoFactorEnable(w http.ResponseWriter, r *http.Request) {
	var input struct{ Code string }
	if !readJSON(w, r, &input) {
		return
	}
	_, id, digest, err := s.session(r)
	if err != nil {
		writeAuthError(w, 401, "UNAUTHENTICATED", "Sign in required.")
		return
	}
	if !s.manageAllowed(w, r, id, nil) {
		return
	}
	state, err := s.loadTwoFactor(r.Context(), id)
	if err != nil {
		s.internalError(w, r, "read two-factor state", err)
		return
	}
	if state.secret != nil {
		writeAuthError(w, 409, "two_factor_on", "Two-factor sign-in is already on.")
		return
	}
	if state.pending == nil {
		writeAuthError(w, 400, "setup_expired", "Start the setup again.")
		return
	}
	step := totpMatch(state.pending, normalizeCode(input.Code), s.now(), 0)
	if step == 0 {
		writeAuthError(w, 400, "invalid_code", "That code didn't work. Check your authenticator app and try again.")
		return
	}
	tx, err := s.db.Begin(r.Context())
	if err != nil {
		s.internalError(w, r, "turn on two-factor", err)
		return
	}
	defer tx.Rollback(r.Context())
	tag, err := tx.Exec(r.Context(), `UPDATE users SET totp_secret = totp_pending_secret, totp_pending_secret = NULL, totp_enabled_at = $3, totp_last_step = $4 WHERE id = $1 AND totp_pending_secret = $2 AND totp_secret IS NULL`, id, state.pending, s.now(), step)
	if err != nil {
		s.internalError(w, r, "turn on two-factor", err)
		return
	}
	if tag.RowsAffected() != 1 {
		writeAuthError(w, 409, "setup_expired", "Start the setup again.")
		return
	}
	codes, err := storeRecoveryCodes(r.Context(), tx, id)
	if err != nil {
		s.internalError(w, r, "store recovery codes", err)
		return
	}
	// Anyone already holding another session got in without the second factor, so they sign in again.
	if _, err = tx.Exec(r.Context(), `DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2`, id, digest[:]); err != nil {
		s.internalError(w, r, "revoke other sessions", err)
		return
	}
	if err = tx.Commit(r.Context()); err != nil {
		s.internalError(w, r, "turn on two-factor", err)
		return
	}
	s.clearLimit("manage:" + strconv.FormatInt(id, 10))
	writeAuthJSON(w, 200, map[string][]string{"recoveryCodes": codes})
}

func (s *Service) twoFactorDisable(w http.ResponseWriter, r *http.Request) {
	var input struct{ Password, Code string }
	if !readJSON(w, r, &input) {
		return
	}
	id, _ := UserID(r.Context())
	if !s.manageAllowed(w, r, id, &input.Password) {
		return
	}
	state, err := s.loadTwoFactor(r.Context(), id)
	if err != nil {
		s.internalError(w, r, "read two-factor state", err)
		return
	}
	if state.secret == nil {
		writeAuthError(w, 409, "two_factor_off", "Two-factor sign-in is already off.")
		return
	}
	if normalizeCode(input.Code) == "" {
		writeAuthError(w, 400, "invalid_code", "Enter a code from your authenticator app or a recovery code.")
		return
	}
	if !s.secondFactorPassed(w, r, id, state.secret, state.lastStep, input.Code, 400) {
		return
	}
	tx, err := s.db.Begin(r.Context())
	if err != nil {
		s.internalError(w, r, "turn off two-factor", err)
		return
	}
	defer tx.Rollback(r.Context())
	if _, err = tx.Exec(r.Context(), `UPDATE users SET totp_secret = NULL, totp_pending_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL WHERE id = $1`, id); err != nil {
		s.internalError(w, r, "turn off two-factor", err)
		return
	}
	if _, err = tx.Exec(r.Context(), `DELETE FROM recovery_codes WHERE user_id = $1`, id); err != nil {
		s.internalError(w, r, "delete recovery codes", err)
		return
	}
	if err = tx.Commit(r.Context()); err != nil {
		s.internalError(w, r, "turn off two-factor", err)
		return
	}
	s.clearLimit("manage:" + strconv.FormatInt(id, 10))
	w.WriteHeader(http.StatusNoContent)
}

func (s *Service) twoFactorRecoveryCodes(w http.ResponseWriter, r *http.Request) {
	var input struct{ Password string }
	if !readJSON(w, r, &input) {
		return
	}
	id, _ := UserID(r.Context())
	if !s.manageAllowed(w, r, id, &input.Password) {
		return
	}
	tx, err := s.db.Begin(r.Context())
	if err != nil {
		s.internalError(w, r, "new recovery codes", err)
		return
	}
	defer tx.Rollback(r.Context())
	var enabled bool
	// FOR UPDATE keeps a concurrent turn-off from leaving codes behind for an account without the feature.
	if err = tx.QueryRow(r.Context(), `SELECT totp_secret IS NOT NULL FROM users WHERE id = $1 FOR UPDATE`, id).Scan(&enabled); err != nil {
		s.internalError(w, r, "new recovery codes", err)
		return
	}
	if !enabled {
		writeAuthError(w, 409, "two_factor_off", "Two-factor sign-in is off.")
		return
	}
	codes, err := storeRecoveryCodes(r.Context(), tx, id)
	if err != nil {
		s.internalError(w, r, "store recovery codes", err)
		return
	}
	if err = tx.Commit(r.Context()); err != nil {
		s.internalError(w, r, "new recovery codes", err)
		return
	}
	s.clearLimit("manage:" + strconv.FormatInt(id, 10))
	writeAuthJSON(w, 200, map[string][]string{"recoveryCodes": codes})
}
