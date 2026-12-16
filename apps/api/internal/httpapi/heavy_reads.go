package httpapi

import (
	"net/http"
	"sync"
	"time"
)

var heavyReadWait = 10 * time.Second

const maxConcurrentRestores = 2

type heavyReads struct {
	slots    sync.Map
	restores chan struct{}
}

func newHeavyReads() *heavyReads {
	return &heavyReads{restores: make(chan struct{}, maxConcurrentRestores)}
}

func (h *heavyReads) acquireRestore(response http.ResponseWriter, request *http.Request) (release func(), ok bool) {
	timer := time.NewTimer(heavyReadWait)
	defer timer.Stop()
	select {
	case h.restores <- struct{}{}:
		return func() { <-h.restores }, true
	case <-request.Context().Done():
		return nil, false
	case <-timer.C:
		writeError(response, apiError{Status: http.StatusServiceUnavailable, Code: "busy", Message: "Nowment is busy. Try again in a moment."})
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
		writeError(response, apiError{Status: http.StatusTooManyRequests, Code: "rate_limited", Message: "Another export, import, restore or version history request is still running. Try again in a moment."})
		return nil, false
	}
}
