package auth

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

const (
	passkeyMax              = 10
	passkeyNameMax          = 64
	passkeyCeremonyLifetime = 5 * time.Minute
	passkeyIPMax            = 50
	passkeyBodyMax          = 16 << 10
	passkeyHandleSize       = 32
	passkeyPublicKeyMax     = 2048
	passkeyTransportsMax    = 8
)

var errCeremonyMissing = errors.New("passkey ceremony missing or expired")

var errPasskeyLimit = errors.New("passkey limit reached")

var errPasskeySessionEnded = errors.New("session ended before the passkey was stored")

func removePasskeys(ctx context.Context, q execer, userID int64) error {
	_, err := q.Exec(ctx, `WITH ceremonies AS (DELETE FROM passkey_ceremonies WHERE user_id = $1) DELETE FROM passkeys WHERE user_id = $1`, userID)
	return err
}

type Passkey struct {
	ID         string     `json:"id"`
	Name       string     `json:"name"`
	CreatedAt  time.Time  `json:"createdAt"`
	LastUsedAt *time.Time `json:"lastUsedAt"`
	Synced     bool       `json:"synced"`
}

type passkeyUser struct {
	handle      []byte
	email, name string
	credentials []webauthn.Credential
}

func (u passkeyUser) WebAuthnID() []byte                         { return u.handle }
func (u passkeyUser) WebAuthnName() string                       { return u.email }
func (u passkeyUser) WebAuthnDisplayName() string                { return u.name }
func (u passkeyUser) WebAuthnCredentials() []webauthn.Credential { return u.credentials }

type passkeyRecord struct {
	id             int64
	credentialID   []byte
	publicKey      []byte
	signCount      int64
	aaguid         []byte
	transports     []string
	backupEligible bool
	backedUp       bool
}

func (p passkeyRecord) credential() webauthn.Credential {
	transports := make([]protocol.AuthenticatorTransport, len(p.transports))
	for i, transport := range p.transports {
		transports[i] = protocol.AuthenticatorTransport(transport)
	}
	return webauthn.Credential{
		ID:            p.credentialID,
		PublicKey:     p.publicKey,
		Transport:     transports,
		Flags:         webauthn.CredentialFlags{UserPresent: true, UserVerified: true, BackupEligible: p.backupEligible, BackupState: p.backedUp},
		Authenticator: webauthn.Authenticator{AAGUID: p.aaguid, SignCount: uint32(p.signCount)},
	}
}

type passkeyOwner struct {
	passkeyRecord
	userID     int64
	handle     []byte
	email      string
	name       string
	verified   *time.Time
	version    int16
	encryption string
}

type execer interface {
	Exec(ctx context.Context, sql string, arguments ...any) (pgconn.CommandTag, error)
}

func relyingParty(origin string) (*webauthn.WebAuthn, error) {
	parsed, err := url.Parse(origin)
	if err != nil {
		return nil, err
	}
	if net.ParseIP(parsed.Hostname()) != nil {
		return nil, nil
	}
	required := true
	timeout := webauthn.TimeoutConfig{Timeout: passkeyCeremonyLifetime, TimeoutUVD: passkeyCeremonyLifetime}
	return webauthn.New(&webauthn.Config{
		RPID:                   parsed.Hostname(),
		RPDisplayName:          "Nowment",
		RPOrigins:              []string{origin},
		AuthenticatorSelection: protocol.AuthenticatorSelection{RequireResidentKey: &required, ResidentKey: protocol.ResidentKeyRequirementRequired, UserVerification: protocol.VerificationRequired},
		Timeouts:               webauthn.TimeoutsConfig{Login: timeout, Registration: timeout},
	})
}

func (s *Service) PasskeysOn() bool {
	return s.passkeys != nil
}

func (s *Service) passkeysOff(w http.ResponseWriter) bool {
	if s.passkeys != nil {
		return false
	}
	writeAuthError(w, 404, "passkeys_unavailable", "Passkeys need Nowment on a domain name, such as localhost, not an IP address.")
	return true
}

