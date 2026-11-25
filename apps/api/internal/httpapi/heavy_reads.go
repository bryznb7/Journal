package httpapi

import (
	"net/http"
	"sync"
	"time"
)

// heavyReadWait is how long a second heavy read queues behind the first before it is refused, so one device's export does not break another device's conflict recovery.
var heavyReadWait = 10 * time.Second

// maxConcurrentRestores bounds restores server-wide: each buffers and decodes up to 50 MiB, several times that in memory.
const maxConcurrentRestores = 2

// heavyReads lets each account run one backup export, restore or version history request at a time,
// and the server run at most maxConcurrentRestores restores.
type heavyReads struct {
	slots    sync.Map
	restores chan struct{}
}

func newHeavyReads() *heavyReads {
	return &heavyReads{restores: make(chan struct{}, maxConcurrentRestores)}
}

// acquireRestore waits up to heavyReadWait for a server-wide restore slot, then answers 503 busy.
func (h *heavyReads) acquireRestore(response http.ResponseWriter, request *http.Request) (release func(), ok bool) {
	timer := time.NewTimer(heavyReadWait)
	defer timer.Stop()
	select {
	case h.restores <- struct{}{}:
		return func() { <-h.restores }, true
	case <-request.Context().Done():
		return nil, false
	case <-timer.C:
		writeError(response, apiError{Status: http.StatusServiceUnavailable, Code: "busy", Message: "Dearo is busy. Try again in a moment."})
		return nil, false
	}
}

func (h *heavyReads) acquire(response http.ResponseWriter, request *http.Request, userID int64) (release func(), ok bool) {
	value, _ := h.slots.LoadOrStore(userID, make(chan struct{}, 1))
	slot := value.(chan struct{})
	timer := time.NewTimer(heavyReadWait)
	defer timer.Stop()
	select {
	case slot <- struct{}{}:
		return func() { <-slot }, true
	case <-request.Context().Done():
		return nil, false
	case <-timer.C:
		writeError(response, apiError{Status: http.StatusTooManyRequests, Code: "rate_limited", Message: "Another export, restore or version history request is still running. Try again in a moment."})
		return nil, false
	}
}
