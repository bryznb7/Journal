package httpapi

import (
	"context"
	"errors"
	"net/http"
	"sync"
	"time"

	"daybook/api/internal/journalimport"
)

const (
	maxImportsPerWindow = 30
	importWindow        = 15 * time.Minute
)

type importStore interface {
	PreviewImport(context.Context, int64, []journalimport.Entry) (journalimport.Preview, error)
	ImportDailyEntries(context.Context, int64, []journalimport.Entry, journalimport.Policy, time.Time) (journalimport.Result, error)
}

type importCount struct {
	until time.Time
	count int
}

type importLimiter struct {
	mu     sync.Mutex
	counts map[int64]importCount
}

func newImportLimiter() *importLimiter {
	return &importLimiter{counts: map[int64]importCount{}}
}

func (limiter *importLimiter) allow(userID int64, now time.Time) bool {
	limiter.mu.Lock()
	defer limiter.mu.Unlock()
	for id, value := range limiter.counts {
		if !now.Before(value.until) {
			delete(limiter.counts, id)
		}
	}
	value, ok := limiter.counts[userID]
	if !ok {
		value = importCount{until: now.Add(importWindow)}
	}
	value.count++
	limiter.counts[userID] = value
	return value.count <= maxImportsPerWindow
}

func registerImportRoutes(mux *http.ServeMux, options Options) {
	mux.HandleFunc("POST /api/import", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		if !options.imports.allow(id, options.Now()) {
			writeError(response, apiError{Status: http.StatusTooManyRequests, Code: "rate_limited", Message: "You have imported a lot in a short time. Try again in a few minutes."})
			return
		}
		release, ok := options.heavy.acquire(response, request, id)
		if !ok {
			return
		}
		defer release()
		releaseBody, ok := options.heavy.acquireRestore(response, request)
		if !ok {
			return
		}
		defer releaseBody()
		object, requestError := readJSONObject(request, maxRestoreBodyBytes)
		if requestError != nil {
			writeError(response, *requestError)
			return
		}
		parsed, err := journalimport.Parse(object, options.today(request))
		if err != nil {
			if errors.Is(err, journalimport.ErrInvalidImport) {
				writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_import", Message: err.Error()})
				return
			}
			writeStorageError(response, request, options.Logger, err)
			return
		}
		if parsed.DryRun {
			preview, err := options.Store.PreviewImport(request.Context(), id, parsed.Entries)
			if err != nil {
				writeStorageError(response, request, options.Logger, err)
				return
			}
			writeJSON(response, http.StatusOK, preview)
			return
		}
		result, err := options.Store.ImportDailyEntries(request.Context(), id, parsed.Entries, parsed.Policy, options.Now())
		if err != nil {
			writeStorageError(response, request, options.Logger, err)
			return
		}
		writeJSON(response, http.StatusOK, result)
	})
}