func passkeyFailed(w http.ResponseWriter) {
	writeAuthError(w, 401, "passkey_failed", "That passkey didn't work. Try again, or sign in with your email and password.")
}

func passkeyPathID(r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	return id, err == nil && id > 0
}

func validPasskeyName(value string) string {
	value = strings.TrimSpace(value)
	count := utf8.RuneCountInString(value)
	if count < 1 || count > passkeyNameMax || !utf8.ValidString(value) || strings.ContainsFunc(value, unicode.IsControl) {
		return ""
	}
	return value
}

func defaultPasskeyName(userAgent string, attachment protocol.AuthenticatorAttachment) string {
	if attachment == protocol.CrossPlatform {
		return "Security key or phone"
	}
	if _, system, ok := strings.Cut(deviceLabel(userAgent), " on "); ok {
		return "Passkey on " + system
	}
	return "Passkey"
}

var knownTransports = []protocol.AuthenticatorTransport{protocol.USB, protocol.NFC, protocol.BLE, protocol.SmartCard, protocol.Hybrid, protocol.Internal}

func storedTransports(transports []protocol.AuthenticatorTransport) []string {
	kept := []string{}
	for _, transport := range transports {
		if slices.Contains(knownTransports, transport) && !slices.Contains(kept, string(transport)) && len(kept) < passkeyTransportsMax {
			kept = append(kept, string(transport))
		}
	}
	return kept
}

func (s *Service) storeCeremony(ctx context.Context, q execer, userID *int64, purpose string, session *webauthn.SessionData) (string, error) {
	raw, hash, err := randomToken()
	if err != nil {
		return "", err
	}
	encoded, err := json.Marshal(session)
	if err != nil {
		return "", err
	}
	_, err = q.Exec(ctx, `INSERT INTO passkey_ceremonies (token_hash, user_id, purpose, session, expires_at) VALUES ($1, $2, $3, $4, $5)`, hash[:], userID, purpose, encoded, s.now().Add(passkeyCeremonyLifetime))
	return raw, err
}

func (s *Service) consumeCeremony(ctx context.Context, raw, purpose string, userID *int64) (webauthn.SessionData, error) {
	var session webauthn.SessionData
	digest, ok := tokenDigest(raw)
	if !ok {
		return session, errCeremonyMissing
	}
	var encoded []byte
	err := s.db.QueryRow(ctx, `DELETE FROM passkey_ceremonies WHERE token_hash = $1 AND purpose = $2 AND user_id IS NOT DISTINCT FROM $3 AND expires_at > $4 RETURNING session`, digest, purpose, userID, s.now()).Scan(&encoded)
	if errors.Is(err, pgx.ErrNoRows) {
		return session, errCeremonyMissing
	}
	if err != nil {
		return session, err
	}
	err = json.Unmarshal(encoded, &session)
	return session, err
}

func (s *Service) ceremonyMissing(w http.ResponseWriter, r *http.Request, err error, message string) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, errCeremonyMissing) {
		writeAuthError(w, 400, "passkey_expired", message)
		return true
	}
	s.internalError(w, r, "read passkey ceremony", err)
	return true
}

func scanPasskeyRecords(rows pgx.Rows) ([]passkeyRecord, error) {
	defer rows.Close()
	records := []passkeyRecord{}
	for rows.Next() {
		var record passkeyRecord
		if err := rows.Scan(&record.id, &record.credentialID, &record.publicKey, &record.signCount, &record.aaguid, &record.transports, &record.backupEligible, &record.backedUp); err != nil {
			return nil, err
		}
		records = append(records, record)
	}
	return records, rows.Err()
}

