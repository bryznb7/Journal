package httpapi

import (
	"net/http"
	"sync"
	"time"
)

// heavyReadWait is how long a second heavy read queues behind the first before it is refused, so one device's export does not break another device's conflict recovery.
var heavyReadWait = 10 * time.Second

// heavyReads lets each account run one backup export or version history read at a time.
type heavyReads struct{ slots sync.Map }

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
		writeError(response, apiError{Status: http.StatusTooManyRequests, Code: "rate_limited", Message: "Another export or version history request is still running. Try again in a moment."})
		return nil, false
	}
}
