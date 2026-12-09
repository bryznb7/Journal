package envelope

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"strings"
)

const (
	Prefix   = "e1."
	overhead = 12 + 16
)

const (
	MaxDayBytes      = 2*1024*1024 - 1024
	MaxExcerptBytes  = 320 * 4
	MaxTitleBytes    = 200 * 4
	MaxNameBytes     = 50 * 4
	MaxPlaceBytes    = 1024
	MaxWordsInDay    = MaxDayBytes
	MaxWrappedKeyLen = 200
)

func MaxLen(maxPlainBytes int) int {
	return len(Prefix) + base64.RawURLEncoding.EncodedLen(maxPlainBytes+overhead)
}

func MinLen() int {
	return MaxLen(0)
}

func Valid(value string, maxPlainBytes int) bool {
	if len(value) < MinLen() || len(value) > MaxLen(maxPlainBytes) || !strings.HasPrefix(value, Prefix) {
		return false
	}
	body := value[len(Prefix):]
	if len(body)%4 == 1 {
		return false
	}
	for i := 0; i < len(body); i++ {
		c := body[i]
		if !(c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-' || c == '_') {
			return false
		}
	}
	return true
}

func ValidKey(value string) bool {
	return Valid(value, 32) && len(value) == MaxLen(32)
}

func ValidAuthSecret(value string) bool {
	if len(value) != 43 {
		return false
	}
	decoded, err := base64.RawURLEncoding.DecodeString(value)
	return err == nil && len(decoded) == 32
}

func Field(object map[string]json.RawMessage, name string, maxPlainBytes int) (string, bool) {
	raw := bytes.TrimSpace(object[name])
	if len(raw) == 0 || raw[0] != '"' {
		return "", false
	}
	var value string
	if json.Unmarshal(raw, &value) != nil || !Valid(value, maxPlainBytes) {
		return "", false
	}
	return value, true
}

func OptionalField(object map[string]json.RawMessage, name string, maxPlainBytes int) (*string, bool) {
	raw := bytes.TrimSpace(object[name])
	if len(raw) == 0 || bytes.Equal(raw, []byte("null")) {
		return nil, true
	}
	value, ok := Field(object, name, maxPlainBytes)
	return &value, ok
}

func Words(object map[string]json.RawMessage, name string) (int, bool) {
	raw := bytes.TrimSpace(object[name])
	var value int
	if len(raw) == 0 || json.Unmarshal(raw, &value) != nil || value < 0 || value > MaxWordsInDay {
		return 0, false
	}
	return value, true
}
