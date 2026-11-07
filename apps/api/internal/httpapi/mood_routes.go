package httpapi

import (
	"context"
	"errors"
	"net/http"

	"daybook/api/internal/auth"
	"daybook/api/internal/daily"
)

type moodStore interface {
	ListMoods(context.Context, int64, string, string) ([]daily.Mood, error)
	SetMood(context.Context, int64, string, int) (daily.Mood, error)
	DeleteMood(context.Context, int64, string) error
}

func registerMoodRoutes(mux *http.ServeMux, options Options) {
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
		case errors.Is(err, daily.ErrInvalidMood):
			writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_mood", Message: err.Error()})
		case errors.Is(err, daily.ErrInvalidDateRange):
			writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_date_range", Message: err.Error()})
		default:
			writeStorageError(response, request, options.Logger, err)
		}
	}

	mux.HandleFunc("GET /api/mood", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		query := request.URL.Query()
		from, to := query.Get("from"), query.Get("to")
		if err := daily.MoodRange(from, to); err != nil {
			handleError(response, request, err)
			return
		}
		value, err := options.Store.ListMoods(request.Context(), id, from, to)
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, value)
	})
	mux.HandleFunc("PUT /api/mood/{date}", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		date := request.PathValue("date")
		if _, err := daily.Date(date); err != nil {
			handleError(response, request, err)
			return
		}
		object, requestError := readJSONObject(request, maxBodyBytes)
		if requestError != nil {
			writeError(response, *requestError)
			return
		}
		mood, err := daily.ParseMood(object)
		if err != nil {
			handleError(response, request, err)
			return
		}
		value, err := options.Store.SetMood(request.Context(), id, date, mood)
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, value)
	})
	mux.HandleFunc("DELETE /api/mood/{date}", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		date := request.PathValue("date")
		if _, err := daily.Date(date); err != nil {
			handleError(response, request, err)
			return
		}
		if err := options.Store.DeleteMood(request.Context(), id, date); err != nil {
			handleError(response, request, err)
			return
		}
		response.WriteHeader(http.StatusNoContent)
	})
}
