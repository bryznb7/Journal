package httpapi

import (
	"context"
	"errors"
	"io"
	"mime"
	"net/http"
	"strconv"
	"time"

	"nowment/api/internal/envelope"
	"nowment/api/internal/media"
	"nowment/api/internal/postgres"
)

const mediaSaveTimeout = 30 * time.Second

type mediaStore interface {
	AddMedia(context.Context, int64, postgres.NewMedia) (media.Item, error)
	ListMedia(context.Context, int64, media.Filter) ([]media.Item, error)
	GetMedia(context.Context, int64, string) (media.Item, error)
	DeleteMedia(context.Context, int64, string) error
	MediaUsage(context.Context, int64) (media.Usage, error)
}

type mediaList struct {
	Items []media.Item `json:"items"`
	Used  int64        `json:"used"`
	Cap   int64        `json:"cap"`
}

func registerMediaRoutes(mux *http.ServeMux, options Options) {
	now := options.Now
	if now == nil {
		now = time.Now
	}
	handleError := func(response http.ResponseWriter, request *http.Request, err error) {
		var tooLarge *http.MaxBytesError
		switch {
		case errors.Is(err, media.ErrInvalid):
			writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_input", Message: err.Error()})
		case errors.Is(err, media.ErrTooLarge), errors.As(err, &tooLarge):
			writeError(response, apiError{Status: http.StatusRequestEntityTooLarge, Code: "media_too_large", Message: media.ErrTooLarge.Error()})
		case errors.Is(err, media.ErrFull):
			writeError(response, apiError{Status: http.StatusRequestEntityTooLarge, Code: "media_full", Message: err.Error()})
		case errors.Is(err, media.ErrExists):
			writeError(response, apiError{Status: http.StatusConflict, Code: "media_exists", Message: err.Error()})
		case errors.Is(err, media.ErrNotFound), errors.Is(err, media.ErrNoOwner):
			notFound(response)
		default:
			writeStorageError(response, request, options.Logger, err)
		}
	}
	unavailable := func(response http.ResponseWriter) bool {
		if options.Media == nil {
			writeError(response, apiError{Status: http.StatusServiceUnavailable, Code: "media_unavailable", Message: "Photos and audio are not set up on this server."})
			return true
		}
		return false
	}

	mux.HandleFunc("POST /api/media", func(response http.ResponseWriter, request *http.Request) {
		userID, ok := userID(response, request)
		if !ok || unavailable(response) {
			return
		}
		query := request.URL.Query()
		item := postgres.NewMedia{ID: query.Get("id"), Kind: query.Get("kind"), CreatedAt: now()}
		if !media.ValidID(item.ID) || !media.ValidKind(item.Kind) {
			handleError(response, request, media.ErrInvalid)
			return
		}
		date, thought := query.Get("date"), query.Get("thoughtId")
		switch {
		case date != "" && thought == "" && media.ValidDate(date):
			item.Date = &date
		case date == "" && thought != "":
			value, err := strconv.ParseInt(thought, 10, 64)
			if err != nil || value <= 0 || strconv.FormatInt(value, 10) != thought {
				handleError(response, request, media.ErrInvalid)
				return
			}
			item.ThoughtID = &value
		default:
			handleError(response, request, media.ErrInvalid)
			return
		}
		mediaType, _, err := mime.ParseMediaType(request.Header.Get("Content-Type"))
		if err != nil || mediaType != "multipart/form-data" {
			writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_content_type", Message: "Send the photo or audio clip as multipart/form-data."})
			return
		}
		if request.ContentLength > media.MaxUploadBytes {
			handleError(response, request, media.ErrTooLarge)
			return
		}
		request.Body = http.MaxBytesReader(response, request.Body, media.MaxUploadBytes)
		reader, err := request.MultipartReader()
		if err != nil {
			handleError(response, request, media.ErrInvalid)
			return
		}
		files := *options.Media
		var file, thumb string
		defer func() { files.Discard(file, thumb) }()
		seenMeta := false
		for {
			part, err := reader.NextPart()
			if errors.Is(err, io.EOF) {
				break
			}
			if err != nil {
				handleError(response, request, mediaPartError(request, err))
				return
			}
			switch {
			case part.FormName() == "meta" && !seenMeta:
				seenMeta = true
				value, err := io.ReadAll(io.LimitReader(part, int64(envelope.MaxLen(media.MaxMetaBytes))+1))
				if err != nil {
					handleError(response, request, mediaPartError(request, err))
					return
				}
				item.Meta = string(value)
			case part.FormName() == "file" && file == "":
				file, item.Bytes, err = files.Stage(userID, part, media.MaxFileBytes)
				if err != nil {
					handleError(response, request, mediaPartError(request, err))
					return
				}
			case part.FormName() == "thumb" && thumb == "" && item.Kind == media.Photo:
				thumb, item.ThumbBytes, err = files.Stage(userID, part, media.MaxThumbBytes)
				if err != nil {
					handleError(response, request, mediaPartError(request, err))
					return
				}
			default:
				handleError(response, request, media.ErrInvalid)
				return
			}
		}
		if !media.ValidMeta(item.Meta) || file == "" || item.Bytes < media.MinCipherBytes || (thumb != "" && item.ThumbBytes < media.MinCipherBytes) {
			handleError(response, request, media.ErrInvalid)
			return
		}
		if err := files.Publish(userID, item.ID, file, thumb); err != nil {
			handleError(response, request, err)
			return
		}
		saving, cancel := context.WithTimeout(context.WithoutCancel(request.Context()), mediaSaveTimeout)
		defer cancel()
		saved, err := options.Store.AddMedia(saving, userID, item)
		if err != nil {
			files.Remove(userID, item.ID)
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusCreated, saved)
	})

	mux.HandleFunc("GET /api/media", func(response http.ResponseWriter, request *http.Request) {
		userID, ok := userID(response, request)
		if !ok {
			return
		}
		filter, err := mediaFilter(request)
		if err != nil {
			handleError(response, request, err)
			return
		}
		items, err := options.Store.ListMedia(request.Context(), userID, filter)
		if err != nil {
			handleError(response, request, err)
			return
		}
		usage, err := options.Store.MediaUsage(request.Context(), userID)
		if err != nil {
			handleError(response, request, err)
			return
		}
		writeJSON(response, http.StatusOK, mediaList{Items: items, Used: usage.Used, Cap: usage.Cap})
	})

	serve := func(thumb bool) http.HandlerFunc {
		return func(response http.ResponseWriter, request *http.Request) {
			userID, ok := userID(response, request)
			if !ok || unavailable(response) {
				return
			}
			id := request.PathValue("id")
			if !media.ValidID(id) {
				notFound(response)
				return
			}
			item, err := options.Store.GetMedia(request.Context(), userID, id)
			if err != nil {
				handleError(response, request, err)
				return
			}
			if thumb && item.ThumbBytes == 0 {
				notFound(response)
				return
			}
			file, size, err := options.Media.Open(userID, id, thumb)
			if err != nil {
				handleError(response, request, err)
				return
			}
			defer file.Close()
			response.Header().Set("Content-Type", "application/octet-stream")
			response.Header().Set("Content-Length", strconv.FormatInt(size, 10))
			response.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
			response.WriteHeader(http.StatusOK)
			_, _ = io.Copy(response, file)
		}
	}
	mux.HandleFunc("GET /api/media/{id}", serve(false))
	mux.HandleFunc("GET /api/media/{id}/thumb", serve(true))

	mux.HandleFunc("DELETE /api/media/{id}", func(response http.ResponseWriter, request *http.Request) {
		userID, ok := userID(response, request)
		if !ok {
			return
		}
		id := request.PathValue("id")
		if !media.ValidID(id) {
			notFound(response)
			return
		}
		if err := options.Store.DeleteMedia(request.Context(), userID, id); err != nil {
			handleError(response, request, err)
			return
		}
		if options.Media != nil {
			options.Media.Remove(userID, id)
		}
		response.WriteHeader(http.StatusNoContent)
	})
}

