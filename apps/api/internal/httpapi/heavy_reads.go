package httpapi

import (
	"net/http"
	"sync"
	"time"

	"nowment/api/internal/auth"
)

var heavyReadWait = 10 * time.Second

const (
	maxConcurrentRestores = 2
	maxExtraDownloads     = 2
)

type heavyReads struct {
	slots     sync.Map
	downloads sync.Map
	devices   sync.Map
	restores  chan struct{}
	extra     chan struct{}
}

type downloadDevice struct {
	userID  int64
	session [32]byte
}

func newHeavyReads() *heavyReads {
	return &heavyReads{restores: make(chan struct{}, maxConcurrentRestores), extra: make(chan struct{}, maxExtraDownloads)}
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
	return acquireKeyed(&h.slots, userID, nil, response, request)
}

func (h *heavyReads) acquireDownload(response http.ResponseWriter, request *http.Request, userID int64) (release func(), ok bool) {
	releaseDevice, ok := acquireKeyed(&h.devices, downloadDevice{userID, auth.SessionDigest(request)}, nil, response, request)
	if !ok {
		return nil, false
	}
	releaseAccount, ok := acquireKeyed(&h.downloads, userID, h.extra, response, request)
	if !ok {
		releaseDevice()
		return nil, false
	}
	return func() { releaseAccount(); releaseDevice() }, true
}

func acquireKeyed(slots *sync.Map, key any, extra chan struct{}, response http.ResponseWriter, request *http.Request) (release func(), ok bool) {
	value, _ := slots.LoadOrStore(key, make(chan struct{}, 1))
	slot := value.(chan struct{})
	select {
	case slot <- struct{}{}:
		return func() { <-slot }, true
	default:
	}
	timer := time.NewTimer(heavyReadWait)
	defer timer.Stop()
	select {
	case slot <- struct{}{}:
		return func() { <-slot }, true
	case extra <- struct{}{}:
		return func() { <-extra }, true
	case <-request.Context().Done():
		return nil, false
	case <-timer.C:
		writeError(response, apiError{Status: http.StatusTooManyRequests, Code: "rate_limited", Message: "Another export, import, restore or version history request is still running. Try again in a moment."})
		return nil, false
	}
}
