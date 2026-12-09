package envelope

import (
	"crypto/rand"
	"encoding/base64"
	"strings"
	"testing"
)

func seal(plain int) string {
	raw := make([]byte, plain+overhead)
	_, _ = rand.Read(raw)
	return Prefix + base64.RawURLEncoding.EncodeToString(raw)
}

func TestValidAcceptsEnvelopesUpToTheirPlainLimit(t *testing.T) {
	for _, size := range []int{0, 1, 2, 3, 199, 200} {
		if value := seal(size); !Valid(value, 200) {
			t.Fatalf("size %d refused: %q", size, value)
		}
	}
	if Valid(seal(201), 200) {
		t.Fatal("an envelope of 201 plain bytes passed a limit of 200")
	}
}

func TestValidRefusesAnythingElse(t *testing.T) {
	good := seal(10)
	for name, value := range map[string]string{
		"plain text":   "hello world, this is my journal entry today",
		"no prefix":    good[len(Prefix):],
		"other prefix": "e2." + good[len(Prefix):],
		"padding":      good + "==",
		"standard":     Prefix + strings.Repeat("+/", 30),
		"short":        Prefix + "AAAA",
		"bad length":   Prefix + strings.Repeat("A", 41),
		"empty":        "",
	} {
		if Valid(value, 1000) {
			t.Errorf("%s passed", name)
		}
	}
}

func TestKeysAndAuthSecrets(t *testing.T) {
	if !ValidKey(seal(32)) || ValidKey(seal(31)) || ValidKey(seal(33)) {
		t.Fatal("a wrapped key must hold exactly 32 bytes")
	}
	if len(seal(32)) > MaxWrappedKeyLen || len(seal(32)) < 60 {
		t.Fatalf("a wrapped key is %d characters, outside the database check", len(seal(32)))
	}
	secret := base64.RawURLEncoding.EncodeToString(make([]byte, 32))
	if !ValidAuthSecret(secret) || ValidAuthSecret(secret[:42]) || ValidAuthSecret("correct horse battery staple, 12+") {
		t.Fatal("an auth secret is 32 bytes of base64url")
	}
}

func TestEnvelopeLimitsFitTheDatabaseChecks(t *testing.T) {
	for name, limit := range map[string]struct{ plain, column int }{
		"thought title": {MaxTitleBytes, 1200},
		"wish title":    {MaxTitleBytes, 1200},
		"type name":     {MaxNameBytes, 400},
		"category":      {MaxNameBytes, 400},
		"place":         {MaxPlaceBytes, 1500},
	} {
		if MaxLen(limit.plain) > limit.column {
			t.Errorf("%s: envelope up to %d characters, column allows %d", name, MaxLen(limit.plain), limit.column)
		}
	}
}
