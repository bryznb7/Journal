package httpapi

import (
	"bytes"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"slices"
	"time"

	"nowment/api/internal/auth"
	"nowment/api/internal/thoughts"
)

const downloadChunkBytes = 256 * 1024

var downloadStall = 5 * time.Minute

type apiError struct {
	Status  int
	Code    string
	Message string
}

type errorEnvelope struct {
	Error struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

func withSecurityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		response.Header().Set("X-Content-Type-Options", "nosniff")
		response.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
		response.Header().Set("X-Frame-Options", "DENY")
		next.ServeHTTP(response, request)
	})
}

func writeJSON(response http.ResponseWriter, status int, body any) {
	response.Header().Set("Content-Type", "application/json; charset=utf-8")
	response.Header().Set("Cache-Control", "no-store")
	response.WriteHeader(status)
	encoder := json.NewEncoder(response)
	encoder.SetEscapeHTML(false)
	_ = encoder.Encode(body)
}

func writeJSONList[T any](response http.ResponseWriter, values []T) {
	response.Header().Set("Content-Type", "application/json; charset=utf-8")
	response.Header().Set("Cache-Control", "no-store")
	response.WriteHeader(http.StatusOK)
	var item bytes.Buffer
	encoder := json.NewEncoder(&item)
	encoder.SetEscapeHTML(false)
	separator := "["
	for _, value := range values {
		item.Reset()
		item.WriteString(separator)
		if encoder.Encode(value) != nil {
			return
		}
		item.Truncate(item.Len() - 1)
		if _, err := response.Write(item.Bytes()); err != nil {
			return
		}
		separator = ","
	}
	if separator == "[" {
		_, _ = io.WriteString(response, "[]\n")
		return
	}
	_, _ = io.WriteString(response, "]\n")
}

func writeJSONBytes(response http.ResponseWriter, status int, body []byte) {
	response.Header().Set("Content-Type", "application/json; charset=utf-8")
	response.Header().Set("Cache-Control", "no-store")
	response.WriteHeader(status)
	controller := http.NewResponseController(response)
	for chunk := range slices.Chunk(body, downloadChunkBytes) {
		_ = controller.SetWriteDeadline(time.Now().Add(downloadStall))
		if _, err := response.Write(chunk); err != nil {
			return
		}
	}
	_ = controller.SetWriteDeadline(time.Time{})
}

func writeError(response http.ResponseWriter, err apiError) {
	body := errorEnvelope{}
	body.Error.Code = err.Code
	body.Error.Message = err.Message
	writeJSON(response, err.Status, body)
}

func userID(response http.ResponseWriter, request *http.Request) (int64, bool) {
	value, ok := auth.UserID(request.Context())
	if !ok {
		writeError(response, apiError{Status: http.StatusUnauthorized, Code: "UNAUTHENTICATED", Message: "Sign in required."})
	}
	return value, ok
}

func notFound(response http.ResponseWriter) {
	writeError(response, apiError{Status: http.StatusNotFound, Code: "NOT_FOUND", Message: "Not found"})
}

func pathID(response http.ResponseWriter, request *http.Request) (int64, bool) {
	id, err := thoughts.PositiveID(request.PathValue("id"))
	if err != nil {
		notFound(response)
		return 0, false
	}
	return id, true
}

func readJSONObject(request *http.Request, maxBytes int64) (map[string]json.RawMessage, *apiError) {
	mediaType, _, err := mime.ParseMediaType(request.Header.Get("Content-Type"))
	if err != nil || mediaType != "application/json" {
		return nil, &apiError{Status: http.StatusBadRequest, Code: "invalid_content_type", Message: "Requests must use application/json."}
	}

	body, err := io.ReadAll(io.LimitReader(request.Body, maxBytes+1))
	if err != nil {
		return nil, &apiError{Status: http.StatusBadRequest, Code: "invalid_json", Message: "Request body must be valid JSON object."}
	}
	if int64(len(body)) > maxBytes {
		return nil, &apiError{Status: http.StatusRequestEntityTooLarge, Code: "request_too_large", Message: "Request body is too large."}
	}

	decoder := json.NewDecoder(bytes.NewReader(body))
	var object map[string]json.RawMessage
	if decoder.Decode(&object) != nil || object == nil {
		return nil, &apiError{Status: http.StatusBadRequest, Code: "invalid_json", Message: "Request body must be valid JSON object."}
	}
	var extra any
	if decoder.Decode(&extra) != io.EOF {
		return nil, &apiError{Status: http.StatusBadRequest, Code: "invalid_json", Message: "Request body must be valid JSON object."}
	}
	return object, nil
}
