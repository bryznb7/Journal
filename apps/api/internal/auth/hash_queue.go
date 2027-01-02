package auth

import (
	"context"
	"errors"
	"net/http"
	"runtime"
	"slices"
	"strconv"
	"sync"
	"time"
)

var ErrBusy = errors.New("Nowment is busy. Try again in a moment.")

const (
	maxConcurrentHashes = 2
	hashWait            = 45 * time.Second
)

type hashQueue struct {
	wait    time.Duration
	mu      sync.Mutex
	free    int
	waiting map[string][]chan struct{}
	order   []string
}

func hashPlaces(processors int) int {
	return max(1, min(maxConcurrentHashes, processors-1))
}

func newHashQueue() *hashQueue {
	return &hashQueue{wait: hashWait, free: hashPlaces(runtime.GOMAXPROCS(0)), waiting: make(map[string][]chan struct{})}
}

func (q *hashQueue) acquire(ctx context.Context, caller string) error {
	q.mu.Lock()
	if q.free > 0 {
		q.free--
		q.mu.Unlock()
		return nil
	}
	turn := make(chan struct{})
	if len(q.waiting[caller]) == 0 {
		q.order = append(q.order, caller)
	}
	q.waiting[caller] = append(q.waiting[caller], turn)
	q.mu.Unlock()
	timer := time.NewTimer(q.wait)
	defer timer.Stop()
	var refusal error
	select {
	case <-turn:
		return nil
	case <-ctx.Done():
		refusal = ctx.Err()
	case <-timer.C:
		refusal = ErrBusy
	}
	if !q.leave(caller, turn) {
		q.release()
	}
	return refusal
}

func (q *hashQueue) leave(caller string, turn chan struct{}) bool {
	q.mu.Lock()
	defer q.mu.Unlock()
	place := slices.Index(q.waiting[caller], turn)
	if place < 0 {
		return false
	}
	q.waiting[caller] = slices.Delete(q.waiting[caller], place, place+1)
	if len(q.waiting[caller]) == 0 {
		delete(q.waiting, caller)
		q.order = slices.DeleteFunc(q.order, func(other string) bool { return other == caller })
	}
	return true
}

func (q *hashQueue) release() {
	q.mu.Lock()
	defer q.mu.Unlock()
	if len(q.order) == 0 {
		q.free++
		return
	}
	caller := q.order[0]
	q.order = q.order[1:]
	turn := q.waiting[caller][0]
	q.waiting[caller] = q.waiting[caller][1:]
	if len(q.waiting[caller]) == 0 {
		delete(q.waiting, caller)
	} else {
		q.order = append(q.order, caller)
	}
	close(turn)
}

func (s *Service) addressCaller(r *http.Request) string {
	return "ip:" + s.clientIP(r)
}

func userCaller(id int64) string {
	return "user:" + strconv.FormatInt(id, 10)
}

func (s *Service) hashQueued(ctx context.Context, caller, password string) (string, error) {
	if err := s.hashes.acquire(ctx, caller); err != nil {
		return "", err
	}
	defer s.hashes.release()
	return hashPassword(password)
}

func (s *Service) checkQueued(ctx context.Context, caller, password, next string, stored func() (string, error)) (ok bool, nextHash string, err error) {
	if err := s.hashes.acquire(ctx, caller); err != nil {
		return false, "", err
	}
	defer s.hashes.release()
	encoded, err := stored()
	if err != nil || !verifyPassword(password, encoded) {
		return false, "", err
	}
	if next != "" {
		nextHash, err = hashPassword(next)
	}
	return err == nil, nextHash, err
}

func (s *Service) dummyQueued(ctx context.Context, caller, password string) error {
	if err := s.hashes.acquire(ctx, caller); err != nil {
		return err
	}
	defer s.hashes.release()
	dummyPasswordCheck(password)
	return nil
}
