package httpapi

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"nowment/api/internal/postgres"
)

func registerBackupChangesRoutes(mux *http.ServeMux, options Options) {
	mux.HandleFunc("POST /api/backup/changes", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		if request.Header.Get("Content-Type") != "application/octet-stream" {
			writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_content_type", Message: "Requests must use application/octet-stream."})
			return
		}
		raw, err := io.ReadAll(http.MaxBytesReader(response, request.Body, maxBodyBytes))
		known := make([]uint32, len(raw)/4)
		for index := range known {
			known[index] = binary.BigEndian.Uint32(raw[index*4:])
		}
		if err != nil || len(raw)%4 != 0 {
			writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_input", Message: "Rows must be a list of 4-byte row hashes."})
			return
		}
		body, tag, ok := backupChangesBody(response, request, options, id, known)
		if !ok {
			return
		}
		response.Header().Set("ETag", tag)
		writeJSONBytes(response, http.StatusOK, body)
	})
}

func backupChangesBody(response http.ResponseWriter, request *http.Request, options Options, id int64, known []uint32) ([]byte, string, bool) {
	release, ok := options.heavy.acquire(response, request, id)
	if !ok {
		return nil, "", false
	}
	defer release()
	changes, version, err := options.Store.BackupChanges(request.Context(), id, known, options.Now())
	if errors.Is(err, postgres.ErrTooManyBackupChanges) {
		writeError(response, apiError{Status: http.StatusRequestEntityTooLarge, Code: "too_many_changes", Message: "Too much of the journal changed. Download the whole backup."})
		return nil, "", false
	}
	var body []byte
	if err == nil {
		body, err = json.Marshal(changes)
	}
	if err != nil {
		writeStorageError(response, request, options.Logger, err)
		return nil, "", false
	}
	return body, backupTag(version), true
}
