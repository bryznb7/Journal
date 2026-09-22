package httpapi

import (
	"context"
	"errors"
	"net/http"
	"time"

	"daybook/api/internal/auth"
	"daybook/api/internal/daily"
)

type journalStore interface {
	GetDailyEntry(context.Context, int64, string) (daily.DailyEntry, error)
	SaveDailyEntry(context.Context, int64, string, string, time.Time) (daily.DailyEntry, error)
	HasJournalEntries(context.Context, int64) (bool, error)
	ListJournalMonth(context.Context, int64, string) ([]string, error)
	GetStreak(context.Context, int64, string) (daily.Streak, error)
}

func registerJournalRoutes(mux *http.ServeMux, options Options) {
	userID := func(response http.ResponseWriter, request *http.Request) (int64, bool) {
		value, ok := auth.UserID(request.Context())
		if !ok {
			writeError(response, apiError{Status: http.StatusUnauthorized, Code: "UNAUTHENTICATED", Message: "Sign in required."})
		}
		return value, ok
	}
	handleError := func(response http.ResponseWriter, request *http.Request, err error) {
		switch {
		case errors.Is(err, daily.ErrInvalidDate):
			writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_date", Message: err.Error()})
		case errors.Is(err, daily.ErrInvalidEntry):
			writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_entry", Message: err.Error()})
		default:
			writeStorageError(response, request, options.Logger, err)
		}
	}

	mux.HandleFunc("GET /api/journal/status", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		hasEntries, err := options.Store.HasJournalEntries(request.Context(), id)
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, map[string]bool{"hasEntries": hasEntries})
	})
	mux.HandleFunc("GET /api/journal/streak", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		value, err := options.Store.GetStreak(request.Context(), id, options.Today())
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, value)
	})
	mux.HandleFunc("GET /api/journal/month/{month}", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		month := request.PathValue("month")
		if _, _, err := daily.Month(month); err != nil {
			handleError(response, request, err)
			return
		}
		value, err := options.Store.ListJournalMonth(request.Context(), id, month)
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, value)
	})
	mux.HandleFunc("GET /api/journal/{date}", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		date := request.PathValue("date")
		if _, err := daily.Date(date); err != nil {
			handleError(response, request, err)
			return
		}
		value, err := options.Store.GetDailyEntry(request.Context(), id, date)
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, value)
	})
	mux.HandleFunc("PUT /api/journal/{date}", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		object, requestError := readJSONObject(request, maxBodyBytes)
		if requestError != nil {
			writeError(response, *requestError)
			return
		}
		content, err := daily.Content(object)
		if err != nil {
			handleError(response, request, err)
			return
		}
		date := request.PathValue("date")
		if _, err := daily.Date(date); err != nil {
			handleError(response, request, err)
			return
		}
		value, err := options.Store.SaveDailyEntry(request.Context(), id, date, content, options.Now())
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, value)
	})
}
