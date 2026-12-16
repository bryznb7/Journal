package auth

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/protocol/webauthncbor"
	"github.com/go-webauthn/webauthn/protocol/webauthncose"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var passkeyPassword = secret("passkey password 12345")

const (
	passkeyOrigin = "http://localhost:4318"
	iPhoneSafari  = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
	flagUP        = 0x01
	flagUV        = 0x04
	flagBE        = 0x08
	flagBS        = 0x10
	flagAT        = 0x40
)

func b64(value []byte) string {
	return base64.RawURLEncoding.EncodeToString(value)
}

func unb64(t *testing.T, value string) []byte {
	t.Helper()
	decoded, err := base64.RawURLEncoding.DecodeString(value)
	if err != nil {
		t.Fatalf("base64url %q: %v", value, err)
	}
	return decoded
}

type softKey struct {
	t        *testing.T
	key      *ecdsa.PrivateKey
	id       []byte
	aaguid   []byte
	handle   []byte
	count    uint32
	counting bool
	synced   bool
	flags    byte
	origin   string
	rpID     string
	kind     string
}

func newSoftKey(t *testing.T) *softKey {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	id := make([]byte, 32)
	if _, err := rand.Read(id); err != nil {
		t.Fatal(err)
	}
	aaguid := bytes.Repeat([]byte{0xad}, 16)
	return &softKey{t: t, key: key, id: id, aaguid: aaguid, counting: true, flags: flagUP | flagUV, origin: passkeyOrigin, rpID: "localhost"}
}

func (k *softKey) cose() []byte {
	public, err := k.key.PublicKey.ECDH()
	if err != nil {
		k.t.Fatal(err)
	}
	point := public.Bytes()
	encoded, err := webauthncbor.Marshal(webauthncose.EC2PublicKeyData{
		PublicKeyData: webauthncose.PublicKeyData{KeyType: int64(webauthncose.EllipticKey), Algorithm: int64(webauthncose.AlgES256)},
		Curve:         int64(webauthncose.P256),
		XCoord:        point[1:33],
		YCoord:        point[33:65],
	})
	if err != nil {
		k.t.Fatal(err)
	}
	return encoded
}

func (k *softKey) authData(attested bool) []byte {
	rpHash := sha256.Sum256([]byte(k.rpID))
	flags := k.flags
	if k.synced {
		flags |= flagBE | flagBS
	}
	if attested {
		flags |= flagAT
	}
	data := append(rpHash[:], flags)
	data = binary.BigEndian.AppendUint32(data, k.count)
	if attested {
		data = append(data, k.aaguid...)
		data = binary.BigEndian.AppendUint16(data, uint16(len(k.id)))
		data = append(data, k.id...)
		data = append(data, k.cose()...)
	}
	return data
}

func (k *softKey) clientData(kind, challenge string) []byte {
	if k.kind != "" {
		kind = k.kind
	}
	data, err := json.Marshal(map[string]any{"type": kind, "challenge": challenge, "origin": k.origin, "crossOrigin": false})
	if err != nil {
		k.t.Fatal(err)
	}
	return data
}

func (k *softKey) attestation(challenge string) map[string]any {
	object, err := webauthncbor.Marshal(map[string]any{"fmt": "none", "attStmt": map[string]any{}, "authData": k.authData(true)})
	if err != nil {
		k.t.Fatal(err)
	}
	return map[string]any{
		"id": b64(k.id), "rawId": b64(k.id), "type": "public-key", "authenticatorAttachment": "platform", "clientExtensionResults": map[string]any{},
		"response": map[string]any{"clientDataJSON": b64(k.clientData("webauthn.create", challenge)), "attestationObject": b64(object), "transports": []string{"internal", "hybrid", "carrier-pigeon"}},
	}
}

func (k *softKey) assertion(challenge string) map[string]any {
	if k.counting {
		k.count++
	}
	clientData := k.clientData("webauthn.get", challenge)
	authData := k.authData(false)
	clientHash := sha256.Sum256(clientData)
	digest := sha256.Sum256(append(append([]byte{}, authData...), clientHash[:]...))
	signature, err := ecdsa.SignASN1(rand.Reader, k.key, digest[:])
	if err != nil {
		k.t.Fatal(err)
	}
	return map[string]any{
		"id": b64(k.id), "rawId": b64(k.id), "type": "public-key", "authenticatorAttachment": "platform", "clientExtensionResults": map[string]any{},
		"response": map[string]any{"clientDataJSON": b64(clientData), "authenticatorData": b64(authData), "signature": b64(signature), "userHandle": b64(k.handle)},
	}
}

type ceremonyResponse struct {
	Ceremony string
	Options  struct {
		Challenge string
		Timeout   int
		RP        struct{ ID, Name string } `json:"rp"`
		RPID      string                    `json:"rpId"`
		User      struct {
			ID, Name, DisplayName string
		}
		PubKeyCredParams       []struct{ Alg int }
		ExcludeCredentials     []struct{ ID string }
		AllowCredentials       []struct{ ID string }
		AuthenticatorSelection struct{ ResidentKey, UserVerification string }
		UserVerification       string
	}
}

