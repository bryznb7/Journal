package httpapi

import (
	"context"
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
	pushStore
}

type Options struct {
	Store          store
	Authenticate   func(http.Handler) http.Handler
	RegisterAuth   func(*http.ServeMux)
	Now            func() time.Time
	Today          func() string
	Logger         *slog.Logger
	VAPIDPublicKey string
	MailNearLimit  func() bool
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
	registerPushRoutes(protected, options)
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
		body := map[string]bool{"ok": true}
		if options.MailNearLimit != nil && options.MailNearLimit() {
			body["mailNearLimit"] = true
		}
		writeJSON(response, http.StatusOK, body)
	})
	if options.RegisterAuth != nil {
		options.RegisterAuth(public)
	}
	public.Handle("HEAD /api/health", authenticated)
	public.Handle("/api/", authenticated)
	return withSecurityHeaders(public)
}

func writeStorageError(response http.ResponseWriter, request *http.Request, logger *slog.Logger, err error) {
	logger.ErrorContext(request.Context(), "storage", "error", err)
	writeError(response, apiError{Status: http.StatusInternalServerError, Code: "storage_error", Message: "Unable to access local journal storage."})
}
