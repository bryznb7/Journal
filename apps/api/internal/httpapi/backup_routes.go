package httpapi

import (
	"bytes"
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
	ContentRev(context.Context, int64) (int64, error)
}

func buildBackup(response http.ResponseWriter, request *http.Request, options Options, id int64, markdown bool) ([]byte, bool) {
	release, ok := options.heavy.acquire(response, request, id)
	if !ok {
		return nil, false
	}
	defer release()
	if markdown {
		document, err := options.Store.ExportJournal(request.Context(), id)
		if err != nil {
			writeStorageError(response, request, options.Logger, err)
			return nil, false
		}
		var body bytes.Buffer
		encoder := json.NewEncoder(&body)
		encoder.SetEscapeHTML(false)
		if err := encoder.Encode(document); err != nil {
			writeStorageError(response, request, options.Logger, err)
			return nil, false
		}
		return body.Bytes(), true
	}
	document, err := options.Store.ExportBackup(request.Context(), id, options.Now())
	if err != nil {
		writeStorageError(response, request, options.Logger, err)
		return nil, false
	}
	body, err := json.MarshalIndent(document, "", "  ")
	if err != nil {
		writeStorageError(response, request, options.Logger, err)
		return nil, false
	}
	if len(body) > maxRestoreBodyBytes {
		writeError(response, apiError{Status: http.StatusRequestEntityTooLarge, Code: "backup_too_large", Message: "This backup is larger than the 72 MiB a restore accepts, so it cannot be exported. Ask the server operator for a database backup."})
		return nil, false
	}
	return append(body, '\n'), true
}

func registerBackupRoutes(mux *http.ServeMux, options Options) {
	mux.HandleFunc("GET /api/backup", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		markdown := request.URL.Query().Get("markdown") == "1"
		tag := ""
		if !markdown {
			rev, err := options.Store.ContentRev(request.Context(), id)
			if err != nil {
				writeStorageError(response, request, options.Logger, err)
				return
			}
			tag = `"` + strconv.Itoa(postgres.BackupSchemaVersion) + "-" + strconv.FormatInt(rev, 10) + `"`
			if request.Header.Get("If-None-Match") == tag {
				response.Header().Set("ETag", tag)
				response.Header().Set("Cache-Control", "no-store")
				response.WriteHeader(http.StatusNotModified)
				return
			}
		}
		releaseDownload, ok := options.heavy.acquireDownload(response, request, id)
		if !ok {
			return
		}
		defer releaseDownload()
		body, ok := buildBackup(response, request, options, id, markdown)
		if !ok {
			return
		}
		if !markdown {
			response.Header().Set("ETag", tag)
			response.Header().Set("Content-Disposition", `attachment; filename="nowment-`+options.today(request)+`.json"`)
		}
		writeJSONBytes(response, http.StatusOK, body)
	})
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
