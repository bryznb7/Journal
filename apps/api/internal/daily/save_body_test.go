package daily

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"
)

func TestSaveBodyBytesIsTheJSONStringTheBrowserSends(t *testing.T) {
	for _, content := range []string{
		"", "plain", `say "hi"`, `back\slash`, "line\nbreak\r\ttab", "\b\f", "\x00\x01\x1f", "<&>", "日記を書く", "\U0001F600 grin", "\u007f", "mixed \"é\" \\ \x02 日",
	} {
		var encoded bytes.Buffer
		encoder := json.NewEncoder(&encoded)
		encoder.SetEscapeHTML(false)
		if err := encoder.Encode(content); err != nil {
			t.Fatal(err)
		}
		if got, want := SaveBodyBytes(content), encoded.Len()-1; got != want {
			t.Fatalf("SaveBodyBytes(%q) = %d, want %d", content, got, want)
		}
	}
	if got := SaveBodyBytes("\u2028\u2029"); got != 8 {
		t.Fatalf("line and paragraph separators count as JSON.stringify sends them: %d, want 8", got)
	}
	if MaxDayBytes != 2*1024*1024-1024 {
		t.Fatalf("MaxDayBytes = %d", MaxDayBytes)
	}
	if got := SaveBodyBytes(strings.Repeat("a", MaxDayBytes-2)); got != MaxDayBytes {
		t.Fatalf("the largest ASCII day = %d bytes, want %d", got, MaxDayBytes)
	}
}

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
