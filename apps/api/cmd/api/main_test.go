package main

import (
	"io"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"daybook/api/internal/config"
)

// A 50 MiB restore body must still fit in ReadTimeout on a slow link.
func TestServerTimeouts(t *testing.T) {
	server := newServer(config.Config{Address: "127.0.0.1:0"}, http.NotFoundHandler(), slog.New(slog.NewJSONHandler(io.Discard, nil)))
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

type lockedBuffer struct {
	mu  sync.Mutex
	buf strings.Builder
}

func (b *lockedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *lockedBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

// net/http prints a handler panic through Server.ErrorLog; it must land in the JSON log as one ERROR line.
func TestServerLogsPanicsAsJSONError(t *testing.T) {
	var logs lockedBuffer
	server := newServer(config.Config{}, http.HandlerFunc(func(http.ResponseWriter, *http.Request) { panic("boom") }),
		slog.New(slog.NewJSONHandler(&logs, nil)))
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go server.Serve(listener)
	defer server.Close()
	if response, err := http.Get("http://" + listener.Addr().String()); err == nil {
		response.Body.Close()
	}
	deadline := time.Now().Add(2 * time.Second)
	for logs.String() == "" && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if got := strings.Count(logs.String(), `"level":"ERROR"`); got != 1 {
		t.Fatalf("ERROR lines = %d in %q", got, logs.String())
	}
}
