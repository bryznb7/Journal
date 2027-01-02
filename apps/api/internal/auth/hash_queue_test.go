package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"
)

func (q *hashQueue) state() (free, callers int) {
	q.mu.Lock()
	defer q.mu.Unlock()
	return q.free, len(q.waiting)
}

func (q *hashQueue) inLine(caller string) int {
	q.mu.Lock()
	defer q.mu.Unlock()
	return len(q.waiting[caller])
}

func fillHashQueue(q *hashQueue, wait time.Duration) (empty func()) {
	q.mu.Lock()
	places := q.free
	q.free, q.wait = 0, wait
	q.mu.Unlock()
	return func() {
		for range places {
			q.release()
		}
	}
}

func waitInLine(t *testing.T, q *hashQueue, caller string, want int) {
	t.Helper()
	for deadline := time.Now().Add(5 * time.Second); q.inLine(caller) != want; time.Sleep(time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatalf("%d requests of %s in line, want %d", q.inLine(caller), caller, want)
		}
	}
}

func TestHashPlacesLeaveAProcessorFree(t *testing.T) {
	for processors, want := range map[int]int{1: 1, 2: 1, 3: 2, 4: 2, 64: 2} {
		if got := hashPlaces(processors); got != want {
			t.Errorf("%d processors: %d places, want %d", processors, got, want)
		}
	}
}

func TestHashQueueRefusesAfterTheWait(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		q := newHashQueue()
		places, _ := q.state()
		empty := fillHashQueue(q, hashWait)
		start := time.Now()
		if err := q.acquire(t.Context(), "late"); !errors.Is(err, ErrBusy) || time.Since(start) != hashWait {
			t.Fatalf("a full queue answered %v after %v, want ErrBusy after %v", err, time.Since(start), hashWait)
		}
		empty()
		if free, callers := q.state(); free != places || callers != 0 || len(q.order) != 0 {
			t.Fatalf("idle queue has %d of %d places and %d callers", free, places, callers)
		}
	})
}

func TestHashQueueGivesOneCallerEveryFreePlace(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		q := newHashQueue()
		places, _ := q.state()
		start := time.Now()
		for range places {
			if err := q.acquire(t.Context(), "same address"); err != nil {
				t.Fatal(err)
			}
		}
		if time.Since(start) != 0 {
			t.Fatalf("one address waited %v while places were free", time.Since(start))
		}
	})
}

func TestHashQueueTakesCallersInTurn(t *testing.T) {
	for places := 1; places <= maxConcurrentHashes; places++ {
		t.Run(fmt.Sprintf("%d places", places), func(t *testing.T) { callersTakeTurns(t, places) })
	}
}

func callersTakeTurns(t *testing.T, places int) {
	synctest.Test(t, func(t *testing.T) {
		q := newHashQueue()
		q.free = places
		const hash = 200 * time.Millisecond
		var flood sync.WaitGroup
		for range 90 {
			flood.Go(func() {
				if q.acquire(t.Context(), "flood") == nil {
					time.Sleep(hash)
					q.release()
				}
			})
		}
		synctest.Wait()
		for _, caller := range []string{"someone else", "another"} {
			start := time.Now()
			if err := q.acquire(t.Context(), caller); err != nil || time.Since(start) > 2*hash {
				t.Fatalf("one caller's 90 requests delayed %s by %v, err %v", caller, time.Since(start), err)
			}
			q.release()
		}
		flood.Wait()
	})
}

