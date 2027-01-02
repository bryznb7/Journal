package daily

import (
	"testing"
)

func TestIsBlankIsTheTrimBlankRule(t *testing.T) {
	for _, r := range "\t\n\v\f\r \u00a0\u1680\u2000\u2028\u3000\ufeff\u0085" {
		if !IsBlank(r) {
			t.Fatalf("IsBlank(%U) = false", r)
		}
	}
	for _, r := range "a\u200b\x00" {
		if IsBlank(r) {
			t.Fatalf("IsBlank(%U) = true", r)
		}
	}
}
