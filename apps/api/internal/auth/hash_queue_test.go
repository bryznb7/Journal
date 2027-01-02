package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"testing/synctest"
	"time"
)

func TestHashQueueLimitsAndRefuses(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		q := newHashQueue()
		var releases []func()
		for i := range maxConcurrentHashes {
			release, err := q.acquire(t.Context(), fmt.Sprintf("holder-%d", i))
			if err != nil {
				t.Fatal(err)
			}
			releases = append(releases, release)
		}
		start := time.Now()
		if _, err := q.acquire(t.Context(), "late"); !errors.Is(err, ErrBusy) || time.Since(start) != hashWait {
			t.Fatalf("a full queue answered %v after %v, want ErrBusy after %v", err, time.Since(start), hashWait)
		}
		for _, release := range releases {
			release()
		}
		release, err := q.acquire(t.Context(), "late")
		if err != nil {
			t.Fatal(err)
		}
		release()
		if len(q.callers) != 0 || len(q.slots) != 0 {
			t.Fatalf("idle queue keeps %d callers and %d slots", len(q.callers), len(q.slots))
		}
	})
}

func TestHashQueueWaitCoversBothLines(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		q := newHashQueue()
		for i := range maxConcurrentHashes {
			if _, err := q.acquire(t.Context(), fmt.Sprintf("holder-%d", i)); err != nil {
				t.Fatal(err)
			}
		}
		start := time.Now()
		var group sync.WaitGroup
		for range 3 {
			group.Go(func() {
				if _, err := q.acquire(t.Context(), "same"); !errors.Is(err, ErrBusy) {
					t.Errorf("err = %v, want ErrBusy", err)
				}
			})
		}
		group.Wait()
		if time.Since(start) != hashWait {
			t.Fatalf("requests from one caller waited %v, want %v in all", time.Since(start), hashWait)
		}
	})
}

func TestHashQueueTakesCallersInTurn(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		q := newHashQueue()
		const hash = 200 * time.Millisecond
		var flood sync.WaitGroup
		for range 90 {
			flood.Go(func() {
				release, err := q.acquire(t.Context(), "flood")
				if err == nil {
					time.Sleep(hash)
					release()
				}
			})
		}
		synctest.Wait()
		start := time.Now()
		release, err := q.acquire(t.Context(), "someone else")
		if err != nil || time.Since(start) > hash {
			t.Fatalf("one caller's 90 requests delayed another by %v, err %v", time.Since(start), err)
		}
		release()
		flood.Wait()
	})
}

func TestHashQueueDropsClientsThatLeft(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		q := newHashQueue()
		var releases []func()
		for i := range maxConcurrentHashes {
			release, _ := q.acquire(t.Context(), fmt.Sprintf("holder-%d", i))
			releases = append(releases, release)
		}
		ctx, leave := context.WithCancel(t.Context())
		var group sync.WaitGroup
		for _, key := range []string{"gone", "gone", "gone too"} {
			group.Go(func() {
				if _, err := q.acquire(ctx, key); !errors.Is(err, context.Canceled) {
					t.Errorf("err = %v, want context.Canceled", err)
				}
			})
		}
		synctest.Wait()
		leave()
		group.Wait()
		if len(q.callers) != maxConcurrentHashes {
			t.Fatalf("%d callers left, want the %d holders", len(q.callers), maxConcurrentHashes)
		}
		for _, release := range releases {
			release()
		}
	})
}

func fillHashQueue(q *hashQueue, wait time.Duration) (empty func()) {
	q.wait = wait
	for range cap(q.slots) {
		q.slots <- struct{}{}
	}
	return func() {
		for range cap(q.slots) {
			<-q.slots
		}
		q.wait = hashWait
	}
}

func wholeAnswer(w *httptest.ResponseRecorder) string {
	return fmt.Sprintf("%d %v %s", w.Code, w.Header(), w.Body)
}

const busyAnswer = `{"error":{"code":"busy","message":"Nowment is busy. Try again in a moment."}}` + "\n"

