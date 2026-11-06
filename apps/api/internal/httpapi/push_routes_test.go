package httpapi

import (
	"context"
	"encoding/base64"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"daybook/api/internal/postgres"
)

func (*fakeSettingsStore) GetReminder(context.Context, int64, *string) (postgres.Reminder, error) {
	return postgres.Reminder{}, nil
}

func (*fakeSettingsStore) SaveReminder(context.Context, int64, postgres.ReminderInput) (postgres.Reminder, error) {
	return postgres.Reminder{}, nil
}

func (*fakeSettingsStore) ClearReminder(context.Context, int64) error { return nil }

func (*fakeSettingsStore) DeletePushSubscription(context.Context, int64, string) error { return nil }

type fakePushStore struct {
	fakeSettingsStore
	reminder       postgres.Reminder
	err            error
	userID         int64
	input          postgres.ReminderInput
	endpoint       *string
	deleted        string
	cleared, calls int
}

func (store *fakePushStore) GetReminder(_ context.Context, userID int64, endpoint *string) (postgres.Reminder, error) {
	store.userID, store.endpoint, store.calls = userID, endpoint, store.calls+1
	return store.reminder, store.err
}

func (store *fakePushStore) SaveReminder(_ context.Context, userID int64, input postgres.ReminderInput) (postgres.Reminder, error) {
	store.userID, store.input, store.calls = userID, input, store.calls+1
	return store.reminder, store.err
}

func (store *fakePushStore) ClearReminder(_ context.Context, userID int64) error {
	store.userID, store.cleared, store.calls = userID, store.cleared+1, store.calls+1
	return store.err
}

func (store *fakePushStore) DeletePushSubscription(_ context.Context, userID int64, endpoint string) error {
	store.userID, store.deleted, store.calls = userID, endpoint, store.calls+1
	return store.err
}

