package auth

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestTurnstileVerify(t *testing.T) {
	cases := []struct {
		name     string
		token    string
		handler  http.HandlerFunc
		wantNil  bool
		wantFail bool // errors.Is(err, errBotCheckFailed)
		requests int32
		maxTime  time.Duration
	}{
		{name: "success", token: "tok", handler: func(w http.ResponseWriter, r *http.Request) {
			if err := r.ParseForm(); err != nil || r.Method != http.MethodPost ||
				!strings.HasPrefix(r.Header.Get("Content-Type"), "application/x-www-form-urlencoded") ||
				r.PostForm.Get("secret") != "s" || r.PostForm.Get("response") != "tok" || len(r.PostForm) != 2 {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			_, _ = w.Write([]byte(`{"success":true}`))
		}, wantNil: true, requests: 1},
		{name: "timeout-or-duplicate", token: "tok", handler: codes(`"timeout-or-duplicate"`), wantFail: true, requests: 1},
		{name: "invalid-input-response", token: "tok", handler: codes(`"invalid-input-response"`), wantFail: true, requests: 1},
		{name: "missing-input-response", token: "tok", handler: codes(`"missing-input-response"`), wantFail: true, requests: 1},
		{name: "mixed codes are not the visitor's fault", token: "tok", handler: codes(`"invalid-input-response","internal-error"`), requests: 1},
		{name: "invalid-input-secret", token: "tok", handler: codes(`"invalid-input-secret"`), requests: 1},
		{name: "internal-error", token: "tok", handler: codes(`"internal-error"`), requests: 1},
		{name: "http 500", token: "tok", handler: func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(500) }, requests: 1},
		{name: "slow server", token: "tok", handler: func(w http.ResponseWriter, _ *http.Request) { time.Sleep(time.Second) }, requests: 1, maxTime: time.Second},
		{name: "empty token", token: "", handler: codes(`"invalid-input-response"`), wantFail: true},
		{name: "2049 char token", token: strings.Repeat("a", 2049), handler: codes(`"invalid-input-response"`), wantFail: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var count atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				count.Add(1)
				tc.handler(w, r)
			}))
			defer server.Close()
			check := Turnstile{Secret: "s", URL: server.URL, Client: &http.Client{Timeout: 200 * time.Millisecond}}
			start := time.Now()
			err := check.Verify(t.Context(), tc.token)
			if tc.wantNil != (err == nil) {
				t.Fatalf("err = %v, want nil=%v", err, tc.wantNil)
			}
			if err != nil && errors.Is(err, errBotCheckFailed) != tc.wantFail {
				t.Fatalf("errors.Is(errBotCheckFailed) = %v for %v", !tc.wantFail, err)
			}
			if got := count.Load(); got != tc.requests {
				t.Fatalf("server saw %d requests, want %d", got, tc.requests)
			}
			if tc.maxTime > 0 && time.Since(start) >= tc.maxTime {
				t.Fatalf("took %s, want under %s", time.Since(start), tc.maxTime)
			}
		})
	}
}

func codes(list string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"success":false,"error-codes":[` + list + `]}`))
	}
}
