package spa

import (
	"strings"
	"testing"
)

func FuzzRewriteCSSURLsCaseInsensitiveFunction(f *testing.F) {
	f.Add("URL(", "x")

	f.Fuzz(func(t *testing.T, function, asset string) {
		if !strings.EqualFold(function, "url(") || asset == "" ||
			strings.ContainsAny(asset, ")/:#'\" \t\r\n") {
			return
		}

		input := function + asset + ")"
		want := function + "/headlamp/" + asset + ")"
		if got := string(rewriteCSSURLs([]byte(input), "/headlamp")); got != want {
			t.Fatalf("rewriteCSSURLs(%q) = %q, want %q", input, got, want)
		}
	})
}