func pushTestHandler(store *fakePushStore, key string) http.Handler {
	return New(Options{
		Store: store, Authenticate: testAuth, VAPIDPublicKey: key,
		Today: func() string { return "2026-09-20" }, Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
}

func b64url(n int) string { return base64.RawURLEncoding.EncodeToString(make([]byte, n)) }

var validPut = `{"time":"20:00","timeZone":"Europe/London","subscription":{"endpoint":"https://fcm.googleapis.com/fcm/send/abc","keys":{"p256dh":"` + b64url(65) + `","auth":"` + b64url(16) + `"}},"previousEndpoint":"https://fcm.googleapis.com/fcm/send/old"}`

const origin = "https://daybook.test"

func TestReminderRoutesReportServerSetup(t *testing.T) {
	store := &fakePushStore{}
	get := serve(pushTestHandler(store, "BKey"), http.MethodGet, "/api/reminder", "", "")
	if get.Code != 200 || get.Body.String() != `{"time":null,"timeZone":null,"devices":0,"thisDevice":false,"publicKey":"BKey"}`+"\n" {
		t.Fatalf("GET = %d %q", get.Code, get.Body.String())
	}
	assertHeaders(t, get, "application/json; charset=utf-8")
	if store.userID != 7 || store.endpoint != nil {
		t.Fatalf("store = %#v", store)
	}
	handler := pushTestHandler(store, "")
	if body := serve(handler, http.MethodGet, "/api/reminder", "", "").Body.String(); !strings.HasSuffix(body, `"publicKey":null}`+"\n") {
		t.Fatalf("no key GET = %q", body)
	}
	store.calls = 0
	for _, body := range []string{validPut, "{}"} {
		response := serve(handler, http.MethodPut, "/api/reminder", body, origin)
		if response.Code != 400 || response.Body.String() != `{"error":{"code":"invalid_input","message":"Reminders are not set up on this server."}}`+"\n" || store.calls != 0 {
			t.Fatalf("PUT = %d %q calls=%d", response.Code, response.Body.String(), store.calls)
		}
	}
	del := serve(handler, http.MethodDelete, "/api/reminder", "", origin)
	if del.Code != 200 || del.Body.String() != `{"time":null,"timeZone":null,"devices":0,"thisDevice":false,"publicKey":null}`+"\n" || store.cleared != 1 || store.userID != 7 {
		t.Fatalf("DELETE = %d %q store=%#v", del.Code, del.Body.String(), store)
	}
}

func TestReminderPutValidatesBeforeStorage(t *testing.T) {
	store := &fakePushStore{}
	handler := pushTestHandler(store, "BKey")
	padded := strings.Replace(validPut, `"previousEndpoint":"https://fcm.googleapis.com/fcm/send/old"`, `"previousEndpoint":"`+strings.Repeat("a", 4097)+`"`, 1)
	if r := serve(handler, http.MethodPut, "/api/reminder", padded, origin); r.Code != 413 || !strings.Contains(r.Body.String(), "request_too_large") {
		t.Fatalf("large = %d %q", r.Code, r.Body.String())
	}
	request := httptest.NewRequest(http.MethodPut, "/api/reminder", strings.NewReader(validPut))
	request.Header.Set("Content-Type", "text/plain")
	request.Header.Set("Origin", origin)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != 400 || !strings.Contains(response.Body.String(), "invalid_content_type") {
		t.Fatalf("content type = %d %q", response.Code, response.Body.String())
	}
	tests := []struct {
		name, body, message string
		storeErr            error
	}{
		{"bad shape", `{"time":"20:00"}`, "Invalid reminder.", nil},
		{"bad zone", strings.Replace(validPut, "Europe/London", "Nowhere", 1), "Invalid time zone.", nil},
		{"bad service", strings.Replace(validPut, "fcm.googleapis.com/fcm/send/abc", "example.com/x", 1), "This push service is not supported.", nil},
		{"store zone", validPut, postgres.ErrInvalidTimeZone.Error(), postgres.ErrInvalidTimeZone},
		{"too many", validPut, postgres.ErrTooManyDevices.Error(), postgres.ErrTooManyDevices},
	}
	for _, test := range tests {
		store.calls, store.err = 0, test.storeErr
		r := serve(handler, http.MethodPut, "/api/reminder", test.body, origin)
		want := `{"error":{"code":"invalid_input","message":"` + test.message + `"}}` + "\n"
		if r.Code != 400 || r.Body.String() != want {
			t.Errorf("%s = %d %q", test.name, r.Code, r.Body.String())
		}
		if test.storeErr == nil && store.calls != 0 {
			t.Errorf("%s reached the store", test.name)
		}
	}
	store.err = errors.New("boom")
	if r := serve(handler, http.MethodPut, "/api/reminder", validPut, origin); r.Code != 500 || !strings.Contains(r.Body.String(), "storage_error") {
		t.Fatalf("other error = %d %q", r.Code, r.Body.String())
	}
}

func TestReminderPutSavesForThisDevice(t *testing.T) {
	clock, zone := "20:00", "Europe/London"
	store := &fakePushStore{reminder: postgres.Reminder{Time: &clock, TimeZone: &zone, Devices: 1, ThisDevice: true}}
	r := serve(pushTestHandler(store, "BKey"), http.MethodPut, "/api/reminder", validPut, origin)
	want := `{"time":"20:00","timeZone":"Europe/London","devices":1,"thisDevice":true,"publicKey":"BKey"}` + "\n"
	if r.Code != 200 || r.Body.String() != want {
		t.Fatalf("PUT = %d %q", r.Code, r.Body.String())
	}
	old := "https://fcm.googleapis.com/fcm/send/old"
	if store.userID != 7 || store.input.Time != "20:00" || store.input.TimeZone != zone ||
		store.input.Endpoint != "https://fcm.googleapis.com/fcm/send/abc" || store.input.PreviousEndpoint == nil || *store.input.PreviousEndpoint != old {
		t.Fatalf("input = %#v user=%d", store.input, store.userID)
	}
}

func TestReminderDeviceRoutes(t *testing.T) {
	store := &fakePushStore{reminder: postgres.Reminder{Devices: 2, ThisDevice: true}}
	handler := pushTestHandler(store, "BKey")
	post := serve(handler, http.MethodPost, "/api/reminder/device", `{"endpoint":"E"}`, origin)
	if post.Code != 200 || !strings.Contains(post.Body.String(), `"thisDevice":true`) || store.endpoint == nil || *store.endpoint != "E" {
		t.Fatalf("POST = %d %q", post.Code, post.Body.String())
	}
	store.reminder.ThisDevice = false
	del := serve(handler, http.MethodDelete, "/api/reminder/device", `{"endpoint":"E"}`, origin)
	if del.Code != 200 || !strings.Contains(del.Body.String(), `"thisDevice":false`) || store.deleted != "E" || store.endpoint != nil || store.userID != 7 {
		t.Fatalf("DELETE = %d %q store=%#v", del.Code, del.Body.String(), store)
	}
	store.calls = 0
	for _, method := range []string{http.MethodPost, http.MethodDelete} {
		// "{ }" keeps serve from skipping the JSON content type, which it does for the literal "{}".
		for _, body := range []string{`{"endpoint":"E","x":1}`, `{ }`, `{"endpoint":"` + strings.Repeat("a", 1025) + `"}`} {
			r := serve(handler, method, "/api/reminder/device", body, origin)
			if r.Code != 400 || r.Body.String() != `{"error":{"code":"invalid_input","message":"Invalid reminder."}}`+"\n" {
				t.Errorf("%s %.30s = %d %q", method, body, r.Code, r.Body.String())
			}
		}
		big := `{"endpoint":"` + strings.Repeat("a", 2049) + `"}`
		if r := serve(handler, method, "/api/reminder/device", big, origin); r.Code != 413 {
			t.Errorf("%s large = %d", method, r.Code)
		}
	}
	if store.calls != 0 {
		t.Fatalf("invalid requests reached the store: %d", store.calls)
	}
}