type passkeyFixture struct {
	*sessionsFixture
	userID int64
	email  string
	cookie *http.Cookie
}

func newPasskeyFixture(t *testing.T) *passkeyFixture {
	t.Helper()
	f := newSessionsFixtureAt(t, passkeyOrigin)
	return f.passkeyAccount()
}

func (f *sessionsFixture) passkeyAccount() *passkeyFixture {
	f.t.Helper()
	id, email := f.account(passkeyPassword)
	return &passkeyFixture{sessionsFixture: f, userID: id, email: email, cookie: f.signIn(email, passkeyPassword, windowsChrome)}
}

func (f *passkeyFixture) registerBegin(password string) (*httptest.ResponseRecorder, ceremonyResponse) {
	f.t.Helper()
	w := f.request(http.MethodPost, "/api/account/passkeys/begin", map[string]string{"password": password}, f.cookie, windowsChrome)
	var body ceremonyResponse
	if w.Code == 200 {
		body = decode[ceremonyResponse](f.t, w.Body.Bytes())
	}
	return w, body
}

func (f *passkeyFixture) registerFinish(ceremony string, credential map[string]any) *httptest.ResponseRecorder {
	f.t.Helper()
	return f.request(http.MethodPost, "/api/account/passkeys/finish", map[string]any{"ceremony": ceremony, "credential": credential}, f.cookie, windowsChrome)
}

func (f *passkeyFixture) add(k *softKey) Passkey {
	f.t.Helper()
	w, begun := f.registerBegin(passkeyPassword)
	if w.Code != 200 {
		f.t.Fatalf("register begin: %d %s", w.Code, w.Body.String())
	}
	k.handle = unb64(f.t, begun.Options.User.ID)
	w = f.registerFinish(begun.Ceremony, k.attestation(begun.Options.Challenge))
	if w.Code != 201 {
		f.t.Fatalf("register finish: %d %s", w.Code, w.Body.String())
	}
	return decode[struct{ Passkey Passkey }](f.t, w.Body.Bytes()).Passkey
}

func (f *sessionsFixture) passkeyBegin() ceremonyResponse {
	f.t.Helper()
	w := f.request(http.MethodPost, "/api/auth/passkey/begin", map[string]any{}, nil, iPhoneSafari)
	if w.Code != 200 {
		f.t.Fatalf("passkey begin: %d %s", w.Code, w.Body.String())
	}
	return decode[ceremonyResponse](f.t, w.Body.Bytes())
}

func (f *sessionsFixture) passkeyFinish(ceremony string, credential map[string]any) *httptest.ResponseRecorder {
	f.t.Helper()
	return f.request(http.MethodPost, "/api/auth/passkey/finish", map[string]any{"ceremony": ceremony, "credential": credential}, nil, iPhoneSafari)
}

func (f *sessionsFixture) passkeySignIn(k *softKey) *httptest.ResponseRecorder {
	f.t.Helper()
	begun := f.passkeyBegin()
	return f.passkeyFinish(begun.Ceremony, k.assertion(begun.Options.Challenge))
}

func sessionCookieOf(w *httptest.ResponseRecorder) *http.Cookie {
	for _, cookie := range w.Result().Cookies() {
		if cookie.Name == sessionCookie && cookie.MaxAge > 0 {
			return cookie
		}
	}
	return nil
}

func errorCode(t *testing.T, w *httptest.ResponseRecorder) string {
	t.Helper()
	var failure struct{ Error struct{ Code string } }
	_ = json.Unmarshal(w.Body.Bytes(), &failure)
	return failure.Error.Code
}

func (f *sessionsFixture) count(query string, args ...any) int {
	f.t.Helper()
	var n int
	if err := f.pool.QueryRow(context.Background(), query, args...).Scan(&n); err != nil {
		f.t.Fatal(err)
	}
	return n
}

func (f *passkeyFixture) passkeys() []Passkey {
	f.t.Helper()
	w := f.request(http.MethodGet, "/api/account/passkeys", nil, f.cookie, "")
	if w.Code != 200 {
		f.t.Fatalf("list passkeys: %d %s", w.Code, w.Body.String())
	}
	return decode[struct{ Passkeys []Passkey }](f.t, w.Body.Bytes()).Passkeys
}

