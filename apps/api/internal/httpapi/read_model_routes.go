package httpapi

import (
	"context"
	"errors"
	"net/http"

	"daybook/api/internal/auth"
	"daybook/api/internal/readmodels"
)

type readModelStore interface {
	GetDashboard(context.Context, int64, string, string) (readmodels.Dashboard, error)
	SearchAll(context.Context, int64, string, string) (readmodels.SearchResult, error)
	ListMemories(context.Context, int64, string, string) (readmodels.MemoryPage, error)
}

func registerReadModelRoutes(mux *http.ServeMux, options Options) {
	userID := func(response http.ResponseWriter, request *http.Request) (int64, bool) {
		value, ok := auth.UserID(request.Context())
		if !ok {
			writeError(response, apiError{Status: http.StatusUnauthorized, Code: "UNAUTHENTICATED", Message: "Sign in required."})
		}
		return value, ok
	}
	handleError := func(response http.ResponseWriter, request *http.Request, err error) {
		switch {
		case errors.Is(err, readmodels.ErrInvalidMonth), errors.Is(err, readmodels.ErrInvalidDate),
			errors.Is(err, readmodels.ErrInvalidSearch), errors.Is(err, readmodels.ErrInvalidTimeZone),
			errors.Is(err, readmodels.ErrInvalidCursor):
			writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_input", Message: err.Error()})
		default:
			writeStorageError(response, request, options.Logger, err)
		}
	}

	mux.HandleFunc("GET /api/dashboard", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		value, err := options.Store.GetDashboard(request.Context(), id, request.URL.Query().Get("month"), options.Today())
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, value)
	})
	mux.HandleFunc("GET /api/search", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		value, err := options.Store.SearchAll(request.Context(), id, request.URL.Query().Get("q"), options.Today())
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, value)
	})
	mux.HandleFunc("GET /api/memories", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		query := request.URL.Query()
		value, err := options.Store.ListMemories(request.Context(), id, query.Get("timeZone"), query.Get("cursor"))
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, value)
	})
}
