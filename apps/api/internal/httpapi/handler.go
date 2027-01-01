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

	"github.com/jackc/pgx/v5/pgconn"
	"nowment/api/internal/auth"
	"nowment/api/internal/media"
	"nowment/api/internal/postgres"
	"nowment/api/internal/settings"
)

const maxBodyBytes = 2 * 1024 * 1024

const maxSealedBodyBytes = 4 * 1024 * 1024

const minWebContract = 1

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
	importStore
	pushStore
	encryptionStore
	mediaStore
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
	DBPing         func(context.Context) error
	MinWebContract int
	CheckPassword  func(context.Context, int64, string) error
	Media          *media.Files

	heavy     *heavyReads
	imports   *importLimiter
	downloads *downloadFiles
}

func New(options Options) http.Handler {
	now := options.Now
	if now == nil {
		now = time.Now
	}
	options.heavy = newHeavyReads()
	options.imports = newImportLimiter()
	options.downloads = &downloadFiles{}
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
	registerImportRoutes(protected, options)
	registerPushRoutes(protected, options)
	registerEncryptionRoutes(protected, options)
	registerMediaRoutes(protected, options)
	protected.Handle("/", notFound)
	authenticated := options.Authenticate(requireContract(max(options.MinWebContract, minWebContract), http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		if request.Method == http.MethodHead {
			notFound.ServeHTTP(response, request)
			return
		}
		requireEncrypted(protected).ServeHTTP(response, request)
	})))

	public := http.NewServeMux()
	public.HandleFunc("GET /api/health", func(response http.ResponseWriter, _ *http.Request) {
		if options.DBPing != nil {
			healthMu.Lock()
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

func requireContract(minimum int, next http.Handler) http.Handler {
	return http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		switch request.Method {
		case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
			value, err := strconv.Atoi(request.Header.Get("X-Nowment-Contract"))
			if err != nil {
				value = 0
			}
			if value < minimum {
				writeError(response, apiError{Status: http.StatusUpgradeRequired, Code: "client_outdated", Message: "Nowment has been updated. Reload to continue."})
				return
			}
		}
		next.ServeHTTP(response, request)
	})
}

func writeStorageError(response http.ResponseWriter, request *http.Request, logger *slog.Logger, err error) {
	if auth.ClientGone(request, err) {
		writeError(response, apiError{Status: auth.StatusClientClosedRequest, Code: "client_closed_request", Message: "The request was cancelled."})
		return
	}
	switch {
	case errors.Is(err, postgres.ErrStorageFull):
		writeError(response, apiError{Status: http.StatusRequestEntityTooLarge, Code: "storage_full", Message: err.Error()})
		return
	case errors.Is(err, postgres.ErrBusy):
		writeError(response, apiError{Status: http.StatusServiceUnavailable, Code: "busy", Message: err.Error()})
		return
	}
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		logger.ErrorContext(request.Context(), "storage", "code", pgErr.Code, "constraint", pgErr.ConstraintName)
	} else {
		logger.ErrorContext(request.Context(), "storage", "kind", fmt.Sprintf("%T", err))
	}
	writeError(response, apiError{Status: http.StatusInternalServerError, Code: "storage_error", Message: "Unable to access local journal storage."})
}