func TestPasskeyAddAndSignIn(t *testing.T) {
	f := newPasskeyFixture(t)
	if w, _ := f.registerBegin(secret("wrong password 12345")); w.Code != 401 || errorCode(t, w) != "invalid_credentials" {
		t.Fatalf("begin with a wrong password: %d %s", w.Code, w.Body.String())
	}
	if n := f.count(`SELECT count(*) FROM passkey_ceremonies WHERE user_id = $1`, f.userID); n != 0 {
		t.Fatalf("a wrong password stored %d ceremonies", n)
	}

	w, begun := f.registerBegin(passkeyPassword)
	if w.Code != 200 {
		t.Fatalf("begin: %d %s", w.Code, w.Body.String())
	}
	options := begun.Options
	if options.RP.ID != "localhost" || options.RP.Name != "Nowment" || options.User.Name != f.email || options.User.DisplayName != "S" {
		t.Fatalf("relying party and user: %+v %+v", options.RP, options.User)
	}
	if options.AuthenticatorSelection.ResidentKey != "required" || options.AuthenticatorSelection.UserVerification != "required" {
		t.Fatalf("authenticator selection: %+v", options.AuthenticatorSelection)
	}
	var algorithms []int
	for _, parameter := range options.PubKeyCredParams {
		algorithms = append(algorithms, parameter.Alg)
	}
	if len(algorithms) != 3 || algorithms[0] != -8 || algorithms[1] != -7 || algorithms[2] != -257 {
		t.Fatalf("algorithms %v", algorithms)
	}
	if options.Timeout != int(passkeyCeremonyLifetime/time.Millisecond) || len(options.ExcludeCredentials) != 0 || len(unb64(t, options.Challenge)) < 16 {
		t.Fatalf("timeout %d, excluded %d, challenge %q", options.Timeout, len(options.ExcludeCredentials), options.Challenge)
	}
	var handle []byte
	if err := f.pool.QueryRow(context.Background(), `SELECT passkey_handle FROM users WHERE id = $1`, f.userID).Scan(&handle); err != nil || len(handle) != passkeyHandleSize || !bytes.Equal(handle, unb64(t, options.User.ID)) {
		t.Fatalf("user handle %x, options %q: %v", handle, options.User.ID, err)
	}

	key := newSoftKey(t)
	key.handle = handle
	w = f.registerFinish(begun.Ceremony, key.attestation(options.Challenge))
	if w.Code != 201 {
		t.Fatalf("finish: %d %s", w.Code, w.Body.String())
	}
	added := decode[struct{ Passkey Passkey }](t, w.Body.Bytes()).Passkey
	if added.Name != "Passkey on Windows" || added.Synced || added.LastUsedAt != nil || !added.CreatedAt.Equal(f.now()) {
		t.Fatalf("added %+v", added)
	}
	var aaguid []byte
	var transports []string
	if err := f.pool.QueryRow(context.Background(), `SELECT aaguid, transports FROM passkeys WHERE user_id = $1`, f.userID).Scan(&aaguid, &transports); err != nil || !bytes.Equal(aaguid, key.aaguid) || strings.Join(transports, ",") != "internal,hybrid" {
		t.Fatalf("stored aaguid %x transports %v: %v", aaguid, transports, err)
	}
	if w := f.registerFinish(begun.Ceremony, key.attestation(options.Challenge)); w.Code != 400 || errorCode(t, w) != "passkey_expired" {
		t.Fatalf("finishing a used ceremony: %d %s", w.Code, w.Body.String())
	}

	_, again := f.registerBegin(passkeyPassword)
	if len(again.Options.ExcludeCredentials) != 1 || again.Options.ExcludeCredentials[0].ID != b64(key.id) || again.Options.User.ID != options.User.ID {
		t.Fatalf("second begin: %+v", again.Options)
	}
	if w := f.registerFinish(again.Ceremony, key.attestation(again.Options.Challenge)); w.Code != 409 || errorCode(t, w) != "passkey_exists" {
		t.Fatalf("adding the same passkey twice: %d %s", w.Code, w.Body.String())
	}

	signIn := f.passkeyBegin()
	if signIn.Options.RPID != "localhost" || signIn.Options.UserVerification != "required" || len(signIn.Options.AllowCredentials) != 0 {
		t.Fatalf("sign-in options %+v", signIn.Options)
	}
	assertion := key.assertion(signIn.Options.Challenge)
	w = f.passkeyFinish(signIn.Ceremony, assertion)
	cookie := sessionCookieOf(w)
	if w.Code != 200 || cookie == nil {
		t.Fatalf("passkey sign-in: %d %s", w.Code, w.Body.String())
	}
	if account := decode[Account](t, w.Body.Bytes()); account.Email != f.email {
		t.Fatalf("signed in as %+v", account)
	}
	if w := f.request(http.MethodGet, "/api/auth/me", nil, cookie, ""); w.Code != 200 {
		t.Fatalf("me with the passkey session: %d", w.Code)
	}
	var label string
	var signCount int64
	if err := f.pool.QueryRow(context.Background(), `SELECT s.device_label, p.sign_count FROM sessions s JOIN passkeys p ON p.user_id = s.user_id WHERE s.user_id = $1 ORDER BY s.id DESC LIMIT 1`, f.userID).Scan(&label, &signCount); err != nil || label != "Safari on iPhone" || signCount != 1 {
		t.Fatalf("session label %q sign count %d: %v", label, signCount, err)
	}
	if listed := f.passkeys(); len(listed) != 1 || listed[0].LastUsedAt == nil || !listed[0].LastUsedAt.Equal(f.now()) {
		t.Fatalf("listed after sign-in %+v", listed)
	}
	if w := f.passkeyFinish(signIn.Ceremony, key.assertion(signIn.Options.Challenge)); w.Code != 400 || errorCode(t, w) != "passkey_expired" || sessionCookieOf(w) != nil {
		t.Fatalf("replayed ceremony: %d %s", w.Code, w.Body.String())
	}
}

