package httpapi

import (
	"context"
	"errors"
	"net/http"

	"daybook/api/internal/auth"
	"daybook/api/internal/postgres"
	"daybook/api/internal/reminder"
)

type pushStore interface {
	GetReminder(context.Context, int64, *string) (postgres.Reminder, error)
	SaveReminder(context.Context, int64, postgres.ReminderInput) (postgres.Reminder, error)
	ClearReminder(context.Context, int64) error
	DeletePushSubscription(context.Context, int64, string) error
}

type reminderResponse struct {
	postgres.Reminder
	PublicKey *string `json:"publicKey"`
}

func registerPushRoutes(mux *http.ServeMux, options Options) {
	userID := func(response http.ResponseWriter, request *http.Request) (int64, bool) {
		value, ok := auth.UserID(request.Context())
		if !ok {
			writeError(response, apiError{Status: http.StatusUnauthorized, Code: "UNAUTHENTICATED", Message: "Sign in required."})
		}
		return value, ok
	}
	reply := func(response http.ResponseWriter, value postgres.Reminder) {
		body := reminderResponse{Reminder: value}
		if options.VAPIDPublicKey != "" {
			body.PublicKey = &options.VAPIDPublicKey
		}
		writeJSON(response, http.StatusOK, body)
	}
	// device reads the endpoint from a device body, then runs act and replies with the new state.
	device := func(act func(context.Context, int64, string) (postgres.Reminder, error)) http.HandlerFunc {
		return func(response http.ResponseWriter, request *http.Request) {
			id, ok := userID(response, request)
			if !ok {
				return
			}
			object, requestError := readJSONObject(request, 2048)
			if requestError != nil {
				writeError(response, *requestError)
				return
			}
			endpoint, err := reminder.ParseDevice(object)
			if err != nil {
				writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_input", Message: err.Error()})
				return
			}
			value, err := act(request.Context(), id, endpoint)
			if err != nil {
				writeStorageError(response, request, options.Logger, err)
				return
			}
			reply(response, value)
		}
	}
	mux.HandleFunc("GET /api/reminder", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		value, err := options.Store.GetReminder(request.Context(), id, nil)
		if err != nil {
			writeStorageError(response, request, options.Logger, err)
			return
		}
		reply(response, value)
	})
	mux.HandleFunc("PUT /api/reminder", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		if options.VAPIDPublicKey == "" {
			writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_input", Message: "Reminders are not set up on this server."})
			return
		}
		object, requestError := readJSONObject(request, 4096)
		if requestError != nil {
			writeError(response, *requestError)
			return
		}
		input, err := reminder.Parse(object)
		if err != nil {
			writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_input", Message: err.Error()})
			return
		}
		value, err := options.Store.SaveReminder(request.Context(), id, input)
		if errors.Is(err, postgres.ErrInvalidTimeZone) || errors.Is(err, postgres.ErrTooManyDevices) {
			writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_input", Message: err.Error()})
			return
		}
		if err != nil {
			writeStorageError(response, request, options.Logger, err)
			return
		}
		reply(response, value)
	})
	mux.HandleFunc("DELETE /api/reminder", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		if err := options.Store.ClearReminder(request.Context(), id); err != nil {
			writeStorageError(response, request, options.Logger, err)
			return
		}
		reply(response, postgres.Reminder{})
	})
	mux.HandleFunc("POST /api/reminder/device", device(func(ctx context.Context, id int64, endpoint string) (postgres.Reminder, error) {
		return options.Store.GetReminder(ctx, id, &endpoint)
	}))
	mux.HandleFunc("DELETE /api/reminder/device", device(func(ctx context.Context, id int64, endpoint string) (postgres.Reminder, error) {
		if err := options.Store.DeletePushSubscription(ctx, id, endpoint); err != nil {
			return postgres.Reminder{}, err
		}
		return options.Store.GetReminder(ctx, id, nil)
	}))
}