func mediaPartError(request *http.Request, err error) error {
	var tooLarge *http.MaxBytesError
	switch {
	case errors.Is(err, media.ErrTooLarge), errors.As(err, &tooLarge):
		return media.ErrTooLarge
	case request.Context().Err() != nil:
		return err
	default:
		return media.ErrInvalid
	}
}

func mediaFilter(request *http.Request) (media.Filter, error) {
	query := request.URL.Query()
	filter := media.Filter{}
	date, thought, from, to := query.Get("date"), query.Get("thoughtId"), query.Get("from"), query.Get("to")
	set := 0
	for _, value := range []string{date, thought, from + to} {
		if value != "" {
			set++
		}
	}
	if set > 1 {
		return filter, media.ErrInvalid
	}
	switch {
	case date != "":
		if !media.ValidDate(date) {
			return filter, media.ErrInvalid
		}
		filter.Date = &date
	case thought != "":
		value, err := strconv.ParseInt(thought, 10, 64)
		if err != nil || value <= 0 || strconv.FormatInt(value, 10) != thought {
			return filter, media.ErrInvalid
		}
		filter.ThoughtID = &value
	case from != "" || to != "":
		if !media.ValidDate(from) || !media.ValidDate(to) || from > to {
			return filter, media.ErrInvalid
		}
		filter.From, filter.To = &from, &to
	}
	return filter, nil
}