func TestBusySignInTellsNothingAboutTheAccount(t *testing.T) {
	f := newSessionsFixture(t)
	password := secret("correct horse battery staple")
	_, known := f.account(password)
	unverifiedID, unverified := f.account(password)
	if _, err := f.pool.Exec(t.Context(), `UPDATE users SET email_verified_at = NULL WHERE id = $1`, unverifiedID); err != nil {
		t.Fatal(err)
	}
	unknown := fmt.Sprintf("nobody-%d@example.test", time.Now().UnixNano())
	attempts := []struct{ name, email, password string }{
		{"unknown", unknown, password},
		{"known, right password", known, password},
		{"known, wrong password", known, secret("not that one")},
		{"known, not an auth secret", known, "raw"},
		{"unknown, not an auth secret", unknown, "raw"},
		{"unverified, right password", unverified, password},
		{"unverified, wrong password", unverified, secret("not that one")},
	}
	signIn := func(email, password string) *httptest.ResponseRecorder {
		return f.request("POST", "/api/auth/sign-in", map[string]string{"email": email, "password": password}, nil, "")
	}

	empty := fillHashQueue(f.service.hashes, 20*time.Millisecond)
	var refused string
	for _, tc := range attempts {
		got := signIn(tc.email, tc.password)
		if got.Code != 503 || got.Body.String() != busyAnswer {
			t.Fatalf("%s: %d %s, want the busy answer", tc.name, got.Code, got.Body)
		}
		if refused == "" {
			refused = wholeAnswer(got)
		}
		if wholeAnswer(got) != refused {
			t.Fatalf("%s: refusal %q differs from %q", tc.name, wholeAnswer(got), refused)
		}
	}
	if count := f.service.attempts["login:"+known+"|192.0.2.1"].count; count != 3 {
		t.Fatalf("3 refused sign-ins counted %d times", count)
	}
	empty()

	empty = fillHashQueue(f.service.hashes, hashWait)
	answers := make([]string, 2)
	var group sync.WaitGroup
	for i, email := range []string{unknown, known} {
		group.Go(func() { answers[i] = wholeAnswer(signIn(email, secret("not that one"))) })
	}
	for deadline := time.Now().Add(5 * time.Second); ; time.Sleep(time.Millisecond) {
		f.service.hashes.mu.Lock()
		caller := f.service.hashes.callers["ip:192.0.2.1"]
		queued := caller != nil && caller.requests == 2
		f.service.hashes.mu.Unlock()
		if queued {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("both sign-ins should be waiting to hash")
		}
	}
	if held := f.pool.Stat().AcquiredConns(); held != 0 {
		t.Fatalf("waiting sign-ins hold %d database connections", held)
	}
	empty()
	group.Wait()
	if answers[0] != answers[1] || !bytes.Contains([]byte(answers[0]), []byte("401")) {
		t.Fatalf("after waiting, unknown answered %q and known %q", answers[0], answers[1])
	}
}

