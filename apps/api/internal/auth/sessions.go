package auth

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
)

// DeviceSession is one live session as the signed-in devices list shows it. The token hash never leaves the server.
type DeviceSession struct {
	ID         string    `json:"id"`
	Label      string    `json:"label"`
	CreatedAt  time.Time `json:"createdAt"`
	LastSeenAt time.Time `json:"lastSeenAt"`
	Current    bool      `json:"current"`
}

func writeAuthJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

// listSessions answers this user's live sessions, this device first, then the most recently used.
func (s *Service) listSessions(w http.ResponseWriter, r *http.Request) {
	_, id, digest, err := s.session(r)
	if err != nil {
		writeAuthError(w, 401, "UNAUTHENTICATED", "Sign in required.")
		return
	}
	rows, err := s.db.Query(r.Context(), `SELECT id, device_label, created_at, last_seen_at, token_hash = $2 FROM sessions WHERE user_id = $1 AND expires_at > $3 ORDER BY token_hash = $2 DESC, last_seen_at DESC, id DESC`, id, digest[:], s.now())
	if err != nil {
		s.internalError(w, r, "list sessions", err)
		return
	}
	defer rows.Close()
	sessions := []DeviceSession{}
	for rows.Next() {
		var item DeviceSession
		var sessionID int64
		if err := rows.Scan(&sessionID, &item.Label, &item.CreatedAt, &item.LastSeenAt, &item.Current); err != nil {
			s.internalError(w, r, "read sessions", err)
			return
		}
		item.ID = strconv.FormatInt(sessionID, 10)
		item.CreatedAt, item.LastSeenAt = item.CreatedAt.UTC(), item.LastSeenAt.UTC()
		sessions = append(sessions, item)
	}
	if err := rows.Err(); err != nil {
		s.internalError(w, r, "read sessions", err)
		return
	}
	writeAuthJSON(w, 200, map[string]any{"sessions": sessions})
}

// revokeSession signs one of this user's sessions out; signing out the current one also clears its cookie.
func (s *Service) revokeSession(w http.ResponseWriter, r *http.Request) {
	sessionID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || sessionID < 1 {
		writeAuthError(w, 404, "not_found", "That device is no longer signed in.")
		return
	}
	_, id, digest, err := s.session(r)
	if err != nil {
		writeAuthError(w, 401, "UNAUTHENTICATED", "Sign in required.")
		return
	}
	var current bool
	err = s.db.QueryRow(r.Context(), `DELETE FROM sessions WHERE id = $1 AND user_id = $2 AND expires_at > $4 RETURNING token_hash = $3`, sessionID, id, digest[:], s.now()).Scan(&current)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeAuthError(w, 404, "not_found", "That device is no longer signed in.")
			return
		}
		s.internalError(w, r, "revoke session", err)
		return
	}
	if current {
		s.clearCookie(w)
	}
	w.WriteHeader(http.StatusNoContent)
}

// revokeOtherSessions signs out every session of this user except the one making the request.
func (s *Service) revokeOtherSessions(w http.ResponseWriter, r *http.Request) {
	_, id, digest, err := s.session(r)
	if err != nil {
		writeAuthError(w, 401, "UNAUTHENTICATED", "Sign in required.")
		return
	}
	// Expired rows are left to the hourly purge, so the count is only devices that were still signed in.
	tag, err := s.db.Exec(r.Context(), `DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2 AND expires_at > $3`, id, digest[:], s.now())
	if err != nil {
		s.internalError(w, r, "revoke other sessions", err)
		return
	}
	writeAuthJSON(w, 200, map[string]int64{"revoked": tag.RowsAffected()})
}