func TestPasskeySignInSkipsTwoFactor(t *testing.T) {
	f := newPasskeyFixture(t)
	c := &twoFactorClient{f: f.sessionsFixture, email: f.email, password: passkeyPassword}
	c.turnOn(f.cookie)
	key := newSoftKey(t)
	f.add(key)
	if status, code, _ := c.signIn(""); status != 401 || code != "two_factor_required" {
		t.Fatalf("password alone: %d %s", status, code)
	}
	if w := f.passkeySignIn(key); w.Code != 200 || sessionCookieOf(w) == nil {
		t.Fatalf("passkey sign-in with two-factor on: %d %s", w.Code, w.Body.String())
	}
}

func TestPasskeySignInRefusals(t *testing.T) {
	f := newPasskeyFixture(t)
	key := newSoftKey(t)
	f.add(key)
	other := f.passkeyAccount()
	otherKey := newSoftKey(t)
	other.add(otherKey)

	badSignature := func(challenge string) map[string]any {
		credential := key.assertion(challenge)
		response := credential["response"].(map[string]any)
		signature := unb64(t, response["signature"].(string))
		signature[len(signature)-1] ^= 0xff
		response["signature"] = b64(signature)
		return credential
	}
	begun := f.passkeyBegin()
	reference := f.passkeyFinish(begun.Ceremony, badSignature(begun.Options.Challenge))
	if reference.Code != 401 || errorCode(t, reference) != "passkey_failed" {
		t.Fatalf("bad signature: %d %s", reference.Code, reference.Body.String())
	}

	stranger := newSoftKey(t)
	stranger.handle = key.handle
	for _, tc := range []struct {
		name  string
		build func(challenge string) map[string]any
	}{
		{"unknown credential", stranger.assertion},
		{"another account's handle", func(challenge string) map[string]any {
			credential := key.assertion(challenge)
			credential["response"].(map[string]any)["userHandle"] = b64(otherKey.handle)
			return credential
		}},
		{"another port", func(challenge string) map[string]any {
			key.origin = "http://localhost:4319"
			defer func() { key.origin = passkeyOrigin }()
			return key.assertion(challenge)
		}},
		{"another site", func(challenge string) map[string]any {
			key.origin = "https://dearo.example"
			defer func() { key.origin = passkeyOrigin }()
			return key.assertion(challenge)
		}},
		{"another RP ID", func(challenge string) map[string]any {
			key.rpID = "dearo.example"
			defer func() { key.rpID = "localhost" }()
			return key.assertion(challenge)
		}},
		{"no user verification", func(challenge string) map[string]any {
			key.flags = flagUP
			defer func() { key.flags = flagUP | flagUV }()
			return key.assertion(challenge)
		}},
		{"a registration's client data", func(challenge string) map[string]any {
			key.kind = "webauthn.create"
			defer func() { key.kind = "" }()
			return key.assertion(challenge)
		}},
		{"another challenge", func(string) map[string]any {
			return key.assertion(b64(bytes.Repeat([]byte{7}, 32)))
		}},
		{"a different backup eligibility", func(challenge string) map[string]any {
			key.synced = true
			defer func() { key.synced = false }()
			return key.assertion(challenge)
		}},
	} {
		begun := f.passkeyBegin()
		w := f.passkeyFinish(begun.Ceremony, tc.build(begun.Options.Challenge))
		if w.Code != 401 || w.Body.String() != reference.Body.String() || sessionCookieOf(w) != nil {
			t.Errorf("%s: %d %s", tc.name, w.Code, w.Body.String())
		}
	}

	begun = f.passkeyBegin()
	f.advance(passkeyCeremonyLifetime + time.Second)
	if w := f.passkeyFinish(begun.Ceremony, key.assertion(begun.Options.Challenge)); w.Code != 400 || errorCode(t, w) != "passkey_expired" {
		t.Fatalf("expired ceremony: %d %s", w.Code, w.Body.String())
	}
	if w := f.passkeyFinish("not-a-ceremony", key.assertion(begun.Options.Challenge)); w.Code != 400 || errorCode(t, w) != "passkey_expired" {
		t.Fatalf("unknown ceremony: %d %s", w.Code, w.Body.String())
	}
	if n := f.count(`SELECT count(*) FROM sessions WHERE user_id = $1`, f.userID); n != 1 {
		t.Fatalf("refused attempts left %d sessions, want only the password one", n)
	}
	if w := f.passkeySignIn(key); w.Code != 200 {
		t.Fatalf("the right passkey after the refusals: %d %s", w.Code, w.Body.String())
	}
}

