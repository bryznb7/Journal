package httpapi

import (
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"nowment/api/internal/postgres"
)

func registerBackupChangesRoutes(mux *http.ServeMux, options Options) {
	mux.HandleFunc("GET /api/backup/changes", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		rev, err := options.Store.ContentRev(request.Context(), id)
		if err != nil {
			writeStorageError(response, request, options.Logger, err)
			return
		}
		tag := backupTag(rev)
		status := http.StatusNoContent
		if namesBackup(request.Header.Get("If-None-Match"), tag) {
			newest, err := options.Store.NewestBackupChange(request.Context(), id)
			if err != nil {
				writeStorageError(response, request, options.Logger, err)
				return
			}
			if newest == request.URL.Query().Get("newest") {
				status = http.StatusNotModified
			}
		}
		response.Header().Set("ETag", tag)
		response.Header().Set("Cache-Control", "no-store")
		response.WriteHeader(status)
	})
	mux.HandleFunc("POST /api/backup/changes", func(response http.ResponseWriter, request *http.Request) {
		id, ok := userID(response, request)
		if !ok {
			return
		}
		object, requestError := readJSONObject(request, maxBodyBytes)
		if requestError != nil {
			writeError(response, *requestError)
			return
		}
		known, ok := backupRowHashes(object["rows"])
		if !ok {
			writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_input", Message: "Rows must be a list of row hashes."})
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

func namesBackup(header, tag string) bool {
	return header == tag || strings.HasPrefix(header, strings.TrimSuffix(tag, `"`)+"-")
}

func backupRowHashes(raw json.RawMessage) ([]uint32, bool) {
	var text *string
	if json.Unmarshal(raw, &text) != nil || text == nil {
		return nil, false
	}
	bytes, err := base64.RawURLEncoding.DecodeString(*text)
	if err != nil || len(bytes)%4 != 0 {
		return nil, false
	}
	hashes := make([]uint32, len(bytes)/4)
	for index := range hashes {
		hashes[index] = binary.BigEndian.Uint32(bytes[index*4:])
	}
	return hashes, true
}

func backupChangesBody(response http.ResponseWriter, request *http.Request, options Options, id int64, known []uint32) ([]byte, string, bool) {
	release, ok := options.heavy.acquire(response, request, id)
	if !ok {
		return nil, "", false
	}
	defer release()
	changes, rev, err := options.Store.BackupChanges(request.Context(), id, known, options.Now())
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
	return body, backupTag(rev), true
}
