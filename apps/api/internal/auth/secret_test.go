package auth

import (
	"crypto/sha256"
	"encoding/base64"
)

func secret(password string) string {
	sum := sha256.Sum256([]byte(password))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}
