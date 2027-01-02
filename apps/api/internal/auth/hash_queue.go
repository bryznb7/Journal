package auth

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"sync"
	"time"
)

var ErrBusy = errors.New("Nowment is busy. Try again in a moment.")

const (
	maxConcurrentHashes = 1
	hashWait            = 10 * time.Second
)

type hashQueue struct {
	slots   chan struct{}
	wait    time.Duration
	mu      sync.Mutex
	callers map[string]*hashCaller
}

type hashCaller struct {
	turn     chan struct{}
	requests int
}

func newHashQueue() *hashQueue {
	return &hashQueue{slots: make(chan struct{}, maxConcurrentHashes), wait: hashWait, callers: make(map[string]*hashCaller)}
}

func (q *hashQueue) join(key string) *hashCaller {
	q.mu.Lock()
	defer q.mu.Unlock()
	caller := q.callers[key]
	if caller == nil {
		caller = &hashCaller{turn: make(chan struct{}, 1)}
		q.callers[key] = caller
	}
	caller.requests++
	return caller
}

func (q *hashQueue) leave(key string, caller *hashCaller) {
	q.mu.Lock()
	defer q.mu.Unlock()
	caller.requests--
	if caller.requests == 0 {
		delete(q.callers, key)
	}
}

func (q *hashQueue) acquire(ctx context.Context, key string) (release func(), err error) {
	caller := q.join(key)
	timer := time.NewTimer(q.wait)
	defer timer.Stop()
	take := func(place chan struct{}) error {
		select {
		case place <- struct{}{}:
			return nil
		case <-ctx.Done():
			return ctx.Err()
		case <-timer.C:
			return ErrBusy
		}
	}
	if err := take(caller.turn); err != nil {
		q.leave(key, caller)
		return nil, err
	}
	if err := take(q.slots); err != nil {
		<-caller.turn
		q.leave(key, caller)
		return nil, err
	}
	return func() {
		<-q.slots
		<-caller.turn
		q.leave(key, caller)
	}, nil
}

func (s *Service) addressHashKey(r *http.Request) string {
	return "ip:" + s.clientIP(r)
}

func userHashKey(id int64) string {
	return "user:" + strconv.FormatInt(id, 10)
}

func (s *Service) hashQueued(ctx context.Context, key, password string) (string, error) {
	release, err := s.hashes.acquire(ctx, key)
	if err != nil {
		return "", err
	}
	defer release()
	return hashPassword(password)
}

func (s *Service) verifyQueued(ctx context.Context, key, password, encoded string) (bool, error) {
	release, err := s.hashes.acquire(ctx, key)
	if err != nil {
		return false, err
	}
	defer release()
	return verifyPassword(password, encoded), nil
}

func (s *Service) dummyQueued(ctx context.Context, key, password string) error {
	release, err := s.hashes.acquire(ctx, key)
	if err != nil {
		return err
	}
	defer release()
	dummyPasswordCheck(password)
	return nil
}
