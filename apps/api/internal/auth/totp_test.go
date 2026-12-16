package auth

import (
	"bytes"
	"errors"
	"io"
	"net/url"
	"strings"
	"testing"
	"time"
)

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
	if parsed.Scheme != "otpauth" || parsed.Host != "totp" || parsed.Path != "/Nowment:me+x@example.test" {
		t.Fatalf("uri %s", parsed)
	}
	if q := parsed.Query(); q.Get("secret") != key || q.Get("issuer") != "Nowment" || q.Get("digits") != "6" || q.Get("period") != "30" {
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

func TestRecoveryCharacterIsUniform(t *testing.T) {
	every := make([]byte, 256)
	for i := range every {
		every[i] = byte(i)
	}
	source := bytes.NewReader(every)
	counts := map[byte]int{}
	for range 256 - 256%len(recoveryAlphabet) {
		c, err := recoveryCharacter(source)
		if err != nil {
			t.Fatal(err)
		}
		counts[c]++
	}
	if len(counts) != len(recoveryAlphabet) {
		t.Fatalf("drew %d distinct characters, want %d", len(counts), len(recoveryAlphabet))
	}
	for c, n := range counts {
		if n != 256/len(recoveryAlphabet) {
			t.Errorf("%q drawn %d times from one pass over every byte, want %d", c, n, 256/len(recoveryAlphabet))
		}
	}
	if c, err := recoveryCharacter(source); !errors.Is(err, io.EOF) {
		t.Fatalf("a byte of %d or above was used: got %q, %v", 256-256%len(recoveryAlphabet), c, err)
	}
}

func TestRecoveryCodesSkipBiasedBytes(t *testing.T) {
	var source []byte
	for i := range recoveryCodeCount * recoveryCodeLength {
		source = append(source, 248+byte(i%8), byte(i%len(recoveryAlphabet)))
	}
	codes, hashes, err := recoveryCodesFrom(bytes.NewReader(source))
	if err != nil {
		t.Fatal(err)
	}
	if codes[0] != "23456-789ab" || codes[3] != "z2345-6789a" {
		t.Fatalf("codes = %q", codes)
	}
	for i, code := range codes {
		if !bytes.Equal(recoveryHash(code), hashes[i]) {
			t.Fatalf("code %q does not match its hash", code)
		}
	}
	if _, _, err := recoveryCodesFrom(bytes.NewReader(source[:len(source)-1])); err == nil {
		t.Fatal("a short random source made codes")
	}
}
