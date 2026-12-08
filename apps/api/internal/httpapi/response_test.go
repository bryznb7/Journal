package httpapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"daybook/api/internal/daily"
)

func TestReadJSONObjectContract(t *testing.T) {
	for _, test := range []struct {
		name, contentType, body, code, message string
		status                                 int
	}{
		{"wrong content type", "text/plain", `{}`, "invalid_content_type", "Requests must use application/json.", http.StatusBadRequest},
		{"invalid JSON", "application/json", `{`, "invalid_json", "Request body must be valid JSON object.", http.StatusBadRequest},
		{"array", "application/json", `[]`, "invalid_json", "Request body must be valid JSON object.", http.StatusBadRequest},
		{"null", "application/json", `null`, "invalid_json", "Request body must be valid JSON object.", http.StatusBadRequest},
		{"trailing value", "application/json", `{} {}`, "invalid_json", "Request body must be valid JSON object.", http.StatusBadRequest},
	} {
		t.Run(test.name, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodPut, "/api/settings", strings.NewReader(test.body))
			request.Header.Set("Content-Type", test.contentType)
			_, err := readJSONObject(request, 1024)
			if err == nil {
				t.Fatal("expected invalid request")
			}

			response := httptest.NewRecorder()
			writeError(response, *err)
			if response.Code != test.status {
				t.Fatalf("status = %d, want %d", response.Code, test.status)
			}
			if body := response.Body.String(); body != `{"error":{"code":"`+test.code+`","message":"`+test.message+`"}}`+"\n" {
				t.Fatalf("body = %q", body)
			}
		})
	}
}

func TestReadJSONObjectAcceptsJSONMediaTypeAndExactLimit(t *testing.T) {
	request := httptest.NewRequest(http.MethodPut, "/api/settings", strings.NewReader(`{}`))
	request.Header.Set("Content-Type", "application/json; charset=utf-8")
	body, err := readJSONObject(request, 2)
	if err != nil {
		t.Fatal(err)
	}
	if len(body) != 0 {
		t.Fatalf("body = %#v", body)
	}
}

func TestReadJSONObjectRejectsBodiesOverLimit(t *testing.T) {
	request := httptest.NewRequest(http.MethodPut, "/api/settings", strings.NewReader(`{} `))
	request.Header.Set("Content-Type", "application/json")
	_, err := readJSONObject(request, 2)
	if err == nil {
		t.Fatal("expected oversized body")
	}
	if err.Status != http.StatusRequestEntityTooLarge || err.Code != "request_too_large" || err.Message != "Request body is too large." {
		t.Fatalf("error = %#v", err)
	}
}

func TestResponseWritesNonCacheableJSONWithSecurityHeaders(t *testing.T) {
	response := httptest.NewRecorder()
	withSecurityHeaders(http.HandlerFunc(func(response http.ResponseWriter, _ *http.Request) {
		writeJSON(response, http.StatusCreated, map[string]bool{"ok": true})
	})).ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/settings", nil))

	if response.Code != http.StatusCreated || response.Body.String() != "{\"ok\":true}\n" {
		t.Fatalf("response = %d %q", response.Code, response.Body.String())
	}
	assertJSONHeaders(t, response)
}

func TestWriteJSONKeepsHTMLCharactersLiteral(t *testing.T) {
	response := httptest.NewRecorder()
	writeJSON(response, http.StatusOK, map[string]string{"content": "<a>&"})
	if body := response.Body.String(); body != "{\"content\":\"<a>&\"}\n" {
		t.Fatalf("body = %q", body)
	}
}

type writeSizes struct {
	*httptest.ResponseRecorder
	sizes []int
}

func (w *writeSizes) Write(data []byte) (int, error) {
	w.sizes = append(w.sizes, len(data))
	return w.ResponseRecorder.Write(data)
}

func (w *writeSizes) WriteString(data string) (int, error) {
	return w.Write([]byte(data))
}

func TestWriteJSONListWritesWhatWriteJSONWritesOneItemAtATime(t *testing.T) {
	long := strings.Repeat("\u2028<&>\x01", 1000)
	for _, values := range [][]daily.JournalVersion{nil, {}, {{Content: "one", SavedAt: "a"}}, {{Content: long, SavedAt: "a"}, {Content: "\"two\"\n", SavedAt: "b"}, {Content: long, SavedAt: "c"}}} {
		want := httptest.NewRecorder()
		writeJSON(want, http.StatusOK, values)
		got := &writeSizes{ResponseRecorder: httptest.NewRecorder()}
		writeJSONList(got, values)
		if values == nil {
			want.Body.Reset()
			want.Body.WriteString("[]\n")
		}
		if got.Code != http.StatusOK || got.Body.String() != want.Body.String() {
			t.Fatalf("writeJSONList(%d values) = %d %q, want %q", len(values), got.Code, got.Body.String(), want.Body.String())
		}
		if got.Header().Get("Content-Type") != "application/json; charset=utf-8" || got.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("headers = %v", got.Header())
		}
		if len(values) > 0 && len(got.sizes) != len(values)+1 {
			t.Fatalf("writes = %v, want one per item and the closing bracket", got.sizes)
		}
		for _, size := range got.sizes {
			if size > len(long)*6+32 {
				t.Fatalf("one write of %d bytes, want at most one item", size)
			}
		}
	}
}

func TestErrorResponseKeepsJSONAndSecurityHeaders(t *testing.T) {
	response := httptest.NewRecorder()
	withSecurityHeaders(http.HandlerFunc(func(response http.ResponseWriter, _ *http.Request) {
		writeError(response, apiError{Status: http.StatusNotFound, Code: "NOT_FOUND", Message: "Not found"})
	})).ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/missing", nil))

	if response.Code != http.StatusNotFound || response.Body.String() != "{\"error\":{\"code\":\"NOT_FOUND\",\"message\":\"Not found\"}}\n" {
		t.Fatalf("response = %d %q", response.Code, response.Body.String())
	}
	assertJSONHeaders(t, response)
}

func assertJSONHeaders(t *testing.T, response *httptest.ResponseRecorder) {
	t.Helper()
	for name, want := range map[string]string{
		"Content-Type":           "application/json; charset=utf-8",
		"Cache-Control":          "no-store",
		"X-Content-Type-Options": "nosniff",
		"Referrer-Policy":        "strict-origin-when-cross-origin",
		"X-Frame-Options":        "DENY",
	} {
		if got := response.Header().Get(name); got != want {
			t.Errorf("%s = %q, want %q", name, got, want)
		}
	}
}
