package httpapi

import (
	"net/http"
	"sync"
	"time"
)

var heavyReadWait = 10 * time.Second

const (
	maxConcurrentRestores  = 2
	maxConcurrentBuilds    = 2
	maxDownloadsPerAccount = 4
)

type heavyReads struct {
	slots     sync.Map
	downloads sync.Map
	restores  chan struct{}
	builds    chan struct{}
}

func newHeavyReads() *heavyReads {
	return &heavyReads{restores: make(chan struct{}, maxConcurrentRestores), builds: make(chan struct{}, maxConcurrentBuilds)}
}

func (h *heavyReads) acquireRestore(response http.ResponseWriter, request *http.Request) (release func(), ok bool) {
	return acquireShared(h.restores, response, request)
}

func (h *heavyReads) acquireBuild(response http.ResponseWriter, request *http.Request) (release func(), ok bool) {
	return acquireShared(h.builds, response, request)
}

func acquireShared(slots chan struct{}, response http.ResponseWriter, request *http.Request) (release func(), ok bool) {
	timer := time.NewTimer(heavyReadWait)
	defer timer.Stop()
	select {
	case slots <- struct{}{}:
		return func() { <-slots }, true
	case <-request.Context().Done():
		return nil, false
	case <-timer.C:
		writeError(response, apiError{Status: http.StatusServiceUnavailable, Code: "busy", Message: "Nowment is busy. Try again in a moment."})
		return nil, false
	}
}

func (h *heavyReads) acquire(response http.ResponseWriter, request *http.Request, userID int64) (release func(), ok bool) {
	return acquireAccount(&h.slots, 1, response, request, userID)
}

func (h *heavyReads) acquireDownload(response http.ResponseWriter, request *http.Request, userID int64) (release func(), ok bool) {
	return acquireAccount(&h.downloads, maxDownloadsPerAccount, response, request, userID)
}

func acquireAccount(slots *sync.Map, size int, response http.ResponseWriter, request *http.Request, userID int64) (release func(), ok bool) {
	value, _ := slots.LoadOrStore(userID, make(chan struct{}, size))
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
