package main

import (
	"net/http"
	"testing"
	"time"

	"daybook/api/internal/config"
)

// A 50 MiB restore body must still fit in ReadTimeout on a slow link.
func TestServerTimeouts(t *testing.T) {
	server := newServer(config.Config{Address: "127.0.0.1:0"}, http.NotFoundHandler())
	if server.ReadHeaderTimeout <= 0 {
		t.Errorf("ReadHeaderTimeout = %v, want > 0", server.ReadHeaderTimeout)
	}
	if server.ReadTimeout < 2*time.Minute {
		t.Errorf("ReadTimeout = %v, want >= 2m so slow request bodies are bounded", server.ReadTimeout)
	}
	if server.IdleTimeout <= 0 {
		t.Errorf("IdleTimeout = %v, want > 0 so idle keep-alive connections are reaped", server.IdleTimeout)
	}
}
