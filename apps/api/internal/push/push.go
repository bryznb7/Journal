// Package push sends empty Web Push requests signed with VAPID, using only the standard library.
package push

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"time"
)

var b64 = base64.RawURLEncoding

// GenerateVAPIDKeys returns a new P-256 key pair as unpadded base64url: 65-byte public, 32-byte private.
func GenerateVAPIDKeys(random io.Reader) (public, private string, err error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), random)
	if err != nil {
		return "", "", err
	}
	pub, err := key.PublicKey.Bytes()
	if err != nil {
		return "", "", err
	}
	priv, err := key.Bytes()
	if err != nil {
		return "", "", err
	}
	return b64.EncodeToString(pub), b64.EncodeToString(priv), nil
}

// ParseKeys decodes a key pair and checks that the public key belongs to the private key.
func ParseKeys(public, private string) (*ecdsa.PrivateKey, error) {
	pub, err := b64.DecodeString(public)
	if err != nil {
		return nil, errors.New("VAPID public key is not base64url")
	}
	priv, err := b64.DecodeString(private)
	if err != nil {
		return nil, errors.New("VAPID private key is not base64url")
	}
	key, err := ecdsa.ParseRawPrivateKey(elliptic.P256(), priv)
	if err != nil {
		return nil, errors.New("VAPID private key is not a P-256 key")
	}
	if _, err := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), pub); err != nil {
		return nil, errors.New("VAPID public key is not an uncompressed P-256 key")
	}
	derived, err := key.PublicKey.Bytes()
	if err != nil || !bytes.Equal(derived, pub) {
		return nil, errors.New("VAPID public key does not match the private key")
	}
	return key, nil
}

// NewClient never follows redirects and gives up after ten seconds.
func NewClient() *http.Client {
	return &http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

type Sender struct {
	Client    *http.Client
	Now       func() time.Time
	PublicKey string
	Subject   string
	Key       *ecdsa.PrivateKey
}

// Send posts an empty, VAPID-signed push to endpoint and returns the push service's status code.
func (s Sender) Send(ctx context.Context, endpoint string) (int, error) {
	u, err := url.Parse(endpoint)
	if err != nil {
		return 0, errors.New("invalid push endpoint")
	}
	header := []byte(`{"typ":"JWT","alg":"ES256"}`)
	claims, _ := json.Marshal(struct {
		Aud string `json:"aud"`
		Exp int64  `json:"exp"`
		Sub string `json:"sub"`
	}{u.Scheme + "://" + u.Host, s.Now().Add(12 * time.Hour).Unix(), s.Subject})
	signing := b64.EncodeToString(header) + "." + b64.EncodeToString(claims)
	digest := sha256.Sum256([]byte(signing))
	r, ss, err := ecdsa.Sign(rand.Reader, s.Key, digest[:])
	if err != nil {
		return 0, err
	}
	sig := make([]byte, 64)
	r.FillBytes(sig[:32])
	ss.FillBytes(sig[32:])

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, nil)
	if err != nil {
		return 0, errors.New("invalid push endpoint")
	}
	req.Header.Set("TTL", "3600")
	req.Header.Set("Urgency", "normal")
	req.Header.Set("Authorization", "vapid t="+signing+"."+b64.EncodeToString(sig)+", k="+s.PublicKey)
	resp, err := s.Client.Do(req)
	if err != nil {
		// url.Error carries the endpoint, which must never reach a log.
		var urlError *url.Error
		if errors.As(err, &urlError) {
			err = urlError.Err
		}
		return 0, err
	}
	resp.Body.Close()
	return resp.StatusCode, nil
}
