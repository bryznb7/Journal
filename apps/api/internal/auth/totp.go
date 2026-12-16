package auth

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/base32"
	"encoding/binary"
	"fmt"
	"io"
	"net/url"
	"strings"
	"time"
)

const (
	totpPeriod         = 30
	totpDigits         = 6
	totpSecretSize     = 20
	totpSkew           = 1
	totpAttemptsMax    = 10
	recoveryCodeCount  = 10
	recoveryCodeLength = 10
)

const recoveryAlphabet = "23456789abcdefghjkmnpqrstuvwxyz"

var totpEncoding = base32.StdEncoding.WithPadding(base32.NoPadding)

func totpStep(t time.Time) int64 {
	return t.Unix() / totpPeriod
}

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

func totpURI(secret []byte, email string) string {
	label := url.PathEscape("Nowment:" + email)
	query := url.Values{"secret": {totpKey(secret)}, "issuer": {"Nowment"}, "algorithm": {"SHA1"}, "digits": {"6"}, "period": {"30"}}
	return "otpauth://totp/" + label + "?" + query.Encode()
}

func newRecoveryCodes() ([]string, [][]byte, error) {
	return recoveryCodesFrom(rand.Reader)
}

func recoveryCodesFrom(source io.Reader) ([]string, [][]byte, error) {
	codes := make([]string, recoveryCodeCount)
	hashes := make([][]byte, recoveryCodeCount)
	for i := range codes {
		var b strings.Builder
		for j := range recoveryCodeLength {
			if j == recoveryCodeLength/2 {
				b.WriteByte('-')
			}
			c, err := recoveryCharacter(source)
			if err != nil {
				return nil, nil, err
			}
			b.WriteByte(c)
		}
		codes[i] = b.String()
		hashes[i] = recoveryHash(codes[i])
	}
	return codes, hashes, nil
}

const recoveryByteLimit = 256 - 256%len(recoveryAlphabet)

func recoveryCharacter(source io.Reader) (byte, error) {
	var one [1]byte
	for {
		if _, err := io.ReadFull(source, one[:]); err != nil {
			return 0, err
		}
		if int(one[0]) < recoveryByteLimit {
			return recoveryAlphabet[int(one[0])%len(recoveryAlphabet)], nil
		}
	}
}

func recoveryHash(code string) []byte {
	sum := sha256.Sum256([]byte(normalizeCode(code)))
	return sum[:]
}
