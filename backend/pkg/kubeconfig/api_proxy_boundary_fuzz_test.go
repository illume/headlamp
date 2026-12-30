package kubeconfig

import (
	"errors"
	"net/url"
	"strconv"
	"strings"
	"testing"
)

func FuzzParseAPIProxyConfigRejectsNoncanonicalAuthority(f *testing.F) {
	f.Add("https://proxy.example?")
	f.Add("https://proxy.example#")
	f.Add("https://proxy.example:")
	f.Add("https://proxy.example/path")

	f.Fuzz(func(t *testing.T, rawURL string) {
		settings, err := ParseAPIProxyConfig(map[string]string{"api-proxy": rawURL})
		if err != nil {
			if !errors.Is(err, ErrInvalidAPIProxyURL) {
				t.Fatalf("invalid URL returned unrelated error: %v", err)
			}
			return
		}
		if settings == nil {
			return
		}

		parsed, err := url.Parse(settings.URL)
		if err != nil || parsed.Hostname() == "" || parsed.User != nil ||
			parsed.RawQuery != "" || parsed.ForceQuery || parsed.Fragment != "" ||
			strings.Contains(settings.URL, "#") || parsed.Opaque != "" {
			t.Fatalf("accepted noncanonical API proxy URL %q", settings.URL)
		}
		if strings.HasSuffix(parsed.Host, ":") {
			t.Fatalf("accepted empty API proxy port in %q", settings.URL)
		}
		if port := parsed.Port(); port != "" {
			value, err := strconv.ParseUint(port, 10, 16)
			if err != nil || value == 0 {
				t.Fatalf("accepted invalid API proxy port in %q", settings.URL)
			}
		}
	})
}