func TestPasskeySignCounter(t *testing.T) {
	f := newPasskeyFixture(t)
	key := newSoftKey(t)
	f.add(key)
	for i := 0; i < 2; i++ {
		if w := f.passkeySignIn(key); w.Code != 200 {
			t.Fatalf("sign-in %d: %d %s", i+1, w.Code, w.Body.String())
		}
	}
	key.count = 0
	if w := f.passkeySignIn(key); w.Code != 401 || errorCode(t, w) != "passkey_failed" {
		t.Fatalf("counter went back: %d %s", w.Code, w.Body.String())
	}
	key.count = 0
	key.counting = false
	if w := f.passkeySignIn(key); w.Code != 401 {
		t.Fatalf("counter dropped to 0: %d %s", w.Code, w.Body.String())
	}
	if n := f.count(`SELECT sign_count FROM passkeys WHERE user_id = $1`, f.userID); n != 2 {
		t.Fatalf("stored counter %d, want 2", n)
	}

	synced := newSoftKey(t)
	synced.counting = false
	synced.synced = true
	added := f.add(synced)
	if !added.Synced {
		t.Fatalf("a backed-up passkey reads as not synced: %+v", added)
	}
	for i := 0; i < 2; i++ {
		if w := f.passkeySignIn(synced); w.Code != 200 {
			t.Fatalf("0/0 sign-in %d: %d %s", i+1, w.Code, w.Body.String())
		}
	}
}

func TestPasskeySignInNeedsVerifiedEmail(t *testing.T) {
	f := newPasskeyFixture(t)
	key := newSoftKey(t)
	f.add(key)
	if _, err := f.pool.Exec(context.Background(), `UPDATE users SET email_verified_at = NULL WHERE id = $1`, f.userID); err != nil {
		t.Fatal(err)
	}
	before := f.count(`SELECT count(*) FROM sessions WHERE user_id = $1`, f.userID)
	if w := f.passkeySignIn(key); w.Code != 403 || errorCode(t, w) != "email_unverified" || sessionCookieOf(w) != nil {
		t.Fatalf("unverified: %d %s", w.Code, w.Body.String())
	}
	if after := f.count(`SELECT count(*) FROM sessions WHERE user_id = $1`, f.userID); after != before {
		t.Fatalf("sessions %d, want %d", after, before)
	}
}

func TestPasskeyRegistrationRefusals(t *testing.T) {
	f := newPasskeyFixture(t)
	other := f.passkeyAccount()
	for _, tc := range []struct {
		name  string
		build func(k *softKey, challenge string) map[string]any
	}{
		{"another origin", func(k *softKey, challenge string) map[string]any {
			k.origin = "https://dearo.example"
			return k.attestation(challenge)
		}},
		{"another RP ID", func(k *softKey, challenge string) map[string]any {
			k.rpID = "dearo.example"
			return k.attestation(challenge)
		}},
		{"no user verification", func(k *softKey, challenge string) map[string]any {
			k.flags = flagUP
			return k.attestation(challenge)
		}},
		{"an assertion's client data", func(k *softKey, challenge string) map[string]any {
			k.kind = "webauthn.get"
			return k.attestation(challenge)
		}},
	} {
		_, begun := f.registerBegin(passkeyPassword)
		key := newSoftKey(t)
		if w := f.registerFinish(begun.Ceremony, tc.build(key, begun.Options.Challenge)); w.Code != 400 || errorCode(t, w) != "passkey_failed" {
			t.Errorf("%s: %d %s", tc.name, w.Code, w.Body.String())
		}
	}

	_, first := f.registerBegin(passkeyPassword)
	_, second := f.registerBegin(passkeyPassword)
	if w := f.registerFinish(first.Ceremony, newSoftKey(t).attestation(first.Options.Challenge)); w.Code != 400 || errorCode(t, w) != "passkey_expired" {
		t.Fatalf("a replaced ceremony: %d %s", w.Code, w.Body.String())
	}
	if w := other.registerFinish(second.Ceremony, newSoftKey(t).attestation(second.Options.Challenge)); w.Code != 400 || errorCode(t, w) != "passkey_expired" {
		t.Fatalf("another account's ceremony: %d %s", w.Code, w.Body.String())
	}
	_, third := f.registerBegin(passkeyPassword)
	f.advance(passkeyCeremonyLifetime + time.Second)
	if w := f.registerFinish(third.Ceremony, newSoftKey(t).attestation(third.Options.Challenge)); w.Code != 400 || errorCode(t, w) != "passkey_expired" {
		t.Fatalf("an expired ceremony: %d %s", w.Code, w.Body.String())
	}
	if n := f.count(`SELECT count(*) FROM passkeys WHERE user_id = ANY($1)`, []int64{f.userID, other.userID}); n != 0 {
		t.Fatalf("refused registrations stored %d passkeys", n)
	}
}

