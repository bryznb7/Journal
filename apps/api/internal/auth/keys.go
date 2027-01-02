package auth

import (
	"context"
	"errors"
	"net/http"
	"strconv"

	"github.com/jackc/pgx/v5"
	"nowment/api/internal/encryption"
	"nowment/api/internal/envelope"
)

type WrappedKeys struct {
	Password string `json:"password"`
	Recovery string `json:"recovery"`
}

type signedIn struct {
	Account
	Keys *WrappedKeys `json:"keys"`
}

type keyInput struct {
	Password string `json:"password"`
}

var errResetChoice = errors.New("reset needs a journal choice")

func Encryption(ctx context.Context) string {
	return currentSession(ctx).account.Encryption
}

func (s *Service) CheckPassword(ctx context.Context, id int64, password string) error {
	key := "manage:" + strconv.FormatInt(id, 10)
	if s.limited(key, manageMax) {
		return encryption.ErrRateLimited
	}
	ok, _, err := s.checkCurrentPassword(ctx, id, password, "")
	if err != nil {
		return err
	}
	if !ok {
		return encryption.ErrWrongPassword
	}
	s.clearLimit(key)
	return nil
}

func WithEncryption(ctx context.Context, state string) context.Context {
	session := currentSession(ctx)
	session.account.Encryption = state
	return context.WithValue(ctx, sessionKey{}, session)
}

func (s *Service) changeRecoveryKey(w http.ResponseWriter, r *http.Request) {
	var input struct {
		CurrentPassword string `json:"currentPassword"`
		Recovery        string `json:"recovery"`
	}
	if !readJSON(w, r, &input) {
		return
	}
	if !envelope.ValidKey(input.Recovery) {
		writeAuthError(w, 400, "invalid_input", "Send the new recovery key.")
		return
	}
	id, _ := UserID(r.Context())
	if !s.manageAllowed(w, r, id, &input.CurrentPassword, currentPasswordWrong) {
		return
	}
	tag, err := s.db.Exec(r.Context(), `UPDATE users SET key_recovery = $2 WHERE id = $1 AND encryption_state <> 'none'`, id, input.Recovery)
	if err != nil {
		s.internalError(w, r, "change recovery key", err)
		return
	}
	if tag.RowsAffected() != 1 {
		writeAuthError(w, 409, "encryption_state", "Your journal is not encrypted yet.")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func validKeys(keys *keyInput) bool {
	return keys == nil || envelope.ValidKey(keys.Password)
}

func wrappedPassword(keys *keyInput) string {
	if keys == nil {
		return ""
	}
	return keys.Password
}

func wrapped(password, recovery *string) *WrappedKeys {
	if password == nil || recovery == nil {
		return nil
	}
	return &WrappedKeys{Password: *password, Recovery: *recovery}
}

func keysRequired(w http.ResponseWriter) {
	writeAuthError(w, 400, "keys_required", "Reload the page and unlock your journal, then try again.")
}

func passwordUpgrade(w http.ResponseWriter) {
	writeAuthError(w, 409, "password_upgrade", "Nowment needs your password once more to protect your journal.")
}

func eraseJournal(ctx context.Context, tx pgx.Tx, id int64) error {
	for _, statement := range []string{
		`DELETE FROM journal_versions WHERE user_id = $1`,
		`DELETE FROM daily_entries WHERE user_id = $1`,
		`DELETE FROM thoughts WHERE user_id = $1`,
		`DELETE FROM thought_types WHERE user_id = $1`,
		`DELETE FROM wishlist_items WHERE user_id = $1`,
		`DELETE FROM media WHERE user_id = $1`,
	} {
		if _, err := tx.Exec(ctx, statement, id); err != nil {
			return err
		}
	}
	return nil
}

func (s *Service) resetKey(w http.ResponseWriter, r *http.Request) {
	var input struct{ Token string }
	if !readJSON(w, r, &input) {
		return
	}
	if s.limited("token:"+s.clientIP(r), tokenIPMax) {
		writeAuthError(w, 429, "rate_limited", "Try again later.")
		return
	}
	digest, ok := tokenDigest(input.Token)
	if !ok {
		s.tokenError(w, r, errInvalidToken)
		return
	}
	var reply struct {
		Email    string  `json:"email"`
		Recovery *string `json:"recovery"`
	}
	err := s.db.QueryRow(r.Context(), `SELECT lower(u.email), u.key_recovery FROM account_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = $1 AND t.purpose = 'reset' AND t.expires_at > $2`, digest, s.now()).Scan(&reply.Email, &reply.Recovery)
	if errors.Is(err, pgx.ErrNoRows) {
		s.tokenError(w, r, errInvalidToken)
		return
	}
	if err != nil {
		s.internalError(w, r, "read recovery key", err)
		return
	}
	writeAuthJSON(w, 200, reply)
}
