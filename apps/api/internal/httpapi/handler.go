package httpapi

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"sync"
	"time"

	"daybook/api/internal/auth"
	"daybook/api/internal/postgres"
	"daybook/api/internal/settings"
	"github.com/jackc/pgx/v5/pgconn"
)

const maxBodyBytes = 2 * 1024 * 1024

const minWebContract = 0 // bump with API_CONTRACT in apps/web/lib/api.ts, in one release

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
	DBPing         func(context.Context) error // nil means no database check on /api/health
	MinWebContract int                         // tests raise it; production uses minWebContract

	heavy *heavyReads
}

func New(options Options) http.Handler {
	now := options.Now
	if now == nil {
		now = time.Now
	}
	options.heavy = newHeavyReads()
	var healthMu sync.Mutex
	var healthAt time.Time
	var healthOK bool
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
		update, err := settings.ParseUpdate(object, options.today(request))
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
	authenticated := options.Authenticate(requireContract(max(options.MinWebContract, minWebContract), http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		if request.Method == http.MethodHead {
			notFound.ServeHTTP(response, request)
			return
		}
		protected.ServeHTTP(response, request)
	})))

	public := http.NewServeMux()
	public.HandleFunc("GET /api/health", func(response http.ResponseWriter, _ *http.Request) {
		if options.DBPing != nil {
			healthMu.Lock()
			// The lock is held during the ping so a flood costs at most one pool connection per 5 s.
			if healthAt.IsZero() || now().Sub(healthAt) >= 5*time.Second {
				ctx, cancel := context.WithTimeout(context.Background(), time.Second)
				healthOK = options.DBPing(ctx) == nil
				cancel()
				healthAt = now()
			}
			ok := healthOK
			healthMu.Unlock()
			if !ok {
				writeJSON(response, http.StatusServiceUnavailable, map[string]bool{"ok": false})
				return
			}
		}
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

// requireContract refuses writes from a web client older than minimum; it runs after Origin and session checks.
func requireContract(minimum int, next http.Handler) http.Handler {
	return http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		switch request.Method {
		case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
			value, err := strconv.Atoi(request.Header.Get("X-Daybook-Contract"))
			if err != nil {
				value = 0
			}
			if value < minimum {
				writeError(response, apiError{Status: http.StatusUpgradeRequired, Code: "client_outdated", Message: "Dearo has been updated. Reload to continue."})
				return
			}
		}
		next.ServeHTTP(response, request)
	})
}

func writeStorageError(response http.ResponseWriter, request *http.Request, logger *slog.Logger, err error) {
	// Quota and lock-timeout outcomes are user-facing, not storage failures, so they are not logged.
	switch {
	case errors.Is(err, postgres.ErrStorageFull):
		writeError(response, apiError{Status: http.StatusRequestEntityTooLarge, Code: "storage_full", Message: err.Error()})
		return
	case errors.Is(err, postgres.ErrBusy):
		writeError(response, apiError{Status: http.StatusServiceUnavailable, Code: "busy", Message: err.Error()})
		return
	}
	// Driver errors can quote row values (Detail), so log only the SQLSTATE and constraint, or the error type.
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		logger.ErrorContext(request.Context(), "storage", "code", pgErr.Code, "constraint", pgErr.ConstraintName)
	} else {
		logger.ErrorContext(request.Context(), "storage", "kind", fmt.Sprintf("%T", err))
	}
	writeError(response, apiError{Status: http.StatusInternalServerError, Code: "storage_error", Message: "Unable to access local journal storage."})
}
