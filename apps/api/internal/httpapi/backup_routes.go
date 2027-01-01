package httpapi

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"math"
	"net/http"
	"strconv"
	"time"

	"nowment/api/internal/backup"
	"nowment/api/internal/postgres"
)

const maxRestoreBodyBytes = 72 * 1024 * 1024

type backupStore interface {
	WriteBackup(context.Context, int64, time.Time, io.Writer) (int64, error)
	WriteJournal(context.Context, int64, io.Writer) error
	RestoreBackup(context.Context, int64, postgres.BackupDocument) (postgres.BackupCounts, error)
	ContentRev(context.Context, int64) (int64, error)
}

func backupTag(rev int64) string {
	return `"` + strconv.Itoa(postgres.BackupSchemaVersion) + "-" + strconv.FormatInt(rev, 10) + `"`
}

func serveDownload(response http.ResponseWriter, request *http.Request, options Options, id, limit int64, build func(io.Writer) error) {
	release, ok := options.heavy.acquireDownload(response, request, id)
	if !ok {
		return
	}
	defer release()
	file, ok := buildDownload(response, request, options, id, limit, build)
	if !ok {
		return
	}
	defer file.close()
	response.Header().Set("Content-Type", "application/json; charset=utf-8")
	response.Header().Set("Cache-Control", "no-store")
	file.send(response)
}

func buildDownload(response http.ResponseWriter, request *http.Request, options Options, id, limit int64, build func(io.Writer) error) (*downloadFile, bool) {
	release, ok := options.heavy.acquire(response, request, id)
	if !ok {
		return nil, false
	}
	defer release()
	releaseBuild, ok := options.heavy.acquireBuild(response, request)
	if !ok {
		return nil, false
	}
	defer releaseBuild()
	file, err := options.downloads.create(limit)
	if err == nil {
		if err = build(file); err == nil {
			return file, true
		}
		file.close()
	}
	var fileError *fs.PathError
	switch {
	case errors.Is(err, errDownloadTooLarge):
		writeError(response, apiError{Status: http.StatusRequestEntityTooLarge, Code: "backup_too_large", Message: "This backup is larger than the 72 MiB a restore accepts, so it cannot be exported. Ask the server operator for a database backup."})
	case errors.Is(err, errDownloadsFull):
		writeError(response, apiError{Status: http.StatusServiceUnavailable, Code: "busy", Message: "Nowment is busy. Try again in a moment."})
	case errors.As(err, &fileError):
		options.Logger.ErrorContext(request.Context(), "download file", "op", fileError.Op, "reason", fileError.Err.Error())
		writeError(response, apiError{Status: http.StatusInternalServerError, Code: "storage_error", Message: "Unable to access local journal storage."})
	default:
		writeStorageError(response, request, options.Logger, err)
	}
	return nil, false
}

func registerBackupRoutes(mux *http.ServeMux, options Options) {
	mux.HandleFunc("GET /api/backup", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		if request.URL.Query().Get("markdown") == "1" {
			serveDownload(response, request, options, id, math.MaxInt64, func(out io.Writer) error {
				return options.Store.WriteJournal(request.Context(), id, out)
			})
			return
		}
		rev, err := options.Store.ContentRev(request.Context(), id)
		if err != nil {
			writeStorageError(response, request, options.Logger, err)
			return
		}
		if tag := backupTag(rev); request.Header.Get("If-None-Match") == tag {
			response.Header().Set("ETag", tag)
			response.Header().Set("Cache-Control", "no-store")
			response.WriteHeader(http.StatusNotModified)
			return
		}
		serveDownload(response, request, options, id, maxRestoreBodyBytes, func(out io.Writer) error {
			rev, err := options.Store.WriteBackup(request.Context(), id, options.Now(), out)
			if err == nil {
				response.Header().Set("ETag", backupTag(rev))
				response.Header().Set("Content-Disposition", `attachment; filename="nowment-`+options.today(request)+`.json"`)
			}
			return err
		})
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
