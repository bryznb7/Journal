package httpapi

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"time"

	"daybook/api/internal/auth"
	"daybook/api/internal/postgres"
	"daybook/api/internal/settings"
)

const maxBodyBytes = 2 * 1024 * 1024

type settingsStore interface {
	GetSettings(context.Context, int64) (postgres.Settings, error)
	UpdateSettings(context.Context, int64, postgres.SettingsUpdate) (postgres.Settings, error)
}

type store interface {
	settingsStore
	journalStore
	thoughtStore
	wishlistStore
	readModelStore
	backupStore
}

type Options struct {
	Store          store
	Authenticate   func(http.Handler) http.Handler
	PublishableKey string
	FrontendAPIURL string
	SignInURL      string
	UserProfileURL string
	Now            func() time.Time
	Today          func() string
	Logger         *slog.Logger
}

func New(options Options) http.Handler {
	protected := http.NewServeMux()
	notFound := http.HandlerFunc(func(response http.ResponseWriter, _ *http.Request) {
		writeError(response, apiError{Status: http.StatusNotFound, Code: "NOT_FOUND", Message: "Not found"})
	})
	protected.HandleFunc("GET /api/settings", func(response http.ResponseWriter, request *http.Request) {
		userID, ok := auth.UserID(request.Context())
		if !ok {
			writeError(response, apiError{Status: http.StatusUnauthorized, Code: "UNAUTHENTICATED", Message: "Sign in required."})
			return
		}
		value, err := options.Store.GetSettings(request.Context(), userID)
		if err != nil {
			writeStorageError(response, request, options.Logger, err)
			return
		}
		writeJSON(response, http.StatusOK, value)
	})
	protected.HandleFunc("PUT /api/settings", func(response http.ResponseWriter, request *http.Request) {
		userID, ok := auth.UserID(request.Context())
		if !ok {
			writeError(response, apiError{Status: http.StatusUnauthorized, Code: "UNAUTHENTICATED", Message: "Sign in required."})
			return
		}
		object, requestError := readJSONObject(request, maxBodyBytes)
		if requestError != nil {
			writeError(response, *requestError)
			return
		}
		update, err := settings.ParseUpdate(object, options.Today())
		if err != nil {
			writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_input", Message: err.Error()})
			return
		}
		value, err := options.Store.UpdateSettings(request.Context(), userID, update)
		if err != nil {
			writeStorageError(response, request, options.Logger, err)
			return
		}
		writeJSON(response, http.StatusOK, value)
	})
	registerJournalRoutes(protected, options)
	registerThoughtRoutes(protected, options)
	registerWishlistRoutes(protected, options)
	registerReadModelRoutes(protected, options)
	registerBackupRoutes(protected, options)
	protected.Handle("/", notFound)
	authenticated := options.Authenticate(http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		if request.Method == http.MethodHead {
			notFound.ServeHTTP(response, request)
			return
		}
		protected.ServeHTTP(response, request)
	}))

	public := http.NewServeMux()
	public.HandleFunc("GET /api/health", func(response http.ResponseWriter, _ *http.Request) {
		writeJSON(response, http.StatusOK, map[string]bool{"ok": true})
	})
	public.HandleFunc("GET /auth/config.js", func(response http.ResponseWriter, _ *http.Request) {
		body, _ := json.Marshal(struct {
			PublishableKey string `json:"publishableKey"`
			FrontendAPIURL string `json:"frontendApiUrl"`
			SignInURL      string `json:"signInUrl"`
			UserProfileURL string `json:"userProfileUrl"`
		}{options.PublishableKey, options.FrontendAPIURL, options.SignInURL, options.UserProfileURL})
		response.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		response.Header().Set("Cache-Control", "no-store")
		_, _ = response.Write([]byte("globalThis.daybookAuthConfig=" + string(body) + ";"))
	})
	public.Handle("HEAD /auth/config.js", notFound)
	public.Handle("/auth/config.js", notFound)
	public.Handle("HEAD /api/health", authenticated)
	public.Handle("/api/", authenticated)
	return withSecurityHeaders(public)
}

func writeStorageError(response http.ResponseWriter, request *http.Request, logger *slog.Logger, err error) {
	logger.ErrorContext(request.Context(), "storage", "error", err)
	writeError(response, apiError{Status: http.StatusInternalServerError, Code: "storage_error", Message: "Unable to access local journal storage."})
}
