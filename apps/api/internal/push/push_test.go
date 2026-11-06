package push

import (
	"context"
	"crypto/ecdsa"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

var fixed = time.Date(2026, 11, 5, 12, 0, 0, 0, time.UTC)

func newSender(t *testing.T) (Sender, *ecdsa.PrivateKey) {
	t.Helper()
	pub, priv, err := GenerateVAPIDKeys(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	key, err := ParseKeys(pub, priv)
	if err != nil {
		t.Fatal(err)
	}
	return Sender{Client: NewClient(), Now: func() time.Time { return fixed }, PublicKey: pub,
		Subject: "mailto:ops@example.test", Key: key}, key
}

func decode(t *testing.T, s string) []byte {
	t.Helper()
	b, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// AC-14
func TestSenderPostsEmptyVAPIDRequest(t *testing.T) {
	var got *http.Request
	var body []byte
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r
		body, _ = io.ReadAll(r.Body)
		w.WriteHeader(http.StatusCreated)
	}))
	defer server.Close()
	sender, key := newSender(t)

	status, err := sender.Send(context.Background(), server.URL+"/push/abc")
	if err != nil || status != 201 {
		t.Fatalf("Send = %d, %v; want 201, nil", status, err)
	}
	if got.Method != "POST" || len(body) != 0 || got.ContentLength != 0 {
		t.Fatalf("method %s, body %d bytes, ContentLength %d; want an empty POST", got.Method, len(body), got.ContentLength)
	}
	if got.Header.Get("TTL") != "3600" || got.Header.Get("Urgency") != "normal" {
		t.Fatalf("TTL %q, Urgency %q", got.Header.Get("TTL"), got.Header.Get("Urgency"))
	}
	m := regexp.MustCompile(`^vapid t=([^,]+), k=(.+)$`).FindStringSubmatch(got.Header.Get("Authorization"))
	if m == nil || m[2] != sender.PublicKey {
		t.Fatalf("Authorization %q does not match with k == PublicKey", got.Header.Get("Authorization"))
	}
	parts := strings.Split(m[1], ".")
	if len(parts) != 3 {
		t.Fatalf("JWT has %d parts", len(parts))
	}
	if h := string(decode(t, parts[0])); h != `{"typ":"JWT","alg":"ES256"}` {
		t.Fatalf("header %s", h)
	}
	var claims struct {
		Aud string `json:"aud"`
		Exp int64  `json:"exp"`
		Sub string `json:"sub"`
	}
	if err := json.Unmarshal(decode(t, parts[1]), &claims); err != nil {
		t.Fatal(err)
	}
	if claims.Aud != server.URL || claims.Exp != fixed.Add(12*time.Hour).Unix() || claims.Sub != sender.Subject {
		t.Fatalf("claims %+v", claims)
	}
	sig := decode(t, parts[2])
	if len(sig) != 64 {
		t.Fatalf("signature is %d bytes", len(sig))
	}
	digest := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if !ecdsa.Verify(&key.PublicKey, digest[:], new(big.Int).SetBytes(sig[:32]), new(big.Int).SetBytes(sig[32:])) {
		t.Fatal("signature does not verify")
	}
}

func TestSenderDoesNotFollowRedirects(t *testing.T) {
	var hits atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.Header().Set("Location", "/elsewhere")
		w.WriteHeader(http.StatusFound)
	}))
	defer server.Close()
	sender, _ := newSender(t)

	status, err := sender.Send(context.Background(), server.URL+"/push/abc")
	if err != nil || status != 302 || hits.Load() != 1 {
		t.Fatalf("Send = %d, %v with %d hits; want 302, nil, 1", status, err, hits.Load())
	}
}

func TestSendErrorHidesEndpoint(t *testing.T) {
	server := httptest.NewServer(http.NotFoundHandler())
	endpoint := server.URL + "/push/secret"
	server.Close()
	sender, _ := newSender(t)

	status, err := sender.Send(context.Background(), endpoint)
	if err == nil || status != 0 {
		t.Fatalf("Send = %d, %v; want an error", status, err)
	}
	if strings.Contains(err.Error(), server.URL) || strings.Contains(err.Error(), "secret") {
		t.Fatalf("error leaks the endpoint: %v", err)
	}
}

func TestParseKeysRejectsMismatch(t *testing.T) {
	pub1, priv1, _ := GenerateVAPIDKeys(rand.Reader)
	pub2, priv2, _ := GenerateVAPIDKeys(rand.Reader)
	if _, err := ParseKeys(pub1, priv1); err != nil {
		t.Fatal(err)
	}
	enc := base64.RawURLEncoding.EncodeToString
	for name, pair := range map[string][2]string{
		"mismatched pair":   {pub1, priv2},
		"31-byte private":   {pub2, enc(make([]byte, 31))},
		"64-byte public":    {enc(make([]byte, 64)), priv2},
		"public not base64": {"!!", priv2},
		"secret not base64": {pub2, "!!"},
	} {
		if _, err := ParseKeys(pair[0], pair[1]); err == nil {
			t.Errorf("%s: ParseKeys succeeded", name)
		}
	}
}