func (s *Service) passkeyUser(ctx context.Context, userID int64, newHandle []byte) (passkeyUser, error) {
	var user passkeyUser
	var err error
	if newHandle != nil {
		err = s.db.QueryRow(ctx, `UPDATE users SET passkey_handle = COALESCE(passkey_handle, $2) WHERE id = $1 RETURNING passkey_handle, email, display_name`, userID, newHandle).Scan(&user.handle, &user.email, &user.name)
	} else {
		err = s.db.QueryRow(ctx, `SELECT passkey_handle, email, display_name FROM users WHERE id = $1`, userID).Scan(&user.handle, &user.email, &user.name)
	}
	if err != nil {
		return user, err
	}
	rows, err := s.db.Query(ctx, `SELECT id, credential_id, public_key, sign_count, aaguid, transports, backup_eligible, backed_up FROM passkeys WHERE user_id = $1 ORDER BY id`, userID)
	if err != nil {
		return user, err
	}
	records, err := scanPasskeyRecords(rows)
	if err != nil {
		return user, err
	}
	for _, record := range records {
		user.credentials = append(user.credentials, record.credential())
	}
	return user, nil
}

func (s *Service) listPasskeys(w http.ResponseWriter, r *http.Request) {
	id, _ := UserID(r.Context())
	rows, err := s.db.Query(r.Context(), `SELECT id, name, created_at, last_used_at, backed_up FROM passkeys WHERE user_id = $1 ORDER BY created_at, id`, id)
	if err != nil {
		s.internalError(w, r, "list passkeys", err)
		return
	}
	defer rows.Close()
	passkeys := []Passkey{}
	for rows.Next() {
		passkey, err := scanPasskey(rows)
		if err != nil {
			s.internalError(w, r, "read passkeys", err)
			return
		}
		passkeys = append(passkeys, passkey)
	}
	if err := rows.Err(); err != nil {
		s.internalError(w, r, "read passkeys", err)
		return
	}
	writeAuthJSON(w, 200, map[string]any{"passkeys": passkeys})
}

func scanPasskey(row pgx.Row) (Passkey, error) {
	var passkey Passkey
	var id int64
	err := row.Scan(&id, &passkey.Name, &passkey.CreatedAt, &passkey.LastUsedAt, &passkey.Synced)
	passkey.ID = strconv.FormatInt(id, 10)
	passkey.CreatedAt = passkey.CreatedAt.UTC()
	if passkey.LastUsedAt != nil {
		used := passkey.LastUsedAt.UTC()
		passkey.LastUsedAt = &used
	}
	return passkey, err
}

func (s *Service) passkeyRegisterBegin(w http.ResponseWriter, r *http.Request) {
	if s.passkeysOff(w) {
		return
	}
	var input struct{ Password string }
	if !readJSON(w, r, &input) {
		return
	}
	id, _ := UserID(r.Context())
	if !s.manageAllowed(w, r, id, &input.Password, currentPasswordWrong) {
		return
	}
	handle := make([]byte, passkeyHandleSize)
	if _, err := rand.Read(handle); err != nil {
		s.internalError(w, r, "new passkey handle", err)
		return
	}
	user, err := s.passkeyUser(r.Context(), id, handle)
	if err != nil {
		s.internalError(w, r, "read passkeys", err)
		return
	}
	if len(user.credentials) >= passkeyMax {
		writeAuthError(w, 409, "passkey_limit", "You have 10 passkeys, the most Nowment keeps. Remove one to add another.")
		return
	}
	creation, session, err := s.passkeys.BeginRegistration(user, webauthn.WithExclusions(webauthn.Credentials(user.credentials).CredentialDescriptors()), webauthn.WithCredentialParameters(webauthn.CredentialParametersRecommendedL3()))
	if err != nil {
		s.internalError(w, r, "begin passkey registration", err)
		return
	}
	tx, err := s.db.Begin(r.Context())
	if err != nil {
		s.internalError(w, r, "store passkey ceremony", err)
		return
	}
	defer tx.Rollback(r.Context())
	if _, err = tx.Exec(r.Context(), `DELETE FROM passkey_ceremonies WHERE user_id = $1 AND purpose = 'register'`, id); err != nil {
		s.internalError(w, r, "store passkey ceremony", err)
		return
	}
	raw, err := s.storeCeremony(r.Context(), tx, &id, "register", session)
	if err != nil {
		s.internalError(w, r, "store passkey ceremony", err)
		return
	}
	if err = tx.Commit(r.Context()); err != nil {
		s.internalError(w, r, "store passkey ceremony", err)
		return
	}
	s.clearLimit("manage:" + strconv.FormatInt(id, 10))
	writeAuthJSON(w, 200, map[string]any{"ceremony": raw, "options": creation.Response})
}