func TestEveryPasswordRouteQueues(t *testing.T) {
	f := newSessionsFixtureAt(t, passkeyOrigin)
	password, next := secret("correct horse battery staple"), secret("another good password")
	id, email := f.account(password)
	cookie := f.signIn(email, password, "")
	verifyToken, err := f.service.issueToken(t.Context(), id, "verify", "", "", "")
	if err != nil {
		t.Fatal(err)
	}
	legacyID, legacy := f.account(password)
	if _, err := f.pool.Exec(t.Context(), `UPDATE users SET auth_version = 0 WHERE id = $1`, legacyID); err != nil {
		t.Fatal(err)
	}
	resetToken, err := f.service.issueToken(t.Context(), id, "reset", "", "", "")
	if err != nil {
		t.Fatal(err)
	}
	empty := fillHashQueue(f.service.hashes, 5*time.Millisecond)
	defer empty()
	fresh := "fresh-" + email
	for _, tc := range []struct {
		method, path string
		body         map[string]any
		signedIn     bool
	}{
		{"POST", "/api/auth/register", map[string]any{"email": fresh, "name": "F", "password": password, "ageConfirmed": true}, false},
		{"POST", "/api/auth/verify", map[string]any{"token": verifyToken, "password": password}, false},
		{"POST", "/api/auth/reset-password", map[string]any{"token": resetToken, "password": next}, false},
		{"POST", "/api/auth/sign-in", map[string]any{"email": email, "password": password}, false},
		{"POST", "/api/auth/sign-in", map[string]any{"email": legacy, "password": password, "authSecret": next}, false},
		{"PUT", "/api/account/password", map[string]any{"currentPassword": password, "newPassword": next}, true},
		{"PUT", "/api/account/email", map[string]any{"email": fresh, "currentPassword": password, "newPassword": next}, true},
		{"PUT", "/api/encryption/recovery", map[string]any{"currentPassword": password, "recovery": fakeKey(1)}, true},
		{"DELETE", "/api/account", map[string]any{"password": password}, true},
		{"POST", "/api/account/two-factor/setup", map[string]any{"password": password}, true},
		{"POST", "/api/account/two-factor/disable", map[string]any{"password": password, "code": "123456"}, true},
		{"POST", "/api/account/two-factor/recovery-codes", map[string]any{"password": password}, true},
		{"POST", "/api/account/passkeys/begin", map[string]any{"password": password}, true},
		{"DELETE", "/api/account/passkeys/1", map[string]any{"password": password}, true},
	} {
		session := cookie
		if !tc.signedIn {
			session = nil
		}
		f.service.clearLimit(fmt.Sprintf("manage:%d", id))
		if got := f.request(tc.method, tc.path, tc.body, session, ""); got.Code != 503 || got.Body.String() != busyAnswer {
			t.Errorf("%s %s: %d %s, want the busy answer", tc.method, tc.path, got.Code, got.Body)
		}
	}
	if err := f.service.CheckPassword(t.Context(), id, password); !errors.Is(err, ErrBusy) {
		t.Errorf("CheckPassword: %v, want ErrBusy", err)
	}
	var tokens, people int
	if err := f.pool.QueryRow(t.Context(), `SELECT (SELECT count(*) FROM account_tokens WHERE user_id = $1), (SELECT count(*) FROM users WHERE lower(email) IN ($2, $3))`, id, email, fresh).Scan(&tokens, &people); err != nil {
		t.Fatal(err)
	}
	if tokens != 2 || people != 1 {
		t.Errorf("refused requests left %d of 2 links and %d of 1 accounts", tokens, people)
	}
}

func TestSignInWhoseClientLeftGivesUpItsPlace(t *testing.T) {
	f := newSessionsFixture(t)
	empty := fillHashQueue(f.service.hashes, time.Minute)
	defer empty()
	server := httptest.NewServer(f.mux)
	defer server.Close()
	ctx, leave := context.WithCancel(t.Context())
	body, _ := json.Marshal(map[string]string{"email": "nobody@example.test", "password": secret("anything at all")})
	request, _ := http.NewRequestWithContext(ctx, "POST", server.URL+"/api/auth/sign-in", bytes.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Origin", f.origin)
	done := make(chan error, 1)
	go func() {
		_, err := http.DefaultClient.Do(request)
		done <- err
	}()
	waitFor := func(want int, what string) {
		t.Helper()
		for deadline := time.Now().Add(5 * time.Second); ; time.Sleep(time.Millisecond) {
			f.service.hashes.mu.Lock()
			got := len(f.service.hashes.callers)
			f.service.hashes.mu.Unlock()
			if got == want {
				return
			}
			if time.Now().After(deadline) {
				t.Fatalf("%s: %d callers in the queue, want %d", what, got, want)
			}
		}
	}
	waitFor(1, "while the client waits")
	leave()
	<-done
	waitFor(0, "after the client left")
}
