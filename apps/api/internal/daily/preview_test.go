package daily_test

import (
	"math/rand/v2"
	"strings"
	"testing"

	"nowment/api/internal/daily"
)

func collapsedExcerpt(value string) string {
	collapsed := strings.Join(strings.Fields(strings.ReplaceAll(value, "\ufeff", " ")), " ")
	runes := []rune(collapsed)
	if len(runes) <= 320 {
		return collapsed
	}
	return strings.TrimRight(string(runes[:319]), " ") + "…"
}

func TestPreviewMatchesMemoryWordsAndExcerpt(t *testing.T) {
	values := []string{
		"", "   ", "a", "  alpha\n\tbeta   " + strings.Repeat("x", 400), "\ufeffa\ufeffb\ufeff",
		strings.Repeat("x", 319), strings.Repeat("x", 320), strings.Repeat("x", 321),
		strings.Repeat("x", 318) + " y" + strings.Repeat(" z", 5), strings.Repeat("é", 400),
		"one\u2028two\u2029three\u00a0four\u0085five", strings.Repeat("\x01", 400),
	}
	alphabet := []rune{'a', 'b', ' ', '\n', '\t', '\ufeff', '\u2028', 'é', '\x01', '"', '<'}
	random := rand.New(rand.NewPCG(72, 72))
	for range 2000 {
		runes := make([]rune, random.IntN(700))
		for index := range runes {
			runes[index] = alphabet[random.IntN(len(alphabet))]
		}
		values = append(values, string(runes))
	}
	for _, value := range values {
		words, excerpt := daily.Preview(value)
		if want := len(strings.Fields(strings.ReplaceAll(value, "\ufeff", " "))); words != want {
			t.Fatalf("Preview(%q) words = %d, want %d", value, words, want)
		}
		if want := collapsedExcerpt(value); excerpt != want {
			t.Fatalf("Preview(%q) excerpt = %q, want %q", value, excerpt, want)
		}
	}
}

func TestPreviewIsBoundedForTheLargestText(t *testing.T) {
	words, excerpt := daily.Preview(strings.Repeat("\x01 ", 1<<20))
	if words != 1<<20 || len([]rune(excerpt)) != 320 || !strings.HasSuffix(excerpt, "…") {
		t.Fatalf("Preview = %d words, %d runes", words, len([]rune(excerpt)))
	}
}