func TestHashQueueSurvivesClientsLeaving(t *testing.T) {
	q := newHashQueue()
	places, _ := q.state()
	var running atomic.Int32
	var group sync.WaitGroup
	for i := range 2000 {
		group.Go(func() {
			ctx, leave := context.WithTimeout(t.Context(), time.Duration(i%50)*100*time.Microsecond)
			defer leave()
			if q.acquire(ctx, fmt.Sprintf("caller-%d", i%7)) != nil {
				return
			}
			if now := running.Add(1); int(now) > places {
				t.Errorf("%d hashes at once, want at most %d", now, places)
			}
			time.Sleep(50 * time.Microsecond)
			running.Add(-1)
			q.release()
		})
	}
	group.Wait()
	if free, callers := q.state(); free != places || callers != 0 || len(q.order) != 0 {
		t.Fatalf("after clients left, %d of %d places free and %d callers in line", free, places, callers)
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

	empty = fillHashQueue(f.service.hashes, 5*time.Second)
	answers := make([]string, 2)
	var group sync.WaitGroup
	for i, email := range []string{unknown, known} {
		group.Go(func() { answers[i] = wholeAnswer(signIn(email, secret("not that one"))) })
	}
	waitInLine(t, f.service.hashes, "ip:192.0.2.1", 2)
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
	waitInLine(t, f.service.hashes, "ip:127.0.0.1", 1)
	leave()
	<-done
	waitInLine(t, f.service.hashes, "ip:127.0.0.1", 0)
}

func TestPasswordChangeWaitsInLineOnce(t *testing.T) {
	f := newSessionsFixture(t)
	password, next := secret("correct horse battery staple"), secret("another good password")
	id, email := f.account(password)
	cookie := f.signIn(email, password, "")
	empty := fillHashQueue(f.service.hashes, 5*time.Second)
	defer empty()
	answer := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		answer <- f.request("PUT", "/api/account/password", map[string]any{"currentPassword": password, "newPassword": next}, cookie, "")
	}()
	waitInLine(t, f.service.hashes, userCaller(id), 1)
	rival := make(chan error, 1)
	go func() { rival <- f.service.hashes.acquire(t.Context(), "rival") }()
	waitInLine(t, f.service.hashes, "rival", 1)
	f.service.hashes.release()
	if got := <-answer; got.Code != 204 {
		t.Fatalf("a password change given one place: %d %s, want 204", got.Code, got.Body)
	}
	if err := <-rival; err != nil {
		t.Fatal(err)
	}
}

func TestWaitingAccountChangeChecksTheNewestPassword(t *testing.T) {
	f := newSessionsFixture(t)
	password := secret("correct horse battery staple")
	id, email := f.account(password)
	cookie := f.signIn(email, password, "")
	newest, err := hashPassword(secret("another good password"))
	if err != nil {
		t.Fatal(err)
	}
	empty := fillHashQueue(f.service.hashes, 5*time.Second)
	answer := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		answer <- f.request("DELETE", "/api/account", map[string]string{"password": password}, cookie, "")
	}()
	waitInLine(t, f.service.hashes, userCaller(id), 1)
	if _, err := f.pool.Exec(t.Context(), `UPDATE users SET password_hash = $2 WHERE id = $1`, id, newest); err != nil {
		t.Fatal(err)
	}
	empty()
	if got := <-answer; got.Code != 401 {
		t.Fatalf("deleting with the password replaced while waiting: %d %s, want 401", got.Code, got.Body)
	}
}

func TestSignInTimeTellsNothingAboutTheAccount(t *testing.T) {
	f := newSessionsFixture(t)
	password := secret("correct horse battery staple")
	_, known := f.account(password)
	unverifiedID, unverified := f.account(password)
	if _, err := f.pool.Exec(t.Context(), `UPDATE users SET email_verified_at = NULL WHERE id = $1`, unverifiedID); err != nil {
		t.Fatal(err)
	}
	kinds := []struct{ name, email string }{{"unknown", "nobody@example.test"}, {"known", known}, {"unverified", unverified}}
	took := make([][]time.Duration, len(kinds))
	for round := range 15 {
		for i := range kinds {
			i = (i + round) % len(kinds)
			f.service.clearLimit("login:" + kinds[i].email + "|192.0.2.1")
			start := time.Now()
			if got := f.request("POST", "/api/auth/sign-in", map[string]string{"email": kinds[i].email, "password": secret("not that one")}, nil, ""); got.Code != 401 {
				t.Fatalf("%s: %d %s", kinds[i].name, got.Code, got.Body)
			}
			took[i] = append(took[i], time.Since(start))
		}
	}
	var middle [3]time.Duration
	for i := range took {
		slices.Sort(took[i])
		middle[i] = took[i][len(took[i])/2]
		t.Logf("%s: median %v", kinds[i].name, middle[i])
	}
	if fastest, slowest := slices.Min(middle[:]), slices.Max(middle[:]); slowest-fastest > slowest*3/10 {
		t.Fatalf("medians run from %v to %v", fastest, slowest)
	}
}