func TestPasskeyLimitRenameAndRemove(t *testing.T) {
	f := newPasskeyFixture(t)
	other := f.passkeyAccount()
	keys := make([]*softKey, passkeyMax)
	var first Passkey
	for i := range keys {
		keys[i] = newSoftKey(t)
		added := f.add(keys[i])
		if i == 0 {
			first = added
		}
	}
	if w, _ := f.registerBegin(passkeyPassword); w.Code != 409 || errorCode(t, w) != "passkey_limit" {
		t.Fatalf("an 11th passkey: %d %s", w.Code, w.Body.String())
	}

	rename := func(p *passkeyFixture, id, name string) *httptest.ResponseRecorder {
		return p.request(http.MethodPut, "/api/account/passkeys/"+id, map[string]string{"name": name}, p.cookie, "")
	}
	w := rename(f, first.ID, "  Work laptop  ")
	if w.Code != 200 || decode[struct{ Passkey Passkey }](t, w.Body.Bytes()).Passkey.Name != "Work laptop" {
		t.Fatalf("rename: %d %s", w.Code, w.Body.String())
	}
	for _, bad := range []string{"", "   ", strings.Repeat("a", passkeyNameMax+1), "tab\there"} {
		if w := rename(f, first.ID, bad); w.Code != 400 || errorCode(t, w) != "invalid_input" {
			t.Errorf("rename to %q: %d %s", bad, w.Code, w.Body.String())
		}
	}
	if w := rename(f, "not-a-number", "Laptop"); w.Code != 404 {
		t.Fatalf("a non-numeric id: %d", w.Code)
	}
	if w := rename(other, first.ID, "Mine now"); w.Code != 404 || errorCode(t, w) != "not_found" {
		t.Fatalf("another account renaming: %d %s", w.Code, w.Body.String())
	}
	remove := func(p *passkeyFixture, id, password string) *httptest.ResponseRecorder {
		return p.request(http.MethodDelete, "/api/account/passkeys/"+id, map[string]string{"password": password}, p.cookie, "")
	}
	if w := remove(other, first.ID, passkeyPassword); w.Code != 404 {
		t.Fatalf("another account removing: %d %s", w.Code, w.Body.String())
	}
	if listed := f.passkeys(); len(listed) != passkeyMax || listed[0].Name != "Work laptop" {
		t.Fatalf("after the other account's attempts: %+v", listed)
	}

	w = f.passkeySignIn(keys[0])
	passkeySession := sessionCookieOf(w)
	if passkeySession == nil {
		t.Fatalf("sign-in before removal: %d %s", w.Code, w.Body.String())
	}
	if w := remove(f, first.ID, secret("wrong password 12345")); w.Code != 401 || errorCode(t, w) != "invalid_credentials" {
		t.Fatalf("remove with a wrong password: %d %s", w.Code, w.Body.String())
	}
	if w := remove(f, first.ID, passkeyPassword); w.Code != 204 {
		t.Fatalf("remove: %d %s", w.Code, w.Body.String())
	}
	if w := remove(f, first.ID, passkeyPassword); w.Code != 404 {
		t.Fatalf("remove twice: %d", w.Code)
	}
	if w := f.request(http.MethodGet, "/api/auth/me", nil, passkeySession, ""); w.Code != 200 {
		t.Fatalf("removing the passkey ended its session: %d", w.Code)
	}
	if w := f.passkeySignIn(keys[0]); w.Code != 401 || errorCode(t, w) != "passkey_failed" {
		t.Fatalf("a removed passkey: %d %s", w.Code, w.Body.String())
	}
	if w, _ := f.registerBegin(passkeyPassword); w.Code != 200 {
		t.Fatalf("begin after a removal: %d %s", w.Code, w.Body.String())
	}
}

func (f *passkeyFixture) passkeyRows() int {
	f.t.Helper()
	return f.count(`SELECT count(*) FROM passkeys WHERE user_id = $1`, f.userID) + f.count(`SELECT count(*) FROM passkey_ceremonies WHERE user_id = $1`, f.userID)
}

func TestPasswordChangeRemovesPasskeys(t *testing.T) {
	f := newPasskeyFixture(t)
	key := newSoftKey(t)
	f.add(key)
	f.registerBegin(passkeyPassword)
	if w := f.request(http.MethodPut, "/api/account/password", map[string]string{"currentPassword": passkeyPassword, "newPassword": secret("a brand new password 456")}, f.cookie, ""); w.Code != 204 {
		t.Fatalf("change password: %d %s", w.Code, w.Body.String())
	}
	if n := f.passkeyRows(); n != 0 {
		t.Fatalf("a password change left %d passkey rows", n)
	}
	if w := f.passkeySignIn(key); w.Code != 401 {
		t.Fatalf("a passkey after a password change: %d %s", w.Code, w.Body.String())
	}
}

