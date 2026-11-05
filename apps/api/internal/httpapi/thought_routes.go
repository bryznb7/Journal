package httpapi

import (
	"context"
	"errors"
	"net/http"
	"time"

	"daybook/api/internal/auth"
	"daybook/api/internal/thoughts"
)

type thoughtStore interface {
	ListThoughtTypes(context.Context, int64) ([]thoughts.ThoughtType, error)
	CreateThoughtType(context.Context, int64, string) (thoughts.ThoughtType, error)
	RenameThoughtType(context.Context, int64, int64, string) (thoughts.ThoughtType, error)
	DeleteThoughtType(context.Context, int64, int64) error
	GetThought(context.Context, int64, int64) (thoughts.Thought, error)
	CreateThought(context.Context, int64, thoughts.Input, time.Time) (thoughts.Thought, error)
	UpdateThought(context.Context, int64, int64, thoughts.Input, time.Time) (thoughts.Thought, error)
	DeleteThought(context.Context, int64, int64) error
	SearchThoughts(context.Context, int64, string, *int64) ([]thoughts.Thought, error)
	ListThoughtsCreatedBetween(context.Context, int64, time.Time, time.Time) ([]thoughts.Thought, error)
}

func registerThoughtRoutes(mux *http.ServeMux, options Options) {
	userID := func(response http.ResponseWriter, request *http.Request) (int64, bool) {
		value, ok := auth.UserID(request.Context())
		if !ok {
			writeError(response, apiError{Status: http.StatusUnauthorized, Code: "UNAUTHENTICATED", Message: "Sign in required."})
		}
		return value, ok
	}
	notFound := func(response http.ResponseWriter) {
		writeError(response, apiError{Status: http.StatusNotFound, Code: "NOT_FOUND", Message: "Not found"})
	}
	handleError := func(response http.ResponseWriter, request *http.Request, err error) {
		switch {
		case errors.Is(err, thoughts.ErrDuplicateType):
			writeError(response, apiError{Status: http.StatusConflict, Code: "duplicate_type", Message: err.Error()})
		case errors.Is(err, thoughts.ErrThoughtTypeMissing), errors.Is(err, thoughts.ErrThoughtMissing):
			notFound(response)
		case errors.Is(err, thoughts.ErrInvalidThoughtType), errors.Is(err, thoughts.ErrInvalidThought), errors.Is(err, thoughts.ErrInvalidTitle), errors.Is(err, thoughts.ErrInvalidRange):
			writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_input", Message: err.Error()})
		default:
			writeStorageError(response, request, options.Logger, err)
		}
	}
	pathID := func(response http.ResponseWriter, request *http.Request) (int64, bool) {
		id, err := thoughts.PositiveID(request.PathValue("id"))
		if err != nil {
			notFound(response)
			return 0, false
		}
		return id, true
	}

	mux.HandleFunc("GET /api/thought-types", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		values, err := options.Store.ListThoughtTypes(request.Context(), id)
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, values)
	})
	mux.HandleFunc("POST /api/thought-types", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		object, requestError := readJSONObject(request, maxBodyBytes)
		if requestError != nil {
			writeError(response, *requestError)
			return
		}
		name, err := thoughts.ParseTypeName(object)
		if err != nil {
			handleError(response, request, err)
			return
		}
		value, err := options.Store.CreateThoughtType(request.Context(), id, name)
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusCreated, value)
	})
	mux.HandleFunc("PUT /api/thought-types/{id}", func(response http.ResponseWriter, request *http.Request) {
		user, ok := userID(response, request)
		if !ok {
			return
		}
		id, ok := pathID(response, request)
		if !ok {
			return
		}
		object, requestError := readJSONObject(request, maxBodyBytes)
		if requestError != nil {
			writeError(response, *requestError)
			return
		}
		name, err := thoughts.ParseTypeName(object)
		if err != nil {
			handleError(response, request, err)
			return
		}
		value, err := options.Store.RenameThoughtType(request.Context(), user, id, name)
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, value)
	})
	mux.HandleFunc("DELETE /api/thought-types/{id}", func(response http.ResponseWriter, request *http.Request) {
		user, ok := userID(response, request)
		if !ok {
			return
		}
		id, ok := pathID(response, request)
		if !ok {
			return
		}
		if err := options.Store.DeleteThoughtType(request.Context(), user, id); err != nil {
			handleError(response, request, err)
			return
		}
		response.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("GET /api/thoughts", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		created, err := thoughts.ParseCreatedRange(request.URL.Query())
		if err != nil {
			handleError(response, request, err)
			return
		}
		if created != nil {
			values, err := options.Store.ListThoughtsCreatedBetween(request.Context(), id, created.From, created.To)
			if err != nil {
				handleError(response, request, err)
				return
			}
			writeJSON(response, http.StatusOK, values)
			return
		}
		var typeID *int64
		if value := request.URL.Query().Get("typeId"); value != "" {
			parsed, err := thoughts.NumericID(value)
			if err != nil {
				handleError(response, request, err)
				return
			}
			typeID = &parsed
		}
		values, err := options.Store.SearchThoughts(request.Context(), id, request.URL.Query().Get("q"), typeID)
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, values)
	})
	mux.HandleFunc("POST /api/thoughts", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		object, requestError := readJSONObject(request, maxBodyBytes)
		if requestError != nil {
			writeError(response, *requestError)
			return
		}
		input, err := thoughts.ParseThought(object)
		if err != nil {
			handleError(response, request, err)
			return
		}
		value, err := options.Store.CreateThought(request.Context(), id, input, options.Now())
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusCreated, value)
	})
	mux.HandleFunc("GET /api/thoughts/{id}", func(response http.ResponseWriter, request *http.Request) {
		user, ok := userID(response, request)
		if !ok {
			return
		}
		id, ok := pathID(response, request)
		if !ok {
			return
		}
		value, err := options.Store.GetThought(request.Context(), user, id)
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, value)
	})
	mux.HandleFunc("PUT /api/thoughts/{id}", func(response http.ResponseWriter, request *http.Request) {
		user, ok := userID(response, request)
		if !ok {
			return
		}
		id, ok := pathID(response, request)
		if !ok {
			return
		}
		object, requestError := readJSONObject(request, maxBodyBytes)
		if requestError != nil {
			writeError(response, *requestError)
			return
		}
		input, err := thoughts.ParseThought(object)
		if err != nil {
			handleError(response, request, err)
			return
		}
		value, err := options.Store.UpdateThought(request.Context(), user, id, input, options.Now())
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, value)
	})
	mux.HandleFunc("DELETE /api/thoughts/{id}", func(response http.ResponseWriter, request *http.Request) {
		user, ok := userID(response, request)
		if !ok {
			return
		}
		id, ok := pathID(response, request)
		if !ok {
			return
		}
		if err := options.Store.DeleteThought(request.Context(), user, id); err != nil {
			handleError(response, request, err)
			return
		}
		response.WriteHeader(http.StatusNoContent)
	})
}
