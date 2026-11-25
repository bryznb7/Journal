package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"daybook/api/internal/auth"
	"daybook/api/internal/backup"
	"daybook/api/internal/postgres"
)

const maxRestoreBodyBytes = 50 * 1024 * 1024

type backupStore interface {
	ExportBackup(context.Context, int64, time.Time) (postgres.BackupDocument, error)
	ExportJournal(context.Context, int64) (postgres.JournalExport, error)
	RestoreBackup(context.Context, int64, postgres.BackupDocument) (postgres.BackupCounts, error)
}

func registerBackupRoutes(mux *http.ServeMux, options Options) {
	userID := func(response http.ResponseWriter, request *http.Request) (int64, bool) {
		value, ok := auth.UserID(request.Context())
		if !ok {
			writeError(response, apiError{Status: http.StatusUnauthorized, Code: "UNAUTHENTICATED", Message: "Sign in required."})
		}
		return value, ok
	}
	mux.HandleFunc("GET /api/backup", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		release, ok := options.heavy.acquire(response, request, id)
		if !ok {
			return
		}
		defer release()
		if request.URL.Query().Get("markdown") == "1" {
			// Journal only, compact and unescaped so it stays about the stored size; no size guard because nothing restores it.
			document, err := options.Store.ExportJournal(request.Context(), id)
			if err != nil {
				writeStorageError(response, request, options.Logger, err)
				return
			}
			response.Header().Set("Content-Type", "application/json; charset=utf-8")
			response.Header().Set("Cache-Control", "no-store")
			response.WriteHeader(http.StatusOK)
			encoder := json.NewEncoder(response)
			encoder.SetEscapeHTML(false)
			_ = encoder.Encode(document)
			return
		}
		document, err := options.Store.ExportBackup(request.Context(), id, options.Now())
		if err != nil {
			writeStorageError(response, request, options.Logger, err)
			return
		}
		body, err := json.MarshalIndent(document, "", "  ")
		if err != nil {
			writeStorageError(response, request, options.Logger, err)
			return
		}
		// A file restore would turn away is no backup, so refuse it here instead of handing it out.
		if len(body) > maxRestoreBodyBytes {
			writeError(response, apiError{Status: http.StatusRequestEntityTooLarge, Code: "backup_too_large", Message: "This backup is larger than the 50 MiB a restore accepts, so it cannot be exported. Ask the server operator for a database backup."})
			return
		}
		response.Header().Set("Content-Disposition", `attachment; filename="dearo-`+options.today(request)+`.json"`)
		writeJSONBytes(response, http.StatusOK, append(body, '\n'))
	})
	mux.HandleFunc("POST /api/restore", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		// Both slots are taken before the body is read, since reading and decoding it is what uses the memory.
		release, ok := options.heavy.acquire(response, request, id)
		if !ok {
			return
		}
		defer release()
		releaseRestore, ok := options.heavy.acquireRestore(response, request)
		if !ok {
			return
		}
		defer releaseRestore()
		object, requestError := readJSONObject(request, maxRestoreBodyBytes)
		if requestError != nil {
			writeError(response, *requestError)
			return
		}
		document, err := backup.Parse(object, options.today(request))
		if err != nil {
			if errors.Is(err, backup.ErrInvalidBackup) {
				writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_backup", Message: err.Error()})
				return
			}
			writeStorageError(response, request, options.Logger, err)
			return
		}
		counts, err := options.Store.RestoreBackup(request.Context(), id, document)
		if err != nil {
			writeStorageError(response, request, options.Logger, err)
			return
		}
		writeJSON(response, http.StatusOK, counts)
	})
}
