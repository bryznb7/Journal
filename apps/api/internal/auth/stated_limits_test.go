package auth

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

type statedLimits struct {
	LimitMinutes         int `json:"limitMinutes"`
	AddressMemoryMinutes int `json:"addressMemoryMinutes"`
	EmailChangeHours     int `json:"emailChangeHours"`
	CodeAttempts         int `json:"codeAttempts"`
	RecoveryCodes        int `json:"recoveryCodes"`
	UnverifiedDays       int `json:"unverifiedDays"`
	EmailLinkHours       int `json:"emailLinkHours"`
	ResetLinkHours       int `json:"resetLinkHours"`
	Passkeys             int `json:"passkeys"`
	PasskeyMinutes       int `json:"passkeyMinutes"`
	ReminderClaimDays    int `json:"reminderClaimDays"`
}

func whole(t *testing.T, name string, value, unit time.Duration) int {
	t.Helper()
	if value%unit != 0 {
		t.Fatalf("%s is %v, which Help and /privacy cannot state in whole %v", name, value, unit)
	}
	return int(value / unit)
}

func addressRetention(t *testing.T) time.Duration {
	t.Helper()
	start := time.Date(2026, 9, 26, 0, 0, 0, 0, time.UTC)
	var longest time.Duration
	for offset := time.Duration(0); offset < limitPruneInterval; offset += limitPruneInterval / 8 {
		created := start.Add(offset)
		now := created
		service := testService(&now, false)
		service.limited("login:someone@example.test|203.0.113.9", loginPairMax)
		service.limited("login-ip:203.0.113.9", loginIPMax)
		for tick := start.Add(limitPruneInterval); ; tick = tick.Add(limitPruneInterval) {
			if tick.Sub(created) > 24*time.Hour {
				t.Fatalf("an entry made at +%v was still in memory after 24 hours", offset)
			}
			service.pruneAttempts(tick)
			if len(service.attempts) == 0 {
				longest = max(longest, tick.Sub(created))
				break
			}
		}
	}
	return longest
}

func TestStatedLimits(t *testing.T) {
	if tokenLifetime("email") != tokenLifetime("verify") {
		t.Fatal("Help states one lifetime for verification and email-change links")
	}
	got := statedLimits{
		LimitMinutes:         whole(t, "limitWindow", limitWindow, time.Minute),
		AddressMemoryMinutes: int((addressRetention(t) + time.Minute - 1) / time.Minute),
		EmailChangeHours:     whole(t, "emailChangeWindow", emailChangeWindow, time.Hour),
		CodeAttempts:         totpAttemptsMax,
		RecoveryCodes:        recoveryCodeCount,
		UnverifiedDays:       whole(t, "unverifiedLifetime", unverifiedLifetime, 24*time.Hour),
		EmailLinkHours:       whole(t, "the verification link lifetime", tokenLifetime("verify"), time.Hour),
		ResetLinkHours:       whole(t, "the reset link lifetime", tokenLifetime("reset"), time.Hour),
		Passkeys:             passkeyMax,
		PasskeyMinutes:       whole(t, "passkeyCeremonyLifetime", passkeyCeremonyLifetime, time.Minute),
		ReminderClaimDays:    reminderClaimDays,
	}
	encoded, err := json.MarshalIndent(got, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	encoded = append(encoded, '\n')
	path := filepath.Join("testdata", "stated-limits.json")
	want, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, encoded, 0o644); err != nil {
			t.Fatal(err)
		}
		t.Fatal("stated-limits.json was missing and has been written; review it, then run the tests again")
	}
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(bytes.ReplaceAll(want, []byte("\r\n"), []byte("\n")), encoded) {
		t.Fatalf("stated-limits.json no longer matches the code; delete it, run the tests again to regenerate it, then make Help and /privacy say the new numbers:\nwant %s\ngot  %s", want, encoded)
	}
}