func (s *Service) passkeyRegisterFinish(w http.ResponseWriter, r *http.Request) {
	if s.passkeysOff(w) {
		return
	}
	var input struct {
		Ceremony   string
		Credential json.RawMessage
	}
	if !readJSONLimit(w, r, &input, passkeyBodyMax) {
		return
	}
	id, _ := UserID(r.Context())
	if !s.manageAllowed(w, r, id, nil, "") {
		return
	}
	session, err := s.consumeCeremony(r.Context(), input.Ceremony, "register", &id)
	if s.ceremonyMissing(w, r, err, "That took too long. Add the passkey again.") {
		return
	}
	parsed, err := protocol.ParseCredentialCreationResponseBytes(input.Credential)
	if err != nil {
		writeAuthError(w, 400, "passkey_failed", "That passkey couldn't be added. Try again.")
		return
	}
	user, err := s.passkeyUser(r.Context(), id, nil)
	if err != nil {
		s.internalError(w, r, "read passkeys", err)
		return
	}
	credential, err := s.passkeys.CreateCredential(user, session, parsed)
	if err != nil || len(credential.PublicKey) > passkeyPublicKeyMax || !credential.Flags.UserVerified {
		writeAuthError(w, 400, "passkey_failed", "That passkey couldn't be added. Try again.")
		return
	}
	digest := currentSession(r.Context()).digest
	passkey, err := s.insertPasskey(r.Context(), id, digest[:], credential, defaultPasskeyName(r.UserAgent(), parsed.AuthenticatorAttachment))
	switch {
	case errors.Is(err, errPasskeySessionEnded):
		writeAuthError(w, http.StatusUnauthorized, "UNAUTHENTICATED", "Sign in required.")
		return
	case errors.Is(err, errPasskeyLimit):
		writeAuthError(w, 409, "passkey_limit", "You have 10 passkeys, the most Nowment keeps. Remove one to add another.")
		return
	case duplicate(err):
		writeAuthError(w, 409, "passkey_exists", "This passkey is already on your account.")
		return
	case err != nil:
		s.internalError(w, r, "store passkey", err)
		return
	}
	s.clearLimit("manage:" + strconv.FormatInt(id, 10))
	writeAuthJSON(w, 201, map[string]Passkey{"passkey": passkey})
}

func (s *Service) insertPasskey(ctx context.Context, userID int64, sessionDigest []byte, credential *webauthn.Credential, name string) (Passkey, error) {
	aaguid := credential.Authenticator.AAGUID
	if len(aaguid) != 16 {
		aaguid = make([]byte, 16)
	}
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return Passkey{}, err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, `SELECT FROM users WHERE id = $1 FOR UPDATE`, userID); err != nil {
		return Passkey{}, err
	}
	var count int
	var signedIn bool
	if err = tx.QueryRow(ctx, `SELECT (SELECT count(*) FROM passkeys WHERE user_id = $1), EXISTS (SELECT 1 FROM sessions WHERE user_id = $1 AND token_hash = $2 AND expires_at > $3)`, userID, sessionDigest, s.now()).Scan(&count, &signedIn); err != nil {
		return Passkey{}, err
	}
	if !signedIn {
		return Passkey{}, errPasskeySessionEnded
	}
	if count >= passkeyMax {
		return Passkey{}, errPasskeyLimit
	}
	passkey, err := scanPasskey(tx.QueryRow(ctx, `INSERT INTO passkeys (user_id, credential_id, public_key, sign_count, aaguid, transports, backup_eligible, backed_up, name, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id, name, created_at, last_used_at, backed_up`,
		userID, credential.ID, credential.PublicKey, int64(credential.Authenticator.SignCount), aaguid, storedTransports(credential.Transport), credential.Flags.BackupEligible, credential.Flags.BackupState, name, s.now()))
	if err != nil {
		return Passkey{}, err
	}
	return passkey, tx.Commit(ctx)
}

