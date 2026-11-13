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
		response.Header().Set("Content-Disposition", `attachment; filename="daybook-`+options.Today()+`.json"`)
		writeJSONBytes(response, http.StatusOK, append(body, '\n'))
	})
	mux.HandleFunc("POST /api/restore", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		object, requestError := readJSONObject(request, maxRestoreBodyBytes)
		if requestError != nil {
			writeError(response, *requestError)
			return
		}
		document, err := backup.Parse(object, options.Today())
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
