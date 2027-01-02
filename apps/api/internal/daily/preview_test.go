package daily_test

import (
	"strings"
	"testing"

	"nowment/api/internal/daily"
)

func TestPreviewIsBoundedForTheLargestText(t *testing.T) {
	words, excerpt := daily.Preview(strings.Repeat("\x01 ", 1<<20))
	if words != 1<<20 || len([]rune(excerpt)) != 320 || !strings.HasSuffix(excerpt, "…") {
		t.Fatalf("Preview = %d words, %d runes", words, len([]rune(excerpt)))
	}
}