func TestPasswordResetRemovesPasskeys(t *testing.T) {
	f := newPasskeyFixture(t)
	key := newSoftKey(t)
	f.add(key)
	f.registerBegin(passkeyPassword)
	raw, hash, err := randomToken()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO account_tokens (token_hash, user_id, purpose, expires_at) VALUES ($1, $2, 'reset', $3)`, hash[:], f.userID, f.now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if w := f.request(http.MethodPost, "/api/auth/reset-password", map[string]string{"token": raw, "password": secret("a brand new password 456")}, nil, ""); w.Code != 204 {
		t.Fatalf("reset: %d %s", w.Code, w.Body.String())
	}
	if n := f.passkeyRows(); n != 0 {
		t.Fatalf("a password reset left %d passkey rows", n)
	}
	if w := f.passkeySignIn(key); w.Code != 401 {
		t.Fatalf("a passkey after a password reset: %d %s", w.Code, w.Body.String())
	}
}

func waitForLockWait(t *testing.T, pool *pgxpool.Pool, query string) {
	t.Helper()
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); time.Sleep(10 * time.Millisecond) {
		var waiting bool
		if err := pool.QueryRow(context.Background(), `SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE $1)`, query).Scan(&waiting); err != nil {
			t.Fatal(err)
		}
		if waiting {
			return
		}
	}
	t.Fatalf("no statement waited on a lock: %s", query)
}

func (f *passkeyFixture) openPasswordChange() pgx.Tx {
	f.t.Helper()
	ctx := context.Background()
	change, err := f.pool.Begin(ctx)
	if err != nil {
		f.t.Fatal(err)
	}
	f.t.Cleanup(func() { _ = change.Rollback(ctx) })
	if _, err := change.Exec(ctx, `UPDATE users SET password_hash = password_hash WHERE id = $1`, f.userID); err != nil {
		f.t.Fatal(err)
	}
	return change
}

func (f *passkeyFixture) finishPasswordChange(change pgx.Tx) {
	f.t.Helper()
	ctx := context.Background()
	if err := removePasskeys(ctx, change, f.userID); err != nil {
		f.t.Fatalf("remove passkeys: %v", err)
	}
	if _, err := change.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1`, f.userID); err != nil {
		f.t.Fatal(err)
	}
	if err := change.Commit(ctx); err != nil {
		f.t.Fatal(err)
	}
}

func TestPasskeySignInDuringAPasswordChangeIsRefused(t *testing.T) {
	f := newPasskeyFixture(t)
	key := newSoftKey(t)
	f.add(key)
	change := f.openPasswordChange()
	begun := f.passkeyBegin()
	assertion := key.assertion(begun.Options.Challenge)
	done := make(chan *httptest.ResponseRecorder, 1)
	go func() { done <- f.passkeyFinish(begun.Ceremony, assertion) }()
	waitForLockWait(t, f.pool, "INSERT INTO sessions%")
	f.finishPasswordChange(change)
	if w := <-done; w.Code != 401 || sessionCookieOf(w) != nil {
		t.Fatalf("a passkey sign-in during a password change: %d %s", w.Code, w.Body.String())
	}
	if n := f.count(`SELECT count(*) FROM sessions WHERE user_id = $1`, f.userID) + f.passkeyRows(); n != 0 {
		t.Fatalf("the password change left %d session or passkey rows", n)
	}
}

func TestPasskeyRegistrationDuringAPasswordChangeIsRefused(t *testing.T) {
	f := newPasskeyFixture(t)
	w, begun := f.registerBegin(passkeyPassword)
	if w.Code != 200 {
		t.Fatalf("register begin: %d %s", w.Code, w.Body.String())
	}
	key := newSoftKey(t)
	key.handle = unb64(t, begun.Options.User.ID)
	attestation := key.attestation(begun.Options.Challenge)
	change := f.openPasswordChange()
	done := make(chan *httptest.ResponseRecorder, 1)
	go func() { done <- f.registerFinish(begun.Ceremony, attestation) }()
	waitForLockWait(t, f.pool, "%FROM users WHERE id = $1 FOR UPDATE")
	f.finishPasswordChange(change)
	if w := <-done; w.Code != 401 {
		t.Fatalf("a passkey registration during a password change: %d %s", w.Code, w.Body.String())
	}
	if n := f.passkeyRows(); n != 0 {
		t.Fatalf("the password change left %d passkey rows", n)
	}
}

func TestPasskeysGoWithTheAccount(t *testing.T) {
	f := newPasskeyFixture(t)
	key := newSoftKey(t)
	f.add(key)
	f.registerBegin(passkeyPassword)
	if n := f.count(`SELECT count(*) FROM passkey_ceremonies WHERE user_id = $1`, f.userID); n != 1 {
		t.Fatalf("pending registrations %d", n)
	}
	if w := f.request(http.MethodDelete, "/api/account", map[string]string{"password": passkeyPassword}, f.cookie, ""); w.Code != 204 {
		t.Fatalf("delete account: %d %s", w.Code, w.Body.String())
	}
	if n := f.passkeyRows(); n != 0 {
		t.Fatalf("account deletion left %d passkey rows", n)
	}
	if w := f.passkeySignIn(key); w.Code != 401 {
		t.Fatalf("a deleted account's passkey: %d %s", w.Code, w.Body.String())
	}
}

func TestPurgeExpiredDropsPasskeyCeremonies(t *testing.T) {
	f := newPasskeyFixture(t)
	f.registerBegin(passkeyPassword)
	signIn := f.passkeyBegin()
	digest, _ := tokenDigest(signIn.Ceremony)
	f.advance(passkeyCeremonyLifetime + time.Second)
	live := f.passkeyBegin()
	liveDigest, _ := tokenDigest(live.Ceremony)
	if _, err := f.service.PurgeExpired(context.Background()); err != nil {
		t.Fatal(err)
	}
	if n := f.count(`SELECT count(*) FROM passkey_ceremonies WHERE token_hash = $1 OR user_id = $2`, digest, f.userID); n != 0 {
		t.Fatalf("expired ceremonies left: %d", n)
	}
	if n := f.count(`SELECT count(*) FROM passkey_ceremonies WHERE token_hash = $1`, liveDigest); n != 1 {
		t.Fatalf("the live ceremony was purged")
	}
}

