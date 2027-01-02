package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"time"

	"nowment/api/internal/backup"
	"nowment/api/internal/postgres"
)

const maxRestoreBodyBytes = 72 * 1024 * 1024

type backupStore interface {
	ExportBackup(context.Context, int64, time.Time) (postgres.BackupDocument, error)
	ExportJournal(context.Context, int64) (postgres.JournalExport, error)
	RestoreBackup(context.Context, int64, postgres.BackupDocument) (postgres.BackupCounts, error)
	BackupVersion(context.Context, int64) (string, error)
	BackupChanges(context.Context, int64, []uint32, time.Time) (postgres.BackupChanges, string, error)
}

func backupTag(version string) string {
	return `"` + strconv.Itoa(postgres.BackupSchemaVersion) + "-" + version + `"`
}

func registerBackupRoutes(mux *http.ServeMux, options Options) {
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
		version, err := options.Store.BackupVersion(request.Context(), id)
		if err != nil {
			writeStorageError(response, request, options.Logger, err)
			return
		}
		tag := backupTag(version)
		if request.Header.Get("If-None-Match") == tag {
			response.Header().Set("ETag", tag)
			response.Header().Set("Cache-Control", "no-store")
			response.WriteHeader(http.StatusNotModified)
			return
		}
		switch request.Header.Get("X-Nowment-Changes") {
		case "wanted":
			response.Header().Set("Cache-Control", "no-store")
			response.WriteHeader(http.StatusNoContent)
			return
		case "mismatched":
			options.Logger.WarnContext(request.Context(), "backup changes did not rebuild the backup")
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
		if len(body) > maxRestoreBodyBytes {
			writeError(response, apiError{Status: http.StatusRequestEntityTooLarge, Code: "backup_too_large", Message: "This backup is larger than the 72 MiB a restore accepts, so it cannot be exported. Ask the server operator for a database backup."})
			return
		}
		response.Header().Set("ETag", tag)
		response.Header().Set("Content-Disposition", `attachment; filename="nowment-`+options.today(request)+`.json"`)
		writeJSONBytes(response, http.StatusOK, append(body, '\n'))
	})
	registerBackupChangesRoutes(mux, options)
	mux.HandleFunc("POST /api/restore", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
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
