package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"nowment/api/internal/auth"
	"nowment/api/internal/encryption"
)

type encryptionStore interface {
	EncryptionKeys(context.Context, int64) (encryption.Keys, bool, error)
	SetupEncryption(context.Context, int64, encryption.Setup) error
	BeginEncryption(context.Context, int64, encryption.Setup) error
	PlainPage(context.Context, int64, string, string) (encryption.Page, error)
	SealRows(context.Context, int64, encryption.Sealed) (int, error)
	FinishEncryption(context.Context, int64) error
}

func requireEncrypted(next http.Handler) http.Handler {
	return http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		if writesContent(request) {
			switch auth.Encryption(request.Context()) {
			case "on":
			case "migrating":
				writeError(response, apiError{Status: http.StatusConflict, Code: "encryption_in_progress", Message: "Nowment is encrypting your journal. Wait until it finishes, then try again."})
				return
			default:
				writeError(response, apiError{Status: http.StatusConflict, Code: "encryption_required", Message: "Protect your journal with encryption before writing. Reload the page to start."})
				return
			}
		}
		next.ServeHTTP(response, request)
	})
}

func writesContent(request *http.Request) bool {
	switch request.Method {
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
	default:
		return false
	}
	path := request.URL.Path
	return strings.HasPrefix(path, "/api/journal/") || strings.HasPrefix(path, "/api/thought") || strings.HasPrefix(path, "/api/wishlist") ||
		path == "/api/restore" || path == "/api/import" || path == "/api/media" || strings.HasPrefix(path, "/api/media/")
}

func registerEncryptionRoutes(mux *http.ServeMux, options Options) {
	handleError := func(response http.ResponseWriter, request *http.Request, err error) {
		switch {
		case errors.Is(err, encryption.ErrInvalid), errors.Is(err, encryption.ErrInvalidKeys):
			writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_input", Message: err.Error()})
		case errors.Is(err, encryption.ErrWrongState):
			writeError(response, apiError{Status: http.StatusConflict, Code: "encryption_state", Message: err.Error()})
		case errors.Is(err, encryption.ErrNotEmpty):
			writeError(response, apiError{Status: http.StatusConflict, Code: "journal_not_empty", Message: err.Error()})
		case errors.Is(err, encryption.ErrWrongPassword):
			writeError(response, apiError{Status: http.StatusUnauthorized, Code: "invalid_credentials", Message: err.Error()})
		case errors.Is(err, encryption.ErrRateLimited):
			writeError(response, apiError{Status: http.StatusTooManyRequests, Code: "rate_limited", Message: err.Error()})
		case errors.Is(err, encryption.ErrPlainRowsLeft):
			writeError(response, apiError{Status: http.StatusConflict, Code: "plain_rows_left", Message: err.Error()})
		default:
			writeStorageError(response, request, options.Logger, err)
		}
	}
	readBody := func(response http.ResponseWriter, request *http.Request, limit int64) ([]byte, bool) {
		object, requestError := readJSONObject(request, limit)
		if requestError != nil {
			writeError(response, *requestError)
			return nil, false
		}
		raw, err := json.Marshal(object)
		if err != nil {
			writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_json", Message: "Request body must be valid JSON object."})
			return nil, false
		}
		return raw, true
	}
	keysStep := func(step func(context.Context, int64, encryption.Setup) error) http.HandlerFunc {
		return func(response http.ResponseWriter, request *http.Request) {
			id, ok := userID(response, request)
			if !ok {
				return
			}
			raw, ok := readBody(response, request, maxBodyBytes)
			if !ok {
				return
			}
			setup, err := encryption.ParseKeys(raw)
			if err == nil {
				if options.CheckPassword == nil {
					err = encryption.ErrWrongPassword
				} else {
					err = options.CheckPassword(request.Context(), id, setup.CurrentPassword)
				}
			}
			if err == nil {
				err = step(request.Context(), id, setup)
			}
			if err != nil {
				handleError(response, request, err)
				return
			}
			response.WriteHeader(http.StatusNoContent)
		}
	}

	mux.HandleFunc("GET /api/encryption/keys", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		keys, found, err := options.Store.EncryptionKeys(request.Context(), id)
		if err != nil {
			handleError(response, request, err)
			return
		}
		if !found {
			writeError(response, apiError{Status: http.StatusNotFound, Code: "no_keys", Message: "This journal has no keys yet."})
			return
		}
		writeJSON(response, http.StatusOK, keys)
	})
	mux.HandleFunc("POST /api/encryption/setup", keysStep(options.Store.SetupEncryption))
	mux.HandleFunc("POST /api/encryption/begin", keysStep(func(ctx context.Context, id int64, setup encryption.Setup) error {
		if len(setup.Types) > 0 {
			return encryption.ErrInvalidKeys
		}
		return options.Store.BeginEncryption(ctx, id, setup)
	}))
	mux.HandleFunc("GET /api/encryption/plain", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		query := request.URL.Query()
		kind := query.Get("kind")
		if !encryption.ValidKind(kind) {
			handleError(response, request, encryption.ErrInvalid)
			return
		}
		page, err := options.Store.PlainPage(request.Context(), id, kind, query.Get("after"))
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, page)
	})
	mux.HandleFunc("PUT /api/encryption/rows", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		raw, ok := readBody(response, request, encryption.MaxBodyBytes)
		if !ok {
			return
		}
		sealed, err := encryption.ParseSealed(raw)
		var count int
		if err == nil {
			count, err = options.Store.SealRows(request.Context(), id, sealed)
		}
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, map[string]int{"sealed": count})
	})
	mux.HandleFunc("POST /api/encryption/finish", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		if err := options.Store.FinishEncryption(request.Context(), id); err != nil {
			handleError(response, request, err)
			return
		}
		response.WriteHeader(http.StatusNoContent)
	})
}