func TestPasskeysAreOffForAnIPAddressOrigin(t *testing.T) {
	f := newSessionsFixture(t).passkeyAccount()
	if f.service.PasskeysOn() {
		t.Fatal("passkeys on for an IP address origin")
	}
	for _, path := range []string{"/api/auth/passkey/begin", "/api/auth/passkey/finish", "/api/account/passkeys/begin", "/api/account/passkeys/finish"} {
		if w := f.request(http.MethodPost, path, map[string]any{}, f.cookie, ""); w.Code != 404 || errorCode(t, w) != "passkeys_unavailable" {
			t.Errorf("%s: %d %s", path, w.Code, w.Body.String())
		}
	}
	if listed := f.passkeys(); len(listed) != 0 {
		t.Fatalf("list %+v", listed)
	}
	for origin, on := range map[string]bool{"http://127.0.0.1:4318": false, "http://[::1]:4318": false, "http://localhost:4318": true, "https://dearo.example": true} {
		rp, err := relyingParty(origin)
		if err != nil || (rp != nil) != on {
			t.Errorf("%s: on=%v err=%v", origin, rp != nil, err)
		}
	}
	rp, _ := relyingParty("https://dearo.example")
	if rp.Config.RPID != "dearo.example" || len(rp.Config.RPOrigins) != 1 || rp.Config.RPOrigins[0] != "https://dearo.example" {
		t.Fatalf("relying party %+v", rp.Config)
	}
}

func TestPasskeySignInLimitsAndBodies(t *testing.T) {
	f := newSessionsFixtureAt(t, passkeyOrigin)
	for i := 0; i < passkeyIPMax; i++ {
		f.passkeyBegin()
	}
	if w := f.request(http.MethodPost, "/api/auth/passkey/begin", map[string]any{}, nil, ""); w.Code != 429 {
		t.Fatalf("begin past the limit: %d", w.Code)
	}
	finish := func(credential any) *httptest.ResponseRecorder {
		return f.request(http.MethodPost, "/api/auth/passkey/finish", map[string]any{"ceremony": "ceremony", "credential": credential}, nil, "")
	}
	if w := finish(strings.Repeat("a", passkeyBodyMax)); w.Code != 400 || errorCode(t, w) != "invalid_input" {
		t.Fatalf("a body over 16 KiB: %d %s", w.Code, w.Body.String())
	}
	if w := finish(strings.Repeat("a", authBodyMax)); w.Code != 400 || errorCode(t, w) != "passkey_expired" {
		t.Fatalf("a body over 8 KiB and under 16 KiB: %d %s", w.Code, w.Body.String())
	}
	for i := 1; i < passkeyIPMax; i++ {
		f.passkeyFinish("ceremony", map[string]any{})
	}
	if w := f.passkeyFinish("ceremony", map[string]any{}); w.Code != 429 {
		t.Fatalf("finish past the limit: %d %s", w.Code, w.Body.String())
	}
	if w := f.request(http.MethodPost, "/api/auth/passkey/begin", map[string]any{}, nil, ""); w.Code != 429 {
		t.Fatalf("begin is still limited: %d", w.Code)
	}
	r := httptest.NewRequest(http.MethodPost, "/api/auth/passkey/begin", strings.NewReader("{}"))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Origin", "https://dearo.example")
	w := httptest.NewRecorder()
	f.mux.ServeHTTP(w, r)
	if w.Code != 403 {
		t.Fatalf("a foreign Origin: %d", w.Code)
	}
}

func TestDefaultPasskeyName(t *testing.T) {
	for _, tc := range []struct {
		agent      string
		attachment protocol.AuthenticatorAttachment
		want       string
	}{
		{windowsChrome, protocol.Platform, "Passkey on Windows"},
		{iPhoneSafari, "", "Passkey on iPhone"},
		{androidFirefox, protocol.CrossPlatform, "Security key or phone"},
		{"curl/8.0", protocol.Platform, "Passkey"},
		{"", "", "Passkey"},
	} {
		if got := defaultPasskeyName(tc.agent, tc.attachment); got != tc.want {
			t.Errorf("%q %q: %q, want %q", tc.agent, tc.attachment, got, tc.want)
		}
		if validPasskeyName(defaultPasskeyName(tc.agent, tc.attachment)) == "" {
			t.Errorf("default name for %q is not a valid name", tc.agent)
		}
	}
	for value, want := range map[string]string{" Work ": "Work", strings.Repeat("é", passkeyNameMax): strings.Repeat("é", passkeyNameMax), "line\nbreak": "", "\u0000": "", "\xff": ""} {
		if got := validPasskeyName(value); got != want {
			t.Errorf("validPasskeyName(%q) = %q, want %q", value, got, want)
		}
	}
	if got := storedTransports([]protocol.AuthenticatorTransport{"usb", "usb", "carrier-pigeon", "internal"}); strings.Join(got, ",") != "usb,internal" {
		t.Fatalf("transports %v", got)
	}
}
