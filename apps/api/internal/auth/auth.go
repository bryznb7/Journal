package auth

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/clerk/clerk-sdk-go/v2"
	clerkhttp "github.com/clerk/clerk-sdk-go/v2/http"
	"github.com/clerk/clerk-sdk-go/v2/jwks"
)

type ResolveUser func(context.Context, string, time.Time) (int64, error)

type userIDKey struct{}

func UserID(ctx context.Context) (int64, bool) {
	id, ok := ctx.Value(userIDKey{}).(int64)
	return id, ok
}

func WithUserID(ctx context.Context, id int64) context.Context {
	return context.WithValue(ctx, userIDKey{}, id)
}

func New(secretKey, origin string, resolve ResolveUser, now func() time.Time, logger *slog.Logger) func(http.Handler) http.Handler {
	return newWithOptions(secretKey, origin, resolve, now, logger)
}

func newWithOptions(secretKey, origin string, resolve ResolveUser, now func() time.Time, logger *slog.Logger, options ...clerkhttp.AuthorizationOption) func(http.Handler) http.Handler {
	client := jwks.NewClient(&clerk.ClientConfig{Key: clerk.String(secretKey)})
	options = append([]clerkhttp.AuthorizationOption{
		clerkhttp.JWKSClient(client),
		clerkhttp.AuthorizationJWTExtractor(sessionToken),
		clerkhttp.AuthorizedPartyMatches(origin),
		clerkhttp.AuthorizationFailureHandler(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			writeAuthError(w, http.StatusUnauthorized, "UNAUTHENTICATED", "Sign in required.")
		})),
	}, options...)
	verify := clerkhttp.WithHeaderAuthorization(options...)
	return func(next http.Handler) http.Handler {
		return verify(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			claims, ok := clerk.SessionClaimsFromContext(r.Context())
			if !ok || claims == nil || strings.TrimSpace(claims.Subject) == "" || claims.AuthorizedParty != origin {
				writeAuthError(w, http.StatusUnauthorized, "UNAUTHENTICATED", "Sign in required.")
				return
			}
			switch r.Method {
			case http.MethodPost, http.MethodPut, http.MethodDelete:
				if r.Header.Get("Origin") != origin {
					writeAuthError(w, http.StatusForbidden, "FORBIDDEN_ORIGIN", "Request origin is not allowed.")
					return
				}
			}
			id, err := resolve(r.Context(), claims.Subject, now())
			if err != nil {
				logger.ErrorContext(r.Context(), "resolve authenticated user", "error", err)
				writeAuthError(w, http.StatusInternalServerError, "storage_error", "Unable to access local journal storage.")
				return
			}
			next.ServeHTTP(w, r.WithContext(WithUserID(r.Context(), id)))
		}))
	}
}

func sessionToken(r *http.Request) string {
	if token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer "); ok && strings.TrimSpace(token) != "" {
		return strings.TrimSpace(token)
	}
	if cookie, err := r.Cookie("__session"); err == nil {
		return cookie.Value
	}
	return ""
}

func writeAuthError(w http.ResponseWriter, status int, code, message string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"error": map[string]string{"code": code, "message": message}})
}