func (s *Service) renamePasskey(w http.ResponseWriter, r *http.Request) {
	passkeyID, ok := passkeyPathID(r)
	if !ok {
		writeAuthError(w, 404, "not_found", "That passkey is no longer on your account.")
		return
	}
	var input struct{ Name string }
	if !readJSON(w, r, &input) {
		return
	}
	name := validPasskeyName(input.Name)
	if name == "" {
		writeAuthError(w, 400, "invalid_input", "Enter a name of 1 to 64 characters.")
		return
	}
	id, _ := UserID(r.Context())
	if !s.manageAllowed(w, r, id, nil, "") {
		return
	}
	passkey, err := scanPasskey(s.db.QueryRow(r.Context(), `UPDATE passkeys SET name = $3 WHERE id = $1 AND user_id = $2 RETURNING id, name, created_at, last_used_at, backed_up`, passkeyID, id, name))
	if errors.Is(err, pgx.ErrNoRows) {
		writeAuthError(w, 404, "not_found", "That passkey is no longer on your account.")
		return
	}
	if err != nil {
		s.internalError(w, r, "rename passkey", err)
		return
	}
	s.clearLimit("manage:" + strconv.FormatInt(id, 10))
	writeAuthJSON(w, 200, map[string]Passkey{"passkey": passkey})
}

func (s *Service) removePasskey(w http.ResponseWriter, r *http.Request) {
	passkeyID, ok := passkeyPathID(r)
	if !ok {
		writeAuthError(w, 404, "not_found", "That passkey is no longer on your account.")
		return
	}
	var input struct{ Password string }
	if !readJSON(w, r, &input) {
		return
	}
	id, _ := UserID(r.Context())
	if !s.manageAllowed(w, r, id, &input.Password, currentPasswordWrong) {
		return
	}
	tag, err := s.db.Exec(r.Context(), `DELETE FROM passkeys WHERE id = $1 AND user_id = $2`, passkeyID, id)
	if err != nil {
		s.internalError(w, r, "remove passkey", err)
		return
	}
	if tag.RowsAffected() == 0 {
		writeAuthError(w, 404, "not_found", "That passkey is no longer on your account.")
		return
	}
	s.clearLimit("manage:" + strconv.FormatInt(id, 10))
	w.WriteHeader(http.StatusNoContent)
}

func (s *Service) passkeySignInBegin(w http.ResponseWriter, r *http.Request) {
	if s.passkeysOff(w) {
		return
	}
	var input struct{}
	if !readJSON(w, r, &input) {
		return
	}
	if s.limited("passkey-begin:"+s.clientIP(r), passkeyIPMax) {
		writeAuthError(w, 429, "rate_limited", "Try again later.")
		return
	}
	assertion, session, err := s.passkeys.BeginDiscoverableLogin(webauthn.WithUserVerification(protocol.VerificationRequired))
	if err != nil {
		s.internalError(w, r, "begin passkey sign-in", err)
		return
	}
	raw, err := s.storeCeremony(r.Context(), s.db, nil, "sign-in", session)
	if err != nil {
		s.internalError(w, r, "store passkey ceremony", err)
		return
	}
	writeAuthJSON(w, 200, map[string]any{"ceremony": raw, "options": assertion.Response})
}

