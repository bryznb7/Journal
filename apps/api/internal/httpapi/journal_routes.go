package httpapi

import (
	"context"
	"errors"
	"net/http"
	"time"

	"daybook/api/internal/daily"
)

type journalStore interface {
	GetDailyEntry(context.Context, int64, string) (daily.DailyEntry, error)
	SaveDailyEntry(context.Context, int64, string, daily.Sealed, *string, bool, time.Time) (daily.DailyEntry, error)
	SetDayPlace(context.Context, int64, string, *string, time.Time) error
	ListJournalVersions(context.Context, int64, string) ([]daily.JournalVersion, error)
	ListJournalVersionPreviews(context.Context, int64, string) ([]daily.JournalVersionPreview, error)
	GetJournalVersion(context.Context, int64, string, int64) (daily.JournalVersionText, error)
	DeleteJournalVersions(context.Context, int64, string) error
	HasJournalEntries(context.Context, int64) (bool, error)
	ListJournalMonth(context.Context, int64, string) ([]string, error)
	GetStreak(context.Context, int64, string) (daily.Streak, error)
}

func registerJournalRoutes(mux *http.ServeMux, options Options) {
	handleError := func(response http.ResponseWriter, request *http.Request, err error) {
		switch {
		case errors.Is(err, daily.ErrInvalidDate):
			writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_date", Message: err.Error()})
		case errors.Is(err, daily.ErrInvalidEntry):
			writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_entry", Message: err.Error()})
		case errors.Is(err, daily.ErrVersionMissing):
			notFound(response)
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
		value, err := options.Store.GetStreak(request.Context(), id, options.today(request))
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
	mux.HandleFunc("GET /api/journal/versions/{date}", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		release, ok := options.heavy.acquire(response, request, id)
		if !ok {
			return
		}
		defer release()
		date := request.PathValue("date")
		if _, err := daily.Date(date); err != nil {
			handleError(response, request, err)
			return
		}
		value, err := options.Store.ListJournalVersions(request.Context(), id, date)
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSONList(response, value)
	})
	mux.HandleFunc("GET /api/journal/versions/{date}/previews", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		release, ok := options.heavy.acquire(response, request, id)
		if !ok {
			return
		}
		defer release()
		date := request.PathValue("date")
		if _, err := daily.Date(date); err != nil {
			handleError(response, request, err)
			return
		}
		value, err := options.Store.ListJournalVersionPreviews(request.Context(), id, date)
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, value)
	})
	mux.HandleFunc("GET /api/journal/versions/{date}/{id}", func(response http.ResponseWriter, request *http.Request) {
		user, ok := userID(response, request)
		if !ok {
			return
		}
		date := request.PathValue("date")
		if _, err := daily.Date(date); err != nil {
			handleError(response, request, err)
			return
		}
		id, ok := pathID(response, request)
		if !ok {
			return
		}
		value, err := options.Store.GetJournalVersion(request.Context(), user, date, id)
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, value)
	})
	mux.HandleFunc("DELETE /api/journal/versions/{date}", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		date := request.PathValue("date")
		if _, err := daily.Date(date); err != nil {
			handleError(response, request, err)
			return
		}
		if err := options.Store.DeleteJournalVersions(request.Context(), id, date); err != nil {
			handleError(response, request, err)
			return
		}
		response.WriteHeader(http.StatusNoContent)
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
	mux.HandleFunc("PUT /api/journal/{date}/place", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		date := request.PathValue("date")
		if _, err := daily.Date(date); err != nil {
			handleError(response, request, err)
			return
		}
		place, ok := readPlace(response, request)
		if !ok {
			return
		}
		if err := options.Store.SetDayPlace(request.Context(), id, date, place, options.Now()); err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, placeBody{Place: place})
	})
	mux.HandleFunc("PUT /api/journal/{date}", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		object, requestError := readJSONObject(request, maxSealedBodyBytes)
		if requestError != nil {
			writeError(response, *requestError)
			return
		}
		entry, err := daily.SealedEntry(object)
		if err != nil {
			handleError(response, request, err)
			return
		}
		base, snapshot, err := daily.SaveOptions(object)
		if err != nil {
			handleError(response, request, err)
			return
		}
		date := request.PathValue("date")
		if _, err := daily.Date(date); err != nil {
			handleError(response, request, err)
			return
		}
		value, err := options.Store.SaveDailyEntry(request.Context(), id, date, entry, base, snapshot, options.Now())
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, value)
	})
}
