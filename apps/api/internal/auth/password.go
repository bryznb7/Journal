package auth

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"strings"
	"unicode/utf8"

	"golang.org/x/crypto/argon2"
)

const passwordPrefix = "$argon2id$v=19$m=65536,t=3,p=1$"

func validPassword(password string) bool {
	return utf8.RuneCountInString(password) >= 12 && len(password) <= 1024
}

func hashPassword(password string) (string, error) {
	if !validPassword(password) {
		return "", errors.New("Password must be at least 12 characters and at most 1024 bytes.")
	}
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	hash := argon2.IDKey([]byte(password), salt, 3, 64*1024, 1, 32)
	return passwordPrefix + base64.RawStdEncoding.EncodeToString(salt) + "$" + base64.RawStdEncoding.EncodeToString(hash), nil
}

func verifyPassword(password, encoded string) bool {
	if !strings.HasPrefix(encoded, passwordPrefix) {
		return false
	}
	parts := strings.Split(strings.TrimPrefix(encoded, passwordPrefix), "$")
	if len(parts) != 2 {
		return false
	}
	salt, saltError := base64.RawStdEncoding.DecodeString(parts[0])
	want, hashError := base64.RawStdEncoding.DecodeString(parts[1])
	if saltError != nil || hashError != nil || len(salt) != 16 || len(want) != 32 {
		return false
	}
	got := argon2.IDKey([]byte(password), salt, 3, 64*1024, 1, 32)
	return subtle.ConstantTimeCompare(got, want) == 1
}

func dummyPasswordCheck(password string) {
	_ = argon2.IDKey([]byte(password), []byte("daybook-fake-salt"), 3, 64*1024, 1, 32)
}