func (s *Service) findPasskeyOwner(ctx context.Context, credentialID []byte) (passkeyOwner, error) {
	var owner passkeyOwner
	err := s.db.QueryRow(ctx, `SELECT p.id, p.credential_id, p.public_key, p.sign_count, p.aaguid, p.transports, p.backup_eligible, p.backed_up, u.id, u.passkey_handle, u.email, u.display_name, u.email_verified_at, u.auth_version, u.encryption_state FROM passkeys AS p JOIN users AS u ON u.id = p.user_id WHERE p.credential_id = $1`, credentialID).Scan(
		&owner.id, &owner.credentialID, &owner.publicKey, &owner.signCount, &owner.aaguid, &owner.transports, &owner.backupEligible, &owner.backedUp, &owner.userID, &owner.handle, &owner.email, &owner.name, &owner.verified, &owner.version, &owner.encryption)
	return owner, err
}

func (s *Service) passkeySignInFinish(w http.ResponseWriter, r *http.Request) {
	if s.passkeysOff(w) {
		return
	}
	var input struct {
		Ceremony   string
		Credential json.RawMessage
	}
	if !readJSONLimit(w, r, &input, passkeyBodyMax) {
		return
	}
	if s.limited("passkey:"+s.clientIP(r), passkeyIPMax) {
		writeAuthError(w, 429, "rate_limited", "Try again later.")
		return
	}
	session, err := s.consumeCeremony(r.Context(), input.Ceremony, "sign-in", nil)
	if s.ceremonyMissing(w, r, err, "That took too long. Try your passkey again.") {
		return
	}
	parsed, err := protocol.ParseCredentialRequestResponseBytes(input.Credential)
	if err != nil {
		passkeyFailed(w)
		return
	}
	var owner passkeyOwner
	var lookupErr error
	_, credential, err := s.passkeys.ValidatePasskeyLogin(func(rawID, _ []byte) (webauthn.User, error) {
		owner, lookupErr = s.findPasskeyOwner(r.Context(), rawID)
		if lookupErr != nil {
			return nil, lookupErr
		}
		return passkeyUser{handle: owner.handle, email: owner.email, name: owner.name, credentials: []webauthn.Credential{owner.credential()}}, nil
	}, session, parsed)
	if lookupErr != nil && !errors.Is(lookupErr, pgx.ErrNoRows) {
		s.internalError(w, r, "find passkey", lookupErr)
		return
	}
	if err != nil || !parsed.Response.AuthenticatorData.Flags.HasUserVerified() {
		passkeyFailed(w)
		return
	}
	if credential.Authenticator.CloneWarning {
		s.logger.WarnContext(r.Context(), "passkey counter went back")
		passkeyFailed(w)
		return
	}
	if owner.verified == nil {
		writeAuthError(w, 403, "email_unverified", "Verify your email before signing in.")
		return
	}
	if owner.version == 0 {
		passwordUpgrade(w)
		return
	}
	reply := signedIn{Account: Account{ID: strconv.FormatInt(owner.userID, 10), Email: owner.email, Name: owner.name, Encryption: owner.encryption}}
	s.openSession(w, r, reply, func(ctx context.Context, row sessionRow) (bool, error) {
		tx, err := s.db.Begin(ctx)
		if err != nil {
			return false, err
		}
		defer tx.Rollback(ctx)
		tag, err := tx.Exec(ctx, `INSERT INTO sessions (token_hash, user_id, expires_at, created_at, last_seen_at, device_label) SELECT $1, id, $3, $4, $4, $5 FROM users WHERE id = $2 AND email_verified_at IS NOT NULL AND auth_version = 1 FOR SHARE`, row.digest, owner.userID, row.expires, row.now, row.label)
		if err != nil || tag.RowsAffected() != 1 {
			return false, err
		}
		tag, err = tx.Exec(ctx, `UPDATE passkeys SET sign_count = $3, backed_up = $4, last_used_at = $5 WHERE id = $1 AND user_id = $2 AND sign_count = $6`, owner.id, owner.userID, int64(credential.Authenticator.SignCount), credential.Flags.BackupState, row.now, owner.signCount)
		if err != nil || tag.RowsAffected() != 1 {
			return false, err
		}
		return true, tx.Commit(ctx)
	}, passkeyFailed)
}
