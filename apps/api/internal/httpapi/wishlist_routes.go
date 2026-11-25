package httpapi

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"time"

	"daybook/api/internal/auth"
	"daybook/api/internal/wishlist"
)

type wishlistStore interface {
	GetWishlistItem(context.Context, int64, int64, string) (wishlist.WishlistItem, error)
	CreateWishlistItem(context.Context, int64, wishlist.Input, time.Time, string) (wishlist.WishlistItem, error)
	UpdateWishlistItem(context.Context, int64, int64, wishlist.Input, time.Time, string) (wishlist.WishlistItem, error)
	DeleteWishlistItem(context.Context, int64, int64) error
	ListWishlistItems(context.Context, int64, string) ([]wishlist.WishlistItem, error)
}

func registerWishlistRoutes(mux *http.ServeMux, options Options) {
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
		case errors.Is(err, wishlist.ErrMissing):
			notFound(response)
		case errors.Is(err, wishlist.ErrInvalidDateRange):
			writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_date_range", Message: err.Error()})
		case errors.Is(err, wishlist.ErrInvalidItem), errors.Is(err, wishlist.ErrInvalidTitle), errors.Is(err, wishlist.ErrInvalidCategory),
			errors.Is(err, wishlist.ErrInvalidProgress), errors.Is(err, wishlist.ErrInvalidDate), errors.Is(err, wishlist.ErrInvalidEndDate),
			errors.Is(err, wishlist.ErrInvalidCompletionDate), errors.Is(err, wishlist.ErrInvalidDropDate), errors.Is(err, wishlist.ErrInvalidStatus):
			writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_input", Message: err.Error()})
		default:
			writeStorageError(response, request, options.Logger, err)
		}
	}
	pathID := func(response http.ResponseWriter, request *http.Request) (int64, bool) {
		value := request.PathValue("id")
		for _, digit := range value {
			if digit < '0' || digit > '9' {
				notFound(response)
				return 0, false
			}
		}
		id, err := strconv.ParseInt(value, 10, 64)
		if err != nil || id < 1 || id > 9007199254740991 {
			notFound(response)
			return 0, false
		}
		return id, true
	}
	parseInput := func(response http.ResponseWriter, request *http.Request) (wishlist.Input, bool) {
		object, requestError := readJSONObject(request, maxBodyBytes)
		if requestError != nil {
			writeError(response, *requestError)
			return wishlist.Input{}, false
		}
		input, err := wishlist.ParseInput(object)
		if err != nil {
			handleError(response, request, err)
			return wishlist.Input{}, false
		}
		return input, true
	}

	mux.HandleFunc("GET /api/wishlist", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		values, err := options.Store.ListWishlistItems(request.Context(), id, options.today(request))
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, values)
	})
	mux.HandleFunc("POST /api/wishlist", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		input, ok := parseInput(response, request)
		if !ok {
			return
		}
		value, err := options.Store.CreateWishlistItem(request.Context(), id, input, options.Now(), options.today(request))
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusCreated, value)
	})
	mux.HandleFunc("PUT /api/wishlist/{id}", func(response http.ResponseWriter, request *http.Request) {
		user, ok := userID(response, request)
		if !ok {
			return
		}
		id, ok := pathID(response, request)
		if !ok {
			return
		}
		input, ok := parseInput(response, request)
		if !ok {
			return
		}
		value, err := options.Store.UpdateWishlistItem(request.Context(), user, id, input, options.Now(), options.today(request))
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, value)
	})
	mux.HandleFunc("DELETE /api/wishlist/{id}", func(response http.ResponseWriter, request *http.Request) {
		user, ok := userID(response, request)
		if !ok {
			return
		}
		id, ok := pathID(response, request)
		if !ok {
			return
		}
		if err := options.Store.DeleteWishlistItem(request.Context(), user, id); err != nil {
			handleError(response, request, err)
			return
		}
		response.WriteHeader(http.StatusNoContent)
	})
}
