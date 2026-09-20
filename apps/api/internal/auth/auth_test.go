package auth

import (
	"bytes"
	"context"
	"crypto/x509"
	"encoding/pem"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/clerk/clerk-sdk-go/v2/clerktest"
	clerkhttp "github.com/clerk/clerk-sdk-go/v2/http"
)

func TestSessionTokenPrefersBearerThenCookie(t *testing.T) {
	for _, tc := range []struct{ header, cookie, want string }{
		{"Bearer header-token", "cookie-token", "header-token"},
		{"", "cookie-token", "cookie-token"},
		{"Basic credentials", "cookie-token", "cookie-token"},
		{"Bearer ", "cookie-token", "cookie-token"},
		{"", "", ""},
	} {
		request := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
		request.Header.Set("Authorization", tc.header)
		if tc.cookie != "" {
			request.AddCookie(&http.Cookie{Name: "__session", Value: tc.cookie})
		}
		if got := sessionToken(request); got != tc.want {
			t.Errorf("header %q, cookie %q: token = %q, want %q", tc.header, tc.cookie, got, tc.want)
		}
	}
}

func TestNewRejectsMissingAndMalformedTokens(t *testing.T) {
	for _, token := range []string{"", "invalid-token"} {
		request := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
		request.Header.Set("Authorization", "Bearer "+token)
		resolve := func(context.Context, string, time.Time) (int64, error) {
			t.Fatal("unauthenticated request reached resolver")
			return 0, nil
		}
		handler := New("sk_test_unused", "https://journal.example", resolve, time.Now, slog.Default())(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
			t.Fatal("unauthenticated request reached protected handler")
		}))
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		assertError(t, response, http.StatusUnauthorized, "UNAUTHENTICATED", "Sign in required.")
	}
}

func TestVerifiedSessionResolvesInternalPrincipal(t *testing.T) {
	const origin = "https://journal.example"
	now := time.Date(2026, 9, 20, 10, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		name, method, origin, subject, azp            string
		cookie, invalidBearer, expired, resolverError bool
		status                                        int
	}{
		{name: "bearer", method: http.MethodGet, subject: "user_clerk", azp: origin, status: 204},
		{name: "cookie", method: http.MethodGet, subject: "user_clerk", azp: origin, cookie: true, status: 204},
		{name: "bad bearer overrides valid cookie", method: http.MethodGet, subject: "user_clerk", azp: origin, cookie: true, invalidBearer: true, status: 401},
		{name: "wrong authorized party", method: http.MethodGet, subject: "user_clerk", azp: "https://attacker.example", status: 401},
		{name: "absent authorized party", method: http.MethodGet, subject: "user_clerk", status: 401},
		{name: "origin prefix is not exact", method: http.MethodGet, subject: "user_clerk", azp: origin + ".attacker.example", status: 401},
		{name: "missing subject", method: http.MethodGet, azp: origin, status: 401},
		{name: "blank subject", method: http.MethodGet, subject: " \t", azp: origin, status: 401},
		{name: "expired token", method: http.MethodGet, subject: "user_clerk", azp: origin, expired: true, status: 401},
		{name: "post missing origin", method: http.MethodPost, subject: "user_clerk", azp: origin, status: 403},
		{name: "put wrong origin", method: http.MethodPut, origin: "https://attacker.example", subject: "user_clerk", azp: origin, status: 403},
		{name: "delete trailing slash origin", method: http.MethodDelete, origin: origin + "/", subject: "user_clerk", azp: origin, status: 403},
		{name: "post allowed", method: http.MethodPost, origin: origin, subject: "user_clerk", azp: origin, status: 204},
		{name: "put allowed", method: http.MethodPut, origin: origin, subject: "user_clerk", azp: origin, status: 204},
		{name: "delete allowed", method: http.MethodDelete, origin: origin, subject: "user_clerk", azp: origin, status: 204},
		{name: "storage failure", method: http.MethodGet, subject: "user_clerk", azp: origin, resolverError: true, status: 500},
	} {
		t.Run(tc.name, func(t *testing.T) {
			expires := now.Add(time.Hour)
			if tc.expired {
				expires = now.Add(-time.Hour)
			}
			claims := map[string]any{
				"iss": "https://clerk.journal.example",
				"sub": tc.subject, "exp": expires.Unix(), "iat": now.Add(-2 * time.Hour).Unix(),
			}
			if tc.azp != "" {
				claims["azp"] = tc.azp
			}
			token, publicKey := clerktest.GenerateJWT(t, claims, "test-key")
			der, err := x509.MarshalPKIXPublicKey(publicKey)
			if err != nil {
				t.Fatal(err)
			}
			key := string(pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: der}))
			var logs bytes.Buffer
			calls := 0
			resolve := func(ctx context.Context, subject string, timestamp time.Time) (int64, error) {
				calls++
				if subject != "user_clerk" || !timestamp.Equal(now) {
					t.Fatalf("resolver arguments = %q, %v", subject, timestamp)
				}
				if _, ok := UserID(ctx); ok {
					t.Fatal("principal exists before user resolution")
				}
				if tc.resolverError {
					return 0, errors.New("database details must stay private")
				}
				return 42, nil
			}
			handler := newWithOptions("sk_test_unused", origin, resolve, func() time.Time { return now }, slog.New(slog.NewTextHandler(&logs, nil)),
				clerkhttp.JSONWebKey(key), clerkhttp.Clock(clerktest.NewClockAt(now)),
			)(http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
				id, ok := UserID(request.Context())
				if !ok || id != 42 {
					t.Fatalf("internal principal = %d, %v", id, ok)
				}
				w.WriteHeader(http.StatusNoContent)
			}))
			request := httptest.NewRequest(tc.method, "/api/settings", nil)
			request.Header.Set("Origin", tc.origin)
			if tc.cookie {
				request.AddCookie(&http.Cookie{Name: "__session", Value: token})
			} else {
				request.Header.Set("Authorization", "Bearer "+token)
			}
			if tc.invalidBearer {
				request.Header.Set("Authorization", "Bearer invalid-token")
			}
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, request)
			if response.Code != tc.status {
				t.Fatalf("status = %d, want %d; body = %s", response.Code, tc.status, response.Body)
			}
			wantCalls := 0
			switch tc.status {
			case 204:
				wantCalls = 1
			case 401:
				assertError(t, response, 401, "UNAUTHENTICATED", "Sign in required.")
			case 403:
				assertError(t, response, 403, "FORBIDDEN_ORIGIN", "Request origin is not allowed.")
			case 500:
				wantCalls = 1
				assertError(t, response, 500, "storage_error", "Unable to access local journal storage.")
				if !strings.Contains(logs.String(), "database details must stay private") {
					t.Fatalf("resolver error was not logged: %s", &logs)
				}
			}
			if calls != wantCalls {
				t.Fatalf("resolver calls = %d, want %d", calls, wantCalls)
			}
		})
	}
}

func assertError(t *testing.T, response *httptest.ResponseRecorder, status int, code, message string) {
	t.Helper()
	if response.Code != status || response.Body.String() != "{\"error\":{\"code\":\""+code+"\",\"message\":\""+message+"\"}}\n" {
		t.Fatalf("response = %d %s", response.Code, response.Body)
	}
	if response.Header().Get("Content-Type") != "application/json; charset=utf-8" || response.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("error headers = %v", response.Header())
	}
}
