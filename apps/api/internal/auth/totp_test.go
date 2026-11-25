package auth

import (
	"bytes"
	"net/url"
	"strings"
	"testing"
	"time"
)

// RFC 6238 appendix B, SHA-1 rows, truncated to the 6 digits authenticator apps show.
func TestTOTPMatchesRFC6238(t *testing.T) {
	secret := []byte("12345678901234567890")
	cases := map[int64]string{59: "287082", 1111111109: "081804", 1111111111: "050471", 1234567890: "005924", 2000000000: "279037", 20000000000: "353130"}
	for unix, want := range cases {
		if got := totpCode(secret, totpStep(time.Unix(unix, 0))); got != want {
			t.Errorf("code at %d = %s, want %s", unix, got, want)
		}
	}
}

func TestTOTPMatchWindowAndReplay(t *testing.T) {
	secret := []byte("12345678901234567890")
	now := time.Unix(1111111111, 0)
	step := totpStep(now)
	for _, offset := range []int64{-1, 0, 1} {
		if got := totpMatch(secret, totpCode(secret, step+offset), now, 0); got != step+offset {
			t.Errorf("offset %d matched step %d, want %d", offset, got, step+offset)
		}
	}
	for _, offset := range []int64{-2, 2} {
		if got := totpMatch(secret, totpCode(secret, step+offset), now, 0); got != 0 {
			t.Errorf("offset %d outside the window matched step %d", offset, got)
		}
	}
	if got := totpMatch(secret, totpCode(secret, step), now, step); got != 0 {
		t.Error("a code for an already used step matched again")
	}
	if got := totpMatch(secret, totpCode(secret, step+1), now, step); got != step+1 {
		t.Error("the next step's code was refused after the current step was used")
	}
	for _, bad := range []string{"", "12345", "1234567", "12345a", " 123456"} {
		if got := totpMatch(secret, bad, now, 0); got != 0 {
			t.Errorf("malformed code %q matched", bad)
		}
	}
}

func TestTOTPURIAndKey(t *testing.T) {
	secret := bytes.Repeat([]byte{0xff}, totpSecretSize)
	key := totpKey(secret)
	if len(key) != 32 || strings.Contains(key, "=") {
		t.Fatalf("key %q: want 32 base32 characters without padding", key)
	}
	parsed, err := url.Parse(totpURI(secret, "me+x@example.test"))
	if err != nil {
		t.Fatal(err)
	}
	if parsed.Scheme != "otpauth" || parsed.Host != "totp" || parsed.Path != "/Dearo:me+x@example.test" {
		t.Fatalf("uri %s", parsed)
	}
	if q := parsed.Query(); q.Get("secret") != key || q.Get("issuer") != "Dearo" || q.Get("digits") != "6" || q.Get("period") != "30" {
		t.Fatalf("query %v", q)
	}
}

func TestRecoveryCodes(t *testing.T) {
	codes, hashes, err := newRecoveryCodes()
	if err != nil {
		t.Fatal(err)
	}
	if len(codes) != recoveryCodeCount || len(hashes) != recoveryCodeCount {
		t.Fatalf("got %d codes and %d hashes", len(codes), len(hashes))
	}
	seen := map[string]bool{}
	for i, code := range codes {
		if len(code) != recoveryCodeLength+1 || code[recoveryCodeLength/2] != '-' {
			t.Fatalf("code %q is not xxxxx-xxxxx", code)
		}
		for _, r := range strings.ReplaceAll(code, "-", "") {
			if !strings.ContainsRune(recoveryAlphabet, r) {
				t.Fatalf("code %q has %q outside the alphabet", code, r)
			}
		}
		if seen[code] {
			t.Fatalf("duplicate code %q", code)
		}
		seen[code] = true
		typed := " " + strings.ToUpper(strings.ReplaceAll(code, "-", " ")) + " "
		if !bytes.Equal(recoveryHash(typed), hashes[i]) {
			t.Fatalf("code %q typed as %q does not match its hash", code, typed)
		}
	}
}
