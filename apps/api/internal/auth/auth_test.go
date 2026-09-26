package auth

import (
	"bytes"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestPasswordAndToken(t *testing.T) {
	hash, err := hashPassword("correct horse battery staple")
	if err != nil || !verifyPassword("correct horse battery staple", hash) || verifyPassword("wrong password", hash) {
		t.Fatalf("password hash did not verify safely: %v", err)
	}
	if _, err := hashPassword("short"); err == nil {
		t.Fatal("short password accepted")
	}
	a, digestA, err := randomToken()
	if err != nil {
		t.Fatal(err)
	}
	b, digestB, err := randomToken()
	if err != nil || a == b || bytes.Equal(digestA[:], digestB[:]) {
		t.Fatal("tokens repeated")
	}
	parsed, ok := tokenDigest(a)
	if !ok || !bytes.Equal(parsed, digestA[:]) {
		t.Fatal("token digest mismatch")
	}
}

func TestMutationOriginAndLimit(t *testing.T) {
	now := time.Date(2026, 9, 26, 0, 0, 0, 0, time.UTC)
	service := New(nil, "http://127.0.0.1:4318", nil, func() time.Time { return now }, slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil)))
	request := httptest.NewRequest(http.MethodPost, "/api/auth/sign-in", nil)
	if service.validOrigin(request) {
		t.Fatal("missing mutation origin accepted")
	}
	request.Header.Set("Origin", "http://127.0.0.1:4318")
	if !service.validOrigin(request) {
		t.Fatal("same origin rejected")
	}
	for range 10 {
		if service.limited("login:test") {
			t.Fatal("limited too soon")
		}
	}
	if !service.limited("login:test") {
		t.Fatal("limit not enforced")
	}
	now = now.Add(16 * time.Minute)
	if service.limited("login:test") {
		t.Fatal("limit did not expire")
	}
}
