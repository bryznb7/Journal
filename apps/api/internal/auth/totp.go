package auth

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/base32"
	"encoding/binary"
	"fmt"
	"net/url"
	"strings"
	"time"
)

// TOTP as RFC 6238 with the authenticator-app defaults: HMAC-SHA1, 6 digits, 30-second steps.
const (
	totpPeriod     = 30
	totpDigits     = 6
	totpSecretSize = 20
	// One step either side of now tolerates a phone clock that is up to 30 seconds off.
	totpSkew = 1
	// Code guesses allowed per account in each limitWindow, on top of the sign-in limits.
	totpAttemptsMax = 10
	// Recovery codes per set, and characters per code (excluding the display hyphen).
	recoveryCodeCount  = 10
	recoveryCodeLength = 10
)

// recoveryAlphabet drops 0, 1, i, l and o, which are easy to misread when copied by hand.
const recoveryAlphabet = "23456789abcdefghjkmnpqrstuvwxyz"

var totpEncoding = base32.StdEncoding.WithPadding(base32.NoPadding)

func totpStep(t time.Time) int64 {
	return t.Unix() / totpPeriod
}

// totpCode is the code for one time step.
func totpCode(secret []byte, step int64) string {
	var counter [8]byte
	binary.BigEndian.PutUint64(counter[:], uint64(step))
	mac := hmac.New(sha1.New, secret)
	mac.Write(counter[:])
	sum := mac.Sum(nil)
	offset := sum[len(sum)-1] & 0x0f
	value := binary.BigEndian.Uint32(sum[offset:offset+4]) & 0x7fffffff
	return fmt.Sprintf("%06d", value%1_000_000)
}

// totpMatch returns the step whose code equals code within the skew window and after lastStep, or 0 when none does.
// Every step in the window is compared, so the time taken does not depend on which one matched.
func totpMatch(secret []byte, code string, now time.Time, lastStep int64) int64 {
	if !isTOTPCode(code) {
		return 0
	}
	current := totpStep(now)
	var matched int64
	for step := current - totpSkew; step <= current+totpSkew; step++ {
		if hmac.Equal([]byte(totpCode(secret, step)), []byte(code)) && step > lastStep && matched == 0 {
			matched = step
		}
	}
	return matched
}

func isTOTPCode(code string) bool {
	if len(code) != totpDigits {
		return false
	}
	for _, r := range code {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

// normalizeCode drops spaces and hyphens and lower-cases, so "ABCDE-FGHJK" and "abcde fghjk" match.
func normalizeCode(code string) string {
	return strings.ToLower(strings.NewReplacer(" ", "", "-", "", "\t", "").Replace(strings.TrimSpace(code)))
}

func newTOTPSecret() ([]byte, error) {
	secret := make([]byte, totpSecretSize)
	_, err := rand.Read(secret)
	return secret, err
}

func totpKey(secret []byte) string {
	return totpEncoding.EncodeToString(secret)
}

// totpURI is the otpauth link an authenticator app reads from the QR code.
func totpURI(secret []byte, email string) string {
	label := url.PathEscape("Dearo:" + email)
	query := url.Values{"secret": {totpKey(secret)}, "issuer": {"Dearo"}, "algorithm": {"SHA1"}, "digits": {"6"}, "period": {"30"}}
	return "otpauth://totp/" + label + "?" + query.Encode()
}

// newRecoveryCodes returns display codes ("abcde-fghjk") and the SHA-256 hashes of their normalised form.
func newRecoveryCodes() ([]string, [][]byte, error) {
	codes := make([]string, recoveryCodeCount)
	hashes := make([][]byte, recoveryCodeCount)
	for i := range codes {
		raw := make([]byte, recoveryCodeLength)
		if _, err := rand.Read(raw); err != nil {
			return nil, nil, err
		}
		var b strings.Builder
		for j, v := range raw {
			if j == recoveryCodeLength/2 {
				b.WriteByte('-')
			}
			// 256 is not a multiple of 31, so the first characters are very slightly likelier; each code still has over 49 bits.
			b.WriteByte(recoveryAlphabet[int(v)%len(recoveryAlphabet)])
		}
		codes[i] = b.String()
		hashes[i] = recoveryHash(codes[i])
	}
	return codes, hashes, nil
}

func recoveryHash(code string) []byte {
	sum := sha256.Sum256([]byte(normalizeCode(code)))
	return sum[:]
}
