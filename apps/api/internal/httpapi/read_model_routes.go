package httpapi

import (
	"context"
	"errors"
	"net/http"

	"daybook/api/internal/readmodels"
)

type readModelStore interface {
	GetDashboard(context.Context, int64, string, string) (readmodels.Dashboard, error)
	SearchAll(context.Context, int64, readmodels.SearchParams) (readmodels.SearchResult, error)
	ListMemories(context.Context, int64, string, string) (readmodels.MemoryPage, error)
	ListOnThisDay(context.Context, int64, readmodels.OnThisDayParams) (readmodels.OnThisDay, error)
	GetYearReview(context.Context, int64, int) (readmodels.YearReview, error)
	ListWrittenDays(context.Context, int64) (readmodels.WrittenDays, error)
}

func registerReadModelRoutes(mux *http.ServeMux, options Options) {
	handleError := func(response http.ResponseWriter, request *http.Request, err error) {
		switch {
		case errors.Is(err, readmodels.ErrInvalidMonth), errors.Is(err, readmodels.ErrInvalidDate),
			errors.Is(err, readmodels.ErrInvalidSearch), errors.Is(err, readmodels.ErrInvalidTimeZone),
			errors.Is(err, readmodels.ErrInvalidCursor), errors.Is(err, readmodels.ErrInvalidYear):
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
		value, err := options.Store.GetDashboard(request.Context(), id, request.URL.Query().Get("month"), options.today(request))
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
		params, err := readmodels.ParseSearch(request.URL.Query(), options.today(request))
		if err != nil {
			handleError(response, request, err)
			return
		}
		value, err := options.Store.SearchAll(request.Context(), id, params)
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
		cursor, err := readmodels.MemoriesCursor(query.Get("cursor"), query.Get("before"), query.Get("timeZone"))
		if err != nil {
			handleError(response, request, err)
			return
		}
		value, err := options.Store.ListMemories(request.Context(), id, query.Get("timeZone"), cursor)
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, value)
	})
	mux.HandleFunc("GET /api/memories/on-this-day", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		query := request.URL.Query()
		params, err := readmodels.ParseOnThisDay(query.Get("date"), query.Get("timeZone"))
		if err != nil {
			handleError(response, request, err)
			return
		}
		value, err := options.Store.ListOnThisDay(request.Context(), id, params)
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, value)
	})
	mux.HandleFunc("GET /api/review/written-days", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		value, err := options.Store.ListWrittenDays(request.Context(), id)
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, value)
	})
	mux.HandleFunc("GET /api/review/year/{year}", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		year, err := readmodels.ParseYear(request.PathValue("year"))
		if err != nil {
			handleError(response, request, err)
			return
		}
		value, err := options.Store.GetYearReview(request.Context(), id, year)
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, value)
	})
}
